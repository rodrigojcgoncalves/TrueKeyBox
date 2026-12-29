use rodio::{Decoder, OutputStream, OutputStreamBuilder, Sink, Source};
use serde::Serialize;
use std::fs::File;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

pub const DEFAULT_PREVIEW_START_RATIO: f64 = 0.40;
const MIN_SEEKABLE_DURATION: Duration = Duration::from_secs(5);
const END_POLL_INTERVAL: Duration = Duration::from_millis(120);
const COMMAND_REPLY_TIMEOUT: Duration = Duration::from_secs(5);
const STOP_REPLY_TIMEOUT: Duration = Duration::from_secs(2);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum PreviewStatus {
    Playing,
    Paused,
    Stopped,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewStateEvent {
    pub track_id: Option<String>,
    pub status: PreviewStatus,
}

impl PreviewStateEvent {
    pub fn stopped() -> Self {
        Self {
            track_id: None,
            status: PreviewStatus::Stopped,
        }
    }
}

/// Calcula o ponto de salto seguro para a pre-escuta (por omissao 40% da duracao).
/// Devolve `None` (tocar desde 0s) se a duracao for desconhecida, zero, demasiado curta (< 5s),
/// ou se o racio estiver fora de `(0.0, 1.0)`.
pub fn compute_preview_start_pos(
    total_duration: Option<Duration>,
    start_ratio: f64,
) -> Option<Duration> {
    let dur = total_duration?;
    if dur.is_zero() || dur < MIN_SEEKABLE_DURATION {
        return None;
    }
    if !start_ratio.is_finite() || start_ratio <= 0.0 || start_ratio >= 1.0 {
        return None;
    }
    let target_secs = dur.as_secs_f64() * start_ratio;
    if !target_secs.is_finite() || target_secs <= 0.0 {
        return None;
    }
    let target = Duration::from_secs_f64(target_secs);
    if target >= dur {
        return None;
    }
    Some(target)
}

enum AudioCommand {
    Play {
        track_id: String,
        path: PathBuf,
        start_ratio: f64,
        reply: Sender<Result<PreviewStateEvent, String>>,
    },
    TogglePause {
        reply: Sender<Result<PreviewStateEvent, String>>,
    },
    Stop {
        reply: Option<Sender<PreviewStateEvent>>,
    },
    Shutdown {
        reply: Option<Sender<()>>,
    },
}

type StateEmitter = Arc<dyn Fn(PreviewStateEvent) + Send + Sync>;

/// Motor de pre-escuta executado numa thread dedicada (no Windows, `OutputStream` / WASAPI nao e `Send`).
pub struct AudioPreviewEngine {
    tx: Mutex<Option<Sender<AudioCommand>>>,
    state: Arc<Mutex<PreviewStateEvent>>,
}

impl AudioPreviewEngine {
    pub fn spawn<F>(on_state: F) -> Self
    where
        F: Fn(PreviewStateEvent) + Send + Sync + 'static,
    {
        let emitter: StateEmitter = Arc::new(on_state);
        let state = Arc::new(Mutex::new(PreviewStateEvent::stopped()));
        let state_for_thread = Arc::clone(&state);
        let (tx, rx) = mpsc::channel::<AudioCommand>();

        let _ = thread::Builder::new()
            .name("truekeybox-audio-preview".into())
            .spawn(move || {
                audio_worker_loop(rx, state_for_thread, emitter);
            });

        Self {
            tx: Mutex::new(Some(tx)),
            state,
        }
    }

    pub fn current_state(&self) -> PreviewStateEvent {
        self.state
            .lock()
            .map(|s| s.clone())
            .unwrap_or_else(|_| PreviewStateEvent::stopped())
    }

    /// Alterna pausa/retoma se `track_id` ja estiver ativo; caso contrario para a faixa atual e inicia a nova.
    pub fn toggle_track(&self, track_id: String, path: PathBuf) -> Result<PreviewStateEvent, String> {
        let cur = self.current_state();
        if cur.track_id.as_deref() == Some(track_id.as_str())
            && cur.status != PreviewStatus::Stopped
        {
            let res = self.send_toggle_pause()?;
            if res.status != PreviewStatus::Stopped {
                return Ok(res);
            }
            // Se a faixa terminou naturalmente no instante exato do clique, volta a tocar
        }
        self.send_play(track_id, path, DEFAULT_PREVIEW_START_RATIO)
    }

    fn send_play(
        &self,
        track_id: String,
        path: PathBuf,
        start_ratio: f64,
    ) -> Result<PreviewStateEvent, String> {
        let tx = {
            let guard = self.tx.lock().map_err(|_| "lock poisoned")?;
            guard
                .as_ref()
                .cloned()
                .ok_or_else(|| "motor de pre-escuta indisponivel".to_string())?
        };
        let (reply_tx, reply_rx) = mpsc::channel();
        tx.send(AudioCommand::Play {
            track_id,
            path,
            start_ratio,
            reply: reply_tx,
        })
        .map_err(|_| "thread de pre-escuta terminada".to_string())?;
        reply_rx
            .recv_timeout(COMMAND_REPLY_TIMEOUT)
            .map_err(|_| "tempo limite excedido ao iniciar pre-escuta".to_string())?
    }

    fn send_toggle_pause(&self) -> Result<PreviewStateEvent, String> {
        let tx = {
            let guard = self.tx.lock().map_err(|_| "lock poisoned")?;
            guard
                .as_ref()
                .cloned()
                .ok_or_else(|| "motor de pre-escuta indisponivel".to_string())?
        };
        let (reply_tx, reply_rx) = mpsc::channel();
        tx.send(AudioCommand::TogglePause { reply: reply_tx })
            .map_err(|_| "thread de pre-escuta terminada".to_string())?;
        reply_rx
            .recv_timeout(COMMAND_REPLY_TIMEOUT)
            .map_err(|_| "tempo limite excedido ao alternar pausa da pre-escuta".to_string())?
    }

    /// Para a reproducao e aguarda libertacao imediata do `Sink` e do handle do ficheiro (sem deadlock).
    pub fn stop_sync(&self) -> PreviewStateEvent {
        let tx = match self.tx.lock() {
            Ok(guard) => guard.as_ref().cloned(),
            Err(_) => None,
        };
        let Some(tx) = tx else {
            return PreviewStateEvent::stopped();
        };
        let (reply_tx, reply_rx) = mpsc::channel();
        if tx
            .send(AudioCommand::Stop {
                reply: Some(reply_tx),
            })
            .is_err()
        {
            return PreviewStateEvent::stopped();
        }
        reply_rx
            .recv_timeout(STOP_REPLY_TIMEOUT)
            .unwrap_or_else(|_| PreviewStateEvent::stopped())
    }

    /// Encerra a thread dedicada e liberta todos os recursos de audio e handles de ficheiros.
    pub fn shutdown_sync(&self) {
        let tx = match self.tx.lock() {
            Ok(mut guard) => guard.take(),
            Err(_) => None,
        };
        let Some(tx) = tx else {
            return;
        };
        let (reply_tx, reply_rx) = mpsc::channel();
        if tx
            .send(AudioCommand::Shutdown {
                reply: Some(reply_tx),
            })
            .is_ok()
        {
            let _ = reply_rx.recv_timeout(STOP_REPLY_TIMEOUT);
        }
    }
}

impl Drop for AudioPreviewEngine {
    fn drop(&mut self) {
        self.shutdown_sync();
    }
}

fn update_and_emit(
    shared_state: &Arc<Mutex<PreviewStateEvent>>,
    emitter: &StateEmitter,
    next: PreviewStateEvent,
) {
    let changed = match shared_state.lock() {
        Ok(mut guard) => {
            if *guard != next {
                *guard = next.clone();
                true
            } else {
                false
            }
        }
        Err(_) => true,
    };
    if changed {
        emitter(next);
    }
}

fn teardown_playback(active_stream: &mut Option<OutputStream>, active_sink: &mut Option<Sink>) {
    if let Some(sink) = active_sink.take() {
        sink.stop();
        drop(sink);
    }
    if let Some(mut stream) = active_stream.take() {
        stream.log_on_drop(false);
        drop(stream);
    }
}

fn open_decoder_with_seek(path: &Path, start_ratio: f64) -> Result<Decoder<File>, String> {
    let file = File::open(path).map_err(|e| format!("nao foi possivel abrir ficheiro de audio: {e}"))?;
    let byte_len = file
        .metadata()
        .map_err(|e| format!("nao foi possivel ler metadados do audio: {e}"))?
        .len();

    let mut builder = Decoder::builder()
        .with_data(file)
        .with_byte_len(byte_len)
        .with_seekable(true)
        .with_coarse_seek(true);
    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        builder = builder.with_hint(ext);
    }

    let mut decoder = builder
        .build()
        .map_err(|e| format!("nao foi possivel descodificar ficheiro de audio: {e}"))?;

    if decoder.channels() > 0 && decoder.sample_rate() > 0 {
        if let Some(seek_pos) = compute_preview_start_pos(decoder.total_duration(), start_ratio) {
            // Se o formato nao suportar seek, cai de forma segura para 0s sem falhar nem entrar em panico
            let _ = decoder.try_seek(seek_pos);
        }
    }

    Ok(decoder)
}

fn audio_worker_loop(
    rx: mpsc::Receiver<AudioCommand>,
    shared_state: Arc<Mutex<PreviewStateEvent>>,
    emitter: StateEmitter,
) {
    let mut active_stream: Option<OutputStream> = None;
    let mut active_sink: Option<Sink> = None;
    let mut active_track_id: Option<String> = None;

    loop {
        let cmd = if active_sink.is_some() {
            match rx.recv_timeout(END_POLL_INTERVAL) {
                Ok(cmd) => cmd,
                Err(RecvTimeoutError::Timeout) => {
                    let finished = active_sink.as_ref().is_some_and(Sink::empty);
                    if finished {
                        teardown_playback(&mut active_stream, &mut active_sink);
                        active_track_id = None;
                        update_and_emit(&shared_state, &emitter, PreviewStateEvent::stopped());
                    }
                    continue;
                }
                Err(RecvTimeoutError::Disconnected) => break,
            }
        } else {
            match rx.recv() {
                Ok(cmd) => cmd,
                Err(_) => break,
            }
        };

        match cmd {
            AudioCommand::Play {
                track_id,
                path,
                start_ratio,
                reply,
            } => {
                // Destroi imediatamente qualquer Sink/Stream anterior para libertar o handle do ficheiro
                teardown_playback(&mut active_stream, &mut active_sink);
                active_track_id = None;

                let start_res = open_decoder_with_seek(&path, start_ratio).and_then(|decoder| {
                    let mut stream = OutputStreamBuilder::open_default_stream()
                        .map_err(|e| format!("dispositivo de audio indisponivel: {e}"))?;
                    stream.log_on_drop(false);
                    let sink = Sink::connect_new(stream.mixer());
                    sink.append(decoder);
                    sink.play();
                    Ok((stream, sink))
                });

                match start_res {
                    Ok((stream, sink)) => {
                        active_stream = Some(stream);
                        active_sink = Some(sink);
                        active_track_id = Some(track_id.clone());
                        let ev = PreviewStateEvent {
                            track_id: Some(track_id),
                            status: PreviewStatus::Playing,
                        };
                        update_and_emit(&shared_state, &emitter, ev.clone());
                        let _ = reply.send(Ok(ev));
                    }
                    Err(err) => {
                        update_and_emit(&shared_state, &emitter, PreviewStateEvent::stopped());
                        let _ = reply.send(Err(err));
                    }
                }
            }
            AudioCommand::TogglePause { reply } => {
                let Some(sink) = active_sink.as_ref() else {
                    let ev = PreviewStateEvent::stopped();
                    update_and_emit(&shared_state, &emitter, ev.clone());
                    let _ = reply.send(Ok(ev));
                    continue;
                };
                if sink.empty() {
                    teardown_playback(&mut active_stream, &mut active_sink);
                    active_track_id = None;
                    let ev = PreviewStateEvent::stopped();
                    update_and_emit(&shared_state, &emitter, ev.clone());
                    let _ = reply.send(Ok(ev));
                    continue;
                }
                let next_status = if sink.is_paused() {
                    sink.play();
                    PreviewStatus::Playing
                } else {
                    sink.pause();
                    PreviewStatus::Paused
                };
                let ev = PreviewStateEvent {
                    track_id: active_track_id.clone(),
                    status: next_status,
                };
                update_and_emit(&shared_state, &emitter, ev.clone());
                let _ = reply.send(Ok(ev));
            }
            AudioCommand::Stop { reply } => {
                teardown_playback(&mut active_stream, &mut active_sink);
                active_track_id = None;
                let ev = PreviewStateEvent::stopped();
                update_and_emit(&shared_state, &emitter, ev.clone());
                if let Some(reply_tx) = reply {
                    let _ = reply_tx.send(ev);
                }
            }
            AudioCommand::Shutdown { reply } => {
                teardown_playback(&mut active_stream, &mut active_sink);
                update_and_emit(&shared_state, &emitter, PreviewStateEvent::stopped());
                if let Some(reply_tx) = reply {
                    let _ = reply_tx.send(());
                }
                break;
            }
        }
    }

    teardown_playback(&mut active_stream, &mut active_sink);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_safe_40_percent_start_position_and_handles_edge_cases() {
        // Duracao desconhecida -> 0s (None)
        assert_eq!(compute_preview_start_pos(None, DEFAULT_PREVIEW_START_RATIO), None);
        // Duracao 0s -> 0s (None)
        assert_eq!(
            compute_preview_start_pos(Some(Duration::ZERO), DEFAULT_PREVIEW_START_RATIO),
            None
        );
        // Faixa demasiado curta (< 5s) -> 0s (None)
        assert_eq!(
            compute_preview_start_pos(Some(Duration::from_secs(4)), DEFAULT_PREVIEW_START_RATIO),
            None
        );
        // Faixa normal de 250s -> 40% = 100s
        assert_eq!(
            compute_preview_start_pos(Some(Duration::from_secs(250)), DEFAULT_PREVIEW_START_RATIO),
            Some(Duration::from_secs(100))
        );
        // Faixa no limiar (5s) -> 40% = 2s
        assert_eq!(
            compute_preview_start_pos(Some(Duration::from_secs(5)), DEFAULT_PREVIEW_START_RATIO),
            Some(Duration::from_secs(2))
        );
        // Ratios invalidos -> None sem panico
        for bad_ratio in [0.0, -0.5, 1.0, 1.5, f64::NAN, f64::INFINITY] {
            assert_eq!(
                compute_preview_start_pos(Some(Duration::from_secs(180)), bad_ratio),
                None
            );
        }
    }

    #[test]
    fn stop_and_shutdown_complete_cleanly_without_deadlock() {
        let events = Arc::new(Mutex::new(Vec::new()));
        let events_clone = Arc::clone(&events);
        let engine = AudioPreviewEngine::spawn(move |ev| {
            events_clone.lock().unwrap().push(ev);
        });

        // Stop idempotente em estado idle nao bloqueia
        assert_eq!(engine.stop_sync(), PreviewStateEvent::stopped());
        assert_eq!(engine.current_state(), PreviewStateEvent::stopped());

        // Tentativa de reproduzir ficheiro inexistente falha limpo sem matar a thread
        let err = engine.toggle_track("missing-track".into(), PathBuf::from(r"C:\nonexistent_audio_12345.wav"));
        assert!(err.is_err());
        assert_eq!(engine.current_state(), PreviewStateEvent::stopped());

        // Stop apos erro e shutdown duplo nao causam deadlock
        assert_eq!(engine.stop_sync(), PreviewStateEvent::stopped());
        engine.shutdown_sync();
        engine.shutdown_sync();
        // Stop apos shutdown devolve Stopped imediatamente sem bloquear
        assert_eq!(engine.stop_sync(), PreviewStateEvent::stopped());
    }
}

//! Motor de analise de tonalidade em Rust puro:
//! Symphonia (WAV/AIFF/FLAC/MP3, sem FFmpeg) -> mono -> rubato 22.05 kHz
//! -> janelas 30s/passo 15s (descartando 10% inicio/fim) -> ort (`skey.onnx`, Modo 2 Media Ponderada)
//! -> paralelismo em lote com rayon + cancelamento cooperativo.

use key_core::{from_skey_index, recover_first_softmax, CanonicalKey};
use ort::environment::Environment;
use ort::session::Session;
use ort::value::TensorRef;
use rayon::prelude::*;
use rubato::{Resampler, SincFixedIn, SincInterpolationParameters, SincInterpolationType, WindowFunction};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::File;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, OnceLock};
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::DecoderOptions;
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;
use thiserror::Error;

pub const PIPELINE_VERSION: &str = "skey-v1-win30-step15-weighted";
pub const EXPECTED_SKEY_MODEL_SHA256: &str =
    "5113c1378c1007c8559fcb767593366ba9794397b060535eb80a113db50530fc";
pub const TARGET_SR: usize = 22_050;
pub const MIN_SAMPLE_RATE: u32 = 8_000;
pub const MAX_SAMPLE_RATE: u32 = 384_000;
/// Limite seguro de amostras apos reamostragem (3 horas a 22.05 kHz).
pub const MAX_RESAMPLED_SAMPLES: usize = 3 * 3600 * TARGET_SR;
/// Teto absoluto de amostras descodificadas antes da reamostragem (~2 GiB em f32).
pub const MAX_DECODED_SAMPLES_ABS: usize = 512 * 1024 * 1024;
pub const WIN_SAMPLES: usize = 30 * TARGET_SR;
pub const STEP_SAMPLES: usize = 15 * TARGET_SR;
pub const MIN_WIN_SAMPLES: usize = 5 * TARGET_SR;

static ORT_ENV: OnceLock<Result<Environment, String>> = OnceLock::new();

#[derive(Debug, Error)]
pub enum AnalysisError {
    #[error("analise cancelada pelo utilizador")]
    Cancelled,
    #[error("erro de I/O: {0}")]
    Io(#[from] std::io::Error),
    #[error("erro ao descodificar audio: {0}")]
    Decode(String),
    #[error("erro de reamostragem: {0}")]
    Resample(String),
    #[error("audio vazio ou silencioso")]
    SilentAudio,
    #[error("erro ONNX Runtime: {0}")]
    Onnx(String),
    #[error("hash SHA-256 do modelo skey.onnx invalido: esperado {expected}, obtido {actual}")]
    ModelHashMismatch { expected: String, actual: String },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TopKeyScore {
    pub camelot: String,
    pub confidence: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct KeyPrediction {
    pub key: CanonicalKey,
    pub camelot: String,
    pub confidence: f32,
    pub margin: f32,
    pub top3: Vec<TopKeyScore>,
    pub window_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrackAnalysis {
    pub prediction: KeyPrediction,
    pub duration_s: f32,
}

#[derive(Debug, Clone)]
pub struct BatchInput {
    pub content_id: String,
    pub path: PathBuf,
}

#[derive(Debug, Clone)]
pub struct BatchProgress {
    pub completed: usize,
    pub total: usize,
    pub content_id: String,
    pub result: Result<TrackAnalysis, String>,
}

/// Calcula intervalos `[start, end)` de janelas de 30s (passo 15s) apos descartar 10% inicio e fim.
pub fn window_ranges(total_samples: usize) -> Vec<(usize, usize)> {
    if total_samples < MIN_WIN_SAMPLES {
        return Vec::new();
    }
    let lo = (total_samples as f64 * 0.10) as usize;
    let hi = (total_samples as f64 * 0.90) as usize;
    if hi <= lo || (hi - lo) < MIN_WIN_SAMPLES {
        return vec![(0, total_samples)];
    }
    if (hi - lo) < WIN_SAMPLES {
        return vec![(lo, hi)];
    }
    let mut out = Vec::new();
    let mut st = lo;
    while st + WIN_SAMPLES <= hi {
        out.push((st, st + WIN_SAMPLES));
        st += STEP_SAMPLES;
    }
    if out.is_empty() {
        out.push((lo, hi));
    }
    out
}

/// Normalizacao de pico exigida pelo contrato do `skey.onnx` (`x / max|x|`).
pub fn peak_normalize(samples: &[f32]) -> Option<Vec<f32>> {
    let peak = samples
        .iter()
        .copied()
        .map(f32::abs)
        .fold(0.0_f32, f32::max);
    if !peak.is_finite() || peak <= 0.0 {
        return None;
    }
    let inv = 1.0 / peak;
    Some(samples.iter().map(|&s| s * inv).collect())
}

/// Agregacao Modo 2 (validada na Etapa 0): media ponderada pela confianca maxima de cada janela.
pub fn aggregate_weighted_windows(window_probs: &[[f32; 24]]) -> Option<KeyPrediction> {
    if window_probs.is_empty() {
        return None;
    }
    let mut accum = [0.0_f64; 24];
    let mut weight_sum = 0.0_f64;
    for probs in window_probs {
        let w = probs.iter().copied().fold(0.0_f32, f32::max) as f64;
        if w <= 0.0 {
            continue;
        }
        weight_sum += w;
        for i in 0..24 {
            accum[i] += w * (probs[i] as f64);
        }
    }
    if weight_sum <= 0.0 {
        return None;
    }
    let mut avg = [0.0_f64; 24];
    let mut total = 0.0_f64;
    for i in 0..24 {
        avg[i] = accum[i] / weight_sum;
        total += avg[i];
    }
    if total <= 0.0 {
        return None;
    }
    for v in &mut avg {
        *v /= total;
    }

    let mut order: Vec<usize> = (0..24).collect();
    order.sort_by(|&a, &b| avg[b].total_cmp(&avg[a]));

    let best_idx = order[0];
    let key = from_skey_index(best_idx)?;
    let confidence = avg[best_idx] as f32;
    let second = avg[order[1]] as f32;
    let top3 = order[..3]
        .iter()
        .filter_map(|&idx| {
            from_skey_index(idx).map(|k| TopKeyScore {
                camelot: k.to_camelot().to_string(),
                confidence: avg[idx] as f32,
            })
        })
        .collect();

    Some(KeyPrediction {
        key,
        camelot: key.to_camelot().to_string(),
        confidence,
        margin: (confidence - second).max(0.0),
        top3,
        window_count: window_probs.len(),
    })
}

/// Descodifica WAV/AIFF/FLAC/MP3 via Symphonia e faz downmix para mono f32,
/// validando taxa de amostragem, teto seguro de memoria e cancelamento cooperativo.
pub fn decode_to_mono_f32(path: &Path, cancel: &AtomicBool) -> Result<(Vec<f32>, u32), AnalysisError> {
    if cancel.load(Ordering::Relaxed) {
        return Err(AnalysisError::Cancelled);
    }
    let file = File::open(path)?;
    let mss = MediaSourceStream::new(Box::new(file), Default::default());

    let mut hint = Hint::new();
    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }

    let probed = symphonia::default::get_probe()
        .format(&hint, mss, &FormatOptions::default(), &MetadataOptions::default())
        .map_err(|e| AnalysisError::Decode(e.to_string()))?;

    let mut format = probed.format;
    let track = format
        .default_track()
        .ok_or_else(|| AnalysisError::Decode("nenhuma pista de audio encontrada".into()))?;
    let track_id = track.id;
    let sample_rate = track
        .codec_params
        .sample_rate
        .ok_or_else(|| AnalysisError::Decode("sample rate desconhecido".into()))?;
    if !(MIN_SAMPLE_RATE..=MAX_SAMPLE_RATE).contains(&sample_rate) {
        return Err(AnalysisError::Resample(format!(
            "sample rate fora do intervalo suportado ({MIN_SAMPLE_RATE}..={MAX_SAMPLE_RATE} Hz): {sample_rate} Hz"
        )));
    }

    let max_decoded_samples = (((MAX_RESAMPLED_SAMPLES as f64)
        * (sample_rate as f64 / TARGET_SR as f64))
        .ceil() as usize)
        .min(MAX_DECODED_SAMPLES_ABS);

    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|e| AnalysisError::Decode(e.to_string()))?;

    let mut mono = Vec::new();
    let mut sample_buf: Option<SampleBuffer<f32>> = None;

    loop {
        if cancel.load(Ordering::Relaxed) {
            return Err(AnalysisError::Cancelled);
        }
        let packet = match format.next_packet() {
            Ok(p) => p,
            Err(SymphoniaError::IoError(ref e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => break,
            Err(SymphoniaError::ResetRequired) => {
                decoder.reset();
                continue;
            }
            Err(e) => return Err(AnalysisError::Decode(e.to_string())),
        };
        if packet.track_id() != track_id {
            continue;
        }
        let decoded = match decoder.decode(&packet) {
            Ok(d) => d,
            Err(SymphoniaError::DecodeError(_)) => continue, // salta frame corrompido isolado
            Err(e) => return Err(AnalysisError::Decode(e.to_string())),
        };

        let spec = *decoded.spec();
        let channels = spec.channels.count();
        let frames = decoded.frames();
        if channels == 0 || frames == 0 {
            continue;
        }
        let Some(needed) = frames.checked_mul(channels) else {
            continue;
        };
        let next_len = mono.len().checked_add(frames).ok_or_else(|| {
            AnalysisError::Decode("audio descodificado excede limite seguro de memoria".into())
        })?;
        if next_len > max_decoded_samples {
            return Err(AnalysisError::Decode(format!(
                "audio descodificado excede o limite maximo seguro ({max_decoded_samples} amostras)"
            )));
        }
        let buf = sample_buf.get_or_insert_with(|| SampleBuffer::<f32>::new(decoded.capacity() as u64, spec));
        if buf.capacity() < needed {
            *buf = SampleBuffer::<f32>::new(decoded.capacity() as u64, spec);
        }
        buf.copy_interleaved_ref(decoded);
        let interleaved = buf.samples();
        if interleaved.len() < needed {
            continue;
        }
        mono.try_reserve(frames).map_err(|e| {
            AnalysisError::Decode(format!("falha ao alocar buffer de descodificacao: {e}"))
        })?;
        if channels == 1 {
            mono.extend_from_slice(&interleaved[..frames]);
        } else {
            let inv_ch = 1.0 / (channels as f32);
            for frame in interleaved[..needed].chunks_exact(channels) {
                let sum: f32 = frame.iter().copied().sum();
                mono.push(sum * inv_ch);
            }
        }
    }

    if mono.is_empty() {
        return Err(AnalysisError::SilentAudio);
    }
    Ok((mono, sample_rate))
}

/// Reamostra mono f32 de `src_sr` para `TARGET_SR` (22.05 kHz) usando `rubato`.
pub fn resample_to_target(mono: &[f32], src_sr: u32) -> Result<Vec<f32>, AnalysisError> {
    if !(MIN_SAMPLE_RATE..=MAX_SAMPLE_RATE).contains(&src_sr) {
        return Err(AnalysisError::Resample(format!(
            "sample rate fora do intervalo suportado ({MIN_SAMPLE_RATE}..={MAX_SAMPLE_RATE} Hz): {src_sr} Hz"
        )));
    }
    if mono.is_empty() {
        return Err(AnalysisError::SilentAudio);
    }
    if src_sr as usize == TARGET_SR {
        if mono.len() > MAX_RESAMPLED_SAMPLES {
            return Err(AnalysisError::Resample(format!(
                "audio excede o limite maximo seguro ({MAX_RESAMPLED_SAMPLES} amostras)"
            )));
        }
        return Ok(mono.to_vec());
    }
    let chunk_size = 4096usize;
    let params = SincInterpolationParameters {
        sinc_len: 128,
        f_cutoff: 0.95,
        interpolation: SincInterpolationType::Linear,
        oversampling_factor: 128,
        window: WindowFunction::BlackmanHarris2,
    };
    let ratio = TARGET_SR as f64 / src_sr as f64;
    let expected_f64 = (mono.len() as f64) * ratio;
    if !expected_f64.is_finite() || expected_f64 > (MAX_RESAMPLED_SAMPLES as f64) {
        return Err(AnalysisError::Resample(format!(
            "saida reamostrada excede limite seguro ({MAX_RESAMPLED_SAMPLES} amostras)"
        )));
    }

    let mut resampler = SincFixedIn::<f32>::new(ratio, 1.0, params, chunk_size, 1)
        .map_err(|e| AnalysisError::Resample(e.to_string()))?;

    let expected = (expected_f64.ceil() as usize).saturating_add(chunk_size);
    let max_out_len = MAX_RESAMPLED_SAMPLES.saturating_add(chunk_size);
    let mut out = Vec::new();
    out.try_reserve(expected.min(max_out_len))
        .map_err(|e| AnalysisError::Resample(format!("falha ao alocar buffer de reamostragem: {e}")))?;
    let mut pos = 0usize;

    while pos + chunk_size <= mono.len() {
        let wave = resampler
            .process(&[&mono[pos..pos + chunk_size]], None)
            .map_err(|e| AnalysisError::Resample(e.to_string()))?;
        if out.len().saturating_add(wave[0].len()) > max_out_len {
            return Err(AnalysisError::Resample(format!(
                "saida reamostrada excede limite seguro ({MAX_RESAMPLED_SAMPLES} amostras)"
            )));
        }
        out.extend_from_slice(&wave[0]);
        pos += chunk_size;
    }
    if pos < mono.len() {
        let wave = resampler
            .process_partial(Some(&[&mono[pos..]]), None)
            .map_err(|e| AnalysisError::Resample(e.to_string()))?;
        if out.len().saturating_add(wave[0].len()) > max_out_len {
            return Err(AnalysisError::Resample(format!(
                "saida reamostrada excede limite seguro ({MAX_RESAMPLED_SAMPLES} amostras)"
            )));
        }
        out.extend_from_slice(&wave[0]);
    }
    Ok(out)
}

fn get_ort_env() -> Result<Environment, AnalysisError> {
    let res = ORT_ENV.get_or_init(|| {
        ort::init()
            .with_name("truekeybox")
            .build()
            .map_err(|e| e.to_string())
    });
    match res {
        Ok(env) => Ok(env.clone()),
        Err(e) => Err(AnalysisError::Onnx(e.clone())),
    }
}

pub struct SkeyEngine {
    env: Environment,
    model_bytes: Arc<Vec<u8>>,
    model_sha256: String,
    worker_threads: usize,
}

impl SkeyEngine {
    /// Carrega `skey.onnx` validando o SHA-256 dos bytes lidos contra `EXPECTED_SKEY_MODEL_SHA256`
    /// antes de entregar o modelo ao ONNX Runtime.
    pub fn from_model_path(model_path: &Path) -> Result<Self, AnalysisError> {
        Self::from_model_path_verified(model_path, EXPECTED_SKEY_MODEL_SHA256)
    }

    /// Carrega um modelo ONNX do disco validando o SHA-256 dos bytes lidos contra `expected_sha256`
    /// antes de inicializar o ONNX Runtime.
    pub fn from_model_path_verified(
        model_path: &Path,
        expected_sha256: &str,
    ) -> Result<Self, AnalysisError> {
        let bytes = std::fs::read(model_path)?;
        Self::from_model_bytes_verified(bytes, expected_sha256)
    }

    /// Valida o SHA-256 dos bytes do modelo em memoria antes de inicializar o ONNX Runtime.
    pub fn from_model_bytes_verified(
        bytes: Vec<u8>,
        expected_sha256: &str,
    ) -> Result<Self, AnalysisError> {
        let digest = Sha256::digest(&bytes);
        let mut sha = String::with_capacity(64);
        for b in digest {
            use std::fmt::Write;
            let _ = write!(&mut sha, "{b:02x}");
        }
        if !sha.eq_ignore_ascii_case(expected_sha256) {
            return Err(AnalysisError::ModelHashMismatch {
                expected: expected_sha256.to_ascii_lowercase(),
                actual: sha,
            });
        }
        let env = get_ort_env()?;
        // Nucleos disponiveis menos 1 (UI responsiva), com minimo 1
        let workers = std::thread::available_parallelism()
            .map(|n| n.get().saturating_sub(1).max(1))
            .unwrap_or(2);
        Ok(Self {
            env,
            model_bytes: Arc::new(bytes),
            model_sha256: sha,
            worker_threads: workers,
        })
    }

    pub fn model_sha256(&self) -> &str {
        &self.model_sha256
    }

    pub fn worker_threads(&self) -> usize {
        self.worker_threads
    }

    fn build_session(&self) -> Result<Session, AnalysisError> {
        Session::builder(&self.env)
            .map_err(|e| AnalysisError::Onnx(e.to_string()))?
            .with_intra_threads(1)
            .map_err(|e| AnalysisError::Onnx(e.to_string()))?
            .commit_from_memory(&self.model_bytes)
            .map_err(|e| AnalysisError::Onnx(e.to_string()))
    }

    fn run_window(session: &mut Session, norm_samples: &[f32]) -> Result<[f32; 24], AnalysisError> {
        let input = TensorRef::from_array_view(([1usize, norm_samples.len()], norm_samples))
            .map_err(|e| AnalysisError::Onnx(e.to_string()))?;
        let outputs = session
            .run(ort::inputs!["audio" => input])
            .map_err(|e| AnalysisError::Onnx(e.to_string()))?;
        let probs_output = outputs
            .get("probs")
            .ok_or_else(|| AnalysisError::Onnx("saida 'probs' ausente no modelo ONNX".into()))?;
        let (_, probs_slice) = probs_output
            .try_extract_tensor::<f32>()
            .map_err(|e| AnalysisError::Onnx(e.to_string()))?;
        if probs_slice.len() != 24 {
            return Err(AnalysisError::Onnx(format!(
                "saida esperada de 24 classes, obtida {}",
                probs_slice.len()
            )));
        }
        let mut raw = [0.0_f32; 24];
        raw.copy_from_slice(probs_slice);
        Ok(recover_first_softmax(&raw))
    }

    fn analyze_pcm_22k(
        session: &mut Session,
        pcm_22k: &[f32],
        cancel: &AtomicBool,
    ) -> Result<TrackAnalysis, AnalysisError> {
        let duration_s = (pcm_22k.len() as f32) / (TARGET_SR as f32);
        let ranges = window_ranges(pcm_22k.len());
        if ranges.is_empty() {
            return Err(AnalysisError::SilentAudio);
        }

        let mut win_probs = Vec::with_capacity(ranges.len());
        for (start, end) in ranges {
            if cancel.load(Ordering::Relaxed) {
                return Err(AnalysisError::Cancelled);
            }
            if let Some(norm) = peak_normalize(&pcm_22k[start..end]) {
                let p = Self::run_window(session, &norm)?;
                win_probs.push(p);
            }
        }
        let prediction = aggregate_weighted_windows(&win_probs).ok_or(AnalysisError::SilentAudio)?;
        Ok(TrackAnalysis {
            prediction,
            duration_s,
        })
    }

    pub fn analyze_file(&self, path: &Path, cancel: &AtomicBool) -> Result<TrackAnalysis, AnalysisError> {
        if cancel.load(Ordering::Relaxed) {
            return Err(AnalysisError::Cancelled);
        }
        let mut session = self.build_session()?;
        let (mono, sr) = decode_to_mono_f32(path, cancel)?;
        if cancel.load(Ordering::Relaxed) {
            return Err(AnalysisError::Cancelled);
        }
        let pcm_22k = resample_to_target(&mono, sr)?;
        Self::analyze_pcm_22k(&mut session, &pcm_22k, cancel)
    }

    /// Analise em lote paralela com rayon (1 Session por thread de worker, sem oversubscription).
    pub fn analyze_batch<F>(&self, items: &[BatchInput], cancel: &AtomicBool, on_progress: F)
    where
        F: Fn(BatchProgress) + Sync,
    {
        if items.is_empty() {
            return;
        }
        let pool = match rayon::ThreadPoolBuilder::new()
            .num_threads(self.worker_threads)
            .build()
        {
            Ok(p) => p,
            Err(e) => {
                for (i, item) in items.iter().enumerate() {
                    on_progress(BatchProgress {
                        completed: i + 1,
                        total: items.len(),
                        content_id: item.content_id.clone(),
                        result: Err(format!("erro pool rayon: {e}")),
                    });
                }
                return;
            }
        };

        let total = items.len();
        let done = AtomicUsize::new(0);

        pool.install(|| {
            items.par_iter().for_each_init(
                || self.build_session(),
                |sess_res, item| {
                    if cancel.load(Ordering::Relaxed) {
                        return;
                    }
                    let result = match sess_res {
                        Ok(session) => decode_to_mono_f32(&item.path, cancel)
                            .and_then(|(mono, sr)| {
                                if cancel.load(Ordering::Relaxed) {
                                    return Err(AnalysisError::Cancelled);
                                }
                                resample_to_target(&mono, sr)
                            })
                            .and_then(|pcm| Self::analyze_pcm_22k(session, &pcm, cancel))
                            .map_err(|e| e.to_string()),
                        Err(e) => Err(e.to_string()),
                    };
                    if cancel.load(Ordering::Relaxed) && matches!(&result, Err(msg) if msg.contains("cancelada")) {
                        return;
                    }
                    let completed = done.fetch_add(1, Ordering::SeqCst) + 1;
                    on_progress(BatchProgress {
                        completed,
                        total,
                        content_id: item.content_id.clone(),
                        result,
                    });
                },
            );
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use key_core::Mode;

    #[test]
    fn window_ranges_discards_edges_and_uses_30s_step_15s() {
        // Faixa de 300s -> [30s..270s] = 240s -> janelas em 30, 45, 60, ..., 240 -> 15 janelas
        let ranges = window_ranges(300 * TARGET_SR);
        assert_eq!(ranges.len(), 15);
        assert_eq!(ranges[0], (30 * TARGET_SR, 60 * TARGET_SR));
        assert_eq!(ranges[1], (45 * TARGET_SR, 75 * TARGET_SR));
        assert_eq!(*ranges.last().unwrap(), (240 * TARGET_SR, 270 * TARGET_SR));

        // Faixa curta (20s) -> 1 janela valida
        assert_eq!(window_ranges(20 * TARGET_SR).len(), 1);
        // Muito curta (<5s) -> vazia
        assert!(window_ranges(2 * TARGET_SR).is_empty());
    }

    #[test]
    fn weighted_aggregation_favors_confident_window_over_percussive_noise() {
        // 3 janelas ruidosas (quase uniformes, pico ~0.06 em 1A) + 1 janela tonal forte (0.85 em 8A = idx 22)
        let mut noise = [0.04_f32; 24];
        noise[21] = 0.08;
        let mut tonal = [0.0065_f32; 24];
        tonal[22] = 0.85; // A minor = 8A

        let pred = aggregate_weighted_windows(&[noise, noise, noise, tonal]).unwrap();
        assert_eq!(pred.camelot, "8A");
        assert_eq!(pred.key, CanonicalKey::new(9, Mode::Minor).unwrap());
        assert_eq!(pred.window_count, 4);
        assert_eq!(pred.top3.len(), 3);
        assert!(pred.confidence > 0.60);
    }

    #[test]
    fn peak_normalize_rejects_silence() {
        assert!(peak_normalize(&[0.0; 100]).is_none());
        let norm = peak_normalize(&[0.0, -0.5, 0.25]).unwrap();
        assert!((norm[1] - (-1.0)).abs() < 1e-6);
        assert!((norm[2] - 0.5).abs() < 1e-6);
    }

    #[test]
    fn decode_returns_structured_error_on_corrupt_file_without_panic() {
        let p = std::env::temp_dir().join(format!("truekeybox-corrupt-{}.wav", std::process::id()));
        std::fs::write(&p, b"not a valid audio file at all").unwrap();
        let cancel = AtomicBool::new(false);
        let res = decode_to_mono_f32(&p, &cancel);
        let _ = std::fs::remove_file(&p);
        assert!(matches!(res, Err(AnalysisError::Decode(_))));
    }

    #[test]
    fn skey_onnx_detects_synthetic_c_major_and_a_minor_chords() {
        let model_path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../models/skey.onnx");
        assert!(model_path.is_file(), "models/skey.onnx em falta");
        let engine = SkeyEngine::from_model_path(&model_path).unwrap();
        let mut session = engine.build_session().unwrap();
        let cancel = AtomicBool::new(false);

        let chord = |freqs: &[f32]| -> Vec<f32> {
            let n = TARGET_SR * 10;
            (0..n)
                .map(|i| {
                    let t = i as f32 / TARGET_SR as f32;
                    freqs.iter().map(|&f| (2.0 * std::f32::consts::PI * f * t).sin()).sum::<f32>()
                })
                .collect()
        };

        let cmaj = chord(&[130.81, 164.81, 196.00, 261.63, 329.63, 392.00]);
        let res_c = SkeyEngine::analyze_pcm_22k(&mut session, &cmaj, &cancel).unwrap();
        assert_eq!(res_c.prediction.camelot, "8B", "C Major esperado 8B");

        let amin = chord(&[110.00, 164.81, 220.00, 261.63, 329.63, 440.00]);
        let res_a = SkeyEngine::analyze_pcm_22k(&mut session, &amin, &cancel).unwrap();
        assert_eq!(res_a.prediction.camelot, "8A", "A minor esperado 8A");
    }

    #[test]
    fn cooperative_cancellation_stops_analysis() {
        let model_path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../models/skey.onnx");
        let engine = SkeyEngine::from_model_path(&model_path).unwrap();
        let cancel = AtomicBool::new(true);
        let res = engine.analyze_file(Path::new("nao_existe.wav"), &cancel);
        assert!(matches!(res, Err(AnalysisError::Cancelled)));
    }

    #[test]
    fn resample_rejects_invalid_sample_rates_without_oom() {
        let samples = vec![0.1_f32; 1024];
        for bad_sr in [0u32, 1, 7_999, 384_001, u32::MAX] {
            let res = resample_to_target(&samples, bad_sr);
            assert!(
                matches!(res, Err(AnalysisError::Resample(_))),
                "esperava AnalysisError::Resample para src_sr={bad_sr}, obtive {res:?}"
            );
        }
    }

    #[test]
    fn model_hash_verification_rejects_tampered_bytes() {
        let err = SkeyEngine::from_model_bytes_verified(
            b"tampered-skey-onnx-bytes".to_vec(),
            EXPECTED_SKEY_MODEL_SHA256,
        )
        .err()
        .expect("bytes adulterados devem ser rejeitados");
        assert!(matches!(err, AnalysisError::ModelHashMismatch { .. }));

        let tmp = std::env::temp_dir().join(format!(
            "truekeybox-tampered-model-{}.onnx",
            std::process::id()
        ));
        std::fs::write(&tmp, b"tampered-file-bytes").unwrap();
        let file_err = SkeyEngine::from_model_path(&tmp)
            .err()
            .expect("ficheiro skey.onnx adulterado deve ser rejeitado");
        let _ = std::fs::remove_file(&tmp);
        assert!(matches!(file_err, AnalysisError::ModelHashMismatch { .. }));
    }

    /// Teste de paridade obrigatorio contra os valores Python do Modo 2 (`07b_test_windows.py`).
    /// Le caminhos locais a partir de `etapa0/data/benchmark_detalhado.csv` (ignorado pelo Git)
    /// para nao expor caminhos nem titulos pessoais no repositorio.
    /// Correr com: `cargo test -p analysis parity_against_python_mode2_on_real_tracks -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn parity_against_python_mode2_on_real_tracks() {
        let model_path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../models/skey.onnx");
        let csv_path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../etapa0/data/benchmark_detalhado.csv");
        let text = std::fs::read_to_string(&csv_path).expect("benchmark_detalhado.csv em falta");

        // Referencias Python Modo 2 (07b_test_windows.py): (content_id, key_camelot, conf_python)
        // Cobrem .wav e .mp3 em acid e schranz (sem titulos/caminhos no codigo).
        let refs: [(&str, &str, f32); 5] = [
            ("180679081", "9A", 0.6557),
            ("117119753", "9A", 0.6873),
            ("74317510", "4A", 0.7200),
            ("114722610", "8A", 0.7245),
            ("186699298", "7A", 0.6265),
        ];

        let mut path_by_id = std::collections::HashMap::new();
        for line in text.lines().skip(1) {
            let cols: Vec<&str> = line.split(',').collect();
            if cols.len() >= 5 {
                path_by_id.insert(cols[0].to_string(), PathBuf::from(cols[4]));
            }
        }

        let batch: Vec<BatchInput> = refs
            .iter()
            .map(|(cid, _, _)| {
                let p = path_by_id.get(*cid).expect("content_id nao encontrado no CSV").clone();
                assert!(p.is_file(), "audio nao encontrado no disco para id={cid}");
                BatchInput {
                    content_id: (*cid).to_string(),
                    path: p,
                }
            })
            .collect();

        let engine = SkeyEngine::from_model_path(&model_path).unwrap();
        let cancel = AtomicBool::new(false);
        let results = std::sync::Mutex::new(std::collections::HashMap::new());
        engine.analyze_batch(&batch, &cancel, |ev| {
            let ta = ev.result.expect("analise batch deve passar sem erro");
            results.lock().unwrap().insert(ev.content_id, ta);
        });

        let map = results.into_inner().unwrap();
        assert_eq!(map.len(), refs.len());
        for (cid, py_key, py_conf) in refs {
            let ta = &map[cid];
            let diff = (ta.prediction.confidence - py_conf).abs();
            println!(
                "[PARITY] id={cid}: Rust={} (conf={:.4}, wins={}, dur={:.1}s) | Python={py_key} (conf={py_conf:.4}) | |diff|={diff:.4}",
                ta.prediction.camelot, ta.prediction.confidence, ta.prediction.window_count, ta.duration_s
            );
            assert_eq!(ta.prediction.camelot, py_key, "key divergiu em id={cid}");
            assert!(diff < 0.03, "confianca divergiu em id={cid}: diff={diff}");
        }
    }
}

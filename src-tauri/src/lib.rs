use analysis::{BatchInput, SkeyEngine, PIPELINE_VERSION};
use app_store::{compute_file_fingerprint, deduplicate_ids, sha256_file_hex, AppStore, CachedAnalysis, TopKeyCandidate};
use key_core::CanonicalKey;
use rb_library::{LibrarySnapshot, RekordboxLibrary};
use serde::Serialize;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Default)]
struct AppState {
    library: Mutex<Option<LibrarySnapshot>>,
    cancel_flag: Arc<AtomicBool>,
    running: AtomicBool,
}

#[derive(Debug, Clone, Serialize)]
struct ProgressEvent {
    completed: usize,
    total: usize,
    from_cache: usize,
    content_id: String,
}

#[derive(Debug, Clone, Serialize)]
struct TrackAnalysisEvent {
    content_id: String,
    from_cache: bool,
    key: Option<CanonicalKey>,
    camelot: Option<String>,
    confidence: Option<f32>,
    margin: Option<f32>,
    top3: Vec<TopKeyCandidate>,
    duration_s: Option<f32>,
    error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
struct BatchSummary {
    total: usize,
    from_cache: usize,
    analyzed: usize,
    errors: usize,
    cancelled: bool,
}

fn utc_now_string() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    format!("{secs}")
}

fn resolve_model_path(app: &AppHandle, override_path: Option<String>) -> Result<PathBuf, String> {
    if let Some(p) = override_path {
        let pb = PathBuf::from(p);
        if pb.is_file() {
            return Ok(pb);
        }
    }
    if let Ok(res_dir) = app.path().resource_dir() {
        let candidate = res_dir.join("skey.onnx");
        if candidate.is_file() {
            return Ok(candidate);
        }
    }
    // Fallback em desenvolvimento (raiz do workspace)
    let dev_candidate = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../models/skey.onnx");
    if dev_candidate.is_file() {
        return Ok(dev_candidate);
    }
    Err("modelo skey.onnx nao encontrado".into())
}

fn app_store_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("nao foi possivel resolver app_data_dir: {e}"))?;
    Ok(dir.join("app.db"))
}

#[tauri::command]
fn load_library(state: State<'_, AppState>) -> Result<LibrarySnapshot, String> {
    let snapshot = RekordboxLibrary::load_default().map_err(|e| e.to_string())?;
    *state.library.lock().map_err(|_| "lock poisoned")? = Some(snapshot.clone());
    Ok(snapshot)
}

#[tauri::command]
fn get_cached_analyses(
    app: AppHandle,
    state: State<'_, AppState>,
    model_path: Option<String>,
) -> Result<Vec<TrackAnalysisEvent>, String> {
    let model = resolve_model_path(&app, model_path)?;
    let model_id = sha256_file_hex(&model).map_err(|e| e.to_string())?;
    let store_path = app_store_path(&app)?;
    if !store_path.is_file() {
        return Ok(Vec::new());
    }
    let store = AppStore::open(&store_path).map_err(|e| e.to_string())?;
    let ids: Vec<String> = {
        let guard = state.library.lock().map_err(|_| "lock poisoned")?;
        guard
            .as_ref()
            .map(|lib| lib.tracks.iter().map(|t| t.id.clone()).collect())
            .unwrap_or_default()
    };
    let mut hits = Vec::new();
    for cid in ids {
        if let Ok(Some(hit)) = store.get_by_content_id(&cid, &model_id, PIPELINE_VERSION) {
            hits.push(TrackAnalysisEvent {
                content_id: cid,
                from_cache: true,
                key: Some(hit.key),
                camelot: Some(hit.camelot),
                confidence: Some(hit.confidence),
                margin: Some(hit.margin),
                top3: hit.top3,
                duration_s: Some(hit.duration_s),
                error: None,
            });
        }
    }
    Ok(hits)
}

#[tauri::command]
fn cancel_analysis(state: State<'_, AppState>) -> bool {
    state.cancel_flag.store(true, Ordering::SeqCst);
    state.running.load(Ordering::SeqCst)
}

struct RunningGuard<'a>(&'a AtomicBool);

impl Drop for RunningGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

#[tauri::command]
async fn start_analysis(
    app: AppHandle,
    state: State<'_, AppState>,
    track_ids: Vec<String>,
    model_path: Option<String>,
) -> Result<BatchSummary, String> {
    if state
        .running
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("ja existe uma analise em curso".into());
    }
    let _guard = RunningGuard(&state.running);
    state.cancel_flag.store(false, Ordering::SeqCst);

    let tracks_by_id: HashMap<String, String> = {
        let guard = state.library.lock().map_err(|_| "lock poisoned")?;
        let lib = guard
            .as_ref()
            .ok_or_else(|| "biblioteca nao carregada (chama load_library primeiro)".to_string())?;
        lib.tracks
            .iter()
            .map(|t| (t.id.clone(), t.folder_path.clone()))
            .collect()
    };

    let deduped = deduplicate_ids(track_ids);
    let model = resolve_model_path(&app, model_path)?;
    let store_path = app_store_path(&app)?;
    let cancel = Arc::clone(&state.cancel_flag);
    let app_for_task = app.clone();

    tauri::async_runtime::spawn_blocking(move || -> Result<BatchSummary, String> {
        let engine = SkeyEngine::from_model_path(&model).map_err(|e| e.to_string())?;
        let model_id = engine.model_sha256().to_string();
        let store = Mutex::new(AppStore::open(&store_path).map_err(|e| e.to_string())?);

        let total = deduped.len();
        let mut from_cache = 0usize;
        let mut errors = 0usize;
        let mut to_analyze: Vec<(BatchInput, String)> = Vec::new();
        let mut seen_fp: HashMap<String, Vec<String>> = HashMap::new();

        // 1) Consulta a cache por content_id e por fingerprint de ficheiro
        for cid in deduped {
            if cancel.load(Ordering::Relaxed) {
                break;
            }
            let Some(path_str) = tracks_by_id.get(&cid) else {
                errors += 1;
                let _ = app_for_task.emit(
                    "analise:faixa",
                    TrackAnalysisEvent {
                        content_id: cid.clone(),
                        from_cache: false,
                        key: None,
                        camelot: None,
                        confidence: None,
                        margin: None,
                        top3: vec![],
                        duration_s: None,
                        error: Some("faixa nao encontrada na biblioteca local".into()),
                    },
                );
                continue;
            };
            let path = PathBuf::from(path_str);
            let fp = match compute_file_fingerprint(&path) {
                Ok(f) => f,
                Err(e) => {
                    errors += 1;
                    let _ = app_for_task.emit(
                        "analise:faixa",
                        TrackAnalysisEvent {
                            content_id: cid.clone(),
                            from_cache: false,
                            key: None,
                            camelot: None,
                            confidence: None,
                            margin: None,
                            top3: vec![],
                            duration_s: None,
                            error: Some(e.to_string()),
                        },
                    );
                    continue;
                }
            };

            let cached = {
                let s = store.lock().map_err(|_| "store lock poisoned")?;
                s.get_by_fingerprint(&fp, &model_id, PIPELINE_VERSION)
                    .map_err(|e| e.to_string())?
            };
            if let Some(hit) = cached {
                if let Ok(s) = store.lock() {
                    let _ = s.link_content(&cid, &fp, &utc_now_string());
                }
                from_cache += 1;
                let _ = app_for_task.emit(
                    "analise:faixa",
                    TrackAnalysisEvent {
                        content_id: cid.clone(),
                        from_cache: true,
                        key: Some(hit.key),
                        camelot: Some(hit.camelot),
                        confidence: Some(hit.confidence),
                        margin: Some(hit.margin),
                        top3: hit.top3,
                        duration_s: Some(hit.duration_s),
                        error: None,
                    },
                );
                let _ = app_for_task.emit(
                    "analise:progresso",
                    ProgressEvent {
                        completed: from_cache + errors,
                        total,
                        from_cache,
                        content_id: cid,
                    },
                );
            } else {
                // Evita analisar duas vezes ficheiros duplicados no mesmo lote
                let entry = seen_fp.entry(fp.clone()).or_default();
                if entry.is_empty() {
                    to_analyze.push((BatchInput { content_id: cid.clone(), path }, fp));
                }
                entry.push(cid);
            }
        }

        // 2) Analise paralela com rayon para faixas fora da cache
        let fp_by_primary: HashMap<String, String> = to_analyze
            .iter()
            .map(|(b, fp)| (b.content_id.clone(), fp.clone()))
            .collect();
        let batch_inputs: Vec<BatchInput> = to_analyze.into_iter().map(|(b, _)| b).collect();
        let analyzed_count = Mutex::new(0usize);
        let error_count = Mutex::new(errors);
        let done_offset = from_cache + errors;

        engine.analyze_batch(&batch_inputs, &cancel, |prog| {
            let fp = fp_by_primary.get(&prog.content_id).cloned().unwrap_or_default();
            let linked_ids = seen_fp.get(&fp).cloned().unwrap_or_else(|| vec![prog.content_id.clone()]);

            match prog.result {
                Ok(ta) => {
                    let top3: Vec<TopKeyCandidate> = ta
                        .prediction
                        .top3
                        .iter()
                        .map(|t| TopKeyCandidate {
                            camelot: t.camelot.clone(),
                            confidence: t.confidence,
                        })
                        .collect();
                    let rec = CachedAnalysis {
                        fingerprint: fp.clone(),
                        model_id: model_id.clone(),
                        pipeline_version: PIPELINE_VERSION.to_string(),
                        key: ta.prediction.key,
                        camelot: ta.prediction.camelot.clone(),
                        confidence: ta.prediction.confidence,
                        margin: ta.prediction.margin,
                        top3: top3.clone(),
                        duration_s: ta.duration_s,
                        analyzed_at_utc: utc_now_string(),
                    };
                    if let Ok(s) = store.lock() {
                        let _ = s.put_analysis(&rec);
                        for cid in &linked_ids {
                            let _ = s.link_content(cid, &fp, &rec.analyzed_at_utc);
                        }
                    }
                    if let Ok(mut n) = analyzed_count.lock() {
                        *n += linked_ids.len();
                    }
                    for cid in linked_ids {
                        let _ = app_for_task.emit(
                            "analise:faixa",
                            TrackAnalysisEvent {
                                content_id: cid,
                                from_cache: false,
                                key: Some(rec.key),
                                camelot: Some(rec.camelot.clone()),
                                confidence: Some(rec.confidence),
                                margin: Some(rec.margin),
                                top3: top3.clone(),
                                duration_s: Some(rec.duration_s),
                                error: None,
                            },
                        );
                    }
                }
                Err(msg) => {
                    if let Ok(mut e) = error_count.lock() {
                        *e += linked_ids.len();
                    }
                    for cid in linked_ids {
                        let _ = app_for_task.emit(
                            "analise:faixa",
                            TrackAnalysisEvent {
                                content_id: cid,
                                from_cache: false,
                                key: None,
                                camelot: None,
                                confidence: None,
                                margin: None,
                                top3: vec![],
                                duration_s: None,
                                error: Some(msg.clone()),
                            },
                        );
                    }
                }
            }
            let _ = app_for_task.emit(
                "analise:progresso",
                ProgressEvent {
                    completed: (done_offset + prog.completed).min(total),
                    total,
                    from_cache,
                    content_id: prog.content_id,
                },
            );
        });

        let analyzed = *analyzed_count.lock().unwrap_or_else(|e| e.into_inner());
        let total_errors = *error_count.lock().unwrap_or_else(|e| e.into_inner());
        Ok(BatchSummary {
            total,
            from_cache,
            analyzed,
            errors: total_errors,
            cancelled: cancel.load(Ordering::Relaxed),
        })
    })
    .await
    .map_err(|e| format!("erro thread analise: {e}"))?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            load_library,
            get_cached_analyses,
            start_analysis,
            cancel_analysis
        ])
        .run(tauri::generate_context!())
        .expect("erro ao arrancar aplicacao Keybox");
}

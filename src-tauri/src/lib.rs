use analysis::{BatchInput, SkeyEngine, PIPELINE_VERSION};
use app_store::{
    compute_file_fingerprint, deduplicate_ids, sha256_file_hex, AppStore, BackupRecord,
    CachedAnalysis, TopKeyCandidate,
};
use key_core::CanonicalKey;
use rb_library::{
    apply_key_changes_safe, ApplyOutcome, KeyChangeRequest, LibraryError, LibrarySnapshot,
    RekordboxLibrary,
};
use safety::{
    check_rekordbox_status as safety_check_rb, has_nonempty_wal, read_backup_manifest,
    restore_backup as safety_restore_backup, sha256_file_hex as safety_sha256_file,
    strip_windows_verbatim_prefix, validate_backup_id, RekordboxStatus, RestoreReport,
};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Default)]
struct AppState {
    library: Mutex<Option<LibrarySnapshot>>,
    cancel_flag: Arc<AtomicBool>,
    running: Arc<AtomicBool>,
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

#[derive(Debug, Clone, Serialize)]
struct BackupChangeDetail {
    content_id: String,
    title: String,
    old_key_id: String,
    old_key: Option<CanonicalKey>,
    new_key_id: String,
    new_key: Option<CanonicalKey>,
    new_camelot: String,
}

#[derive(Debug, Clone, Serialize)]
struct BackupDetails {
    backup_id: String,
    created_at_utc: String,
    backup_sha256: String,
    post_write_sha256: Option<String>,
    changes: Vec<BackupChangeDetail>,
    has_subsequent_db_changes: bool,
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

fn backups_root_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("nao foi possivel resolver app_data_dir: {e}"))?;
    Ok(dir.join("backups"))
}

fn quarantine_root_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("nao foi possivel resolver app_data_dir: {e}"))?;
    Ok(dir.join("quarantine"))
}

const ALLOWED_GITHUB_URL_PREFIX: &str = "https://github.com/rodrigojcgoncalves/TrueKeyBox/";

fn validate_github_url(url: &str) -> Result<&str, String> {
    let trimmed = url.trim();
    if !trimmed.starts_with(ALLOWED_GITHUB_URL_PREFIX) {
        return Err("URL externa nao permitida".into());
    }
    if trimmed.len() > 512 {
        return Err("URL externa demasiado longa".into());
    }
    if trimmed.chars().any(|c| {
        c.is_control()
            || c.is_whitespace()
            || matches!(c, '"' | '\'' | '\\' | '<' | '>' | '`')
    }) {
        return Err("URL externa contem caracteres invalidos".into());
    }
    let path_part = trimmed.split(['?', '#']).next().unwrap_or(trimmed);
    if path_part.contains("..") {
        return Err("URL externa contem caminho invalido".into());
    }
    Ok(trimmed)
}

#[cfg(target_os = "windows")]
fn open_url_in_os(url: &str) -> Result<(), String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr::{null, null_mut};

    #[link(name = "shell32")]
    extern "system" {
        fn ShellExecuteW(
            hwnd: *mut core::ffi::c_void,
            lp_operation: *const u16,
            lp_file: *const u16,
            lp_parameters: *const u16,
            lp_directory: *const u16,
            n_show_cmd: i32,
        ) -> isize;
    }

    const SW_SHOWNORMAL: i32 = 1;
    let op_wide: Vec<u16> = OsStr::new("open").encode_wide().chain(Some(0)).collect();
    let url_wide: Vec<u16> = OsStr::new(url).encode_wide().chain(Some(0)).collect();

    let result = unsafe {
        ShellExecuteW(
            null_mut(),
            op_wide.as_ptr(),
            url_wide.as_ptr(),
            null(),
            null(),
            SW_SHOWNORMAL,
        )
    };
    if result <= 32 {
        return Err(format!("falha ao abrir URL no browser (codigo {result})"));
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn open_url_in_os(url: &str) -> Result<(), String> {
    std::process::Command::new("open")
        .arg(url)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("falha ao abrir URL no browser: {e}"))
}

#[cfg(all(unix, not(target_os = "macos")))]
fn open_url_in_os(url: &str) -> Result<(), String> {
    std::process::Command::new("xdg-open")
        .arg(url)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("falha ao abrir URL no browser: {e}"))
}

#[tauri::command]
fn open_github_url(url: String) -> Result<(), String> {
    let valid = validate_github_url(&url)?;
    open_url_in_os(valid)
}

#[tauri::command]
fn check_rekordbox_status() -> RekordboxStatus {
    safety_check_rb()
}

#[tauri::command]
fn list_backups(app: AppHandle) -> Result<Vec<BackupRecord>, String> {
    let store_path = app_store_path(&app)?;
    if !store_path.is_file() {
        return Ok(Vec::new());
    }
    let store = AppStore::open(&store_path).map_err(|e| e.to_string())?;
    store.list_backups(50).map_err(|e| e.to_string())
}

fn normalize_canonical_path_str(p: &Path) -> String {
    strip_windows_verbatim_prefix(&p.to_string_lossy())
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_ascii_lowercase()
}

fn ensure_backup_dir_in_root(backup_dir: &Path, backups_root: &Path) -> Result<PathBuf, String> {
    let canon_root = std::fs::canonicalize(backups_root)
        .map_err(|e| format!("nao foi possivel canonicalizar pasta de backups: {e}"))?;
    let canon_dir = std::fs::canonicalize(backup_dir)
        .map_err(|e| format!("nao foi possivel canonicalizar pasta do backup: {e}"))?;
    let norm_root = normalize_canonical_path_str(&canon_root);
    let norm_dir = normalize_canonical_path_str(&canon_dir);
    if !norm_dir.starts_with(&format!("{norm_root}/")) {
        return Err("caminho de backup fora da pasta gerida pela aplicacao".into());
    }
    Ok(canon_dir)
}

fn resolve_active_db_path(state: &AppState) -> Result<PathBuf, String> {
    let guard = state.library.lock().map_err(|_| "lock poisoned")?;
    if let Some(lib) = guard.as_ref() {
        Ok(PathBuf::from(&lib.db_path))
    } else {
        RekordboxLibrary::resolve_default_db_path().map_err(|e| e.to_string())
    }
}

fn log_and_emit_warning(app: &AppHandle, msg: &str) {
    eprintln!("[TrueKeyBox] aviso: {msg}");
    if let Err(emit_err) = app.emit("app:aviso", msg) {
        eprintln!("[TrueKeyBox] aviso: falha ao emitir evento app:aviso: {emit_err}");
    }
}

#[tauri::command]
async fn get_backup_details(
    app: AppHandle,
    state: State<'_, AppState>,
    backup_id: String,
) -> Result<BackupDetails, String> {
    validate_backup_id(&backup_id).map_err(|e| e.to_string())?;
    let store_path = app_store_path(&app)?;
    let backups_root = backups_root_path(&app)?;
    // Fallback de titulos para manifestos legados da Etapa 2 sem campo `title`
    let titles_by_id: HashMap<String, String> = {
        let guard = state.library.lock().map_err(|_| "lock poisoned")?;
        guard
            .as_ref()
            .map(|lib| lib.tracks.iter().map(|t| (t.id.clone(), t.title.clone())).collect())
            .unwrap_or_default()
    };

    tauri::async_runtime::spawn_blocking(move || -> Result<BackupDetails, String> {
        let store = AppStore::open(&store_path).map_err(|e| e.to_string())?;
        let record = store
            .get_backup(&backup_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("backup nao encontrado no historico: {backup_id}"))?;

        let safe_backup_id = validate_backup_id(&record.backup_id).map_err(|e| e.to_string())?;
        let candidate_dir = backups_root.join(safe_backup_id);
        let backup_dir = ensure_backup_dir_in_root(&candidate_dir, &backups_root)?;

        let manifest = read_backup_manifest(&backup_dir).map_err(|e| e.to_string())?;
        let has_newer = store
            .has_newer_backup(&record.backup_id, &record.created_at_utc)
            .map_err(|e| e.to_string())?;

        let post_write_sha = manifest
            .post_write_sha256
            .clone()
            .or_else(|| record.post_write_sha256.clone());

        let db_path = PathBuf::from(&manifest.source_db_path);
        let hash_differs = match post_write_sha.as_deref() {
            Some(expected) => match safety_sha256_file(&db_path) {
                Ok(current) => current != expected || has_nonempty_wal(&db_path),
                Err(_) => true,
            },
            None => true,
        };

        let changes = manifest
            .changes
            .into_iter()
            .map(|c| {
                let resolved_new = c.resolved_new_key();
                let title = if c.title.is_empty() {
                    titles_by_id.get(&c.content_id).cloned().unwrap_or_default()
                } else {
                    c.title
                };
                BackupChangeDetail {
                    content_id: c.content_id,
                    title,
                    old_key_id: c.old_key_id,
                    old_key: c.old_key,
                    new_key_id: c.new_key_id,
                    new_key: resolved_new,
                    new_camelot: c.new_camelot,
                }
            })
            .collect();

        Ok(BackupDetails {
            backup_id: manifest.backup_id,
            created_at_utc: manifest.created_at_utc,
            backup_sha256: record.backup_sha256,
            post_write_sha256: post_write_sha,
            changes,
            has_subsequent_db_changes: has_newer || hash_differs,
        })
    })
    .await
    .map_err(|e| format!("erro thread detalhes backup: {e}"))?
}

#[tauri::command]
async fn apply_key_changes(
    app: AppHandle,
    state: State<'_, AppState>,
    changes: Vec<KeyChangeRequest>,
) -> Result<ApplyOutcome, String> {
    if state
        .running
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("ja existe uma operacao de analise ou escrita em curso".into());
    }
    let running_guard = RunningGuard(Arc::clone(&state.running));

    let db_path = resolve_active_db_path(&state)?;
    let backups_root = backups_root_path(&app)?;
    let quarantine_root = quarantine_root_path(&app)?;
    let store_path = app_store_path(&app)?;
    let track_count = changes.len();
    let app_for_task = app.clone();

    tauri::async_runtime::spawn_blocking(move || -> Result<ApplyOutcome, String> {
        let _running_guard = running_guard;
        let store = AppStore::open(&store_path).map_err(|e| e.to_string())?;
        let db_path_str = db_path.display().to_string();

        match apply_key_changes_safe(&db_path, &changes, &backups_root, &quarantine_root) {
            Ok(outcome) => {
                if let Err(err) = store.record_backup(&BackupRecord {
                    backup_id: outcome.backup_id.clone(),
                    created_at_utc: outcome.created_at_utc.clone(),
                    source_db_path: db_path_str,
                    backup_dir: outcome.backup_dir.clone(),
                    backup_sha256: outcome.backup_sha256.clone(),
                    post_write_sha256: Some(outcome.post_write_sha256.clone()),
                    track_count: outcome.applied_count,
                    status: "applied".into(),
                    detail: None,
                }) {
                    log_and_emit_warning(
                        &app_for_task,
                        &format!(
                            "Alteracoes aplicadas na master.db (backup {}), mas falhou o registo no historico local (app.db): {err}",
                            outcome.backup_id
                        ),
                    );
                }
                Ok(outcome)
            }
            Err(LibraryError::WriteRolledBack {
                cause,
                backup_id,
                created_at_utc,
                backup_dir,
                backup_sha256,
                quarantine_dir,
            }) => {
                let msg = format!("{cause} (quarentena: {quarantine_dir})");
                let store_note = match store.record_backup(&BackupRecord {
                    backup_id: backup_id.clone(),
                    created_at_utc,
                    source_db_path: db_path_str,
                    backup_dir,
                    backup_sha256,
                    post_write_sha256: None,
                    track_count,
                    status: "rolled_back_auto".into(),
                    detail: Some(msg.clone()),
                }) {
                    Ok(()) => String::new(),
                    Err(err) => {
                        let warn = format!(
                            "Falha ao registar rollback automatico {backup_id} em app.db: {err}"
                        );
                        log_and_emit_warning(&app_for_task, &warn);
                        format!(" (aviso historico local: {err})")
                    }
                };
                Err(format!(
                    "Escrita falhou e o rollback automatico repos a master.db original: {msg}{store_note}"
                ))
            }
            Err(LibraryError::WriteAndRollbackFailed {
                cause,
                rollback_error,
                backup_id,
                created_at_utc,
                backup_dir,
                backup_sha256,
            }) => {
                let msg = format!("{cause} | rollback: {rollback_error}");
                let store_note = match store.record_backup(&BackupRecord {
                    backup_id: backup_id.clone(),
                    created_at_utc,
                    source_db_path: db_path_str,
                    backup_dir: backup_dir.clone(),
                    backup_sha256,
                    post_write_sha256: None,
                    track_count,
                    status: "failed".into(),
                    detail: Some(msg.clone()),
                }) {
                    Ok(()) => String::new(),
                    Err(err) => {
                        let warn = format!(
                            "Falha ao registar erro critico {backup_id} em app.db: {err}"
                        );
                        log_and_emit_warning(&app_for_task, &warn);
                        format!(" (aviso historico local: {err})")
                    }
                };
                Err(format!(
                    "ERRO CRITICO: escrita e rollback falharam ({msg}). Backup intacto em {backup_dir}{store_note}"
                ))
            }
            Err(other) => Err(other.to_string()),
        }
    })
    .await
    .map_err(|e| format!("erro thread escrita: {e}"))?
}

#[tauri::command]
async fn restore_backup(
    app: AppHandle,
    state: State<'_, AppState>,
    backup_id: String,
) -> Result<RestoreReport, String> {
    if state
        .running
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("ja existe uma operacao em curso".into());
    }
    let running_guard = RunningGuard(Arc::clone(&state.running));

    validate_backup_id(&backup_id).map_err(|e| e.to_string())?;
    let expected_db_path = resolve_active_db_path(&state)?;
    let store_path = app_store_path(&app)?;
    let backups_root = backups_root_path(&app)?;
    let quarantine_root = quarantine_root_path(&app)?;
    let app_for_task = app.clone();

    tauri::async_runtime::spawn_blocking(move || -> Result<RestoreReport, String> {
        let _running_guard = running_guard;
        let store = AppStore::open(&store_path).map_err(|e| e.to_string())?;
        let record = store
            .get_backup(&backup_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("backup nao encontrado no historico: {backup_id}"))?;

        let safe_backup_id = validate_backup_id(&record.backup_id).map_err(|e| e.to_string())?;
        let candidate_dir = backups_root.join(safe_backup_id);
        let backup_dir = ensure_backup_dir_in_root(&candidate_dir, &backups_root)?;

        let report = safety_restore_backup(
            &backup_dir,
            &expected_db_path,
            &quarantine_root,
            "manual_restore",
        )
        .map_err(|e| e.to_string())?;
        if let Err(err) = store.update_backup_status(
            safe_backup_id,
            "restored",
            None,
            Some(&report.quarantine_dir),
        ) {
            log_and_emit_warning(
                &app_for_task,
                &format!(
                    "Backup {safe_backup_id} restaurado na master.db (quarentena: {}), mas falhou a atualizacao do estado no historico local (app.db): {err}",
                    report.quarantine_dir
                ),
            );
        }
        Ok(report)
    })
    .await
    .map_err(|e| format!("erro thread restauro: {e}"))?
}

#[tauri::command]
async fn load_library(state: State<'_, AppState>) -> Result<LibrarySnapshot, String> {
    if state.running.load(Ordering::SeqCst) {
        return Err("ja existe uma operacao de analise, escrita ou restauro em curso".into());
    }
    let running = Arc::clone(&state.running);
    let snapshot = tauri::async_runtime::spawn_blocking(move || -> Result<LibrarySnapshot, String> {
        if running.load(Ordering::SeqCst) {
            return Err("ja existe uma operacao de analise, escrita ou restauro em curso".into());
        }
        RekordboxLibrary::load_default().map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("erro thread carregamento biblioteca: {e}"))??;

    if state.running.load(Ordering::SeqCst) {
        return Err("ja existe uma operacao de analise, escrita ou restauro em curso".into());
    }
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

struct RunningGuard(Arc<AtomicBool>);

impl Drop for RunningGuard {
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
    let running_guard = RunningGuard(Arc::clone(&state.running));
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
        let _running_guard = running_guard;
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
            cancel_analysis,
            check_rekordbox_status,
            apply_key_changes,
            list_backups,
            get_backup_details,
            restore_backup,
            open_github_url
        ])
        .run(tauri::generate_context!())
        .expect("erro ao arrancar aplicacao TrueKeyBox");
}

#[cfg(test)]
mod tests {
    use super::{ensure_backup_dir_in_root, validate_github_url};

    #[test]
    fn allows_repo_issue_and_release_urls() {
        let issue_url = "https://github.com/rodrigojcgoncalves/TrueKeyBox/issues/new?template=bug_report.yml&app_version=0.1.1&os=Windows";
        let release_url = "https://github.com/rodrigojcgoncalves/TrueKeyBox/releases/latest";
        assert_eq!(validate_github_url(issue_url).unwrap(), issue_url);
        assert_eq!(validate_github_url(release_url).unwrap(), release_url);
    }

    #[test]
    fn rejects_untrusted_or_malformed_urls() {
        assert!(validate_github_url("https://github.com/other/TrueKeyBox/issues").is_err());
        assert!(validate_github_url("http://github.com/rodrigojcgoncalves/TrueKeyBox/issues").is_err());
        assert!(validate_github_url("https://github.com/rodrigojcgoncalves/TrueKeyBox/../../other").is_err());
        assert!(validate_github_url("https://github.com/rodrigojcgoncalves/TrueKeyBox/issues new").is_err());
        assert!(validate_github_url("https://github.com/rodrigojcgoncalves/TrueKeyBox/issues\"foo").is_err());
        assert!(validate_github_url("https://github.com/rodrigojcgoncalves/TrueKeyBox/issues\nfoo").is_err());
    }

    #[test]
    fn confines_backup_dir_to_canonical_backups_root() {
        let base = std::env::temp_dir().join(format!(
            "truekeybox-confine-test-{}",
            std::process::id()
        ));
        let root = base.join("backups");
        let inside = root.join("20261228T000000Z_0001_001");
        let outside = base.join("other");
        std::fs::create_dir_all(&inside).unwrap();
        std::fs::create_dir_all(&outside).unwrap();

        assert!(ensure_backup_dir_in_root(&inside, &root).is_ok());
        assert!(ensure_backup_dir_in_root(&outside, &root).is_err());
        assert!(ensure_backup_dir_in_root(&root.join("..").join("other"), &root).is_err());
        assert!(ensure_backup_dir_in_root(&root.join("missing"), &root).is_err());

        let _ = std::fs::remove_dir_all(&base);
    }
}

mod audio_preview;

use analysis::{BatchInput, SkeyEngine, EXPECTED_SKEY_MODEL_SHA256, PIPELINE_VERSION};
use app_store::{
    compute_file_fingerprint, deduplicate_ids, sha256_file_hex, AppStore, BackupRecord,
    CachedAnalysis, TopKeyCandidate,
};
use audio_preview::{AudioPreviewEngine, PreviewStateEvent};
use key_core::CanonicalKey;
use rb_library::{
    apply_key_changes_safe, ApplyOutcome, KeyChangeRequest, LibraryError, LibrarySnapshot,
    RekordboxLibrary,
};
use safety::{
    check_rekordbox_status as safety_check_rb, has_nonempty_wal, paths_match_canonical,
    read_backup_manifest, restore_backup as safety_restore_backup,
    sha256_file_hex as safety_sha256_file, strip_windows_verbatim_prefix, validate_backup_id,
    RekordboxStatus, RestoreReport,
};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
enum ActiveOperation {
    Idle = 0,
    Analysis = 1,
    Write = 2,
    Restore = 3,
    Closing = 4,
}

impl ActiveOperation {
    fn as_event_str(self) -> Option<&'static str> {
        match self {
            Self::Idle | Self::Closing => None,
            Self::Analysis => Some("analysis"),
            Self::Write => Some("write"),
            Self::Restore => Some("restore"),
        }
    }
}

struct OperationInner {
    op: ActiveOperation,
    active_loads: usize,
    op_finished_while_closing: bool,
}

impl Default for OperationInner {
    fn default() -> Self {
        Self {
            op: ActiveOperation::Idle,
            active_loads: 0,
            op_finished_while_closing: false,
        }
    }
}

#[derive(Clone, Default)]
struct OperationState(Arc<Mutex<OperationInner>>);

impl OperationState {
    fn current(&self) -> ActiveOperation {
        self.0
            .lock()
            .map(|g| g.op)
            .unwrap_or(ActiveOperation::Idle)
    }

    fn try_acquire(&self, op: ActiveOperation) -> Result<OperationGuard, ActiveOperation> {
        let mut guard = self.0.lock().map_err(|_| ActiveOperation::Closing)?;
        if guard.op != ActiveOperation::Idle || guard.active_loads > 0 {
            return Err(guard.op);
        }
        guard.op = op;
        guard.op_finished_while_closing = false;
        Ok(OperationGuard {
            state: Arc::clone(&self.0),
            op,
        })
    }

    /// Adquire permissao de leitura da biblioteca (serializada contra Write/Restore/Analysis/Closing,
    /// mas compativel com chamadas simultaneas de carregamento como React StrictMode double-mount).
    fn try_acquire_load(&self) -> Result<LoadGuard, ActiveOperation> {
        let mut guard = self.0.lock().map_err(|_| ActiveOperation::Closing)?;
        if guard.op != ActiveOperation::Idle {
            return Err(guard.op);
        }
        guard.active_loads = guard.active_loads.saturating_add(1);
        Ok(LoadGuard {
            state: Arc::clone(&self.0),
        })
    }

    /// Transita atomicamente de `Idle` ou `Analysis` para `Closing`, bloqueando novas operacoes
    /// `Write`/`Restore` durante o encerramento. Nunca interrompe `Write` nem `Restore`.
    fn try_begin_close(&self, allow_analysis: bool) -> Result<ClosingGuard, ActiveOperation> {
        let mut guard = self.0.lock().map_err(|_| ActiveOperation::Closing)?;
        let allowed = match guard.op {
            ActiveOperation::Idle => true,
            ActiveOperation::Analysis => allow_analysis,
            ActiveOperation::Write | ActiveOperation::Restore | ActiveOperation::Closing => false,
        };
        if !allowed {
            return Err(guard.op);
        }
        let prev_op = guard.op;
        guard.op = ActiveOperation::Closing;
        guard.op_finished_while_closing = false;
        Ok(ClosingGuard {
            state: Arc::clone(&self.0),
            prev_op,
            committed: false,
        })
    }
}

struct OperationGuard {
    state: Arc<Mutex<OperationInner>>,
    op: ActiveOperation,
}

impl Drop for OperationGuard {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.state.lock() {
            if guard.op == self.op {
                guard.op = ActiveOperation::Idle;
            } else if guard.op == ActiveOperation::Closing {
                guard.op_finished_while_closing = true;
            }
        }
    }
}

struct LoadGuard {
    state: Arc<Mutex<OperationInner>>,
}

impl Drop for LoadGuard {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.state.lock() {
            guard.active_loads = guard.active_loads.saturating_sub(1);
        }
    }
}

struct ClosingGuard {
    state: Arc<Mutex<OperationInner>>,
    prev_op: ActiveOperation,
    committed: bool,
}

impl ClosingGuard {
    fn commit(mut self) {
        self.committed = true;
    }
}

impl Drop for ClosingGuard {
    fn drop(&mut self) {
        if self.committed {
            return;
        }
        if let Ok(mut guard) = self.state.lock() {
            if guard.op == ActiveOperation::Closing {
                guard.op = if guard.op_finished_while_closing {
                    ActiveOperation::Idle
                } else {
                    self.prev_op
                };
                guard.op_finished_while_closing = false;
            }
        }
    }
}

#[derive(Default)]
struct AppState {
    library: Mutex<Option<LibrarySnapshot>>,
    track_paths: Mutex<HashMap<String, PathBuf>>,
    library_commit_lock: Mutex<()>,
    cancel_flag: Arc<AtomicBool>,
    active_op: OperationState,
    preview: Mutex<Option<Arc<AudioPreviewEngine>>>,
}

impl AppState {
    fn init_preview(&self, app: AppHandle) {
        let engine = Arc::new(AudioPreviewEngine::spawn(move |ev| {
            if let Err(err) = app.emit("preview:state", &ev) {
                eprintln!("[TrueKeyBox] aviso: falha ao emitir evento preview:state: {err}");
            }
        }));
        if let Ok(mut guard) = self.preview.lock() {
            *guard = Some(engine);
        }
    }

    fn preview_engine(&self) -> Option<Arc<AudioPreviewEngine>> {
        self.preview.lock().ok().and_then(|guard| guard.clone())
    }

    fn shutdown_preview(&self) {
        let engine = self.preview.lock().ok().and_then(|mut guard| guard.take());
        if let Some(engine) = engine {
            engine.shutdown_sync();
        }
    }
}

#[derive(Debug, Clone, Serialize)]
struct CloseBlockedEvent {
    operation: &'static str,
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

fn resolve_model_path(app: &AppHandle) -> Result<PathBuf, String> {
    if let Ok(res_dir) = app.path().resource_dir() {
        let candidate = res_dir.join("skey.onnx");
        if candidate.is_file() {
            return Ok(candidate);
        }
    }
    #[cfg(debug_assertions)]
    {
        // Fallback apenas em desenvolvimento (nao entra em binarios release)
        let dev_candidate = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../models/skey.onnx");
        if dev_candidate.is_file() {
            return Ok(dev_candidate);
        }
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
    if path_part.contains("..") || path_part.contains('%') {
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

#[derive(Debug, Clone, PartialEq, Eq)]
enum ExplorerTarget {
    SelectFile(PathBuf),
    OpenFolder(PathBuf),
}

fn resolve_track_path_from_map(
    track_paths: &HashMap<String, PathBuf>,
    track_id: &str,
) -> Result<PathBuf, String> {
    let path = track_paths
        .get(track_id)
        .ok_or_else(|| format!("faixa nao encontrada na biblioteca carregada: {track_id}"))?;
    if path.as_os_str().is_empty() {
        return Err(format!("faixa sem caminho local registado: {track_id}"));
    }
    Ok(path.clone())
}

fn resolve_explorer_target(path: &Path) -> Result<ExplorerTarget, String> {
    if path.is_file() {
        return Ok(ExplorerTarget::SelectFile(path.to_path_buf()));
    }
    if path.is_dir() {
        return Ok(ExplorerTarget::OpenFolder(path.to_path_buf()));
    }
    let mut current = path.parent();
    while let Some(dir) = current {
        if !dir.as_os_str().is_empty() && dir.is_dir() {
            return Ok(ExplorerTarget::OpenFolder(dir.to_path_buf()));
        }
        current = dir.parent();
    }
    Err(format!(
        "nenhuma pasta existente encontrada no disco para: {}",
        path.display()
    ))
}

#[cfg(target_os = "windows")]
fn to_windows_shell_path(path: &Path) -> String {
    let resolved = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let raw = resolved.to_string_lossy();
    if let Some(unc) = raw
        .strip_prefix(r"\\?\UNC\")
        .or_else(|| raw.strip_prefix("//?/UNC/"))
    {
        format!(r"\\{}", unc.replace('/', r"\"))
    } else if let Some(rest) = raw
        .strip_prefix(r"\\?\")
        .or_else(|| raw.strip_prefix("//?/"))
    {
        rest.replace('/', r"\")
    } else {
        raw.replace('/', r"\")
    }
}

#[cfg(target_os = "windows")]
fn reveal_in_os(target: &ExplorerTarget) -> Result<(), String> {
    use core::ffi::c_void;
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr::{null, null_mut};

    #[link(name = "ole32")]
    extern "system" {
        fn CoInitializeEx(pv_reserved: *const c_void, dw_co_init: u32) -> i32;
        fn CoUninitialize();
    }

    #[link(name = "shell32")]
    extern "system" {
        fn ILCreateFromPathW(psz_path: *const u16) -> *mut c_void;
        fn ILFree(pidl: *mut c_void);
        fn SHOpenFolderAndSelectItems(
            pidl_folder: *const c_void,
            cidl: u32,
            apidl: *const *const c_void,
            dw_flags: u32,
        ) -> i32;
        fn ShellExecuteW(
            hwnd: *mut c_void,
            lp_operation: *const u16,
            lp_file: *const u16,
            lp_parameters: *const u16,
            lp_directory: *const u16,
            n_show_cmd: i32,
        ) -> isize;
    }

    struct ComGuard(bool);
    impl Drop for ComGuard {
        fn drop(&mut self) {
            if self.0 {
                unsafe { CoUninitialize() };
            }
        }
    }

    struct PidlGuard(*mut c_void);
    impl Drop for PidlGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { ILFree(self.0) };
            }
        }
    }

    const COINIT_APARTMENTTHREADED: u32 = 0x2;
    const COINIT_DISABLE_OLE1DDE: u32 = 0x4;
    const RPC_E_CHANGED_MODE: i32 = 0x80010106u32 as i32;
    const SW_SHOWNORMAL: i32 = 1;

    // Inicializa COM STA antes de qualquer chamada Windows Shell (tanto SelectFile como ShellExecuteW)
    let hr = unsafe {
        CoInitializeEx(null(), COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE)
    };
    let _com_guard = if hr >= 0 {
        ComGuard(true)
    } else if hr == RPC_E_CHANGED_MODE {
        ComGuard(false)
    } else {
        return Err(format!("falha ao inicializar COM (HRESULT 0x{:08x})", hr as u32));
    };

    match target {
        ExplorerTarget::SelectFile(file_path) => {
            let win_path = to_windows_shell_path(file_path);
            let wide: Vec<u16> = OsStr::new(&win_path).encode_wide().chain(Some(0)).collect();
            let pidl = unsafe { ILCreateFromPathW(wide.as_ptr()) };
            if pidl.is_null() {
                return Err(format!("nao foi possivel resolver item no Explorador: {win_path}"));
            }
            let _pidl_guard = PidlGuard(pidl);

            let res = unsafe { SHOpenFolderAndSelectItems(pidl, 0, null(), 0) };
            if res < 0 {
                return Err(format!(
                    "falha ao abrir Explorador (HRESULT 0x{:08x})",
                    res as u32
                ));
            }
            Ok(())
        }
        ExplorerTarget::OpenFolder(dir_path) => {
            let win_path = to_windows_shell_path(dir_path);
            let op_wide: Vec<u16> = OsStr::new("open").encode_wide().chain(Some(0)).collect();
            let dir_wide: Vec<u16> = OsStr::new(&win_path).encode_wide().chain(Some(0)).collect();
            let result = unsafe {
                ShellExecuteW(
                    null_mut(),
                    op_wide.as_ptr(),
                    dir_wide.as_ptr(),
                    null(),
                    null(),
                    SW_SHOWNORMAL,
                )
            };
            if result <= 32 {
                return Err(format!(
                    "falha ao abrir pasta no Explorador (codigo {result})"
                ));
            }
            Ok(())
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn reveal_in_os(_target: &ExplorerTarget) -> Result<(), String> {
    Err("abrir pasta no Explorador so e suportado no Windows".into())
}

#[tauri::command]
async fn reveal_track_in_explorer(
    state: State<'_, AppState>,
    track_id: String,
) -> Result<(), String> {
    let resolved_path = {
        let map = state.track_paths.lock().map_err(|_| "lock poisoned")?;
        resolve_track_path_from_map(&map, &track_id)?
    };
    tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let target = resolve_explorer_target(&resolved_path)?;
        reveal_in_os(&target)
    })
    .await
    .map_err(|e| format!("erro ao abrir Explorador: {e}"))?
}

fn authorize_cancel_and_close(state: &AppState) -> Result<ClosingGuard, String> {
    let closing_guard = state.active_op.try_begin_close(true).map_err(|op| match op {
        ActiveOperation::Write => {
            "nao e possivel fechar enquanto existe uma escrita em curso na master.db".to_string()
        }
        ActiveOperation::Restore => {
            "nao e possivel fechar enquanto existe um restauro em curso na master.db".to_string()
        }
        ActiveOperation::Closing => "encerramento ja em curso".to_string(),
        ActiveOperation::Idle | ActiveOperation::Analysis => {
            "nao foi possivel iniciar encerramento".to_string()
        }
    })?;
    if closing_guard.prev_op == ActiveOperation::Analysis {
        state.cancel_flag.store(true, Ordering::SeqCst);
    }
    Ok(closing_guard)
}

fn resolve_preview_track(state: &AppState, track_id: &str) -> Result<PathBuf, String> {
    if track_id.trim().is_empty() {
        return Err("track_id vazio para pre-escuta".into());
    }
    let map = state.track_paths.lock().map_err(|_| "lock poisoned")?;
    resolve_track_path_from_map(&map, track_id)
}

#[tauri::command]
async fn preview_toggle(
    state: State<'_, AppState>,
    track_id: String,
) -> Result<PreviewStateEvent, String> {
    let path = resolve_preview_track(&state, &track_id)?;
    let engine = state
        .preview_engine()
        .ok_or_else(|| "motor de pre-escuta nao inicializado".to_string())?;
    tauri::async_runtime::spawn_blocking(move || engine.toggle_track(track_id, path))
        .await
        .map_err(|e| format!("erro thread pre-escuta: {e}"))?
}

#[tauri::command]
async fn preview_stop(state: State<'_, AppState>) -> Result<PreviewStateEvent, String> {
    let engine = state.preview_engine();
    tauri::async_runtime::spawn_blocking(move || {
        engine
            .map(|e| e.stop_sync())
            .unwrap_or_else(PreviewStateEvent::stopped)
    })
    .await
    .map_err(|e| format!("erro ao parar pre-escuta: {e}"))
}

#[tauri::command]
fn confirm_cancel_and_close(
    window: tauri::Window,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let closing_guard = authorize_cancel_and_close(&state)?;
    state.shutdown_preview();
    window
        .destroy()
        .map_err(|e| format!("falha ao encerrar janela: {e}"))?;
    closing_guard.commit();
    Ok(())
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
    let expected_db_path = resolve_active_db_path(&state)?;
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

        let source_matches_active =
            paths_match_canonical(Path::new(&manifest.source_db_path), &expected_db_path)
                .unwrap_or(false);
        let hash_differs = if !source_matches_active {
            true
        } else {
            match post_write_sha.as_deref() {
                Some(expected) => match safety_sha256_file(&expected_db_path) {
                    Ok(current) => current != expected || has_nonempty_wal(&expected_db_path),
                    Err(_) => true,
                },
                None => true,
            }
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
    let running_guard = state
        .active_op
        .try_acquire(ActiveOperation::Write)
        .map_err(|_| "ja existe uma operacao de analise, escrita ou restauro em curso".to_string())?;

    let preview = state.preview_engine();
    let db_path = resolve_active_db_path(&state)?;
    let backups_root = backups_root_path(&app)?;
    let quarantine_root = quarantine_root_path(&app)?;
    let store_path = app_store_path(&app)?;
    let track_count = changes.len();
    let app_for_task = app.clone();

    tauri::async_runtime::spawn_blocking(move || -> Result<ApplyOutcome, String> {
        let _running_guard = running_guard;
        // Garante libertacao imediata de qualquer handle de ficheiro de audio antes de escrever
        if let Some(engine) = preview {
            engine.stop_sync();
        }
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
    let running_guard = state
        .active_op
        .try_acquire(ActiveOperation::Restore)
        .map_err(|_| "ja existe uma operacao em curso".to_string())?;

    let preview = state.preview_engine();
    validate_backup_id(&backup_id).map_err(|e| e.to_string())?;
    let expected_db_path = resolve_active_db_path(&state)?;
    let store_path = app_store_path(&app)?;
    let backups_root = backups_root_path(&app)?;
    let quarantine_root = quarantine_root_path(&app)?;
    let app_for_task = app.clone();

    tauri::async_runtime::spawn_blocking(move || -> Result<RestoreReport, String> {
        let _running_guard = running_guard;
        // Garante libertacao imediata de qualquer handle de ficheiro de audio antes do restauro
        if let Some(engine) = preview {
            engine.stop_sync();
        }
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
    let load_guard = state
        .active_op
        .try_acquire_load()
        .map_err(|_| "ja existe uma operacao de analise, escrita ou restauro em curso".to_string())?;
    let preview = state.preview_engine();

    let (snapshot, _load_guard) =
        tauri::async_runtime::spawn_blocking(move || -> Result<(LibrarySnapshot, LoadGuard), String> {
            let guard = load_guard;
            if let Some(engine) = preview {
                engine.stop_sync();
            }
            let snap = RekordboxLibrary::load_default().map_err(|e| e.to_string())?;
            Ok((snap, guard))
        })
        .await
        .map_err(|e| format!("erro thread carregamento biblioteca: {e}"))??;

    let paths_map: HashMap<String, PathBuf> = snapshot
        .tracks
        .iter()
        .filter(|t| !t.folder_path.trim().is_empty())
        .map(|t| (t.id.clone(), PathBuf::from(&t.folder_path)))
        .collect();
    let _commit_guard = state.library_commit_lock.lock().map_err(|_| "lock poisoned")?;
    *state.track_paths.lock().map_err(|_| "lock poisoned")? = paths_map;
    *state.library.lock().map_err(|_| "lock poisoned")? = Some(snapshot.clone());
    Ok(snapshot)
}

#[tauri::command]
fn get_cached_analyses(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Vec<TrackAnalysisEvent>, String> {
    let model = resolve_model_path(&app)?;
    let model_id = sha256_file_hex(&model).map_err(|e| e.to_string())?;
    if model_id != EXPECTED_SKEY_MODEL_SHA256 {
        return Err(format!(
            "integridade do modelo skey.onnx falhou: SHA-256 esperado {EXPECTED_SKEY_MODEL_SHA256}, obtido {model_id}"
        ));
    }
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
    state.active_op.current() == ActiveOperation::Analysis
}

#[tauri::command]
async fn start_analysis(
    app: AppHandle,
    state: State<'_, AppState>,
    track_ids: Vec<String>,
) -> Result<BatchSummary, String> {
    let running_guard = state
        .active_op
        .try_acquire(ActiveOperation::Analysis)
        .map_err(|_| "ja existe uma operacao em curso".to_string())?;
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
    let model = resolve_model_path(&app)?;
    let store_path = app_store_path(&app)?;
    let cancel = Arc::clone(&state.cancel_flag);
    let app_for_task = app.clone();

    tauri::async_runtime::spawn_blocking(move || -> Result<BatchSummary, String> {
        let _running_guard = running_guard;
        let engine = SkeyEngine::from_model_path_verified(&model, EXPECTED_SKEY_MODEL_SHA256)
            .map_err(|e| e.to_string())?;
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
        .setup(|app| {
            app.state::<AppState>().init_preview(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            match event {
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    let state = window.state::<AppState>();
                    match state.active_op.try_begin_close(false) {
                        Ok(closing_guard) => {
                            state.shutdown_preview();
                            closing_guard.commit();
                        }
                        Err(op) => {
                            if let Some(op_name) = op.as_event_str() {
                                api.prevent_close();
                                if let Err(err) = window.emit(
                                    "app:close-blocked",
                                    CloseBlockedEvent { operation: op_name },
                                ) {
                                    eprintln!(
                                        "[TrueKeyBox] aviso: falha ao emitir evento app:close-blocked: {err}"
                                    );
                                }
                            }
                        }
                    }
                }
                tauri::WindowEvent::Destroyed => {
                    window.state::<AppState>().shutdown_preview();
                }
                _ => {}
            }
        })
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
            open_github_url,
            reveal_track_in_explorer,
            confirm_cancel_and_close,
            preview_toggle,
            preview_stop
        ])
        .run(tauri::generate_context!())
        .expect("erro ao arrancar aplicacao TrueKeyBox");
}

#[cfg(test)]
mod tests {
    use super::audio_preview::{AudioPreviewEngine, PreviewStateEvent};
    use super::{
        authorize_cancel_and_close, ensure_backup_dir_in_root, resolve_explorer_target,
        resolve_preview_track, resolve_track_path_from_map, validate_github_url, ActiveOperation,
        AppState, ExplorerTarget,
    };
    use std::collections::HashMap;
    use std::path::PathBuf;
    use std::sync::atomic::Ordering;
    use std::sync::Arc;

    #[test]
    fn allows_repo_issue_and_release_urls() {
        let issue_url = "https://github.com/rodrigojcgoncalves/TrueKeyBox/issues/new?template=bug_report.yml&app_version=0.2.0&os=Windows";
        let release_url = "https://github.com/rodrigojcgoncalves/TrueKeyBox/releases/latest";
        assert_eq!(validate_github_url(issue_url).unwrap(), issue_url);
        assert_eq!(validate_github_url(release_url).unwrap(), release_url);
    }

    #[test]
    fn rejects_untrusted_or_malformed_urls() {
        assert!(validate_github_url("https://github.com/other/TrueKeyBox/issues").is_err());
        assert!(validate_github_url("http://github.com/rodrigojcgoncalves/TrueKeyBox/issues").is_err());
        assert!(validate_github_url("https://github.com/rodrigojcgoncalves/TrueKeyBox/../../other").is_err());
        assert!(validate_github_url("https://github.com/rodrigojcgoncalves/TrueKeyBox/%2e%2e/other").is_err());
        assert!(validate_github_url("https://github.com/rodrigojcgoncalves/TrueKeyBox/%2E%2E/other").is_err());
        assert!(validate_github_url("https://github.com/rodrigojcgoncalves/TrueKeyBox/issues new").is_err());
        assert!(validate_github_url("https://github.com/rodrigojcgoncalves/TrueKeyBox/issues\"foo").is_err());
        assert!(validate_github_url("https://github.com/rodrigojcgoncalves/TrueKeyBox/issues\nfoo").is_err());

        // Query string com parametros codificados continua valida
        let query_ok = "https://github.com/rodrigojcgoncalves/TrueKeyBox/issues/new?template=bug_report.yml&os=Windows%2011";
        assert_eq!(validate_github_url(query_ok).unwrap(), query_ok);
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

    #[test]
    fn reveal_track_rejects_unknown_or_empty_track_id() {
        let mut map = HashMap::new();
        map.insert("known-1".to_string(), PathBuf::from(r"C:\Music\track.wav"));
        map.insert("empty-path".to_string(), PathBuf::new());

        assert_eq!(
            resolve_track_path_from_map(&map, "known-1").unwrap(),
            PathBuf::from(r"C:\Music\track.wav")
        );
        assert!(resolve_track_path_from_map(&map, "unknown-id").is_err());
        assert!(resolve_track_path_from_map(&map, r"C:\Windows\System32\cmd.exe").is_err());
        assert!(resolve_track_path_from_map(&map, "empty-path").is_err());
    }

    #[test]
    fn explorer_target_falls_back_to_nearest_existing_parent_folder() {
        let base = std::env::temp_dir().join(format!(
            "truekeybox-explorer-fallback-{}",
            std::process::id()
        ));
        let existing_dir = base.join("CrateA");
        std::fs::create_dir_all(&existing_dir).unwrap();
        let existing_file = existing_dir.join("present.wav");
        std::fs::write(&existing_file, b"riff").unwrap();

        // Ficheiro existente -> selecionar ficheiro
        assert_eq!(
            resolve_explorer_target(&existing_file).unwrap(),
            ExplorerTarget::SelectFile(existing_file.clone())
        );

        // Ficheiro ausente em subpastas inexistentes -> sobe ate a pasta pai existente mais proxima
        let missing_deep = existing_dir
            .join("DeletedSubfolder")
            .join("AnotherDeleted")
            .join("missing.wav");
        assert_eq!(
            resolve_explorer_target(&missing_deep).unwrap(),
            ExplorerTarget::OpenFolder(existing_dir.clone())
        );

        // Caminho sem nenhuma pasta existente -> erro legivel
        let nonexistent_root = PathBuf::from(r"?:\\nonexistent_truekeybox_drive\\a\\b.wav");
        assert!(resolve_explorer_target(&nonexistent_root).is_err());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn confirm_cancel_and_close_guard_blocks_write_and_restore_only_cancels_analysis() {
        let state = AppState::default();

        // Idle -> permitido e transita para Closing (bloqueando novos Write/Restore ate drop)
        {
            let closing = authorize_cancel_and_close(&state).unwrap();
            assert_eq!(state.active_op.current(), ActiveOperation::Closing);
            assert!(state.active_op.try_acquire(ActiveOperation::Write).is_err());
            assert!(state.active_op.try_acquire(ActiveOperation::Restore).is_err());
            assert!(state.active_op.try_acquire_load().is_err());
            drop(closing);
        }
        assert_eq!(state.active_op.current(), ActiveOperation::Idle);

        // Load bloqueia Write/Restore/Analysis mas permite loads concorrentes (StrictMode)
        {
            let _load1 = state.active_op.try_acquire_load().unwrap();
            let _load2 = state.active_op.try_acquire_load().unwrap();
            assert!(state.active_op.try_acquire(ActiveOperation::Write).is_err());
            assert!(state.active_op.try_acquire(ActiveOperation::Restore).is_err());
        }

        // Write -> recusado e nao mexe em cancel_flag
        {
            let _guard = state.active_op.try_acquire(ActiveOperation::Write).unwrap();
            assert!(state.active_op.try_acquire(ActiveOperation::Analysis).is_err());
            assert!(state.active_op.try_acquire_load().is_err());
            assert!(authorize_cancel_and_close(&state).is_err());
            assert!(!state.cancel_flag.load(Ordering::SeqCst));
        }
        assert_eq!(state.active_op.current(), ActiveOperation::Idle);

        // Restore -> recusado e nao mexe em cancel_flag
        {
            let _guard = state.active_op.try_acquire(ActiveOperation::Restore).unwrap();
            assert!(authorize_cancel_and_close(&state).is_err());
            assert!(!state.cancel_flag.load(Ordering::SeqCst));
        }

        // Analysis -> permitido, ativa cancel_flag, entra em Closing e impede Write/Restore mesmo se Analysis terminar
        {
            let analysis_guard = state.active_op.try_acquire(ActiveOperation::Analysis).unwrap();
            let closing = authorize_cancel_and_close(&state).unwrap();
            assert!(state.cancel_flag.load(Ordering::SeqCst));
            assert_eq!(state.active_op.current(), ActiveOperation::Closing);
            drop(analysis_guard);
            // Mesmo apos Analysis terminar, estado continua Closing bloqueando Write/Restore
            assert_eq!(state.active_op.current(), ActiveOperation::Closing);
            assert!(state.active_op.try_acquire(ActiveOperation::Write).is_err());
            assert!(state.active_op.try_acquire(ActiveOperation::Restore).is_err());
            closing.commit();
        }
        assert_eq!(state.active_op.current(), ActiveOperation::Closing);
        assert!(state.active_op.try_acquire(ActiveOperation::Write).is_err());
        assert!(state.active_op.try_acquire(ActiveOperation::Restore).is_err());
    }

    #[test]
    fn preview_toggle_rejects_empty_or_unknown_track_id_and_stops_cleanly() {
        let state = AppState::default();
        {
            let mut map = state.track_paths.lock().unwrap();
            map.insert("track-1".into(), PathBuf::from(r"C:\Music\track1.wav"));
        }
        {
            let mut preview = state.preview.lock().unwrap();
            *preview = Some(Arc::new(AudioPreviewEngine::spawn(|_| {})));
        }

        // Rejeita ID vazio, apenas espacos, inexistente ou caminho arbitrario
        assert!(resolve_preview_track(&state, "").is_err());
        assert!(resolve_preview_track(&state, "   ").is_err());
        assert!(resolve_preview_track(&state, "unknown-track").is_err());
        assert!(resolve_preview_track(&state, r"C:\Windows\System32\calc.exe").is_err());

        // ID conhecido resolve corretamente
        assert_eq!(
            resolve_preview_track(&state, "track-1").unwrap(),
            PathBuf::from(r"C:\Music\track1.wav")
        );

        // Stop e shutdown antes de operacoes criticas concluem sem deadlock
        assert_eq!(
            state.preview_engine().unwrap().stop_sync(),
            PreviewStateEvent::stopped()
        );
        state.shutdown_preview();
        assert!(state.preview_engine().is_none());
    }
}

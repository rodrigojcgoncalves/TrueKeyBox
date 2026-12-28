//! Seguranca operacional para escrita e restauro da `master.db` do Rekordbox 7.x:
//! deteção de processos (`rekordbox.exe` / `rekordboxAgent.exe`), lock exclusivo Windows,
//! verificacao SQLCipher (`cipher_integrity_check` + `quick_check`), backup atomico com
//! manifesto SHA-256 e restauro atomico com quarentena.

use chrono::Utc;
use diesel::prelude::*;
use key_core::{parse_scale_name, CanonicalKey};
use rbox::db::{ConnectionOptions, OpenMode};
use rbox::masterdb::establish_connection;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System};
use thiserror::Error;

#[cfg(windows)]
use std::os::windows::fs::OpenOptionsExt;

pub const SIDECARS: [&str; 3] = ["-wal", "-shm", "-journal"];
pub const MANIFEST_FILE: &str = "manifest.json";

static BACKUP_SEQ: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Error)]
pub enum SafetyError {
    #[error("Rekordbox em execucao ({}): fecha o Rekordbox e o rekordboxAgent antes de continuar", .0.join(", "))]
    RekordboxRunning(Vec<String>),
    #[error("nao foi possivel obter lock exclusivo sobre {path}: {detail}")]
    ExclusiveLockFailed { path: String, detail: String },
    #[error("pasta invalida (nao pode ficar dentro da pasta do Rekordbox nem junto da master.db): {0}")]
    InvalidDirectory(String),
    #[error("ficheiro ou backup nao encontrado: {0}")]
    NotFound(String),
    #[error("integridade SQLCipher/SQLite falhou: {0}")]
    IntegrityFailed(String),
    #[error("hash SHA-256 divergente em {file}: esperado {expected}, obtido {actual}")]
    HashMismatch {
        file: String,
        expected: String,
        actual: String,
    },
    #[error("erro de I/O: {0}")]
    Io(#[from] std::io::Error),
    #[error("erro JSON: {0}")]
    Json(#[from] serde_json::Error),
    #[error("erro de base de dados: {0}")]
    Db(String),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RekordboxStatus {
    pub is_running: bool,
    pub processes: Vec<String>,
    pub checked_at_utc: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct IntegrityReport {
    pub cipher_error_count: usize,
    pub cipher_errors: Vec<String>,
    pub quick_check: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TableCounts {
    pub djmd_content: i64,
    pub djmd_key: i64,
    pub djmd_cue: i64,
    pub djmd_song_playlist: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupFileEntry {
    pub name: String,
    pub size_bytes: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlannedChangeSummary {
    pub content_id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub old_key_id: String,
    #[serde(default)]
    pub old_key: Option<CanonicalKey>,
    #[serde(default)]
    pub new_key_id: String,
    #[serde(default)]
    pub new_key: Option<CanonicalKey>,
    #[serde(default)]
    pub new_camelot: String,
}

impl PlannedChangeSummary {
    /// Devolve `new_key` canonica mesmo em manifestos antigos onde so existia `new_camelot`.
    pub fn resolved_new_key(&self) -> Option<CanonicalKey> {
        self.new_key
            .or_else(|| parse_scale_name(&self.new_camelot).map(|(k, _)| k))
    }
}

/// Verifica se existe um ficheiro `-wal` nao vazio junto da BD (sinal de alteracoes pendentes).
pub fn has_nonempty_wal(db_path: &Path) -> bool {
    let Some(name) = db_path.file_name().and_then(|n| n.to_str()) else {
        return false;
    };
    let wal = db_path.with_file_name(format!("{name}-wal"));
    fs::metadata(wal).is_ok_and(|m| m.is_file() && m.len() > 0)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupManifest {
    pub backup_id: String,
    pub created_at_utc: String,
    pub source_db_path: String,
    pub files: Vec<BackupFileEntry>,
    pub track_count: usize,
    pub changes: Vec<PlannedChangeSummary>,
    pub pre_integrity_ok: bool,
    pub post_write_sha256: Option<String>,
}

#[derive(Debug, Clone)]
pub struct BackupHandle {
    pub backup_dir: PathBuf,
    pub manifest: BackupManifest,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RestoreReport {
    pub backup_id: String,
    pub restored_db_path: String,
    pub restored_sha256: String,
    pub quarantine_dir: String,
}

/// Devolve `true` se o nome do processo corresponder ao Rekordbox ou ao `rekordboxAgent`.
pub fn is_blocking_rekordbox_process(name: &str) -> bool {
    let lower = name.trim().to_ascii_lowercase();
    let stem = lower.strip_suffix(".exe").unwrap_or(&lower);
    matches!(stem, "rekordbox" | "rekordboxagent")
}

/// Verifica se `rekordbox.exe` ou `rekordboxAgent.exe` estao ativos no sistema.
pub fn check_rekordbox_status() -> RekordboxStatus {
    let mut sys = System::new();
    sys.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing(),
    );
    let mut processes: Vec<String> = sys
        .processes()
        .values()
        .filter_map(|p| {
            let name = p.name().to_str()?;
            is_blocking_rekordbox_process(name).then(|| name.to_string())
        })
        .collect();
    processes.sort();
    processes.dedup();
    RekordboxStatus {
        is_running: !processes.is_empty(),
        processes,
        checked_at_utc: Utc::now().to_rfc3339(),
    }
}

/// Bloqueia qualquer escrita ou restauro se `rekordbox.exe` ou `rekordboxAgent.exe` estiver ativo.
pub fn assert_rekordbox_closed() -> Result<(), SafetyError> {
    let status = check_rekordbox_status();
    if status.is_running {
        return Err(SafetyError::RekordboxRunning(status.processes));
    }
    Ok(())
}

fn normalize_path_str(p: &Path) -> String {
    let abs = std::path::absolute(p).unwrap_or_else(|_| p.to_path_buf());
    abs.to_string_lossy()
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_ascii_lowercase()
}

/// Garante que a pasta de backups/quarentena nunca fica dentro da pasta do Rekordbox nem da `master.db`.
pub fn validate_isolated_dir(dir: &Path, source_db: &Path) -> Result<(), SafetyError> {
    let norm_dir = normalize_path_str(dir);
    if norm_dir.contains("/pioneer/rekordbox") {
        return Err(SafetyError::InvalidDirectory(dir.display().to_string()));
    }
    if let Some(source_parent) = source_db.parent() {
        let norm_parent = normalize_path_str(source_parent);
        if !norm_parent.is_empty()
            && (norm_dir == norm_parent || norm_dir.starts_with(&format!("{norm_parent}/")))
        {
            return Err(SafetyError::InvalidDirectory(dir.display().to_string()));
        }
    }
    Ok(())
}

fn open_exclusive(path: &Path) -> Result<File, SafetyError> {
    let mut opts = OpenOptions::new();
    opts.read(true).write(true);
    #[cfg(windows)]
    opts.share_mode(0);
    opts.open(path).map_err(|e| SafetyError::ExclusiveLockFailed {
        path: path.display().to_string(),
        detail: e.to_string(),
    })
}

/// Confirma no Windows que nenhum outro processo tem handle aberto sobre `master.db` e sidecars.
pub fn check_exclusive_lock(db_path: &Path) -> Result<(), SafetyError> {
    if !db_path.is_file() {
        return Err(SafetyError::NotFound(db_path.display().to_string()));
    }
    let _main = open_exclusive(db_path)?;
    let base_name = db_path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| SafetyError::NotFound(db_path.display().to_string()))?;
    for suffix in SIDECARS {
        let sidecar = db_path.with_file_name(format!("{base_name}{suffix}"));
        if sidecar.is_file() {
            let _lock = open_exclusive(&sidecar)?;
        }
    }
    Ok(())
}

pub fn sha256_file_hex(path: &Path) -> Result<String, SafetyError> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex_lower(&hasher.finalize()))
}

fn hex_lower(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

fn copy_file_verified(src: &Path, dst: &Path, exclusive_src: bool) -> Result<(u64, String), SafetyError> {
    let mut reader = if exclusive_src {
        open_exclusive(src)?
    } else {
        File::open(src)?
    };
    let mut writer = File::create(dst)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    let mut total_bytes = 0u64;
    loop {
        let n = reader.read(&mut buf)?;
        if n == 0 {
            break;
        }
        writer.write_all(&buf[..n])?;
        hasher.update(&buf[..n]);
        total_bytes += n as u64;
    }
    writer.sync_all()?;
    drop(writer);
    drop(reader);

    let expected = hex_lower(&hasher.finalize());
    let actual = sha256_file_hex(dst)?;
    if actual != expected {
        return Err(SafetyError::HashMismatch {
            file: dst.display().to_string(),
            expected,
            actual,
        });
    }
    Ok((total_bytes, actual))
}

fn move_to_quarantine(src: &Path, dst: &Path) -> Result<(), SafetyError> {
    if fs::rename(src, dst).is_ok() {
        return Ok(());
    }
    // Fallback cross-volume: copia verificada + remocao
    let _ = copy_file_verified(src, dst, false)?;
    fs::remove_file(src)?;
    Ok(())
}

/// Abre a BD SQLCipher em modo estritamente `ReadOnly` (via chave oficial do `rbox`) e valida
/// `PRAGMA cipher_integrity_check` (0 erros) + `PRAGMA quick_check` (`ok`).
pub fn check_db_integrity(db_path: &Path) -> Result<IntegrityReport, SafetyError> {
    if !db_path.is_file() {
        return Err(SafetyError::NotFound(db_path.display().to_string()));
    }
    let mut opts = ConnectionOptions::default();
    opts.open_mode = OpenMode::ReadOnly;
    let mut conn =
        establish_connection(db_path, &opts).map_err(|e| SafetyError::Db(e.to_string()))?;

    #[derive(QueryableByName)]
    struct CipherRow {
        #[diesel(sql_type = diesel::sql_types::Text)]
        cipher_integrity_check: String,
    }
    #[derive(QueryableByName)]
    struct QuickRow {
        #[diesel(sql_type = diesel::sql_types::Text)]
        quick_check: String,
    }

    let cipher_rows: Vec<CipherRow> = diesel::sql_query("PRAGMA cipher_integrity_check")
        .load(&mut conn)
        .map_err(|e| SafetyError::IntegrityFailed(format!("cipher_integrity_check: {e}")))?;
    let cipher_errors: Vec<String> = cipher_rows
        .into_iter()
        .map(|r| r.cipher_integrity_check)
        .collect();

    let quick_rows: Vec<QuickRow> = diesel::sql_query("PRAGMA quick_check")
        .load(&mut conn)
        .map_err(|e| SafetyError::IntegrityFailed(format!("quick_check: {e}")))?;
    let quick_check = quick_rows
        .into_iter()
        .map(|r| r.quick_check)
        .collect::<Vec<_>>()
        .join("; ");

    if !cipher_errors.is_empty() || quick_check != "ok" {
        return Err(SafetyError::IntegrityFailed(format!(
            "cipher_errors={}, quick_check={quick_check:?}",
            cipher_errors.len()
        )));
    }

    Ok(IntegrityReport {
        cipher_error_count: 0,
        cipher_errors,
        quick_check,
    })
}

/// Le contagens das 4 tabelas criticas em modo `ReadOnly` para confirmar invariantes pos-escrita.
pub fn read_table_counts(db_path: &Path) -> Result<TableCounts, SafetyError> {
    let mut opts = ConnectionOptions::default();
    opts.open_mode = OpenMode::ReadOnly;
    let mut conn =
        establish_connection(db_path, &opts).map_err(|e| SafetyError::Db(e.to_string()))?;

    #[derive(QueryableByName)]
    struct CountRow {
        #[diesel(sql_type = diesel::sql_types::BigInt)]
        cnt: i64,
    }

    let mut count = |table: &str| -> Result<i64, SafetyError> {
        let row: CountRow = diesel::sql_query(format!("SELECT COUNT(*) AS cnt FROM \"{table}\""))
            .get_result(&mut conn)
            .map_err(|e| SafetyError::Db(format!("COUNT {table}: {e}")))?;
        Ok(row.cnt)
    };

    Ok(TableCounts {
        djmd_content: count("djmdContent")?,
        djmd_key: count("djmdKey")?,
        djmd_cue: count("djmdCue")?,
        djmd_song_playlist: count("djmdSongPlaylist")?,
    })
}

fn next_backup_id() -> String {
    let now = Utc::now();
    let seq = BACKUP_SEQ.fetch_add(1, Ordering::Relaxed);
    format!(
        "{}_{:04x}_{:03x}",
        now.format("%Y%m%dT%H%M%SZ"),
        std::process::id() & 0xffff,
        (now.timestamp_subsec_millis() + (seq as u32)) & 0xfff
    )
}

/// Remove a pasta temporaria de staging se a criacao do backup abortar antes do rename atomico.
struct StagingDirGuard {
    path: PathBuf,
    committed: bool,
}

impl Drop for StagingDirGuard {
    fn drop(&mut self) {
        if !self.committed {
            let _ = fs::remove_dir_all(&self.path);
        }
    }
}

/// Cria um backup atomico pre-escrita isolado (`master.db` + sidecars `-wal`/`-shm`/`-journal`),
/// gera `manifest.json` com SHA-256 e valida `cipher_integrity_check` + `quick_check`.
pub fn create_pre_write_backup(
    source_db: &Path,
    backups_root: &Path,
    planned_changes: Vec<PlannedChangeSummary>,
) -> Result<BackupHandle, SafetyError> {
    assert_rekordbox_closed()?;
    if !source_db.is_file() {
        return Err(SafetyError::NotFound(source_db.display().to_string()));
    }
    validate_isolated_dir(backups_root, source_db)?;
    check_exclusive_lock(source_db)?;
    check_db_integrity(source_db)?;

    fs::create_dir_all(backups_root)?;
    let backup_id = next_backup_id();
    let staging_dir = backups_root.join(format!(".staging-{backup_id}"));
    let final_dir = backups_root.join(&backup_id);
    fs::create_dir_all(&staging_dir)?;
    let mut guard = StagingDirGuard {
        path: staging_dir.clone(),
        committed: false,
    };

    let main_name = source_db
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| SafetyError::NotFound(source_db.display().to_string()))?
        .to_string();

    let mut files = Vec::new();
    let (main_size, main_sha) = copy_file_verified(source_db, &staging_dir.join(&main_name), true)?;
    files.push(BackupFileEntry {
        name: main_name.clone(),
        size_bytes: main_size,
        sha256: main_sha.clone(),
    });

    for suffix in SIDECARS {
        let sidecar_name = format!("{main_name}{suffix}");
        let src_sidecar = source_db.with_file_name(&sidecar_name);
        if src_sidecar.is_file() {
            let (sz, sha) =
                copy_file_verified(&src_sidecar, &staging_dir.join(&sidecar_name), true)?;
            files.push(BackupFileEntry {
                name: sidecar_name,
                size_bytes: sz,
                sha256: sha,
            });
        }
    }

    // Valida integridade da propria copia de backup e confirma que o hash se manteve bit-exact
    let staged_main = staging_dir.join(&main_name);
    check_db_integrity(&staged_main)?;
    let recheck_sha = sha256_file_hex(&staged_main)?;
    if recheck_sha != main_sha {
        return Err(SafetyError::HashMismatch {
            file: staged_main.display().to_string(),
            expected: main_sha,
            actual: recheck_sha,
        });
    }

    let manifest = BackupManifest {
        backup_id,
        created_at_utc: Utc::now().to_rfc3339(),
        source_db_path: source_db.display().to_string(),
        files,
        track_count: planned_changes.len(),
        changes: planned_changes,
        pre_integrity_ok: true,
        post_write_sha256: None,
    };

    write_manifest_atomic(&staging_dir, &manifest)?;
    fs::rename(&staging_dir, &final_dir)?;
    guard.committed = true;

    Ok(BackupHandle {
        backup_dir: final_dir,
        manifest,
    })
}

fn write_manifest_atomic(dir: &Path, manifest: &BackupManifest) -> Result<(), SafetyError> {
    let tmp = dir.join("manifest.json.tmp");
    let dst = dir.join(MANIFEST_FILE);
    let data = serde_json::to_vec_pretty(manifest)?;
    let mut f = File::create(&tmp)?;
    f.write_all(&data)?;
    f.sync_all()?;
    drop(f);
    fs::rename(&tmp, &dst)?;
    Ok(())
}

pub fn read_backup_manifest(backup_dir: &Path) -> Result<BackupManifest, SafetyError> {
    let path = backup_dir.join(MANIFEST_FILE);
    if !path.is_file() {
        return Err(SafetyError::NotFound(path.display().to_string()));
    }
    let text = fs::read_to_string(&path)?;
    Ok(serde_json::from_str(&text)?)
}

pub fn set_backup_post_write_hash(
    backup_dir: &Path,
    post_write_sha256: &str,
) -> Result<BackupManifest, SafetyError> {
    let mut manifest = read_backup_manifest(backup_dir)?;
    manifest.post_write_sha256 = Some(post_write_sha256.to_string());
    write_manifest_atomic(backup_dir, &manifest)?;
    Ok(manifest)
}

/// Restauro atomico (rollback):
/// 1) confirma Rekordbox e rekordboxAgent fechados
/// 2) valida SHA-256 + integridade do backup
/// 3) move `master.db` atual (+ sidecars) para quarentena (nunca apaga nem toca em `master.backup*`)
/// 4) repoe ficheiros do backup bit-exact e confirma SHA-256 e integridade finais.
pub fn restore_backup(
    backup_dir: &Path,
    quarantine_root: &Path,
    reason: &str,
) -> Result<RestoreReport, SafetyError> {
    assert_rekordbox_closed()?;
    let manifest = read_backup_manifest(backup_dir)?;
    if manifest.files.is_empty() {
        return Err(SafetyError::NotFound("manifesto sem ficheiros".into()));
    }

    let target_db = PathBuf::from(&manifest.source_db_path);
    let target_dir = target_db
        .parent()
        .ok_or_else(|| SafetyError::NotFound(target_db.display().to_string()))?;
    validate_isolated_dir(quarantine_root, &target_db)?;

    // 1) Validar SHA-256 de todos os ficheiros no backup ANTES de tocar na BD atual
    for entry in &manifest.files {
        let bk_file = backup_dir.join(&entry.name);
        if !bk_file.is_file() {
            return Err(SafetyError::NotFound(bk_file.display().to_string()));
        }
        let actual = sha256_file_hex(&bk_file)?;
        if actual != entry.sha256 {
            return Err(SafetyError::HashMismatch {
                file: bk_file.display().to_string(),
                expected: entry.sha256.clone(),
                actual,
            });
        }
    }

    let main_entry = &manifest.files[0];
    check_db_integrity(&backup_dir.join(&main_entry.name))?;

    // 2) Confirmar lock exclusivo sobre o destino se existir
    if target_db.is_file() {
        check_exclusive_lock(&target_db)?;
    }

    // 3) Mover master.db atual (+ sidecars) para quarentena
    let safe_reason: String = reason
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '_' || c == '-' { c } else { '_' })
        .collect();
    let q_dir = quarantine_root.join(format!("{}_{}_{}", next_backup_id(), safe_reason, manifest.backup_id));
    fs::create_dir_all(&q_dir)?;

    let main_name = &main_entry.name;
    let cur_main = target_dir.join(main_name);
    if cur_main.is_file() {
        move_to_quarantine(&cur_main, &q_dir.join(main_name))?;
    }
    for suffix in SIDECARS {
        let sidecar_name = format!("{main_name}{suffix}");
        let cur_sidecar = target_dir.join(&sidecar_name);
        if cur_sidecar.is_file() {
            move_to_quarantine(&cur_sidecar, &q_dir.join(&sidecar_name))?;
        }
    }

    // 4) Restaurar backup bit-exact
    for entry in &manifest.files {
        let src = backup_dir.join(&entry.name);
        let dst = target_dir.join(&entry.name);
        let (_, actual) = copy_file_verified(&src, &dst, false)?;
        if actual != entry.sha256 {
            return Err(SafetyError::HashMismatch {
                file: dst.display().to_string(),
                expected: entry.sha256.clone(),
                actual,
            });
        }
    }

    // 5) Confirmar integridade e hash final no destino restaurado
    check_db_integrity(&target_db)?;
    let final_sha = sha256_file_hex(&target_db)?;
    if final_sha != main_entry.sha256 {
        return Err(SafetyError::HashMismatch {
            file: target_db.display().to_string(),
            expected: main_entry.sha256.clone(),
            actual: final_sha,
        });
    }

    Ok(RestoreReport {
        backup_id: manifest.backup_id,
        restored_db_path: target_db.display().to_string(),
        restored_sha256: final_sha,
        quarantine_dir: q_dir.display().to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(prefix: &str) -> Self {
            let dir = std::env::temp_dir().join(format!(
                "truekeybox-safety-{prefix}-{}-{}",
                std::process::id(),
                next_backup_id()
            ));
            fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn latest_etapa0_snapshot_db() -> Option<PathBuf> {
        let snaps_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../etapa0/data/snapshots");
        let entries = fs::read_dir(&snaps_dir).ok()?;
        let mut dirs: Vec<PathBuf> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.is_dir() && p.join("master.db").is_file())
            .collect();
        dirs.sort();
        dirs.last().map(|d| d.join("master.db"))
    }

    #[test]
    fn detects_rekordbox_and_agent_process_names_case_insensitively() {
        assert!(is_blocking_rekordbox_process("rekordbox.exe"));
        assert!(is_blocking_rekordbox_process("Rekordbox.EXE"));
        assert!(is_blocking_rekordbox_process("rekordboxAgent.exe"));
        assert!(is_blocking_rekordbox_process("REKORDBOXAGENT"));
        assert!(!is_blocking_rekordbox_process("truekeybox.exe"));
        assert!(!is_blocking_rekordbox_process("explorer.exe"));
    }

    #[test]
    fn rejects_rekordbox_and_source_directories_for_backups() {
        let fake_db = Path::new(r"C:\tmp\sim-rb\master.db");
        assert!(matches!(
            validate_isolated_dir(Path::new(r"C:\Users\user\AppData\Roaming\Pioneer\rekordbox\backups"), fake_db),
            Err(SafetyError::InvalidDirectory(_))
        ));
        assert!(matches!(
            validate_isolated_dir(Path::new(r"C:\tmp\sim-rb\sub"), fake_db),
            Err(SafetyError::InvalidDirectory(_))
        ));
        assert!(validate_isolated_dir(Path::new(r"C:\tmp\truekeybox-backups"), fake_db).is_ok());
    }

    #[test]
    fn backup_integrity_and_manual_restore_with_quarantine_on_temp_snapshot() {
        let Some(snap_db) = latest_etapa0_snapshot_db() else {
            return; // Sem snapshot local (ex: CI) -> skip limpo
        };
        let work = TempDir::new("restore");
        let sim_rb = work.0.join("sim_rb");
        let backups_root = work.0.join("backups");
        let quarantine_root = work.0.join("quarantine");
        fs::create_dir_all(&sim_rb).unwrap();

        let test_db = sim_rb.join("master.db");
        fs::copy(&snap_db, &test_db).unwrap();
        let orig_sha = sha256_file_hex(&test_db).unwrap();

        // 1) Criar backup atomico pre-escrita
        let handle = create_pre_write_backup(
            &test_db,
            &backups_root,
            vec![PlannedChangeSummary {
                content_id: "test-1".into(),
                title: "Track One".into(),
                old_key_id: "0".into(),
                old_key: None,
                new_key_id: "520606343".into(),
                new_key: CanonicalKey::new(9, key_core::Mode::Minor),
                new_camelot: "8A".into(),
            }],
        )
        .expect("backup atomico deve passar");
        assert_eq!(handle.manifest.files[0].sha256, orig_sha);
        assert!(handle.backup_dir.join(MANIFEST_FILE).is_file());

        // 2) Simular alteracao/corrupcao na copia temporaria (nunca toca na master.db real)
        fs::write(&test_db, b"corrupted-copy-bytes").unwrap();
        let altered_sha = sha256_file_hex(&test_db).unwrap();
        assert_ne!(altered_sha, orig_sha);
        assert!(check_db_integrity(&test_db).is_err());

        // 3) Restauro manual via restore_backup
        let report = restore_backup(&handle.backup_dir, &quarantine_root, "manual_restore")
            .expect("restauro deve repor hash original");
        assert_eq!(report.restored_sha256, orig_sha);
        assert_eq!(sha256_file_hex(&test_db).unwrap(), orig_sha);
        let integrity = check_db_integrity(&test_db).unwrap();
        assert_eq!(integrity.cipher_error_count, 0);
        assert_eq!(integrity.quick_check, "ok");

        // 4) Confirmar que a versao alterada foi movida para quarentena (nao apagada)
        let quarantined = PathBuf::from(&report.quarantine_dir).join("master.db");
        assert!(quarantined.is_file());
        assert_eq!(sha256_file_hex(&quarantined).unwrap(), altered_sha);
    }

    #[test]
    fn restore_blocks_if_backup_hash_is_corrupted() {
        let Some(snap_db) = latest_etapa0_snapshot_db() else {
            return;
        };
        let work = TempDir::new("tampered");
        let sim_rb = work.0.join("sim_rb");
        let backups_root = work.0.join("backups");
        let quarantine_root = work.0.join("quarantine");
        fs::create_dir_all(&sim_rb).unwrap();

        let test_db = sim_rb.join("master.db");
        fs::copy(&snap_db, &test_db).unwrap();
        let orig_sha = sha256_file_hex(&test_db).unwrap();

        let handle = create_pre_write_backup(&test_db, &backups_root, vec![]).unwrap();
        // Corromper o ficheiro de backup
        fs::write(handle.backup_dir.join("master.db"), b"tampered").unwrap();

        let err = restore_backup(&handle.backup_dir, &quarantine_root, "test").unwrap_err();
        assert!(matches!(err, SafetyError::HashMismatch { .. }));
        // A BD alvo nao foi tocada nem movida para quarentena
        assert_eq!(sha256_file_hex(&test_db).unwrap(), orig_sha);
    }

    #[test]
    fn manifest_roundtrips_canonical_details_and_reads_legacy_etapa2_format() {
        let old_k = CanonicalKey::new(11, key_core::Mode::Major).unwrap(); // 1B
        let new_k = CanonicalKey::new(4, key_core::Mode::Minor).unwrap(); // 9A
        let manifest = BackupManifest {
            backup_id: "20261227T010000Z_1234_001".into(),
            created_at_utc: "2026-12-27T01:00:00Z".into(),
            source_db_path: r"C:\tmp\master.db".into(),
            files: vec![BackupFileEntry {
                name: "master.db".into(),
                size_bytes: 1024,
                sha256: "abc".into(),
            }],
            track_count: 1,
            changes: vec![PlannedChangeSummary {
                content_id: "99".into(),
                title: "Industrial Anthem".into(),
                old_key_id: "2693826130".into(),
                old_key: Some(old_k),
                new_key_id: "2025300388".into(),
                new_key: Some(new_k),
                new_camelot: "9A".into(),
            }],
            pre_integrity_ok: true,
            post_write_sha256: Some("def".into()),
        };

        let json = serde_json::to_string(&manifest).unwrap();
        let parsed: BackupManifest = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed.post_write_sha256.as_deref(), Some("def"));
        assert_eq!(parsed.changes[0].title, "Industrial Anthem");
        assert_eq!(parsed.changes[0].old_key, Some(old_k));
        assert_eq!(parsed.changes[0].new_key, Some(new_k));

        // Retrocompatibilidade: manifesto antigo da Etapa 2 sem `title`, `old_key` nem `new_key`
        let legacy_json = r#"{
            "backup_id": "20261226T120000Z_0001_000",
            "created_at_utc": "2026-12-26T12:00:00Z",
            "source_db_path": "C:\\tmp\\master.db",
            "files": [{"name": "master.db", "size_bytes": 512, "sha256": "aaa"}],
            "track_count": 1,
            "changes": [{
                "content_id": "42",
                "old_key_id": "2693826130",
                "new_key_id": "2025300388",
                "new_camelot": "9A"
            }],
            "pre_integrity_ok": true,
            "post_write_sha256": "bbb"
        }"#;
        let legacy: BackupManifest = serde_json::from_str(legacy_json).unwrap();
        assert_eq!(legacy.changes.len(), 1);
        assert_eq!(legacy.changes[0].title, "");
        assert_eq!(legacy.changes[0].old_key, None);
        assert_eq!(legacy.changes[0].new_key, None);
        assert_eq!(legacy.changes[0].resolved_new_key(), Some(new_k));
    }
}

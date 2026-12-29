//! Leitura da biblioteca Rekordbox 7.x via `rbox` (`OpenMode::ReadOnly`) e escrita segura
//! em lote de `djmdContent.KeyID` conforme o contrato validado nos Gates G3/G4/G6.

use key_core::{CanonicalKey, DjmdKeyMap};
use rbox::db::{ConnectionOptions, OpenMode};
use rbox::masterdb::DjmdContent;
use rbox::{locate_library, MasterDb, Model, ModelUpdate, PlaylistType};
use safety::{
    assert_rekordbox_closed, check_db_integrity, check_rekordbox_status, create_pre_write_backup,
    read_table_counts, restore_backup, set_backup_post_write_hash, sha256_file_hex,
    PlannedChangeSummary, SafetyError,
};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use thiserror::Error;

static TEMP_COPY_SEQ: AtomicU64 = AtomicU64::new(0);

#[derive(Debug, Error)]
pub enum LibraryError {
    #[error("master.db nao encontrada: {0}")]
    NotFound(String),
    #[error("erro de I/O: {0}")]
    Io(#[from] std::io::Error),
    #[error("erro rbox: {0}")]
    Rbox(String),
    #[error("erro de seguranca: {0}")]
    Safety(#[from] SafetyError),
    #[error("validacao pre-escrita falhou: {0}")]
    Validation(String),
    #[error("escrita falhou ({cause}); rollback automatico concluido com sucesso (quarentena: {quarantine_dir})")]
    WriteRolledBack {
        cause: String,
        backup_id: String,
        created_at_utc: String,
        backup_dir: String,
        backup_sha256: String,
        quarantine_dir: String,
    },
    #[error("ERRO CRITICO: escrita falhou ({cause}) e o rollback automatico tambem falhou ({rollback_error}); backup preservado em {backup_dir}")]
    WriteAndRollbackFailed {
        cause: String,
        rollback_error: String,
        backup_id: String,
        created_at_utc: String,
        backup_dir: String,
        backup_sha256: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct KeyChangeRequest {
    pub content_id: String,
    pub expected_old_key_id: String,
    pub target_key: CanonicalKey,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppliedKeyChange {
    pub content_id: String,
    pub old_key_id: String,
    pub new_key_id: String,
    pub new_camelot: String,
    pub old_track_info_updated: Option<String>,
    pub new_track_info_updated: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApplyOutcome {
    pub backup_id: String,
    pub created_at_utc: String,
    pub backup_dir: String,
    pub backup_sha256: String,
    pub post_write_sha256: String,
    pub applied_count: usize,
    pub changes: Vec<AppliedKeyChange>,
    pub pre_local_usn: i32,
    pub post_local_usn: i32,
    pub used_single_transaction: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrackSummary {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub folder_path: String,
    pub bpm_x100: Option<i64>,
    pub key_id: String,
    pub key_raw: Option<String>,
    pub key_canonical: Option<CanonicalKey>,
    pub key_camelot: Option<String>,
    pub comment: String,
    pub stock_date: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlaylistNode {
    pub id: String,
    pub parent_id: String,
    pub name: String,
    pub is_folder: bool,
    pub seq: i32,
    pub track_ids: Vec<String>,
    pub children: Vec<PlaylistNode>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LibrarySnapshot {
    pub db_path: String,
    pub opened_via_temp_copy: bool,
    pub rekordbox_running: bool,
    pub djmd_key_count: usize,
    pub local_track_count: usize,
    pub skipped_streaming_count: usize,
    pub skipped_smart_playlist_count: usize,
    pub playlist_tree: Vec<PlaylistNode>,
    pub recently_added_ids: Vec<String>,
    pub tracks: Vec<TrackSummary>,
}

pub struct RekordboxLibrary;

impl RekordboxLibrary {
    /// Resolve o caminho padrao da `master.db` via `options.json`.
    pub fn resolve_default_db_path() -> Result<PathBuf, LibraryError> {
        let loc = locate_library().map_err(|e| LibraryError::Rbox(e.to_string()))?;
        if !loc.available || !loc.db_path.is_file() {
            return Err(LibraryError::NotFound(loc.db_path.display().to_string()));
        }
        Ok(loc.db_path)
    }

    /// Localiza a `master.db` padrao via `options.json` (`rbox::locate_library`) e carrega em modo read-only.
    /// Se o Rekordbox ou `rekordboxAgent` estiver ativo, le a partir de uma copia temporaria segura.
    pub fn load_default() -> Result<LibrarySnapshot, LibraryError> {
        let db_path = Self::resolve_default_db_path()?;
        let running = check_rekordbox_status().is_running;
        Self::load_from_path_inner(&db_path, running, running)
    }

    /// Carrega uma `master.db` especifica em modo estritamente read-only.
    pub fn load_from_path(db_path: &Path, force_temp_copy: bool) -> Result<LibrarySnapshot, LibraryError> {
        if !db_path.is_file() {
            return Err(LibraryError::NotFound(db_path.display().to_string()));
        }
        let running = check_rekordbox_status().is_running;
        Self::load_from_path_inner(db_path, force_temp_copy || running, running)
    }

    fn load_from_path_inner(
        source_db: &Path,
        use_temp_copy: bool,
        rekordbox_running: bool,
    ) -> Result<LibrarySnapshot, LibraryError> {
        let _temp_guard: Option<TempDbCopy>;
        let open_path: PathBuf;
        if use_temp_copy {
            let copy = TempDbCopy::create(source_db)?;
            open_path = copy.db_path().to_path_buf();
            _temp_guard = Some(copy);
        } else {
            open_path = source_db.to_path_buf();
            _temp_guard = None;
        }

        let mut opts = ConnectionOptions::default();
        opts.open_mode = OpenMode::ReadOnly;
        let db = MasterDb::new_with_open_options(&open_path, &opts)
            .map_err(|e| LibraryError::Rbox(e.to_string()))?;

        // 1) djmdKey e djmdArtist -> mapeamento dinamico
        let raw_keys = db.get_keys().map_err(|e| LibraryError::Rbox(e.to_string()))?;
        let key_map = DjmdKeyMap::from_rows(raw_keys.into_iter().map(|k| (k.id, k.name)));
        let artists_by_id: HashMap<String, String> = db
            .get_artists()
            .map_err(|e| LibraryError::Rbox(e.to_string()))?
            .into_iter()
            .map(|a| (a.id, a.name))
            .collect();

        // 2) djmdContent -> filtrar estritamente ServiceID == 0 (apenas faixas locais)
        let raw_contents = db.get_contents().map_err(|e| LibraryError::Rbox(e.to_string()))?;
        let mut tracks = Vec::with_capacity(raw_contents.len());
        let mut local_ids = HashSet::with_capacity(raw_contents.len());
        let mut skipped_streaming_count = 0usize;

        for c in raw_contents {
            if c.service_id.unwrap_or(0) != 0 {
                skipped_streaming_count += 1;
                continue;
            }
            let key_id = c.key_id.unwrap_or_default();
            let (key_raw, key_canonical, key_camelot) = map_key_entry(&key_map, &key_id);
            let artist = c
                .artist_id
                .as_deref()
                .and_then(|aid| artists_by_id.get(aid))
                .cloned()
                .unwrap_or_default();
            local_ids.insert(c.id.clone());
            tracks.push(TrackSummary {
                id: c.id,
                title: c.title.unwrap_or_default(),
                artist,
                folder_path: c.folder_path.unwrap_or_default(),
                bpm_x100: c.bpm,
                key_id,
                key_raw,
                key_canonical,
                key_camelot,
                comment: c.commnt.unwrap_or_default(),
                stock_date: c.stock_date.unwrap_or_default(),
                created_at: c.created_at.to_string(),
            });
        }

        // 3) djmdPlaylist + djmdSongPlaylist (excluir Smart Playlists e CloudLibrarySync)
        let raw_playlists = db.get_playlists().map_err(|e| LibraryError::Rbox(e.to_string()))?;
        let mut nodes = Vec::with_capacity(raw_playlists.len());
        let mut skipped_smart_playlist_count = 0usize;

        for pl in raw_playlists {
            let has_smart_xml = pl.smart_list.as_deref().is_some_and(|s| !s.trim().is_empty());
            if has_smart_xml || matches!(pl.attribute, PlaylistType::SmartList | PlaylistType::CloudLibrarySync) {
                skipped_smart_playlist_count += 1;
                continue;
            }
            let is_folder = matches!(pl.attribute, PlaylistType::Folder);
            let track_ids = if is_folder {
                Vec::new()
            } else {
                let mut songs = db
                    .get_playlist_songs(&pl.id)
                    .map_err(|e| LibraryError::Rbox(e.to_string()))?;
                songs.sort_by_key(|s| s.track_no);
                songs
                    .into_iter()
                    .filter(|s| local_ids.contains(&s.content_id))
                    .map(|s| s.content_id)
                    .collect()
            };

            nodes.push(PlaylistNode {
                id: pl.id,
                parent_id: pl.parent_id,
                name: pl.name,
                is_folder,
                seq: pl.seq,
                track_ids,
                children: Vec::new(),
            });
        }

        let playlist_tree = build_playlist_tree(nodes);
        let recently_added_ids = sort_recently_added(&tracks);

        Ok(LibrarySnapshot {
            db_path: source_db.display().to_string(),
            opened_via_temp_copy: use_temp_copy,
            rekordbox_running,
            djmd_key_count: key_map.len(),
            local_track_count: tracks.len(),
            skipped_streaming_count,
            skipped_smart_playlist_count,
            playlist_tree,
            recently_added_ids,
            tracks,
        })
    }
}

/// Constroi arvore hierarquica de pastas e playlists normais (sem Smart Playlists).
pub fn build_playlist_tree(mut nodes: Vec<PlaylistNode>) -> Vec<PlaylistNode> {
    nodes.sort_by_key(|n| (n.seq, n.id.clone()));
    let mut by_parent: HashMap<String, Vec<PlaylistNode>> = HashMap::new();
    for node in nodes {
        by_parent.entry(node.parent_id.clone()).or_default().push(node);
    }

    fn attach(parent_id: &str, by_parent: &mut HashMap<String, Vec<PlaylistNode>>) -> Vec<PlaylistNode> {
        let mut list = by_parent.remove(parent_id).unwrap_or_default();
        for item in &mut list {
            item.children = attach(&item.id, by_parent);
        }
        list
    }

    let mut roots = attach("root", &mut by_parent);
    roots.extend(attach("0", &mut by_parent));
    roots.extend(attach("", &mut by_parent));
    let remaining_keys: Vec<String> = by_parent.keys().cloned().collect();
    for k in remaining_keys {
        if let Some(orphans) = by_parent.remove(&k) {
            roots.extend(orphans);
        }
    }
    roots.sort_by_key(|n| (n.seq, n.id.clone()));
    roots
}

pub const RECENTLY_ADDED_LIMIT: usize = 100;

/// Ordena IDs de faixas por "Adicionadas recentemente" (StockDate desc, desempate created_at desc),
/// limitado as ultimas `RECENTLY_ADDED_LIMIT` (100) faixas.
pub fn sort_recently_added(tracks: &[TrackSummary]) -> Vec<String> {
    let mut indexed: Vec<(&str, &str, &str)> = tracks
        .iter()
        .map(|t| (t.stock_date.as_str(), t.created_at.as_str(), t.id.as_str()))
        .collect();
    indexed.sort_by(|a, b| b.0.cmp(a.0).then_with(|| b.1.cmp(a.1)).then_with(|| b.2.cmp(a.2)));
    indexed.truncate(RECENTLY_ADDED_LIMIT);
    indexed.into_iter().map(|(_, _, id)| id.to_string()).collect()
}

/// Copia segura de `master.db` (+ `-wal`/`-shm` se existirem) para pasta temporaria isolada.
pub struct TempDbCopy {
    dir: PathBuf,
    db_path: PathBuf,
}

impl TempDbCopy {
    pub fn create(source_db: &Path) -> Result<Self, LibraryError> {
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let seq = TEMP_COPY_SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "truekeybox-ro-{}-{ts}-{seq}",
            std::process::id()
        ));
        std::fs::create_dir(&dir)?;

        let file_name = source_db
            .file_name()
            .ok_or_else(|| LibraryError::NotFound(source_db.display().to_string()))?;
        let dst_db = dir.join(file_name);
        std::fs::copy(source_db, &dst_db)?;

        for suffix in ["-wal", "-shm", "-journal"] {
            let sidecar_name = format!("{}{suffix}", file_name.to_string_lossy());
            let src_sidecar = source_db.with_file_name(&sidecar_name);
            if src_sidecar.is_file() {
                std::fs::copy(&src_sidecar, dir.join(&sidecar_name))?;
            }
        }

        Ok(Self { dir, db_path: dst_db })
    }

    pub fn db_path(&self) -> &Path {
        &self.db_path
    }
}

impl Drop for TempDbCopy {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

pub fn map_key_entry(map: &DjmdKeyMap, key_id: &str) -> (Option<String>, Option<CanonicalKey>, Option<String>) {
    if key_id.is_empty() || key_id == "0" {
        return (None, None, None);
    }
    match map.resolve_id(key_id) {
        Some(e) => (
            Some(e.scale_name.clone()),
            e.canonical,
            e.canonical.map(|k| k.to_camelot().to_string()),
        ),
        None => (None, None, None),
    }
}

fn increment_track_info_updated(current: Option<&str>) -> String {
    let cur: u64 = current
        .and_then(|s| s.trim().parse::<u64>().ok())
        .unwrap_or(0);
    cur.saturating_add(1).to_string()
}

#[derive(Debug)]
enum TxError {
    Diesel(diesel::result::Error),
    Msg(String),
}

impl From<diesel::result::Error> for TxError {
    fn from(err: diesel::result::Error) -> Self {
        Self::Diesel(err)
    }
}

impl std::fmt::Display for TxError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Diesel(e) => write!(f, "{e}"),
            Self::Msg(m) => write!(f, "{m}"),
        }
    }
}

#[derive(Debug, Clone, Copy)]
enum FaultInjection {
    None,
    #[cfg(test)]
    MidBatchInvalidId,
    #[cfg(test)]
    PostWriteCorruptDb,
}

/// Aplica um lote de alteracoes de Key na `master.db` seguindo o contrato G3/G4/G6:
/// 1) bloqueia se `rekordbox.exe` ou `rekordboxAgent.exe` estiver ativo
/// 2) valida alvos em modo `ReadOnly` (apenas `ServiceID == 0`, guarda otimista, `KeyID` Camelot existente em `djmdKey`)
/// 3) cria backup atomico pre-escrita validado com SHA-256 + `cipher_integrity_check` + `quick_check`
/// 4) escreve todas as faixas numa transacao unica via `DjmdContent::update_all` (`rbox::ModelUpdate`, mesmo motor de `update_content`)
/// 5) revalida integridade, contagens, USN e leitura dos `KeyID`s gravados
/// 6) qualquer falha dispara rollback automatico bit-exact a partir do backup.
pub fn apply_key_changes_safe(
    db_path: &Path,
    requests: &[KeyChangeRequest],
    backups_root: &Path,
    quarantine_root: &Path,
) -> Result<ApplyOutcome, LibraryError> {
    apply_key_changes_inner(db_path, requests, backups_root, quarantine_root, FaultInjection::None)
}

fn apply_key_changes_inner(
    db_path: &Path,
    requests: &[KeyChangeRequest],
    backups_root: &Path,
    quarantine_root: &Path,
    #[allow(unused_variables)] fault: FaultInjection,
) -> Result<ApplyOutcome, LibraryError> {
    assert_rekordbox_closed()?;
    if !db_path.is_file() {
        return Err(LibraryError::NotFound(db_path.display().to_string()));
    }
    if requests.is_empty() {
        return Err(LibraryError::Validation("lote vazio: nenhuma faixa para atualizar".into()));
    }
    let mut seen_ids = HashSet::with_capacity(requests.len());
    for req in requests {
        if !seen_ids.insert(req.content_id.as_str()) {
            return Err(LibraryError::Validation(format!(
                "faixa duplicada no lote: {}",
                req.content_id
            )));
        }
    }

    // 1) Pre-leitura e validacao em modo ReadOnly (fecha ligacao antes do backup exclusivo)
    let (planned, applied_meta, pre_counts, pre_local_usn) = {
        let mut ro_opts = ConnectionOptions::default();
        ro_opts.open_mode = OpenMode::ReadOnly;
        let db = MasterDb::new_with_open_options(db_path, &ro_opts)
            .map_err(|e| LibraryError::Rbox(e.to_string()))?;

        let raw_keys = db.get_keys().map_err(|e| LibraryError::Rbox(e.to_string()))?;
        let key_map = DjmdKeyMap::from_rows(raw_keys.into_iter().map(|k| (k.id, k.name)));
        let pre_local_usn = db.get_local_usn().map_err(|e| LibraryError::Rbox(e.to_string()))?;

        let mut planned: Vec<PlannedChangeSummary> = Vec::with_capacity(requests.len());
        let mut applied_meta: Vec<AppliedKeyChange> = Vec::with_capacity(requests.len());

        for req in requests {
            let target_key_id = key_map
                .target_id_for(req.target_key)
                .ok_or_else(|| {
                    LibraryError::Validation(format!(
                        "key de destino {} nao existe em djmdKey (nunca criamos linhas novas)",
                        req.target_key.to_camelot()
                    ))
                })?
                .to_string();

            let item = db
                .get_content_by_id(&req.content_id)
                .map_err(|e| LibraryError::Rbox(e.to_string()))?
                .ok_or_else(|| {
                    LibraryError::Validation(format!("faixa nao encontrada em djmdContent: {}", req.content_id))
                })?;

            if item.service_id.unwrap_or(0) != 0 {
                return Err(LibraryError::Validation(format!(
                    "faixa de streaming bloqueada (ServiceID != 0): {}",
                    req.content_id
                )));
            }

            let actual_old_key_id = item.key_id.clone().unwrap_or_default();
            if actual_old_key_id != req.expected_old_key_id {
                return Err(LibraryError::Validation(format!(
                    "guarda otimista falhou na faixa {}: KeyID esperado {:?}, atual {:?}",
                    req.content_id, req.expected_old_key_id, actual_old_key_id
                )));
            }

            let old_key = key_map.canonical_for_id(&actual_old_key_id);
            let title = item.title.clone().unwrap_or_default();
            let old_tiu = item.track_info_updated.clone();
            let new_tiu = increment_track_info_updated(old_tiu.as_deref());

            let camelot = req.target_key.to_camelot().to_string();
            planned.push(PlannedChangeSummary {
                content_id: req.content_id.clone(),
                title,
                old_key_id: actual_old_key_id.clone(),
                old_key,
                new_key_id: target_key_id.clone(),
                new_key: Some(req.target_key),
                new_camelot: camelot.clone(),
            });
            applied_meta.push(AppliedKeyChange {
                content_id: req.content_id.clone(),
                old_key_id: actual_old_key_id,
                new_key_id: target_key_id,
                new_camelot: camelot,
                old_track_info_updated: old_tiu,
                new_track_info_updated: new_tiu,
            });
        }

        drop(db);
        let pre_counts = read_table_counts(db_path)?;
        (planned, applied_meta, pre_counts, pre_local_usn)
    };

    // 2) Backup atomico pre-escrita validado
    let backup = create_pre_write_backup(db_path, backups_root, planned)?;
    let backup_sha256 = backup
        .manifest
        .files
        .first()
        .map(|f| f.sha256.clone())
        .ok_or_else(|| LibraryError::Validation("manifesto de backup sem ficheiro principal".into()))?;

    // 2.5) Fechar janela TOCTOU imediatamente antes de abrir master.db em modo ReadWrite
    assert_rekordbox_closed()?;
    let current_sha256 = sha256_file_hex(db_path)?;
    if current_sha256 != backup_sha256 {
        return Err(LibraryError::Safety(SafetyError::HashMismatch {
            file: db_path.display().to_string(),
            expected: backup_sha256,
            actual: current_sha256,
        }));
    }

    // 3) Escrita transacional + pos-verificacao (qualquer erro dispara rollback automatico bit-exact)
    let write_and_verify = || -> Result<(String, i32), String> {
        {
            let mut rw_opts = ConnectionOptions::default();
            rw_opts.open_mode = OpenMode::ReadWrite;
            let db = MasterDb::new_with_open_options(db_path, &rw_opts)
                .map_err(|e| format!("abrir master.db em escrita: {e}"))?;
            let mut conn = db
                .pool
                .get()
                .map_err(|e| format!("obter ligacao do pool: {e}"))?;

            // Transacao BEGIN IMMEDIATE: reler registos frescos de djmdContent e revalidar
            // a guarda otimista antes de aplicar cada alteracao.
            conn.immediate_transaction(|tx_conn| -> Result<(), TxError> {
                #[allow(unused_variables)]
                let total_reqs = requests.len();
                for (idx, (req, meta)) in requests.iter().zip(applied_meta.iter()).enumerate() {
                    let mut item = DjmdContent::find(tx_conn, &req.content_id)
                        .map_err(|e| {
                            TxError::Msg(format!(
                                "reler faixa {} em BEGIN IMMEDIATE: {e}",
                                req.content_id
                            ))
                        })?
                        .ok_or_else(|| {
                            TxError::Msg(format!(
                                "faixa {} desapareceu de djmdContent antes da escrita",
                                req.content_id
                            ))
                        })?;

                    if item.service_id.unwrap_or(0) != 0 {
                        return Err(TxError::Msg(format!(
                            "faixa de streaming bloqueada em BEGIN IMMEDIATE (ServiceID != 0): {}",
                            req.content_id
                        )));
                    }

                    let actual_old_key_id = item.key_id.clone().unwrap_or_default();
                    if actual_old_key_id != req.expected_old_key_id {
                        return Err(TxError::Msg(format!(
                            "guarda otimista falhou em BEGIN IMMEDIATE na faixa {}: KeyID esperado {:?}, atual {:?}",
                            req.content_id, req.expected_old_key_id, actual_old_key_id
                        )));
                    }

                    let new_tiu = increment_track_info_updated(item.track_info_updated.as_deref());
                    if new_tiu != meta.new_track_info_updated {
                        return Err(TxError::Msg(format!(
                            "TrackInfoUpdated alterado concorrentemente na faixa {}: esperado {:?}, atual {:?}",
                            req.content_id, meta.old_track_info_updated, item.track_info_updated
                        )));
                    }

                    item.key_id = Some(meta.new_key_id.clone());
                    item.track_info_updated = Some(new_tiu);

                    #[cfg(test)]
                    if matches!(fault, FaultInjection::MidBatchInvalidId) && idx + 1 == total_reqs {
                        item.id = "__nonexistent_fault_injection_id__".into();
                    }
                    #[cfg(not(test))]
                    let _ = idx;

                    ModelUpdate::update(item, tx_conn).map_err(|e| {
                        TxError::Msg(format!(
                            "atualizacao rbox DjmdContent::update falhou na faixa {}: {e}",
                            req.content_id
                        ))
                    })?;
                }
                Ok(())
            })
            .map_err(|e| format!("transacao BEGIN IMMEDIATE falhou: {e}"))?;

            drop(conn);
            drop(db);
        }

        #[cfg(test)]
        if matches!(fault, FaultInjection::PostWriteCorruptDb) {
            // Simula corrupcao apos commit para validar rollback automatico na pos-verificacao
            std::fs::write(db_path, b"corrupted-post-write-payload")
                .map_err(|e| format!("falha ao injetar corrupcao: {e}"))?;
        }

        // Pos-verificacao obrigatoria (SQLCipher + quick_check + contagens + USN + KeyIDs)
        check_db_integrity(db_path).map_err(|e| format!("pos-integridade falhou: {e}"))?;
        let post_counts =
            read_table_counts(db_path).map_err(|e| format!("ler contagens pos-escrita: {e}"))?;
        if post_counts != pre_counts {
            return Err(format!(
                "contagens de tabelas divergentes apos escrita: antes={pre_counts:?}, depois={post_counts:?}"
            ));
        }

        let post_local_usn = {
            let mut ro_opts = ConnectionOptions::default();
            ro_opts.open_mode = OpenMode::ReadOnly;
            let db = MasterDb::new_with_open_options(db_path, &ro_opts)
                .map_err(|e| format!("reabrir master.db em pos-verificacao: {e}"))?;

            let post_usn = db
                .get_local_usn()
                .map_err(|e| format!("ler localUpdateCount pos-escrita: {e}"))?;
            let applied_len_i32 = i32::try_from(applied_meta.len()).map_err(|_| {
                format!(
                    "numero de faixas aplicadas excede limite i32: {}",
                    applied_meta.len()
                )
            })?;
            let expected_usn = pre_local_usn.checked_add(applied_len_i32).ok_or_else(|| {
                format!(
                    "overflow ao calcular localUpdateCount esperado ({pre_local_usn} + {applied_len_i32})"
                )
            })?;
            if post_usn != expected_usn {
                return Err(format!(
                    "agentRegistry.localUpdateCount inesperado: esperado {expected_usn}, obtido {post_usn}"
                ));
            }

            for ch in &applied_meta {
                let row = db
                    .get_content_by_id(&ch.content_id)
                    .map_err(|e| format!("reler faixa {}: {e}", ch.content_id))?
                    .ok_or_else(|| format!("faixa {} desapareceu apos escrita", ch.content_id))?;
                if row.key_id.as_deref() != Some(ch.new_key_id.as_str()) {
                    return Err(format!(
                        "KeyID divergente em {}: esperado {}, obtido {:?}",
                        ch.content_id, ch.new_key_id, row.key_id
                    ));
                }
                if row.track_info_updated.as_deref() != Some(ch.new_track_info_updated.as_str()) {
                    return Err(format!(
                        "TrackInfoUpdated divergente em {}: esperado {}, obtido {:?}",
                        ch.content_id, ch.new_track_info_updated, row.track_info_updated
                    ));
                }
            }
            drop(db);
            post_usn
        };

        let post_sha = sha256_file_hex(db_path).map_err(|e| format!("hash pos-escrita: {e}"))?;
        set_backup_post_write_hash(&backup.backup_dir, &post_sha)
            .map_err(|e| format!("atualizar manifesto pos-escrita: {e}"))?;
        Ok((post_sha, post_local_usn))
    };

    match write_and_verify() {
        Ok((post_write_sha256, post_local_usn)) => Ok(ApplyOutcome {
            backup_id: backup.manifest.backup_id,
            created_at_utc: backup.manifest.created_at_utc,
            backup_dir: backup.backup_dir.display().to_string(),
            backup_sha256,
            post_write_sha256,
            applied_count: applied_meta.len(),
            changes: applied_meta,
            pre_local_usn,
            post_local_usn,
            used_single_transaction: true,
        }),
        Err(cause) => match restore_backup(&backup.backup_dir, db_path, quarantine_root, "auto_rollback") {
            Ok(report) => Err(LibraryError::WriteRolledBack {
                cause,
                backup_id: backup.manifest.backup_id,
                created_at_utc: backup.manifest.created_at_utc,
                backup_dir: backup.backup_dir.display().to_string(),
                backup_sha256,
                quarantine_dir: report.quarantine_dir,
            }),
            Err(rb_err) => Err(LibraryError::WriteAndRollbackFailed {
                cause,
                rollback_error: rb_err.to_string(),
                backup_id: backup.manifest.backup_id,
                created_at_utc: backup.manifest.created_at_utc,
                backup_dir: backup.backup_dir.display().to_string(),
                backup_sha256,
            }),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_nested_playlist_tree_in_seq_order() {
        let nodes = vec![
            PlaylistNode { id: "p2".into(), parent_id: "f1".into(), name: "Schranz".into(), is_folder: false, seq: 2, track_ids: vec!["t1".into()], children: vec![] },
            PlaylistNode { id: "f1".into(), parent_id: "root".into(), name: "Techno".into(), is_folder: true, seq: 1, track_ids: vec![], children: vec![] },
            PlaylistNode { id: "p1".into(), parent_id: "f1".into(), name: "Acid".into(), is_folder: false, seq: 1, track_ids: vec!["t2".into()], children: vec![] },
        ];
        let tree = build_playlist_tree(nodes);
        assert_eq!(tree.len(), 1);
        assert_eq!(tree[0].id, "f1");
        assert_eq!(tree[0].children.len(), 2);
        assert_eq!(tree[0].children[0].id, "p1");
        assert_eq!(tree[0].children[1].id, "p2");
    }

    #[test]
    fn sorts_recently_added_by_stock_date_then_created_at_desc() {
        let mk = |id: &str, stock: &str, created: &str| TrackSummary {
            id: id.into(),
            title: id.into(),
            artist: String::new(),
            folder_path: String::new(),
            bpm_x100: None,
            key_id: "0".into(),
            key_raw: None,
            key_canonical: None,
            key_camelot: None,
            comment: String::new(),
            stock_date: stock.into(),
            created_at: created.into(),
        };
        let tracks = vec![
            mk("old", "2025-01-01", "2025-01-01 10:00:00"),
            mk("mid", "2026-12-18", "2026-12-18 10:00:00"),
            mk("newest", "2026-12-18", "2026-12-18 22:45:44"),
        ];
        assert_eq!(sort_recently_added(&tracks), vec!["newest", "mid", "old"]);

        // Limite de 100 faixas mais recentes
        let many: Vec<TrackSummary> = (0..150)
            .map(|i| mk(&format!("t{i:03}"), &format!("2026-01-{:02}", (i % 28) + 1), &format!("2026-01-01 {:03}", i)))
            .collect();
        assert_eq!(sort_recently_added(&many).len(), RECENTLY_ADDED_LIMIT);
    }

    #[test]
    fn temp_db_copy_cleans_up_on_drop() {
        let src_dir = std::env::temp_dir().join(format!("truekeybox-src-test-{}", std::process::id()));
        std::fs::create_dir_all(&src_dir).unwrap();
        let src_db = src_dir.join("master.db");
        let src_wal = src_dir.join("master.db-wal");
        std::fs::write(&src_db, b"dummy-db").unwrap();
        std::fs::write(&src_wal, b"dummy-wal").unwrap();

        let copied_dir;
        {
            let copy = TempDbCopy::create(&src_db).unwrap();
            copied_dir = copy.db_path().parent().unwrap().to_path_buf();
            assert!(copy.db_path().is_file());
            assert!(copied_dir.join("master.db-wal").is_file());
        }
        assert!(!copied_dir.exists(), "temp dir must be deleted on Drop");
        let _ = std::fs::remove_dir_all(&src_dir);
    }

    #[test]
    fn temp_db_copy_generates_distinct_directories_for_consecutive_calls() {
        let src_dir = std::env::temp_dir().join(format!(
            "truekeybox-src-distinct-{}",
            std::process::id()
        ));
        std::fs::create_dir_all(&src_dir).unwrap();
        let src_db = src_dir.join("master.db");
        std::fs::write(&src_db, b"dummy-db").unwrap();

        let copy1 = TempDbCopy::create(&src_db).unwrap();
        let copy2 = TempDbCopy::create(&src_db).unwrap();
        let dir1 = copy1.db_path().parent().unwrap().to_path_buf();
        let dir2 = copy2.db_path().parent().unwrap().to_path_buf();
        assert_ne!(dir1, dir2, "chamadas seguidas devem gerar diretorios distintos");
        assert!(copy1.db_path().is_file());
        assert!(copy2.db_path().is_file());

        drop(copy1);
        assert!(!dir1.exists());
        assert!(copy2.db_path().is_file(), "Drop da copia 1 nao pode afetar a copia 2");
        drop(copy2);
        assert!(!dir2.exists());
        let _ = std::fs::remove_dir_all(&src_dir);
    }

    #[test]
    fn reads_etapa0_snapshot_copy_in_read_only_mode_if_present() {
        let snaps_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../etapa0/data/snapshots");
        let Ok(entries) = std::fs::read_dir(&snaps_dir) else {
            return; // Sem snapshot local (ex: CI) -> skip limpo
        };
        let mut dirs: Vec<PathBuf> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.is_dir() && p.join("master.db").is_file())
            .collect();
        dirs.sort();
        let Some(latest) = dirs.last() else {
            return;
        };

        // Testa leitura real via copia temporaria segura (mesmo caminho usado com RB aberto)
        let snap = RekordboxLibrary::load_from_path(&latest.join("master.db"), true)
            .expect("deve ler snapshot master.db em modo read-only");
        assert!(snap.opened_via_temp_copy);
        assert_eq!(snap.djmd_key_count, 50);
        assert_eq!(snap.local_track_count, 4214);
        assert_eq!(snap.skipped_streaming_count, 0);
        assert!(!snap.playlist_tree.is_empty());
        assert_eq!(snap.recently_added_ids.len(), RECENTLY_ADDED_LIMIT);
        // Confirmar ordenacao descendente de StockDate nos 2 primeiros registos
        let by_id: HashMap<&str, &TrackSummary> = snap.tracks.iter().map(|t| (t.id.as_str(), t)).collect();
        let first = by_id[snap.recently_added_ids[0].as_str()];
        let last = by_id[snap.recently_added_ids.last().unwrap().as_str()];
        assert!(first.stock_date >= last.stock_date);
    }

    struct TempWorkDir(PathBuf);

    impl TempWorkDir {
        fn new(label: &str) -> Self {
            let ts = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos();
            let dir = std::env::temp_dir().join(format!(
                "truekeybox-rblib-{label}-{}-{ts}",
                std::process::id()
            ));
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
    }

    impl Drop for TempWorkDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn latest_etapa0_snapshot() -> Option<PathBuf> {
        let snaps_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../etapa0/data/snapshots");
        let entries = std::fs::read_dir(&snaps_dir).ok()?;
        let mut dirs: Vec<PathBuf> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.is_dir() && p.join("master.db").is_file())
            .collect();
        dirs.sort();
        dirs.last().map(|d| d.join("master.db"))
    }

    fn pick_three_requests(db_path: &Path) -> Vec<KeyChangeRequest> {
        let mut ro = ConnectionOptions::default();
        ro.open_mode = OpenMode::ReadOnly;
        let db = MasterDb::new_with_open_options(db_path, &ro).unwrap();
        let key_map = DjmdKeyMap::from_rows(db.get_keys().unwrap().into_iter().map(|k| (k.id, k.name)));
        let contents = db.get_contents().unwrap();

        let targets = [
            key_core::CanonicalKey::new(9, key_core::Mode::Minor).unwrap(), // 8A
            key_core::CanonicalKey::new(4, key_core::Mode::Minor).unwrap(), // 9A
            key_core::CanonicalKey::new(5, key_core::Mode::Minor).unwrap(), // 4A
        ];

        // Escolhe 3 faixas locais: idealmente 1 com Camelot, 1 com Classic, 1 sem key ('0')
        let mut picked = Vec::new();
        let mut used = HashSet::new();
        let predicates: [fn(&DjmdKeyMap, &DjmdContent) -> bool; 3] = [
            |km, c| {
                c.key_id
                    .as_deref()
                    .and_then(|id| km.resolve_id(id))
                    .is_some_and(|e| e.style == Some(key_core::KeyStyle::Camelot))
            },
            |km, c| {
                c.key_id
                    .as_deref()
                    .and_then(|id| km.resolve_id(id))
                    .is_some_and(|e| e.style == Some(key_core::KeyStyle::Classic))
            },
            |_, c| c.key_id.as_deref().unwrap_or("0") == "0",
        ];

        for (pred, base_target) in predicates.into_iter().zip(targets) {
            if let Some(c) = contents
                .iter()
                .find(|c| c.service_id.unwrap_or(0) == 0 && !used.contains(&c.id) && pred(&key_map, c))
            {
                let cur_canon = c.key_id.as_deref().and_then(|id| key_map.canonical_for_id(id));
                let target = if cur_canon == Some(base_target) {
                    key_core::CanonicalKey::new(7, key_core::Mode::Minor).unwrap() // 6A
                } else {
                    base_target
                };
                used.insert(c.id.clone());
                picked.push(KeyChangeRequest {
                    content_id: c.id.clone(),
                    expected_old_key_id: c.key_id.clone().unwrap_or_default(),
                    target_key: target,
                });
            }
        }
        assert_eq!(picked.len(), 3, "deve selecionar 3 faixas locais distintas no snapshot");
        picked
    }

    #[test]
    fn batch_write_matches_g3_g4_contract_and_preserves_all_other_columns_and_tables() {
        let Some(snap_db) = latest_etapa0_snapshot() else {
            return;
        };
        let work = TempWorkDir::new("g3g4");
        let sim_rb = work.0.join("sim_rb");
        let backups = work.0.join("backups");
        let quarantine = work.0.join("quarantine");
        std::fs::create_dir_all(&sim_rb).unwrap();
        let test_db = sim_rb.join("master.db");
        std::fs::copy(&snap_db, &test_db).unwrap();
        let orig_sha = sha256_file_hex(&test_db).unwrap();

        let requests = pick_three_requests(&test_db);

        // Snapshot completo pre-escrita (todas as linhas de djmdContent, djmdKey, agentRegistry)
        let (before_contents, before_keys, before_registry, before_usn) = {
            let mut ro = ConnectionOptions::default();
            ro.open_mode = OpenMode::ReadOnly;
            let db = MasterDb::new_with_open_options(&test_db, &ro).unwrap();
            (
                db.get_contents().unwrap(),
                db.get_keys().unwrap(),
                db.get_agent_registries().unwrap(),
                db.get_local_usn().unwrap(),
            )
        };
        assert_eq!(before_keys.len(), 50);

        // Executar escrita segura em lote (em transacao unica)
        let outcome = apply_key_changes_safe(&test_db, &requests, &backups, &quarantine)
            .expect("escrita segura em lote deve passar");
        assert!(outcome.used_single_transaction);
        assert_eq!(outcome.applied_count, 3);
        assert_eq!(outcome.backup_sha256, orig_sha);
        assert_ne!(outcome.post_write_sha256, orig_sha);
        assert_eq!(outcome.pre_local_usn, before_usn);
        assert_eq!(outcome.post_local_usn, before_usn + 3);

        // Manifesto deve conter detalhes canonicos por faixa e post_write_sha256
        let manifest = safety::read_backup_manifest(Path::new(&outcome.backup_dir)).unwrap();
        assert_eq!(manifest.post_write_sha256.as_deref(), Some(outcome.post_write_sha256.as_str()));
        assert_eq!(manifest.changes.len(), 3);
        for (ch, req) in manifest.changes.iter().zip(requests.iter()) {
            assert_eq!(ch.content_id, req.content_id);
            assert_eq!(ch.new_key, Some(req.target_key));
        }

        // Integridade SQLCipher + quick_check
        let integrity = check_db_integrity(&test_db).unwrap();
        assert_eq!(integrity.cipher_error_count, 0);
        assert_eq!(integrity.quick_check, "ok");

        // Verificacao exata coluna a coluna contra o snapshot pre-escrita
        let (after_contents, after_keys, after_registry, after_usn) = {
            let mut ro = ConnectionOptions::default();
            ro.open_mode = OpenMode::ReadOnly;
            let db = MasterDb::new_with_open_options(&test_db, &ro).unwrap();
            (
                db.get_contents().unwrap(),
                db.get_keys().unwrap(),
                db.get_agent_registries().unwrap(),
                db.get_local_usn().unwrap(),
            )
        };

        // djmdKey rigorosamente intacta (50 linhas iguais)
        assert_eq!(after_keys.len(), 50);
        assert_eq!(after_keys, before_keys);

        // agentRegistry: apenas localUpdateCount.int_1 incrementado em +3
        assert_eq!(after_usn, before_usn + 3);
        let before_reg_map: HashMap<_, _> = before_registry.iter().map(|r| (r.registry_id.as_str(), r)).collect();
        for r in &after_registry {
            let prev = before_reg_map[r.registry_id.as_str()];
            if r.registry_id == "localUpdateCount" {
                assert_eq!(r.int_1, Some(before_usn + 3));
                let mut normalized = r.clone();
                normalized.int_1 = prev.int_1;
                assert_eq!(&normalized, prev);
            } else {
                assert_eq!(r, prev);
            }
        }

        // djmdContent: apenas as 3 faixas alteradas, e apenas KeyID, TrackInfoUpdated (+1), rb_local_usn e updated_at
        let key_map = DjmdKeyMap::from_rows(after_keys.iter().map(|k| (k.id.clone(), k.name.clone())));
        let before_map: HashMap<_, _> = before_contents.iter().map(|c| (c.id.as_str(), c)).collect();
        let req_map: HashMap<_, _> = requests.iter().map(|r| (r.content_id.as_str(), r)).collect();
        assert_eq!(after_contents.len(), before_contents.len());

        for after in &after_contents {
            let before = before_map[after.id.as_str()];
            if let Some(req) = req_map.get(after.id.as_str()) {
                let expected_kid = key_map.target_id_for(req.target_key).unwrap();
                let expected_tiu = increment_track_info_updated(before.track_info_updated.as_deref());
                assert_eq!(after.key_id.as_deref(), Some(expected_kid));
                assert_eq!(after.track_info_updated.as_deref(), Some(expected_tiu.as_str()));
                assert!(after.rb_local_usn.unwrap_or(0) > before_usn);
                assert!(after.rb_local_usn.unwrap_or(0) <= before_usn + 3);
                assert!(after.updated_at >= before.updated_at);

                // Repor apenas as 4 colunas do contrato G3 -> todas as outras 74 colunas tem de ser identicas
                let mut normalized = after.clone();
                normalized.key_id = before.key_id.clone();
                normalized.track_info_updated = before.track_info_updated.clone();
                normalized.rb_local_usn = before.rb_local_usn;
                normalized.updated_at = before.updated_at;
                assert_eq!(&normalized, before, "coluna extra alterada na faixa {}", after.id);
            } else {
                assert_eq!(after, before, "faixa nao selecionada foi alterada: {}", after.id);
            }
        }

        // Restauro manual via restore_backup repoe SHA-256 bit-exact original e quarentena a alterada
        let report = restore_backup(
            Path::new(&outcome.backup_dir),
            &test_db,
            &quarantine,
            "manual_restore",
        )
        .expect("restauro manual deve passar");
        assert_eq!(report.restored_sha256, orig_sha);
        assert_eq!(sha256_file_hex(&test_db).unwrap(), orig_sha);
        let q_file = PathBuf::from(&report.quarantine_dir).join("master.db");
        assert!(q_file.is_file());
        assert_eq!(sha256_file_hex(&q_file).unwrap(), outcome.post_write_sha256);
    }

    #[test]
    fn mid_batch_and_post_write_failures_trigger_bit_exact_automatic_rollback() {
        let Some(snap_db) = latest_etapa0_snapshot() else {
            return;
        };

        for (label, fault) in [
            ("mid_batch", FaultInjection::MidBatchInvalidId),
            ("post_write", FaultInjection::PostWriteCorruptDb),
        ] {
            let work = TempWorkDir::new(label);
            let sim_rb = work.0.join("sim_rb");
            let backups = work.0.join("backups");
            let quarantine = work.0.join("quarantine");
            std::fs::create_dir_all(&sim_rb).unwrap();
            let test_db = sim_rb.join("master.db");
            std::fs::copy(&snap_db, &test_db).unwrap();
            let orig_sha = sha256_file_hex(&test_db).unwrap();

            let requests = pick_three_requests(&test_db);
            let err = apply_key_changes_inner(&test_db, &requests, &backups, &quarantine, fault)
                .expect_err("falha injetada deve falhar e acionar rollback");

            match err {
                LibraryError::WriteRolledBack { quarantine_dir, backup_sha256, .. } => {
                    assert_eq!(backup_sha256, orig_sha);
                    assert!(Path::new(&quarantine_dir).join("master.db").is_file());
                }
                other => panic!("esperava WriteRolledBack em {label}, obtive: {other}"),
            }

            // A copia da master.db voltou bit-exact ao estado inicial e passa integridade
            assert_eq!(sha256_file_hex(&test_db).unwrap(), orig_sha);
            let integrity = check_db_integrity(&test_db).unwrap();
            assert_eq!(integrity.cipher_error_count, 0);
            assert_eq!(integrity.quick_check, "ok");
        }
    }

    #[test]
    fn increment_track_info_updated_saturates_instead_of_overflowing() {
        assert_eq!(increment_track_info_updated(None), "1");
        assert_eq!(increment_track_info_updated(Some("41")), "42");
        assert_eq!(
            increment_track_info_updated(Some(&u64::MAX.to_string())),
            u64::MAX.to_string()
        );
    }
}

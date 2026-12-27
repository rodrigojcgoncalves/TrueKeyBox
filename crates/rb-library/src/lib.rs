//! Modulo estritamente read-only para leitura da biblioteca Rekordbox 7.x via `rbox`.
//! ZERO operacoes de escrita na `master.db` (apenas `OpenMode::ReadOnly`).

use key_core::{CanonicalKey, DjmdKeyMap};
use rbox::db::{ConnectionOptions, OpenMode};
use rbox::{is_rekordbox_running, locate_library, MasterDb, PlaylistType};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum LibraryError {
    #[error("master.db nao encontrada: {0}")]
    NotFound(String),
    #[error("erro de I/O: {0}")]
    Io(#[from] std::io::Error),
    #[error("erro rbox: {0}")]
    Rbox(String),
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
    /// Localiza a `master.db` padrao via `options.json` (`rbox::locate_library`) e carrega em modo read-only.
    /// Se o Rekordbox estiver aberto, le automaticamente a partir de uma copia temporaria segura.
    pub fn load_default() -> Result<LibrarySnapshot, LibraryError> {
        let loc = locate_library().map_err(|e| LibraryError::Rbox(e.to_string()))?;
        if !loc.available || !loc.db_path.is_file() {
            return Err(LibraryError::NotFound(loc.db_path.display().to_string()));
        }
        let running = is_rekordbox_running();
        Self::load_from_path_inner(&loc.db_path, running, running)
    }

    /// Carrega uma `master.db` especifica em modo estritamente read-only.
    pub fn load_from_path(db_path: &Path, force_temp_copy: bool) -> Result<LibrarySnapshot, LibraryError> {
        if !db_path.is_file() {
            return Err(LibraryError::NotFound(db_path.display().to_string()));
        }
        let running = is_rekordbox_running();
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

/// Ordena IDs de faixas por "Adicionadas recentemente" (StockDate desc, desempate created_at desc).
pub fn sort_recently_added(tracks: &[TrackSummary]) -> Vec<String> {
    let mut indexed: Vec<(&str, &str, &str)> = tracks
        .iter()
        .map(|t| (t.stock_date.as_str(), t.created_at.as_str(), t.id.as_str()))
        .collect();
    indexed.sort_by(|a, b| b.0.cmp(a.0).then_with(|| b.1.cmp(a.1)).then_with(|| b.2.cmp(a.2)));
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
        let dir = std::env::temp_dir().join(format!("keybox-ro-{}-{ts}", std::process::id()));
        std::fs::create_dir_all(&dir)?;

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
    }

    #[test]
    fn temp_db_copy_cleans_up_on_drop() {
        let src_dir = std::env::temp_dir().join(format!("keybox-src-test-{}", std::process::id()));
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
        assert_eq!(snap.recently_added_ids.len(), 4214);
        // Confirmar ordenacao descendente de StockDate nos 2 primeiros registos
        let by_id: HashMap<&str, &TrackSummary> = snap.tracks.iter().map(|t| (t.id.as_str(), t)).collect();
        let first = by_id[snap.recently_added_ids[0].as_str()];
        let last = by_id[snap.recently_added_ids.last().unwrap().as_str()];
        assert!(first.stock_date >= last.stock_date);
    }
}

//! Cache local de analise da aplicacao (`app.db` SQLite nao encriptado).
//! Nunca e guardada na pasta do Rekordbox.

use key_core::{CanonicalKey, Mode};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::time::{Duration, UNIX_EPOCH};
use thiserror::Error;

const PARTIAL_HASH_BYTES: u64 = 1024 * 1024; // 1 MiB inicio + 1 MiB fim

#[derive(Debug, Error)]
pub enum StoreError {
    #[error("caminho invalido para app.db (nao pode ficar dentro da pasta do Rekordbox): {0}")]
    InvalidPath(String),
    #[error("erro de I/O: {0}")]
    Io(#[from] std::io::Error),
    #[error("erro SQLite: {0}")]
    Sqlite(#[from] rusqlite::Error),
    #[error("erro JSON: {0}")]
    Json(#[from] serde_json::Error),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TopKeyCandidate {
    pub camelot: String,
    pub confidence: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CachedAnalysis {
    pub fingerprint: String,
    pub model_id: String,
    pub pipeline_version: String,
    pub key: CanonicalKey,
    pub camelot: String,
    pub confidence: f32,
    pub margin: f32,
    pub top3: Vec<TopKeyCandidate>,
    pub duration_s: f32,
    pub analyzed_at_utc: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupRecord {
    pub backup_id: String,
    pub created_at_utc: String,
    pub source_db_path: String,
    pub backup_dir: String,
    pub backup_sha256: String,
    pub post_write_sha256: Option<String>,
    pub track_count: usize,
    pub status: String,
    pub detail: Option<String>,
}

pub struct AppStore {
    conn: Connection,
}

impl AppStore {
    pub fn open(db_path: &Path) -> Result<Self, StoreError> {
        let norm = db_path.to_string_lossy().to_ascii_lowercase().replace('\\', "/");
        if norm.contains("/pioneer/rekordbox/") || norm.ends_with("master.db") {
            return Err(StoreError::InvalidPath(db_path.display().to_string()));
        }
        if let Some(parent) = db_path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)?;
            }
        }
        let conn = Connection::open(db_path)?;
        Self::init(conn)
    }

    pub fn open_in_memory() -> Result<Self, StoreError> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(conn: Connection) -> Result<Self, StoreError> {
        conn.busy_timeout(Duration::from_secs(5))?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             CREATE TABLE IF NOT EXISTS analysis_cache (
                 fingerprint TEXT NOT NULL,
                 model_id TEXT NOT NULL,
                 pipeline_version TEXT NOT NULL,
                 canonical_tonic INTEGER NOT NULL,
                 canonical_mode TEXT NOT NULL,
                 camelot TEXT NOT NULL,
                 confidence REAL NOT NULL,
                 margin REAL NOT NULL,
                 top3_json TEXT NOT NULL,
                 duration_s REAL NOT NULL,
                 analyzed_at_utc TEXT NOT NULL,
                 PRIMARY KEY (fingerprint, model_id, pipeline_version)
             );
             CREATE TABLE IF NOT EXISTS content_link (
                 content_id TEXT PRIMARY KEY,
                 fingerprint TEXT NOT NULL,
                 updated_at_utc TEXT NOT NULL
             );
             CREATE INDEX IF NOT EXISTS idx_content_link_fp ON content_link(fingerprint);
             CREATE TABLE IF NOT EXISTS backup_history (
                 backup_id TEXT PRIMARY KEY,
                 created_at_utc TEXT NOT NULL,
                 source_db_path TEXT NOT NULL,
                 backup_dir TEXT NOT NULL,
                 backup_sha256 TEXT NOT NULL,
                 post_write_sha256 TEXT,
                 track_count INTEGER NOT NULL,
                 status TEXT NOT NULL,
                 detail TEXT
             );
             CREATE INDEX IF NOT EXISTS idx_backup_history_created ON backup_history(created_at_utc DESC);",
        )?;
        Ok(Self { conn })
    }

    pub fn put_analysis(&self, rec: &CachedAnalysis) -> Result<(), StoreError> {
        let mode_str = match rec.key.mode {
            Mode::Major => "M",
            Mode::Minor => "m",
        };
        let top3_json = serde_json::to_string(&rec.top3)?;
        self.conn.execute(
            "INSERT OR REPLACE INTO analysis_cache
             (fingerprint, model_id, pipeline_version, canonical_tonic, canonical_mode,
              camelot, confidence, margin, top3_json, duration_s, analyzed_at_utc)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                rec.fingerprint,
                rec.model_id,
                rec.pipeline_version,
                rec.key.tonic() as i64,
                mode_str,
                rec.camelot,
                rec.confidence as f64,
                rec.margin as f64,
                top3_json,
                rec.duration_s as f64,
                rec.analyzed_at_utc,
            ],
        )?;
        Ok(())
    }

    pub fn link_content(&self, content_id: &str, fingerprint: &str, updated_at_utc: &str) -> Result<(), StoreError> {
        self.conn.execute(
            "INSERT OR REPLACE INTO content_link (content_id, fingerprint, updated_at_utc)
             VALUES (?1, ?2, ?3)",
            params![content_id, fingerprint, updated_at_utc],
        )?;
        Ok(())
    }

    pub fn get_by_fingerprint(
        &self,
        fingerprint: &str,
        model_id: &str,
        pipeline_version: &str,
    ) -> Result<Option<CachedAnalysis>, StoreError> {
        let row = self
            .conn
            .query_row(
                "SELECT fingerprint, model_id, pipeline_version, canonical_tonic, canonical_mode,
                        camelot, confidence, margin, top3_json, duration_s, analyzed_at_utc
                 FROM analysis_cache
                 WHERE fingerprint = ?1 AND model_id = ?2 AND pipeline_version = ?3",
                params![fingerprint, model_id, pipeline_version],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, i64>(3)?,
                        r.get::<_, String>(4)?,
                        r.get::<_, String>(5)?,
                        r.get::<_, f64>(6)?,
                        r.get::<_, f64>(7)?,
                        r.get::<_, String>(8)?,
                        r.get::<_, f64>(9)?,
                        r.get::<_, String>(10)?,
                    ))
                },
            )
            .optional()?;

        let Some((fp, mid, pv, tonic, mode_s, camelot, conf, margin, top3_s, dur, ts)) = row else {
            return Ok(None);
        };
        let Ok(tonic_u8) = u8::try_from(tonic) else {
            return Ok(None);
        };
        if tonic_u8 >= 12 {
            return Ok(None);
        }
        let mode = match mode_s.as_str() {
            "M" => Mode::Major,
            "m" => Mode::Minor,
            _ => return Ok(None),
        };
        let Some(key) = CanonicalKey::new(tonic_u8, mode) else {
            return Ok(None);
        };
        let top3: Vec<TopKeyCandidate> = serde_json::from_str(&top3_s)?;
        Ok(Some(CachedAnalysis {
            fingerprint: fp,
            model_id: mid,
            pipeline_version: pv,
            key,
            camelot,
            confidence: conf as f32,
            margin: margin as f32,
            top3,
            duration_s: dur as f32,
            analyzed_at_utc: ts,
        }))
    }

    pub fn get_by_content_id(
        &self,
        content_id: &str,
        model_id: &str,
        pipeline_version: &str,
    ) -> Result<Option<CachedAnalysis>, StoreError> {
        let fp: Option<String> = self
            .conn
            .query_row(
                "SELECT fingerprint FROM content_link WHERE content_id = ?1",
                params![content_id],
                |r| r.get(0),
            )
            .optional()?;
        match fp {
            Some(f) => self.get_by_fingerprint(&f, model_id, pipeline_version),
            None => Ok(None),
        }
    }

    pub fn record_backup(&self, rec: &BackupRecord) -> Result<(), StoreError> {
        self.conn.execute(
            "INSERT OR REPLACE INTO backup_history
             (backup_id, created_at_utc, source_db_path, backup_dir, backup_sha256,
              post_write_sha256, track_count, status, detail)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                rec.backup_id,
                rec.created_at_utc,
                rec.source_db_path,
                rec.backup_dir,
                rec.backup_sha256,
                rec.post_write_sha256,
                rec.track_count as i64,
                rec.status,
                rec.detail,
            ],
        )?;
        Ok(())
    }

    pub fn update_backup_status(
        &self,
        backup_id: &str,
        status: &str,
        post_write_sha256: Option<&str>,
        detail: Option<&str>,
    ) -> Result<(), StoreError> {
        self.conn.execute(
            "UPDATE backup_history
             SET status = ?2,
                 post_write_sha256 = COALESCE(?3, post_write_sha256),
                 detail = COALESCE(?4, detail)
             WHERE backup_id = ?1",
            params![backup_id, status, post_write_sha256, detail],
        )?;
        Ok(())
    }

    pub fn get_backup(&self, backup_id: &str) -> Result<Option<BackupRecord>, StoreError> {
        self.conn
            .query_row(
                "SELECT backup_id, created_at_utc, source_db_path, backup_dir, backup_sha256,
                        post_write_sha256, track_count, status, detail
                 FROM backup_history WHERE backup_id = ?1",
                params![backup_id],
                row_to_backup_record,
            )
            .optional()
            .map_err(StoreError::from)
    }

    pub fn list_backups(&self, limit: usize) -> Result<Vec<BackupRecord>, StoreError> {
        let mut stmt = self.conn.prepare(
            "SELECT backup_id, created_at_utc, source_db_path, backup_dir, backup_sha256,
                    post_write_sha256, track_count, status, detail
             FROM backup_history
             ORDER BY created_at_utc DESC, backup_id DESC
             LIMIT ?1",
        )?;
        let rows = stmt
            .query_map(params![limit as i64], row_to_backup_record)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    }

    /// Devolve `true` se existir algum backup mais recente no historico do que `(created_at_utc, backup_id)`.
    pub fn has_newer_backup(&self, backup_id: &str, created_at_utc: &str) -> Result<bool, StoreError> {
        let count: i64 = self.conn.query_row(
            "SELECT COUNT(*) FROM backup_history
             WHERE backup_id != ?1
               AND (created_at_utc > ?2 OR (created_at_utc = ?2 AND backup_id > ?1))",
            params![backup_id, created_at_utc],
            |r| r.get(0),
        )?;
        Ok(count > 0)
    }
}

fn row_to_backup_record(r: &rusqlite::Row<'_>) -> rusqlite::Result<BackupRecord> {
    Ok(BackupRecord {
        backup_id: r.get(0)?,
        created_at_utc: r.get(1)?,
        source_db_path: r.get(2)?,
        backup_dir: r.get(3)?,
        backup_sha256: r.get(4)?,
        post_write_sha256: r.get(5)?,
        track_count: r.get::<_, i64>(6)?.max(0) as usize,
        status: r.get(7)?,
        detail: r.get(8)?,
    })
}

/// Deduplica IDs preservando a primeira ocorrencia (para playlists sobrepostas).
pub fn deduplicate_ids<I, S>(ids: I) -> Vec<String>
where
    I: IntoIterator<Item = S>,
    S: Into<String>,
{
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for id in ids {
        let s = id.into();
        if seen.insert(s.clone()) {
            out.push(s);
        }
    }
    out
}

/// SHA-256 integral de um ficheiro (usado para `model_id` do `skey.onnx`).
pub fn sha256_file_hex(path: &Path) -> Result<String, StoreError> {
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

/// Impressao digital rapida: caminho normalizado + tamanho + mtime + SHA-256 do 1.o e ultimo 1 MiB.
pub fn compute_file_fingerprint(path: &Path) -> Result<String, StoreError> {
    let meta = std::fs::metadata(path)?;
    let size = meta.len();
    let mtime_ns = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0);

    let norm_path = path.to_string_lossy().replace('\\', "/").to_ascii_lowercase();

    let mut file = File::open(path)?;
    let mut content_hasher = Sha256::new();
    if size <= PARTIAL_HASH_BYTES * 2 {
        let mut buf = vec![0u8; size as usize];
        file.read_exact(&mut buf)?;
        content_hasher.update(&buf);
    } else {
        let mut head = vec![0u8; PARTIAL_HASH_BYTES as usize];
        file.read_exact(&mut head)?;
        content_hasher.update(&head);

        file.seek(SeekFrom::End(-(PARTIAL_HASH_BYTES as i64)))?;
        let mut tail = vec![0u8; PARTIAL_HASH_BYTES as usize];
        file.read_exact(&mut tail)?;
        content_hasher.update(&tail);
    }
    let partial_hex = hex_lower(&content_hasher.finalize());

    let mut outer = Sha256::new();
    outer.update(norm_path.as_bytes());
    outer.update(b"|");
    outer.update(size.to_le_bytes());
    outer.update(b"|");
    outer.update(mtime_ns.to_le_bytes());
    outer.update(b"|");
    outer.update(partial_hex.as_bytes());
    Ok(hex_lower(&outer.finalize()))
}

fn hex_lower(bytes: &[u8]) -> String {
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        use std::fmt::Write;
        let _ = write!(&mut s, "{b:02x}");
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_rec(fp: &str, model_id: &str, pipe: &str) -> CachedAnalysis {
        let key = CanonicalKey::new(9, Mode::Minor).unwrap();
        CachedAnalysis {
            fingerprint: fp.into(),
            model_id: model_id.into(),
            pipeline_version: pipe.into(),
            key,
            camelot: "8A".into(),
            confidence: 0.81,
            margin: 0.65,
            top3: vec![
                TopKeyCandidate { camelot: "8A".into(), confidence: 0.81 },
                TopKeyCandidate { camelot: "9A".into(), confidence: 0.16 },
            ],
            duration_s: 312.5,
            analyzed_at_utc: "2026-12-23T21:45:00Z".into(),
        }
    }

    #[test]
    fn rejects_rekordbox_folder_for_app_db() {
        let bad = Path::new(r"C:\Users\user\AppData\Roaming\Pioneer\rekordbox\app.db");
        assert!(matches!(AppStore::open(bad), Err(StoreError::InvalidPath(_))));
    }

    #[test]
    fn cache_roundtrip_content_link_and_invalidation() {
        let store = AppStore::open_in_memory().unwrap();
        let rec = sample_rec("fp1", "model-sha-1", "v1-win30-step15");
        store.put_analysis(&rec).unwrap();
        store.link_content("track-1", "fp1", "2026-12-23T21:45:00Z").unwrap();
        store.link_content("track-dup", "fp1", "2026-12-23T21:45:01Z").unwrap();

        let hit = store.get_by_content_id("track-1", "model-sha-1", "v1-win30-step15").unwrap().unwrap();
        assert_eq!(hit.camelot, "8A");
        assert_eq!(hit.top3.len(), 2);

        // Segunda faixa com o mesmo fingerprint reutiliza a mesma entrada da cache
        let hit2 = store.get_by_content_id("track-dup", "model-sha-1", "v1-win30-step15").unwrap().unwrap();
        assert_eq!(hit2.fingerprint, "fp1");

        // Mudar model_id ou pipeline_version invalida a entrada
        assert!(store.get_by_fingerprint("fp1", "model-sha-2", "v1-win30-step15").unwrap().is_none());
        assert!(store.get_by_fingerprint("fp1", "model-sha-1", "v2-win30-step15").unwrap().is_none());
    }

    #[test]
    fn fingerprint_detects_head_and_tail_changes_on_large_files() {
        let dir = std::env::temp_dir().join(format!("truekeybox-fp-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("big.bin");
        let mut data = vec![0x11u8; (PARTIAL_HASH_BYTES as usize) * 2 + 4096];
        std::fs::write(&p, &data).unwrap();
        let fp1 = compute_file_fingerprint(&p).unwrap();

        // Alterar byte no ultimo MiB
        let last = data.len() - 10;
        data[last] = 0x99;
        std::fs::write(&p, &data).unwrap();
        let fp2 = compute_file_fingerprint(&p).unwrap();
        assert_ne!(fp1, fp2);

        // Alterar byte no primeiro MiB
        data[10] = 0x77;
        std::fs::write(&p, &data).unwrap();
        let fp3 = compute_file_fingerprint(&p).unwrap();
        assert_ne!(fp2, fp3);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn deduplicates_ids_preserving_order() {
        assert_eq!(
            deduplicate_ids(["a", "b", "a", "c", "b"]),
            vec!["a", "b", "c"]
        );
    }

    #[test]
    fn backup_history_records_lists_and_updates_status() {
        let store = AppStore::open_in_memory().unwrap();
        let rec1 = BackupRecord {
            backup_id: "bk-1".into(),
            created_at_utc: "2026-12-27T01:00:00Z".into(),
            source_db_path: r"C:\tmp\master.db".into(),
            backup_dir: r"C:\tmp\backups\bk-1".into(),
            backup_sha256: "aaa".into(),
            post_write_sha256: Some("bbb".into()),
            track_count: 3,
            status: "applied".into(),
            detail: None,
        };
        let rec2 = BackupRecord {
            backup_id: "bk-2".into(),
            created_at_utc: "2026-12-27T02:00:00Z".into(),
            source_db_path: r"C:\tmp\master.db".into(),
            backup_dir: r"C:\tmp\backups\bk-2".into(),
            backup_sha256: "ccc".into(),
            post_write_sha256: None,
            track_count: 5,
            status: "rolled_back_auto".into(),
            detail: Some("post-check failed".into()),
        };
        store.record_backup(&rec1).unwrap();
        store.record_backup(&rec2).unwrap();

        let list = store.list_backups(10).unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].backup_id, "bk-2");
        assert_eq!(list[1].backup_id, "bk-1");

        store
            .update_backup_status("bk-1", "restored", None, Some(r"C:\tmp\q\1"))
            .unwrap();
        let updated = store.get_backup("bk-1").unwrap().unwrap();
        assert_eq!(updated.status, "restored");
        assert_eq!(updated.post_write_sha256.as_deref(), Some("bbb"));
        assert_eq!(updated.detail.as_deref(), Some(r"C:\tmp\q\1"));

        assert!(store.has_newer_backup("bk-1", &rec1.created_at_utc).unwrap());
        assert!(!store.has_newer_backup("bk-2", &rec2.created_at_utc).unwrap());
    }

    #[test]
    fn rejects_out_of_range_tonic_instead_of_truncating() {
        let store = AppStore::open_in_memory().unwrap();
        let insert_raw = |fp: &str, tonic: i64, mode: &str| {
            store
                .conn
                .execute(
                    "INSERT INTO analysis_cache
                     (fingerprint, model_id, pipeline_version, canonical_tonic, canonical_mode,
                      camelot, confidence, margin, top3_json, duration_s, analyzed_at_utc)
                     VALUES (?1, 'm1', 'p1', ?2, ?3, '8B', 0.9, 0.5, '[]', 200.0, '2026-12-28T00:00:00Z')",
                    params![fp, tonic, mode],
                )
                .unwrap();
        };

        // 256 truncava para 0 (C) com `tonic as u8`; tem de ser rejeitado
        insert_raw("fp-256", 256, "M");
        insert_raw("fp-neg", -1, "m");
        insert_raw("fp-12", 12, "M");
        insert_raw("fp-max", i64::MAX, "m");
        insert_raw("fp-bad-mode", 0, "X");
        insert_raw("fp-valid", 0, "M");

        assert!(store.get_by_fingerprint("fp-256", "m1", "p1").unwrap().is_none());
        assert!(store.get_by_fingerprint("fp-neg", "m1", "p1").unwrap().is_none());
        assert!(store.get_by_fingerprint("fp-12", "m1", "p1").unwrap().is_none());
        assert!(store.get_by_fingerprint("fp-max", "m1", "p1").unwrap().is_none());
        assert!(store.get_by_fingerprint("fp-bad-mode", "m1", "p1").unwrap().is_none());

        let valid = store.get_by_fingerprint("fp-valid", "m1", "p1").unwrap().unwrap();
        assert_eq!(valid.key, CanonicalKey::new(0, Mode::Major).unwrap());
    }
}

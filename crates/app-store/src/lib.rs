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
use std::time::UNIX_EPOCH;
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
             CREATE INDEX IF NOT EXISTS idx_content_link_fp ON content_link(fingerprint);",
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
                rec.key.tonic as i64,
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
        let mode = if mode_s == "M" { Mode::Major } else { Mode::Minor };
        let Some(key) = CanonicalKey::new(tonic as u8, mode) else {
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
        let dir = std::env::temp_dir().join(format!("keybox-fp-test-{}", std::process::id()));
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
}

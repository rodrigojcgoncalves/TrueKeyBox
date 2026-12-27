export type Mode = "Major" | "Minor";

export interface CanonicalKey {
  tonic: number;
  mode: Mode;
}

export type KeyNotation = "camelot" | "classic" | "openkey";
export type QuickFilter = "all" | "divergent" | "high" | "low";

export interface TrackSummary {
  id: string;
  title: string;
  artist: string;
  folder_path: string;
  bpm_x100: number | null;
  key_id: string;
  key_raw: string | null;
  key_canonical: CanonicalKey | null;
  key_camelot: string | null;
  comment: string;
  stock_date: string;
  created_at: string;
}

export interface PlaylistNode {
  id: string;
  parent_id: string;
  name: string;
  is_folder: boolean;
  seq: number;
  track_ids: string[];
  children: PlaylistNode[];
}

export interface LibrarySnapshot {
  db_path: string;
  opened_via_temp_copy: boolean;
  rekordbox_running: boolean;
  djmd_key_count: number;
  local_track_count: number;
  skipped_streaming_count: number;
  skipped_smart_playlist_count: number;
  playlist_tree: PlaylistNode[];
  recently_added_ids: string[];
  tracks: TrackSummary[];
}

export interface TopKeyCandidate {
  camelot: string;
  confidence: number;
}

export interface TrackAnalysisEvent {
  content_id: string;
  from_cache: boolean;
  key: CanonicalKey | null;
  camelot: string | null;
  confidence: number | null;
  margin: number | null;
  top3: TopKeyCandidate[];
  duration_s: number | null;
  error: string | null;
}

export interface ProgressEvent {
  completed: number;
  total: number;
  from_cache: number;
  content_id: string;
}

export interface BatchSummary {
  total: number;
  from_cache: number;
  analyzed: number;
  errors: number;
  cancelled: boolean;
}

export interface RekordboxStatus {
  is_running: boolean;
  processes: string[];
  checked_at_utc: string;
}

export interface KeyChangeRequest {
  content_id: string;
  expected_old_key_id: string;
  target_key: CanonicalKey;
}

export interface AppliedKeyChange {
  content_id: string;
  old_key_id: string;
  new_key_id: string;
  new_camelot: string;
  old_track_info_updated: string | null;
  new_track_info_updated: string;
}

export interface ApplyOutcome {
  backup_id: string;
  created_at_utc: string;
  backup_dir: string;
  backup_sha256: string;
  post_write_sha256: string;
  applied_count: number;
  changes: AppliedKeyChange[];
  pre_local_usn: number;
  post_local_usn: number;
  used_single_transaction: boolean;
}

export interface BackupRecord {
  backup_id: string;
  created_at_utc: string;
  source_db_path: string;
  backup_dir: string;
  backup_sha256: string;
  post_write_sha256: string | null;
  track_count: number;
  status: string;
  detail: string | null;
}

export interface RestoreReport {
  backup_id: string;
  restored_db_path: string;
  restored_sha256: string;
  quarantine_dir: string;
}

const CAMELOT_MAJOR = ["8B", "3B", "10B", "5B", "12B", "7B", "2B", "9B", "4B", "11B", "6B", "1B"];
const CAMELOT_MINOR = ["5A", "12A", "7A", "2A", "9A", "4A", "11A", "6A", "1A", "8A", "3A", "10A"];
const CLASSIC_MAJOR = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];
const CLASSIC_MINOR = ["Cm", "Dbm", "Dm", "Ebm", "Em", "Fm", "F#m", "Gm", "Abm", "Am", "Bbm", "Bm"];
const OPENKEY_MAJOR = ["1d", "8d", "3d", "10d", "5d", "12d", "7d", "2d", "9d", "4d", "11d", "6d"];
const OPENKEY_MINOR = ["10m", "5m", "12m", "7m", "2m", "9m", "4m", "11m", "6m", "1m", "8m", "3m"];

const CAMELOT_TO_CANON = new Map<string, CanonicalKey>();
for (let t = 0; t < 12; t++) {
  CAMELOT_TO_CANON.set(CAMELOT_MAJOR[t], { tonic: t, mode: "Major" });
  CAMELOT_TO_CANON.set(CAMELOT_MINOR[t], { tonic: t, mode: "Minor" });
}

export const SUPPORTED_EXTS = new Set(["wav", "aif", "aiff", "flac", "mp3"]);

export function formatCanonicalKey(key: CanonicalKey | null, notation: KeyNotation): string {
  if (!key) return "—";
  if (notation === "camelot") {
    return key.mode === "Major" ? CAMELOT_MAJOR[key.tonic] : CAMELOT_MINOR[key.tonic];
  }
  if (notation === "classic") {
    return key.mode === "Major" ? CLASSIC_MAJOR[key.tonic] : CLASSIC_MINOR[key.tonic];
  }
  return key.mode === "Major" ? OPENKEY_MAJOR[key.tonic] : OPENKEY_MINOR[key.tonic];
}

export function formatCamelotInNotation(camelot: string | null, notation: KeyNotation): string {
  if (!camelot) return "—";
  const c = CAMELOT_TO_CANON.get(camelot);
  return c ? formatCanonicalKey(c, notation) : camelot;
}

export function keysEqual(a: CanonicalKey | null, b: CanonicalKey | null): boolean {
  if (!a || !b) return false;
  return a.tonic === b.tonic && a.mode === b.mode;
}

export function extractExt(folderPath: string): string {
  const idx = folderPath.lastIndexOf(".");
  if (idx < 0 || idx === folderPath.length - 1) return "";
  return folderPath.slice(idx + 1).toLowerCase();
}

export function isSupportedFormat(folderPath: string): boolean {
  return SUPPORTED_EXTS.has(extractExt(folderPath));
}

export function parseCommentKey(comment: string): CanonicalKey | null {
  if (!comment) return null;
  const m = comment.match(/^\s*(0?(?:1[0-2]|[1-9])[ABab])(?:\s|$|[-–/|])/);
  if (!m) return null;
  const raw = m[1];
  const cam = `${parseInt(raw.slice(0, -1), 10)}${raw.slice(-1).toUpperCase()}`;
  return CAMELOT_TO_CANON.get(cam) ?? null;
}

export function shouldAutoPreselect(
  track: TrackSummary,
  analysis: TrackAnalysisEvent | undefined,
  threshold: number,
): boolean {
  if (!analysis || analysis.error || !analysis.key || analysis.confidence === null) return false;
  if (!isSupportedFormat(track.folder_path)) return false;
  if (analysis.confidence < threshold) return false;
  if (!track.key_canonical) return false;
  return !keysEqual(track.key_canonical, analysis.key);
}

import type { Language, Strings } from "./i18n";

export type Mode = "Major" | "Minor";

export interface CanonicalKey {
  tonic: number;
  mode: Mode;
}

export type KeyNotation = "camelot" | "classic" | "openkey";
export type QuickFilter = "all" | "unanalyzed" | "divergent" | "high" | "low";
export type ThemeMode = "light" | "dark";

export type SortKey =
  | "title"
  | "artist"
  | "fmt"
  | "bpm"
  | "currentKey"
  | "newKey"
  | "confidence"
  | "comment"
  | "status";

export type SortDirection = "asc" | "desc";

export interface SortState {
  key: SortKey;
  direction: SortDirection;
}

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

export interface CloseBlockedEvent {
  operation: "analysis" | "write" | "restore";
}

export type PreviewStatus = "playing" | "paused" | "stopped";

export interface PreviewStateEvent {
  trackId: string | null;
  status: PreviewStatus;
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

export interface BackupChangeDetail {
  content_id: string;
  title: string;
  old_key_id: string;
  old_key: CanonicalKey | null;
  new_key_id: string;
  new_key: CanonicalKey | null;
  new_camelot: string;
}

export interface BackupDetails {
  backup_id: string;
  created_at_utc: string;
  backup_sha256: string;
  post_write_sha256: string | null;
  changes: BackupChangeDetail[];
  has_subsequent_db_changes: boolean;
}

export interface VisibleColumns {
  artist: boolean;
  top3: boolean;
  comment: boolean;
}

export interface UserPrefs {
  language: Language;
  theme: ThemeMode;
  notation: KeyNotation;
  threshold: number;
  columns: VisibleColumns;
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
export const PREVIEWABLE_EXTS = new Set(["wav", "aif", "aiff", "flac", "mp3", "m4a"]);

export function camelotToCanonical(camelot: string | null | undefined): CanonicalKey | null {
  if (!camelot) return null;
  return CAMELOT_TO_CANON.get(camelot.trim().toUpperCase()) ?? null;
}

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
  const c = camelotToCanonical(camelot);
  return c ? formatCanonicalKey(c, notation) : camelot;
}

/** Devolve o numero da roda Camelot (1..12) e modo (A/B) para colorizacao harmonica consistente. */
export function getCamelotPosition(key: CanonicalKey | null): { num: number; letter: "A" | "B" } | null {
  if (!key) return null;
  const cam = key.mode === "Major" ? CAMELOT_MAJOR[key.tonic] : CAMELOT_MINOR[key.tonic];
  if (!cam) return null;
  const letter = cam.endsWith("B") ? "B" : "A";
  const num = parseInt(cam.slice(0, -1), 10);
  if (Number.isNaN(num) || num < 1 || num > 12) return null;
  return { num, letter };
}

/** Indice numerico musical para ordenacao correta conforme a notacao ativa (1A..12B, 1d..12m, C..Bm). */
export function getKeySortRank(key: CanonicalKey | null, notation: KeyNotation): number | null {
  if (!key) return null;
  if (notation === "camelot") {
    const pos = getCamelotPosition(key);
    if (!pos) return null;
    return pos.num * 2 + (pos.letter === "A" ? 0 : 1);
  }
  if (notation === "openkey") {
    const ok = formatCanonicalKey(key, "openkey");
    const num = parseInt(ok.slice(0, -1), 10);
    if (Number.isNaN(num)) return null;
    const isMinor = ok.endsWith("m");
    return num * 2 + (isMinor ? 1 : 0);
  }
  return key.tonic * 2 + (key.mode === "Major" ? 0 : 1);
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

export function isPreviewableFormat(folderPath: string): boolean {
  return PREVIEWABLE_EXTS.has(extractExt(folderPath));
}

export function parseCommentKey(comment: string): CanonicalKey | null {
  if (!comment) return null;
  const m = comment.match(/^\s*(0?(?:1[0-2]|[1-9])[ABab])(?:\s|$|[-–/|])/);
  if (!m) return null;
  const raw = m[1];
  const cam = `${parseInt(raw.slice(0, -1), 10)}${raw.slice(-1).toUpperCase()}`;
  return CAMELOT_TO_CANON.get(cam) ?? null;
}

export function getEffectiveNewKey(
  analysis: TrackAnalysisEvent | undefined,
  manualOverride?: CanonicalKey,
): CanonicalKey | null {
  if (!analysis || analysis.error) return null;
  if (manualOverride) return manualOverride;
  return analysis.key ?? camelotToCanonical(analysis.camelot);
}

export function formatAnalysisError(rawError: string, t: Strings): string {
  const lower = rawError.toLowerCase();
  if (
    lower.includes("os error 2") ||
    lower.includes("os error 3") ||
    lower.includes("cannot find the file") ||
    lower.includes("cannot find the path") ||
    lower.includes("nao consegue encontrar") ||
    lower.includes("não consegue encontrar") ||
    lower.includes("no such file") ||
    lower.includes("not found") ||
    lower.includes("nao encontrada")
  ) {
    return t.table.errorFileNotFound;
  }
  if (
    lower.includes("os error 5") ||
    lower.includes("access is denied") ||
    lower.includes("acesso negado") ||
    lower.includes("permission denied")
  ) {
    return t.table.errorPermissionDenied;
  }
  if (lower.includes("erro de reamostragem") || lower.includes("sample rate")) {
    return t.table.errorUnsupportedSampleRate;
  }
  if (lower.includes("audio vazio") || lower.includes("silencioso")) {
    return t.table.errorSilentAudio;
  }
  if (
    lower.includes("erro ao descodificar") ||
    lower.includes("decode") ||
    lower.includes("unsupported") ||
    lower.includes("corrupt")
  ) {
    return t.table.errorInvalidFormat;
  }
  return t.table.errorGeneric(rawError);
}

export function isHighConfidenceDivergent(
  track: TrackSummary,
  analysis: TrackAnalysisEvent | undefined,
  threshold: number,
  manualOverride?: CanonicalKey,
): boolean {
  const effectiveKey = getEffectiveNewKey(analysis, manualOverride);
  if (!analysis || !effectiveKey || analysis.confidence === null) return false;
  if (!isSupportedFormat(track.folder_path)) return false;
  if (!manualOverride && analysis.confidence < threshold) return false;
  if (!track.key_canonical) return false;
  return !keysEqual(track.key_canonical, effectiveKey);
}

function detectDefaultTheme(): ThemeMode {
  try {
    if (window.matchMedia?.("(prefers-color-scheme: light)").matches) {
      return "light";
    }
  } catch {
    // Fallback escuro se matchMedia nao estiver disponivel
  }
  return "dark";
}

export function applyTheme(theme: ThemeMode): void {
  document.documentElement.setAttribute("data-theme", theme);
}

export function applyLanguage(language: Language): void {
  document.documentElement.lang = language;
}

const PREFS_STORAGE_KEY_LEGACY_V1 = "keybox:prefs:v1";
const PREFS_STORAGE_KEY_LEGACY_V2 = "keybox:prefs:v2";
const PREFS_STORAGE_KEY = "truekeybox:prefs:v2";

const DEFAULT_COLUMNS: VisibleColumns = {
  artist: true,
  top3: false,
  comment: false,
};

export function loadUserPrefs(): UserPrefs {
  const defaultTheme = detectDefaultTheme();
  const parseBase = (raw: string | null) => {
    if (!raw) return null;
    try {
      return JSON.parse(raw) as Partial<UserPrefs>;
    } catch {
      return null;
    }
  };

  try {
    const current = parseBase(window.localStorage.getItem(PREFS_STORAGE_KEY));
    const legacyV2 = parseBase(window.localStorage.getItem(PREFS_STORAGE_KEY_LEGACY_V2));
    const legacyV1 = parseBase(window.localStorage.getItem(PREFS_STORAGE_KEY_LEGACY_V1));
    // Fallback na 1.a abertura apos rebrand: preserva tema, notacao, limiar e colunas; idioma padrao 'en'
    const v2Source = current ?? legacyV2;
    const source = v2Source ?? legacyV1;
    const language: Language =
      current?.language === "pt" || current?.language === "en" ? current.language : "en";
    const theme: ThemeMode =
      source?.theme === "light" || source?.theme === "dark" ? source.theme : defaultTheme;
    const notation: KeyNotation =
      source?.notation === "classic" || source?.notation === "openkey" || source?.notation === "camelot"
        ? source.notation
        : "camelot";
    const threshold =
      typeof source?.threshold === "number" && Number.isFinite(source.threshold)
        ? Math.min(0.95, Math.max(0.4, Math.round(source.threshold * 20) / 20))
        : 0.65;
    const cols = v2Source?.columns;
    const prefs: UserPrefs = {
      language,
      theme,
      notation,
      threshold,
      columns: {
        artist: typeof cols?.artist === "boolean" ? cols.artist : DEFAULT_COLUMNS.artist,
        top3: typeof cols?.top3 === "boolean" ? cols.top3 : DEFAULT_COLUMNS.top3,
        comment: typeof cols?.comment === "boolean" ? cols.comment : DEFAULT_COLUMNS.comment,
      },
    };
    applyTheme(prefs.theme);
    applyLanguage(prefs.language);
    return prefs;
  } catch {
    const fallback: UserPrefs = {
      language: "en",
      theme: defaultTheme,
      notation: "camelot",
      threshold: 0.65,
      columns: { ...DEFAULT_COLUMNS },
    };
    applyTheme(fallback.theme);
    applyLanguage(fallback.language);
    return fallback;
  }
}

export function saveUserPrefs(prefs: UserPrefs): void {
  applyTheme(prefs.theme);
  applyLanguage(prefs.language);
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignora erros de quota ou modo privado
  }
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Sidebar, type ActiveView } from "./components/Sidebar";
import { ReviewTable } from "./components/ReviewTable";
import { SettingsDrawer, type SettingsTabId } from "./components/SettingsDrawer";
import { BackupsModal } from "./components/BackupsModal";
import { BrandMark } from "./components/BrandMark";
import { KeyBadge } from "./components/KeyBadge";
import { STRINGS } from "./i18n";
import {
  checkForUpdates,
  GITHUB_BUG_REPORT_URL,
  GITHUB_RELEASES_LATEST_URL,
  openGithubUrl,
  type UpdateCheckResult,
} from "./updates";
import {
  extractExt,
  formatCanonicalKey,
  getEffectiveNewKey,
  getKeySortRank,
  isHighConfidenceDivergent,
  isSupportedFormat,
  keysEqual,
  loadUserPrefs,
  parseCommentKey,
  saveUserPrefs,
  type ApplyOutcome,
  type BackupRecord,
  type BatchSummary,
  type CanonicalKey,
  type CloseBlockedEvent,
  type KeyChangeRequest,
  type LibrarySnapshot,
  type PlaylistNode,
  type PreviewStateEvent,
  type ProgressEvent,
  type QuickFilter,
  type RekordboxStatus,
  type RestoreReport,
  type SortDirection,
  type SortKey,
  type SortState,
  type TrackAnalysisEvent,
  type TrackSummary,
  type UserPrefs,
} from "./types";

const LARGE_BATCH_THRESHOLD = 200;
const RB_POLL_INTERVAL_MS = 4000;

interface ActionNotice {
  kind: "ok" | "err";
  text: string;
  backupId?: string;
}

function findPlaylistById(nodes: PlaylistNode[], id: string): PlaylistNode | null {
  for (const n of nodes) {
    if (n.id === id) return n;
    const hit = findPlaylistById(n.children, id);
    if (hit) return hit;
  }
  return null;
}

function SearchIcon() {
  return (
    <svg className="search-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-3.5-3.5" />
    </svg>
  );
}

function PlayIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polygon points="6 4 20 12 6 20 6 4" />
    </svg>
  );
}

function StopIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="6" y="6" width="12" height="12" rx="2" />
    </svg>
  );
}

function PauseIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="6" y="5" width="4" height="14" rx="1" />
      <rect x="14" y="5" width="4" height="14" rx="1" />
    </svg>
  );
}

function ArrowRightIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  );
}

function compareNullable<T>(
  a: T | null,
  b: T | null,
  dir: SortDirection,
  cmp: (x: T, y: T) => number,
): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  const res = cmp(a, b);
  return dir === "asc" ? res : -res;
}

function statusSortRank(
  track: TrackSummary,
  analysis: TrackAnalysisEvent | undefined,
  effectiveKey: CanonicalKey | null,
  activeTrackId: string | null,
): number {
  if (activeTrackId === track.id) return 0;
  if (!isSupportedFormat(track.folder_path)) return 6;
  if (analysis?.error) return 5;
  if (effectiveKey) {
    if (!keysEqual(track.key_canonical, effectiveKey)) return 1;
    return analysis?.from_cache ? 3 : 2;
  }
  return 4;
}

export default function App() {
  const [library, setLibrary] = useState<LibrarySnapshot | null>(null);
  const [loadingLib, setLoadingLib] = useState(true);
  const [libError, setLibError] = useState<string | null>(null);

  const [activeView, setActiveView] = useState<ActiveView | null>(null);
  const [prefs, setPrefs] = useState<UserPrefs>(() => loadUserPrefs());
  const [quickFilter, setQuickFilter] = useState<QuickFilter>("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SortState | null>(null);

  const [analyses, setAnalyses] = useState<Record<string, TrackAnalysisEvent>>({});
  const [manualKeyOverrides, setManualKeyOverrides] = useState<Record<string, CanonicalKey>>({});
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [analyzing, setAnalyzing] = useState(false);
  const [activeSingleTrackId, setActiveSingleTrackId] = useState<string | null>(null);
  const [progress, setProgress] = useState<ProgressEvent | null>(null);
  const [lastSummary, setLastSummary] = useState<BatchSummary | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [pendingLargeBatchIds, setPendingLargeBatchIds] = useState<string[] | null>(null);

  const [rbStatus, setRbStatus] = useState<RekordboxStatus | null>(null);
  const rbCheckInFlight = useRef(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTabId>("general");
  const [confirmApplyOpen, setConfirmApplyOpen] = useState(false);
  const [applying, setApplying] = useState(false);
  const [backupsOpen, setBackupsOpen] = useState(false);
  const [initialExpandedBackupId, setInitialExpandedBackupId] = useState<string | null>(null);
  const [backups, setBackups] = useState<BackupRecord[]>([]);
  const [loadingBackups, setLoadingBackups] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [actionNotice, setActionNotice] = useState<ActionNotice | null>(null);
  const [closeConfirmOpen, setCloseConfirmOpen] = useState(false);
  const [closingAfterCancel, setClosingAfterCancel] = useState(false);
  const [closeBlockedNotice, setCloseBlockedNotice] = useState<"write" | "restore" | null>(null);
  const [previewState, setPreviewState] = useState<PreviewStateEvent>({
    trackId: null,
    status: "stopped",
  });

  const { language, theme, notation, threshold, columns } = prefs;
  const t = STRINGS[language];

  function handleUpdatePrefs(next: UserPrefs) {
    setPrefs(next);
    saveUserPrefs(next);
  }

  function handleToggleTheme() {
    handleUpdatePrefs({ ...prefs, theme: theme === "dark" ? "light" : "dark" });
  }

  const stopPreviewSilent = useCallback(() => {
    setPreviewState({ trackId: null, status: "stopped" });
    void invoke<PreviewStateEvent>("preview_stop").catch(() => {
      // Ignora se o motor ja estiver parado
    });
  }, []);

  function handleSelectView(view: ActiveView) {
    stopPreviewSilent();
    setActiveView(view);
    setSelectedIds(new Set());
    setSort(null);
  }

  function handleToggleSort(key: SortKey) {
    setSort((prev) => {
      if (!prev || prev.key !== key) return { key, direction: "asc" };
      if (prev.direction === "asc") return { key, direction: "desc" };
      return null;
    });
  }

  const refreshRbStatus = useCallback(
    async (silent = false): Promise<RekordboxStatus | null> => {
      if (rbCheckInFlight.current) return null;
      rbCheckInFlight.current = true;
      try {
        const status = await invoke<RekordboxStatus>("check_rekordbox_status");
        setRbStatus(status);
        return status;
      } catch (e) {
        if (!silent) {
          setActionNotice({ kind: "err", text: STRINGS[language].notices.rbCheckError(String(e)) });
        }
        return null;
      } finally {
        rbCheckInFlight.current = false;
      }
    },
    [language],
  );

  const loadLibrary = useCallback(async () => {
    stopPreviewSilent();
    setLoadingLib(true);
    setLibError(null);
    try {
      const snap = await invoke<LibrarySnapshot>("load_library");
      setLibrary(snap);
      try {
        const cached = await invoke<TrackAnalysisEvent[]>("get_cached_analyses");
        if (cached.length > 0) {
          setAnalyses((prev) => {
            const next = { ...prev };
            for (const item of cached) next[item.content_id] = item;
            return next;
          });
        }
      } catch {
        // Cache vazia ou indisponivel nao bloqueia a leitura da biblioteca
      }
    } catch (e) {
      setLibError(String(e));
    } finally {
      setLoadingLib(false);
    }
  }, [stopPreviewSilent]);

  useEffect(() => {
    void loadLibrary();
  }, [loadLibrary]);

  useEffect(() => {
    let cancelled = false;
    void checkForUpdates().then((result) => {
      if (!cancelled && result?.hasUpdate) {
        setUpdateInfo(result);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Polling leve (4s) + foco/visibilidade; pausa quando a janela esta oculta ou minimizada
  useEffect(() => {
    let timerId: number | null = null;

    const stopPolling = () => {
      if (timerId !== null) {
        window.clearInterval(timerId);
        timerId = null;
      }
    };

    const startPolling = () => {
      if (document.hidden) return;
      stopPolling();
      timerId = window.setInterval(() => {
        if (!document.hidden) void refreshRbStatus(true);
      }, RB_POLL_INTERVAL_MS);
    };

    const handleVisibilityOrFocus = () => {
      if (document.hidden) {
        stopPolling();
      } else {
        void refreshRbStatus(true);
        startPolling();
      }
    };

    if (!document.hidden) {
      void refreshRbStatus(true);
      startPolling();
    }
    window.addEventListener("focus", handleVisibilityOrFocus);
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);

    return () => {
      stopPolling();
      window.removeEventListener("focus", handleVisibilityOrFocus);
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
    };
  }, [refreshRbStatus]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        const modalOrDrawerOpen = Boolean(
          backupsOpen || confirmApplyOpen || pendingLargeBatchIds || settingsOpen || closeConfirmOpen,
        );
        if (!modalOrDrawerOpen && searchInputRef.current) {
          searchInputRef.current.focus();
          searchInputRef.current.select();
        }
        return;
      }

      if (e.key !== "Escape") return;

      if (closeConfirmOpen) {
        if (!closingAfterCancel) {
          e.preventDefault();
          setCloseConfirmOpen(false);
        }
        return;
      }
      if (backupsOpen) {
        if (!restoring) {
          e.preventDefault();
          setBackupsOpen(false);
          setInitialExpandedBackupId(null);
        }
        return;
      }
      if (confirmApplyOpen) {
        if (!applying) {
          e.preventDefault();
          setConfirmApplyOpen(false);
        }
        return;
      }
      if (pendingLargeBatchIds) {
        e.preventDefault();
        setPendingLargeBatchIds(null);
        return;
      }
      if (settingsOpen) {
        e.preventDefault();
        setSettingsOpen(false);
        return;
      }

      if (document.activeElement === searchInputRef.current && search.length > 0) {
        e.preventDefault();
        setSearch("");
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    applying,
    restoring,
    pendingLargeBatchIds,
    confirmApplyOpen,
    backupsOpen,
    settingsOpen,
    closeConfirmOpen,
    closingAfterCancel,
    search,
  ]);

  useEffect(() => {
    if (closeBlockedNotice === "write" && !applying) {
      setCloseBlockedNotice(null);
    } else if (closeBlockedNotice === "restore" && !restoring) {
      setCloseBlockedNotice(null);
    }
  }, [applying, restoring, closeBlockedNotice]);

  useEffect(() => {
    let unlistenTrack: (() => void) | undefined;
    let unlistenProg: (() => void) | undefined;
    let unlistenCloseBlocked: (() => void) | undefined;
    let unlistenWarning: (() => void) | undefined;
    let unlistenPreview: (() => void) | undefined;

    void (async () => {
      unlistenTrack = await listen<TrackAnalysisEvent>("analise:faixa", (ev) => {
        setAnalyses((prev) => ({ ...prev, [ev.payload.content_id]: ev.payload }));
      });
      unlistenProg = await listen<ProgressEvent>("analise:progresso", (ev) => {
        setProgress(ev.payload);
      });
      unlistenCloseBlocked = await listen<CloseBlockedEvent>("app:close-blocked", (ev) => {
        if (ev.payload.operation === "analysis") {
          setCloseConfirmOpen(true);
        } else if (ev.payload.operation === "write" || ev.payload.operation === "restore") {
          setCloseBlockedNotice(ev.payload.operation);
        }
      });
      unlistenWarning = await listen<string>("app:aviso", (ev) => {
        if (typeof ev.payload === "string" && ev.payload.trim().length > 0) {
          setActionNotice({ kind: "err", text: ev.payload });
        }
      });
      unlistenPreview = await listen<PreviewStateEvent>("preview:state", (ev) => {
        setPreviewState(ev.payload);
      });
    })();

    return () => {
      unlistenTrack?.();
      unlistenProg?.();
      unlistenCloseBlocked?.();
      unlistenWarning?.();
      unlistenPreview?.();
    };
  }, []);

  const tracksById = useMemo(() => {
    const map = new Map<string, TrackSummary>();
    if (library) {
      for (const tr of library.tracks) map.set(tr.id, tr);
    }
    return map;
  }, [library]);

  const viewTracks = useMemo<TrackSummary[]>(() => {
    if (!library || !activeView) return [];
    if (activeView.kind === "all") return library.tracks;
    if (activeView.kind === "recent") {
      return library.recently_added_ids
        .map((id) => tracksById.get(id))
        .filter((tr): tr is TrackSummary => Boolean(tr));
    }
    const pl = findPlaylistById(library.playlist_tree, activeView.id);
    if (!pl) return [];
    return pl.track_ids
      .map((id) => tracksById.get(id))
      .filter((tr): tr is TrackSummary => Boolean(tr));
  }, [library, activeView, tracksById]);

  const visibleTracks = useMemo<TrackSummary[]>(() => {
    const q = search.trim().toLowerCase();
    const filtered = viewTracks.filter((tr) => {
      if (q && !tr.title.toLowerCase().includes(q) && !tr.artist.toLowerCase().includes(q)) {
        return false;
      }
      if (quickFilter === "all") return true;
      const a = analyses[tr.id];
      const effectiveKey = getEffectiveNewKey(a, manualKeyOverrides[tr.id]);
      const hasCompletedAnalysis = Boolean(a && !a.error && effectiveKey && a.confidence !== null);
      if (quickFilter === "unanalyzed") return !hasCompletedAnalysis;
      if (!hasCompletedAnalysis || !a || !effectiveKey || a.confidence === null) return false;
      if (quickFilter === "divergent") return !keysEqual(tr.key_canonical, effectiveKey);
      if (quickFilter === "high") return a.confidence >= threshold;
      return a.confidence < threshold;
    });

    if (!sort) return filtered;

    const dir = sort.direction;
    const strCmp = (x: string, y: string) =>
      x.localeCompare(y, t.locale, { numeric: true, sensitivity: "base" });
    const numCmp = (x: number, y: number) => x - y;

    const indexed = filtered.map((track, idx) => ({ track, idx }));
    indexed.sort((a, b) => {
      let diff = 0;
      const ta = a.track;
      const tb = b.track;
      const aa = analyses[ta.id];
      const ab = analyses[tb.id];

      switch (sort.key) {
        case "title": {
          const va = ta.title.trim() || null;
          const vb = tb.title.trim() || null;
          diff = compareNullable(va, vb, dir, strCmp);
          break;
        }
        case "artist": {
          const va = ta.artist.trim() || null;
          const vb = tb.artist.trim() || null;
          diff = compareNullable(va, vb, dir, strCmp);
          break;
        }
        case "fmt": {
          const va = extractExt(ta.folder_path) || null;
          const vb = extractExt(tb.folder_path) || null;
          diff = compareNullable(va, vb, dir, strCmp);
          break;
        }
        case "bpm": {
          const va = ta.bpm_x100 && ta.bpm_x100 > 0 ? ta.bpm_x100 : null;
          const vb = tb.bpm_x100 && tb.bpm_x100 > 0 ? tb.bpm_x100 : null;
          diff = compareNullable(va, vb, dir, numCmp);
          break;
        }
        case "currentKey": {
          const va = getKeySortRank(ta.key_canonical, notation);
          const vb = getKeySortRank(tb.key_canonical, notation);
          diff = compareNullable(va, vb, dir, numCmp);
          break;
        }
        case "newKey": {
          const ka = getEffectiveNewKey(aa, manualKeyOverrides[ta.id]);
          const kb = getEffectiveNewKey(ab, manualKeyOverrides[tb.id]);
          const va = getKeySortRank(ka, notation);
          const vb = getKeySortRank(kb, notation);
          diff = compareNullable(va, vb, dir, numCmp);
          break;
        }
        case "confidence": {
          const va = aa && !aa.error && aa.confidence !== null ? aa.confidence : null;
          const vb = ab && !ab.error && ab.confidence !== null ? ab.confidence : null;
          diff = compareNullable(va, vb, dir, numCmp);
          break;
        }
        case "comment": {
          const ca = parseCommentKey(ta.comment);
          const cb = parseCommentKey(tb.comment);
          const va = ca ? formatCanonicalKey(ca, notation) : null;
          const vb = cb ? formatCanonicalKey(cb, notation) : null;
          diff = compareNullable(va, vb, dir, strCmp);
          break;
        }
        case "status": {
          const ka = getEffectiveNewKey(aa, manualKeyOverrides[ta.id]);
          const kb = getEffectiveNewKey(ab, manualKeyOverrides[tb.id]);
          const va = statusSortRank(ta, aa, ka, activeSingleTrackId);
          const vb = statusSortRank(tb, ab, kb, activeSingleTrackId);
          diff = dir === "asc" ? va - vb : vb - va;
          break;
        }
      }
      return diff !== 0 ? diff : a.idx - b.idx;
    });

    return indexed.map((entry) => entry.track);
  }, [
    viewTracks,
    search,
    quickFilter,
    analyses,
    manualKeyOverrides,
    threshold,
    sort,
    notation,
    activeSingleTrackId,
    t.locale,
  ]);

  const visibleSupportedIds = useMemo(
    () => visibleTracks.filter((tr) => isSupportedFormat(tr.folder_path)).map((tr) => tr.id),
    [visibleTracks],
  );

  const selectedInViewIds = useMemo(() => {
    const list: string[] = [];
    for (const tr of viewTracks) {
      if (selectedIds.has(tr.id) && isSupportedFormat(tr.folder_path)) {
        list.push(tr.id);
      }
    }
    return list;
  }, [viewTracks, selectedIds]);

  const eligibleDivergentIds = useMemo(() => {
    const list: string[] = [];
    for (const tr of visibleTracks) {
      if (isHighConfidenceDivergent(tr, analyses[tr.id], threshold, manualKeyOverrides[tr.id])) {
        list.push(tr.id);
      }
    }
    return list;
  }, [visibleTracks, analyses, manualKeyOverrides, threshold]);

  const allDivergentAlreadySelected = useMemo(() => {
    if (eligibleDivergentIds.length === 0) return false;
    return (
      selectedInViewIds.length === eligibleDivergentIds.length &&
      eligibleDivergentIds.every((id) => selectedIds.has(id))
    );
  }, [eligibleDivergentIds, selectedInViewIds.length, selectedIds]);

  const applicableChanges = useMemo(() => {
    const list: {
      track: TrackSummary;
      analysis: TrackAnalysisEvent;
      targetKey: CanonicalKey;
      isManual: boolean;
      request: KeyChangeRequest;
    }[] = [];
    for (const tr of viewTracks) {
      if (!selectedIds.has(tr.id)) continue;
      const a = analyses[tr.id];
      const override = manualKeyOverrides[tr.id];
      const effectiveKey = getEffectiveNewKey(a, override);
      if (!a || !effectiveKey) continue;
      if (keysEqual(tr.key_canonical, effectiveKey)) continue;
      list.push({
        track: tr,
        analysis: a,
        targetKey: effectiveKey,
        isManual: Boolean(override),
        request: {
          content_id: tr.id,
          expected_old_key_id: tr.key_id,
          target_key: effectiveKey,
        },
      });
    }
    return list;
  }, [viewTracks, selectedIds, analyses, manualKeyOverrides]);

  function handleSelectManualKey(trackId: string, key: CanonicalKey) {
    setManualKeyOverrides((prev) => ({ ...prev, [trackId]: key }));
  }

  function handleRevertManualKey(trackId: string) {
    setManualKeyOverrides((prev) => {
      if (!(trackId in prev)) return prev;
      const next = { ...prev };
      delete next[trackId];
      return next;
    });
  }

  async function handleRevealTrack(trackId: string) {
    try {
      await invoke("reveal_track_in_explorer", { trackId });
    } catch (e) {
      setActionNotice({ kind: "err", text: t.notices.revealError(String(e)) });
    }
  }

  async function handleTogglePreview(trackId: string) {
    try {
      const next = await invoke<PreviewStateEvent>("preview_toggle", { trackId });
      setPreviewState(next);
    } catch (e) {
      setPreviewState({ trackId: null, status: "stopped" });
      setActionNotice({ kind: "err", text: t.notices.previewError(String(e)) });
    }
  }

  async function handleStopPreview() {
    try {
      const next = await invoke<PreviewStateEvent>("preview_stop");
      setPreviewState(next);
    } catch {
      setPreviewState({ trackId: null, status: "stopped" });
    }
  }

  async function handleConfirmCancelAndClose() {
    if (closingAfterCancel) return;
    setClosingAfterCancel(true);
    try {
      await invoke("confirm_cancel_and_close");
    } catch (e) {
      setCloseConfirmOpen(false);
      setActionNotice({ kind: "err", text: t.notices.closeCancelError(String(e)) });
    } finally {
      setClosingAfterCancel(false);
    }
  }

  function handleToggleTrack(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function handleToggleHeaderCheckbox() {
    const allVisibleChecked =
      visibleSupportedIds.length > 0 && visibleSupportedIds.every((id) => selectedIds.has(id));
    if (allVisibleChecked) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(visibleSupportedIds));
    }
  }

  function handleClearSelection() {
    setSelectedIds(new Set());
  }

  function handleSelectDivergents() {
    if (allDivergentAlreadySelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(eligibleDivergentIds));
    }
  }

  async function runAnalysisBatch(ids: string[], singleTrackId: string | null = null) {
    if (!library || analyzing || ids.length === 0) return;
    setAnalyzing(true);
    setActiveSingleTrackId(singleTrackId);
    setAnalysisError(null);
    setLastSummary(null);
    setProgress({ completed: 0, total: ids.length, from_cache: 0, content_id: singleTrackId ?? "" });
    try {
      const summary = await invoke<BatchSummary>("start_analysis", { trackIds: ids });
      setLastSummary(summary);
    } catch (e) {
      setAnalysisError(String(e));
    } finally {
      setAnalyzing(false);
      setActiveSingleTrackId(null);
    }
  }

  function handleRequestStartAnalysis() {
    if (!library || analyzing) return;
    const ids = selectedInViewIds.length > 0 ? selectedInViewIds : visibleSupportedIds;
    if (ids.length === 0) return;
    if (ids.length > LARGE_BATCH_THRESHOLD) {
      setPendingLargeBatchIds(ids);
      return;
    }
    void runAnalysisBatch(ids);
  }

  function handleAnalyzeSingleTrack(trackId: string) {
    if (!library || analyzing || applying || restoring) return;
    void runAnalysisBatch([trackId], trackId);
  }

  async function handleCancelAnalysis() {
    try {
      await invoke("cancel_analysis");
    } catch {
      // ignora se ja terminou
    }
  }

  async function handleOpenApplyModal() {
    if (applicableChanges.length === 0 || applying || analyzing) return;
    setActionNotice(null);
    const status = (await refreshRbStatus()) ?? rbStatus;
    if (!status || status.is_running) {
      setActionNotice({
        kind: "err",
        text: t.notices.writeBlockedClose(status?.processes.join(", ") || "Rekordbox"),
      });
      return;
    }
    setConfirmApplyOpen(true);
  }

  async function handleConfirmApply() {
    if (applicableChanges.length === 0 || applying) return;
    const status = (await refreshRbStatus()) ?? rbStatus;
    if (!status || status.is_running) {
      setConfirmApplyOpen(false);
      setActionNotice({
        kind: "err",
        text: t.notices.writeBlockedOpen(status?.processes.join(", ") || "Rekordbox"),
      });
      return;
    }

    setApplying(true);
    setActionNotice(null);
    try {
      const appliedIds = new Set(applicableChanges.map((item) => item.track.id));
      const outcome = await invoke<ApplyOutcome>("apply_key_changes", {
        changes: applicableChanges.map((item) => item.request),
      });
      setConfirmApplyOpen(false);
      setSelectedIds(new Set());
      setManualKeyOverrides((prev) => {
        const next = { ...prev };
        for (const id of appliedIds) delete next[id];
        return next;
      });
      setActionNotice({
        kind: "ok",
        text: t.notices.appliedOk(outcome.applied_count),
        backupId: outcome.backup_id,
      });
      await loadLibrary();
      await refreshRbStatus(true);
    } catch (e) {
      setConfirmApplyOpen(false);
      setActionNotice({ kind: "err", text: String(e) });
    } finally {
      setApplying(false);
    }
  }

  async function handleOpenBackupsModal(expandBackupId: string | null = null) {
    setInitialExpandedBackupId(expandBackupId);
    setBackupsOpen(true);
    setLoadingBackups(true);
    try {
      const [list] = await Promise.all([
        invoke<BackupRecord[]>("list_backups"),
        refreshRbStatus(true),
      ]);
      setBackups(list);
    } catch (e) {
      setActionNotice({ kind: "err", text: t.notices.listBackupsError(String(e)) });
    } finally {
      setLoadingBackups(false);
    }
  }

  async function handleConfirmRestore(bk: BackupRecord) {
    if (restoring) return;
    const status = (await refreshRbStatus()) ?? rbStatus;
    if (!status || status.is_running) {
      setActionNotice({
        kind: "err",
        text: t.notices.restoreBlocked(status?.processes.join(", ") || "Rekordbox"),
      });
      return;
    }

    setRestoring(true);
    setActionNotice(null);
    try {
      const report = await invoke<RestoreReport>("restore_backup", {
        backupId: bk.backup_id,
      });
      setBackupsOpen(false);
      setSelectedIds(new Set());
      setManualKeyOverrides({});
      setActionNotice({
        kind: "ok",
        text: t.notices.restoredOk(report.backup_id, report.restored_sha256.slice(0, 10)),
      });
      await loadLibrary();
      await refreshRbStatus(true);
    } catch (e) {
      setActionNotice({ kind: "err", text: t.notices.restoreError(String(e)) });
    } finally {
      setRestoring(false);
    }
  }

  async function handleOpenExternalUrl(url: string) {
    try {
      await openGithubUrl(url);
    } catch (e) {
      setActionNotice({ kind: "err", text: t.notices.openUrlError(String(e)) });
    }
  }

  const analyzeTargetCount =
    selectedInViewIds.length > 0 ? selectedInViewIds.length : visibleSupportedIds.length;
  const analyzeButtonLabel =
    selectedInViewIds.length > 0
      ? t.toolbar.analyzeSelected(selectedInViewIds.length)
      : t.toolbar.analyzeVisible(visibleSupportedIds.length);

  const progressPct =
    progress && progress.total > 0 ? Math.min(100, Math.round((progress.completed / progress.total) * 100)) : 0;
  const rbOpen = rbStatus?.is_running ?? true;
  const busyOp = analyzing || applying || restoring;
  const previewTrack =
    previewState.status !== "stopped" && previewState.trackId
      ? (tracksById.get(previewState.trackId) ?? null)
      : null;

  return (
    <div className="app-shell">
      <Sidebar
        t={t}
        library={library}
        rbStatus={rbStatus}
        loading={loadingLib}
        activeView={activeView}
        theme={theme}
        notation={notation}
        threshold={threshold}
        updateInfo={updateInfo}
        onSelectView={handleSelectView}
        onReload={() => {
          void loadLibrary();
          void refreshRbStatus(true);
        }}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenUpdateNotice={() => {
          setSettingsTab("general");
          setSettingsOpen(true);
        }}
        onToggleTheme={handleToggleTheme}
      />

      <main className={`workspace${!activeView ? " is-welcome" : ""}`}>
        {activeView && (
          <header className="toolbar" aria-label={t.toolbar.ariaLabel}>
            <div className="search-box">
              <SearchIcon />
              <input
                ref={searchInputRef}
                type="search"
                className="search-input"
                placeholder={t.toolbar.searchPlaceholder}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label={t.toolbar.searchAriaLabel}
              />
            </div>

            <div className="segmented" role="group" aria-label={t.toolbar.filterGroupAriaLabel}>
              {(
                [
                  ["all", t.toolbar.filterAll],
                  ["unanalyzed", t.toolbar.filterUnanalyzed],
                  ["divergent", t.toolbar.filterDivergent],
                  ["high", t.toolbar.filterHigh],
                  ["low", t.toolbar.filterLow],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  className={`seg-btn${quickFilter === val ? " active" : ""}`}
                  onClick={() => setQuickFilter(val)}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="toolbar-actions">
              {analyzing ? (
                <button type="button" className="btn btn-danger" onClick={() => void handleCancelAnalysis()}>
                  <StopIcon />
                  {t.toolbar.cancel}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!library || analyzeTargetCount === 0 || applying || restoring}
                  onClick={handleRequestStartAnalysis}
                >
                  <PlayIcon />
                  {analyzeButtonLabel}
                </button>
              )}
            </div>
          </header>
        )}

        {(analyzing || progress || lastSummary || analysisError) && (
          <div className="progress-strip" role="status" aria-live="polite">
            {analyzing && progress ? (
              <>
                <div
                  className="progress-track"
                  role="progressbar"
                  aria-valuenow={progress.completed}
                  aria-valuemin={0}
                  aria-valuemax={progress.total}
                >
                  <div className="progress-fill" style={{ width: `${progressPct}%` }} />
                </div>
                <span>
                  {t.progress.analyzing(progress.completed, progress.total, progressPct, progress.from_cache)}
                </span>
              </>
            ) : analysisError ? (
              <span className="status-msg-err">{t.progress.error(analysisError)}</span>
            ) : lastSummary ? (
              <span>
                {lastSummary.cancelled ? t.progress.cancelled : t.progress.finished} ·{" "}
                {t.progress.summary(lastSummary.from_cache, lastSummary.analyzed, lastSummary.errors)}
              </span>
            ) : null}
          </div>
        )}

        {loadingLib && activeView ? (
          <div className="skeleton-list" aria-label={t.states.loadingLibrary}>
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="skeleton-row" />
            ))}
          </div>
        ) : libError ? (
          <div className="state-panel">
            <h2>{t.states.libraryErrorTitle}</h2>
            <p>{libError}</p>
            <button type="button" className="btn" onClick={() => void loadLibrary()}>
              {t.states.retry}
            </button>
          </div>
        ) : !activeView ? (
          <section className="welcome-view" aria-labelledby="welcome-heading">
            <div className="welcome-content">
              <div className="welcome-header">
                <div className="welcome-brand-row">
                  <BrandMark size={32} />
                  <span className="welcome-brand-name">TrueKeyBox</span>
                </div>
                <h2 id="welcome-heading" className="welcome-title">
                  {t.welcome.title}
                </h2>
                <p className="welcome-lead">
                  {t.welcome.leadBeforeCode}
                  <code>master.db</code>
                  {t.welcome.leadAfterCode}
                </p>
              </div>

              <ol className="welcome-steps">
                <li className="welcome-step-card">
                  <span className="welcome-step-num" aria-hidden="true">1</span>
                  <strong>{t.welcome.step1Title}</strong>
                  <span>{t.welcome.step1Body}</span>
                </li>
                <li className="welcome-step-card">
                  <span className="welcome-step-num" aria-hidden="true">2</span>
                  <strong>{t.welcome.step2Title}</strong>
                  <span>{t.welcome.step2Body}</span>
                </li>
                <li className="welcome-step-card">
                  <span className="welcome-step-num" aria-hidden="true">3</span>
                  <strong>{t.welcome.step3Title}</strong>
                  <span>{t.welcome.step3Body}</span>
                </li>
              </ol>

              {library && (
                <div className="welcome-actions">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => handleSelectView({ kind: "recent" })}
                  >
                    {t.welcome.openRecent(library.recently_added_ids.length)}
                  </button>
                  <button
                    type="button"
                    className="btn btn-subtle"
                    onClick={() => setSettingsOpen(true)}
                  >
                    {t.welcome.openSettings}
                  </button>
                </div>
              )}
            </div>
          </section>
        ) : (
          <ReviewTable
            t={t}
            tracks={visibleTracks}
            analyses={analyses}
            manualKeyOverrides={manualKeyOverrides}
            selectedIds={selectedIds}
            previewState={previewState}
            notation={notation}
            threshold={threshold}
            visibleColumns={columns}
            sort={sort}
            busyOp={busyOp}
            activeTrackId={activeSingleTrackId}
            onToggleSort={handleToggleSort}
            onToggleTrack={handleToggleTrack}
            onToggleHeaderCheckbox={handleToggleHeaderCheckbox}
            onClearSelection={handleClearSelection}
            onAnalyzeTrack={handleAnalyzeSingleTrack}
            onSelectManualKey={handleSelectManualKey}
            onRevertManualKey={handleRevertManualKey}
            onRevealTrack={(id) => void handleRevealTrack(id)}
            onTogglePreview={(id) => void handleTogglePreview(id)}
          />
        )}

        {previewTrack && (
          <div className="preview-bar" role="region" aria-label={t.preview.ariaLabel}>
            <span
              className={`preview-bar-status${previewState.status === "playing" ? " is-playing" : " is-paused"}`}
            >
              <span className="preview-bar-dot" aria-hidden="true" />
              {previewState.status === "playing" ? t.preview.statusPlaying : t.preview.statusPaused}
            </span>
            <div
              className="preview-bar-track"
              title={
                previewTrack.artist
                  ? `${previewTrack.title || t.table.untitled} — ${previewTrack.artist}`
                  : previewTrack.title || t.table.untitled
              }
            >
              <span className="preview-bar-title">{previewTrack.title || t.table.untitled}</span>
              {previewTrack.artist && (
                <>
                  <span className="preview-bar-sep" aria-hidden="true">·</span>
                  <span className="preview-bar-artist">{previewTrack.artist}</span>
                </>
              )}
            </div>
            <div className="preview-bar-controls">
              <button
                type="button"
                className="preview-ctrl-btn"
                onClick={() => void handleTogglePreview(previewTrack.id)}
                title={previewState.status === "playing" ? t.preview.pause : t.preview.resume}
                aria-label={previewState.status === "playing" ? t.preview.pause : t.preview.resume}
              >
                {previewState.status === "playing" ? <PauseIcon /> : <PlayIcon />}
                <span>{previewState.status === "playing" ? t.preview.pause : t.preview.resume}</span>
              </button>
              <button
                type="button"
                className="preview-ctrl-btn is-stop"
                onClick={() => void handleStopPreview()}
                title={t.preview.stop}
                aria-label={t.preview.stop}
              >
                <StopIcon />
                <span>{t.preview.stop}</span>
              </button>
            </div>
          </div>
        )}

        <footer className="statusbar">
          <div className="statusbar-left">
            <span>
              {activeView
                ? t.footer.viewSummary(
                    visibleTracks.length.toLocaleString(t.locale),
                    selectedInViewIds.length.toLocaleString(t.locale),
                  )
                : library
                  ? t.footer.welcomeSummary(library.local_track_count.toLocaleString(t.locale))
                  : t.footer.loadingLibrary}
            </span>

            {activeView && eligibleDivergentIds.length > 0 && (
              <button
                type="button"
                className="btn btn-subtle"
                disabled={busyOp}
                onClick={handleSelectDivergents}
                title={t.footer.selectDivergentsTitle(Math.round(threshold * 100))}
              >
                {allDivergentAlreadySelected
                  ? t.footer.clearSelection
                  : t.footer.selectDivergents(eligibleDivergentIds.length)}
              </button>
            )}

            {actionNotice && (
              <span className="status-feedback">
                <span className={actionNotice.kind === "err" ? "status-msg-err" : "status-msg-ok"}>
                  {actionNotice.text}
                </span>
                {actionNotice.backupId && (
                  <button
                    type="button"
                    className="btn-ghost-link"
                    onClick={() => void handleOpenBackupsModal(actionNotice.backupId ?? null)}
                  >
                    {t.footer.viewBackupDetails}
                  </button>
                )}
              </span>
            )}
          </div>

          <div className="statusbar-actions">
            <span
              className={`rb-pill ${rbStatus === null ? "is-unknown" : rbStatus.is_running ? "is-open" : "is-closed"}`}
              title={
                rbStatus?.is_running
                  ? t.footer.rbOpenTooltip(rbStatus.processes.join(", "))
                  : t.footer.rbClosedTooltip
              }
            >
              <span className="rb-dot" aria-hidden="true" />
              {rbStatus === null
                ? t.footer.rbChecking
                : rbStatus.is_running
                  ? t.footer.rbOpen(rbStatus.processes.join(", "))
                  : t.footer.rbClosed}
            </span>
            <button
              type="button"
              className="btn btn-primary"
              disabled={applicableChanges.length === 0 || rbOpen || busyOp}
              onClick={() => void handleOpenApplyModal()}
              title={
                rbOpen
                  ? t.footer.applyBlockedRbOpen
                  : applicableChanges.length === 0
                    ? t.footer.applyBlockedNone
                    : t.footer.applyTooltip
              }
            >
              {t.footer.applyChanges(applicableChanges.length)}
            </button>
          </div>
        </footer>
      </main>

      <SettingsDrawer
        t={t}
        open={settingsOpen}
        activeTab={settingsTab}
        prefs={prefs}
        busy={busyOp}
        updateInfo={updateInfo}
        onChangeTab={setSettingsTab}
        onChangePrefs={handleUpdatePrefs}
        onClose={() => setSettingsOpen(false)}
        onOpenBackups={() => void handleOpenBackupsModal(null)}
        onReportBug={() => void handleOpenExternalUrl(GITHUB_BUG_REPORT_URL)}
        onOpenReleasePage={() =>
          void handleOpenExternalUrl(updateInfo?.releaseUrl ?? GITHUB_RELEASES_LATEST_URL)
        }
      />

      {pendingLargeBatchIds && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={() => setPendingLargeBatchIds(null)}
        >
          <div
            className="modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="large-batch-title"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="large-batch-title" className="modal-title">
              {t.modals.largeBatchTitle}
            </h2>
            <p className="modal-desc">
              {t.modals.largeBatchDescBeforeCount}
              <strong>{pendingLargeBatchIds.length.toLocaleString(t.locale)}</strong>
              {t.modals.largeBatchDescAfterCount}
            </p>
            <div className="modal-notice">{t.modals.largeBatchNotice}</div>
            <div className="modal-footer">
              <button type="button" className="btn" onClick={() => setPendingLargeBatchIds(null)}>
                {t.modals.cancel}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  const ids = pendingLargeBatchIds;
                  setPendingLargeBatchIds(null);
                  void runAnalysisBatch(ids);
                }}
              >
                {t.modals.startAnalysis(pendingLargeBatchIds.length.toLocaleString(t.locale))}
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmApplyOpen && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={() => {
            if (!applying) setConfirmApplyOpen(false);
          }}
        >
          <div
            className="modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="apply-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="apply-modal-title" className="modal-title">
              {t.modals.applyTitle}
            </h2>
            <p className="modal-desc">
              {t.modals.applyDescBeforeCount}
              <strong>{applicableChanges.length}</strong>
              {t.modals.applyDescMid}
              <code>djmdContent.KeyID</code>
              {t.modals.applyDescAfterCode}
            </p>
            <div className="modal-notice">
              {t.modals.applyNoticeBeforeCode}
              <code>cipher_integrity_check</code>
              {t.modals.applyNoticeMid}
              <code>quick_check</code>
              {t.modals.applyNoticeAfterCode}
            </div>
            <div className="modal-preview" aria-label={t.modals.applyPreviewAriaLabel}>
              {applicableChanges.slice(0, 8).map(({ track, targetKey, isManual }) => (
                <div key={track.id} className="modal-preview-row">
                  <span className="cell-trunc">{track.title || track.id}</span>
                  <span className="modal-preview-keys">
                    <KeyBadge
                      canonical={track.key_canonical}
                      rawFallback={track.key_raw}
                      notation={notation}
                      compact
                    />
                    <ArrowRightIcon />
                    <KeyBadge
                      canonical={targetKey}
                      notation={notation}
                      compact
                    />
                    {isManual && (
                      <span className="manual-preview-tag">{t.table.manualOverrideLabel}</span>
                    )}
                  </span>
                </div>
              ))}
              {applicableChanges.length > 8 && (
                <div className="modal-preview-more">
                  {t.modals.applyPreviewMore(applicableChanges.length - 8)}
                </div>
              )}
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="btn"
                disabled={applying}
                onClick={() => setConfirmApplyOpen(false)}
              >
                {t.modals.cancel}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={applying}
                onClick={() => void handleConfirmApply()}
              >
                {applying ? t.modals.applying : t.modals.confirmAndApply(applicableChanges.length)}
              </button>
            </div>
          </div>
        </div>
      )}

      <BackupsModal
        t={t}
        open={backupsOpen}
        backups={backups}
        loading={loadingBackups}
        restoring={restoring}
        rbStatus={rbStatus}
        notation={notation}
        initialExpandedBackupId={initialExpandedBackupId}
        onClose={() => {
          setBackupsOpen(false);
          setInitialExpandedBackupId(null);
        }}
        onRestore={handleConfirmRestore}
      />

      {closeConfirmOpen && (
        <div
          className="modal-backdrop modal-backdrop-top"
          role="presentation"
          onClick={() => {
            if (!closingAfterCancel) setCloseConfirmOpen(false);
          }}
        >
          <div
            className="modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="close-analysis-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="close-analysis-modal-title" className="modal-title">
              {t.modals.closeAnalysisTitle}
            </h2>
            <p className="modal-desc">{t.modals.closeAnalysisDesc}</p>
            <div className="modal-notice">{t.modals.closeAnalysisNotice}</div>
            <div className="modal-footer">
              <button
                type="button"
                className="btn"
                disabled={closingAfterCancel}
                onClick={() => setCloseConfirmOpen(false)}
              >
                {t.modals.closeAnalysisKeepRunning}
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={closingAfterCancel}
                onClick={() => void handleConfirmCancelAndClose()}
              >
                {closingAfterCancel
                  ? t.modals.closeAnalysisClosing
                  : t.modals.closeAnalysisConfirm}
              </button>
            </div>
          </div>
        </div>
      )}

      {closeBlockedNotice && (
        <div className="close-blocked-toast" role="alert" aria-live="assertive">
          <span className="close-blocked-toast-text">
            {closeBlockedNotice === "write"
              ? t.notices.closeBlockedWrite
              : t.notices.closeBlockedRestore}
          </span>
          <button
            type="button"
            className="btn btn-subtle btn-compact"
            onClick={() => setCloseBlockedNotice(null)}
          >
            {t.notices.dismissNotice}
          </button>
        </div>
      )}
    </div>
  );
}

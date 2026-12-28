import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Sidebar, type ActiveView } from "./components/Sidebar";
import { ReviewTable } from "./components/ReviewTable";
import { SettingsDrawer } from "./components/SettingsDrawer";
import { BackupsModal } from "./components/BackupsModal";
import { KeyBadge } from "./components/KeyBadge";
import {
  isHighConfidenceDivergent,
  isSupportedFormat,
  keysEqual,
  loadUserPrefs,
  saveUserPrefs,
  type ApplyOutcome,
  type BackupRecord,
  type BatchSummary,
  type KeyChangeRequest,
  type LibrarySnapshot,
  type PlaylistNode,
  type ProgressEvent,
  type QuickFilter,
  type RekordboxStatus,
  type RestoreReport,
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

function ArrowRightIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12h14M13 6l6 6-6 6" />
    </svg>
  );
}

export default function App() {
  const [library, setLibrary] = useState<LibrarySnapshot | null>(null);
  const [loadingLib, setLoadingLib] = useState(true);
  const [libError, setLibError] = useState<string | null>(null);

  const [activeView, setActiveView] = useState<ActiveView | null>(null);
  const [prefs, setPrefs] = useState<UserPrefs>(() => loadUserPrefs());
  const [quickFilter, setQuickFilter] = useState<QuickFilter>("all");
  const [search, setSearch] = useState("");

  const [analyses, setAnalyses] = useState<Record<string, TrackAnalysisEvent>>({});
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [analyzing, setAnalyzing] = useState(false);
  const [activeSingleTrackId, setActiveSingleTrackId] = useState<string | null>(null);
  const [progress, setProgress] = useState<ProgressEvent | null>(null);
  const [lastSummary, setLastSummary] = useState<BatchSummary | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [pendingLargeBatchIds, setPendingLargeBatchIds] = useState<string[] | null>(null);

  const [rbStatus, setRbStatus] = useState<RekordboxStatus | null>(null);
  const rbCheckInFlight = useRef(false);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [confirmApplyOpen, setConfirmApplyOpen] = useState(false);
  const [applying, setApplying] = useState(false);
  const [backupsOpen, setBackupsOpen] = useState(false);
  const [initialExpandedBackupId, setInitialExpandedBackupId] = useState<string | null>(null);
  const [backups, setBackups] = useState<BackupRecord[]>([]);
  const [loadingBackups, setLoadingBackups] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [actionNotice, setActionNotice] = useState<ActionNotice | null>(null);

  const { theme, notation, threshold, columns } = prefs;

  function handleUpdatePrefs(next: UserPrefs) {
    setPrefs(next);
    saveUserPrefs(next);
  }

  function handleToggleTheme() {
    handleUpdatePrefs({ ...prefs, theme: theme === "dark" ? "light" : "dark" });
  }

  function handleSelectView(view: ActiveView) {
    setActiveView(view);
    setSelectedIds(new Set());
  }

  const refreshRbStatus = useCallback(async (silent = false): Promise<RekordboxStatus | null> => {
    if (rbCheckInFlight.current) return null;
    rbCheckInFlight.current = true;
    try {
      const status = await invoke<RekordboxStatus>("check_rekordbox_status");
      setRbStatus(status);
      return status;
    } catch (e) {
      if (!silent) {
        setActionNotice({ kind: "err", text: `Erro ao verificar Rekordbox: ${String(e)}` });
      }
      return null;
    } finally {
      rbCheckInFlight.current = false;
    }
  }, []);

  const loadLibrary = useCallback(async () => {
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
  }, []);

  useEffect(() => {
    void loadLibrary();
  }, [loadLibrary]);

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
      if (e.key !== "Escape" || applying || restoring) return;
      if (pendingLargeBatchIds) setPendingLargeBatchIds(null);
      else if (confirmApplyOpen) setConfirmApplyOpen(false);
      else if (backupsOpen) setBackupsOpen(false);
      else if (settingsOpen) setSettingsOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [applying, restoring, pendingLargeBatchIds, confirmApplyOpen, backupsOpen, settingsOpen]);

  useEffect(() => {
    let unlistenTrack: (() => void) | undefined;
    let unlistenProg: (() => void) | undefined;

    void (async () => {
      unlistenTrack = await listen<TrackAnalysisEvent>("analise:faixa", (ev) => {
        setAnalyses((prev) => ({ ...prev, [ev.payload.content_id]: ev.payload }));
      });
      unlistenProg = await listen<ProgressEvent>("analise:progresso", (ev) => {
        setProgress(ev.payload);
      });
    })();

    return () => {
      unlistenTrack?.();
      unlistenProg?.();
    };
  }, []);

  const tracksById = useMemo(() => {
    const map = new Map<string, TrackSummary>();
    if (library) {
      for (const t of library.tracks) map.set(t.id, t);
    }
    return map;
  }, [library]);

  const viewTracks = useMemo<TrackSummary[]>(() => {
    if (!library || !activeView) return [];
    if (activeView.kind === "all") return library.tracks;
    if (activeView.kind === "recent") {
      return library.recently_added_ids
        .map((id) => tracksById.get(id))
        .filter((t): t is TrackSummary => Boolean(t));
    }
    const pl = findPlaylistById(library.playlist_tree, activeView.id);
    if (!pl) return [];
    return pl.track_ids
      .map((id) => tracksById.get(id))
      .filter((t): t is TrackSummary => Boolean(t));
  }, [library, activeView, tracksById]);

  const visibleTracks = useMemo<TrackSummary[]>(() => {
    const q = search.trim().toLowerCase();
    return viewTracks.filter((t) => {
      if (q && !t.title.toLowerCase().includes(q) && !t.artist.toLowerCase().includes(q)) {
        return false;
      }
      if (quickFilter === "all") return true;
      const a = analyses[t.id];
      if (!a || a.error || !a.key || a.confidence === null) return false;
      if (quickFilter === "divergent") return !keysEqual(t.key_canonical, a.key);
      if (quickFilter === "high") return a.confidence >= threshold;
      return a.confidence < threshold;
    });
  }, [viewTracks, search, quickFilter, analyses, threshold]);

  const visibleSupportedIds = useMemo(
    () => visibleTracks.filter((t) => isSupportedFormat(t.folder_path)).map((t) => t.id),
    [visibleTracks],
  );

  // Selecao explicita dentro da vista atual (zero faixas marcadas por defeito)
  const selectedInViewIds = useMemo(() => {
    const list: string[] = [];
    for (const t of viewTracks) {
      if (selectedIds.has(t.id) && isSupportedFormat(t.folder_path)) {
        list.push(t.id);
      }
    }
    return list;
  }, [viewTracks, selectedIds]);

  const eligibleDivergentIds = useMemo(() => {
    const list: string[] = [];
    for (const t of visibleTracks) {
      if (isHighConfidenceDivergent(t, analyses[t.id], threshold)) {
        list.push(t.id);
      }
    }
    return list;
  }, [visibleTracks, analyses, threshold]);

  const allDivergentAlreadySelected = useMemo(() => {
    if (eligibleDivergentIds.length === 0) return false;
    return (
      selectedInViewIds.length === eligibleDivergentIds.length &&
      eligibleDivergentIds.every((id) => selectedIds.has(id))
    );
  }, [eligibleDivergentIds, selectedInViewIds.length, selectedIds]);

  const applicableChanges = useMemo(() => {
    const list: { track: TrackSummary; analysis: TrackAnalysisEvent; request: KeyChangeRequest }[] = [];
    for (const t of viewTracks) {
      if (!selectedIds.has(t.id)) continue;
      const a = analyses[t.id];
      if (!a || a.error || !a.key) continue;
      if (keysEqual(t.key_canonical, a.key)) continue;
      list.push({
        track: t,
        analysis: a,
        request: {
          content_id: t.id,
          expected_old_key_id: t.key_id,
          target_key: a.key,
        },
      });
    }
    return list;
  }, [viewTracks, selectedIds, analyses]);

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
        text: `Escrita bloqueada: fecha ${status?.processes.join(", ") || "o Rekordbox"} antes de aplicar.`,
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
        text: `Escrita bloqueada: ${status?.processes.join(", ") || "Rekordbox"} está aberto.`,
      });
      return;
    }

    setApplying(true);
    setActionNotice(null);
    try {
      const outcome = await invoke<ApplyOutcome>("apply_key_changes", {
        changes: applicableChanges.map((item) => item.request),
      });
      setConfirmApplyOpen(false);
      setSelectedIds(new Set());
      setActionNotice({
        kind: "ok",
        text: `${outcome.applied_count} faixa(s) atualizada(s) em master.db.`,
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
      setActionNotice({ kind: "err", text: `Erro ao listar backups: ${String(e)}` });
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
        text: `Restauro bloqueado: fecha ${status?.processes.join(", ") || "o Rekordbox"} antes de restaurar.`,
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
      setActionNotice({
        kind: "ok",
        text: `Backup ${report.backup_id} restaurado (SHA-256 ${report.restored_sha256.slice(0, 10)}…).`,
      });
      await loadLibrary();
      await refreshRbStatus(true);
    } catch (e) {
      setActionNotice({ kind: "err", text: `Erro ao restaurar: ${String(e)}` });
    } finally {
      setRestoring(false);
    }
  }

  const analyzeTargetCount =
    selectedInViewIds.length > 0 ? selectedInViewIds.length : visibleSupportedIds.length;
  const analyzeButtonLabel =
    selectedInViewIds.length > 0
      ? `Analisar selecionadas (${selectedInViewIds.length})`
      : `Analisar visíveis (${visibleSupportedIds.length})`;

  const progressPct =
    progress && progress.total > 0 ? Math.min(100, Math.round((progress.completed / progress.total) * 100)) : 0;
  const rbOpen = rbStatus?.is_running ?? true;
  const busyOp = analyzing || applying || restoring;

  return (
    <div className="app-shell">
      <Sidebar
        library={library}
        rbStatus={rbStatus}
        loading={loadingLib}
        activeView={activeView}
        theme={theme}
        notation={notation}
        threshold={threshold}
        onSelectView={handleSelectView}
        onReload={() => {
          void loadLibrary();
          void refreshRbStatus(true);
        }}
        onOpenSettings={() => setSettingsOpen(true)}
        onToggleTheme={handleToggleTheme}
      />

      <main className={`workspace${!activeView ? " is-welcome" : ""}`}>
        {activeView && (
          <header className="toolbar" aria-label="Controlos de revisão e análise">
            <div className="search-box">
              <SearchIcon />
              <input
                type="search"
                className="search-input"
                placeholder="Pesquisar título ou artista…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                aria-label="Pesquisar por título ou artista"
              />
            </div>

            <div className="segmented" role="group" aria-label="Filtro rápido">
              {(
                [
                  ["all", "Todas"],
                  ["divergent", "Divergentes"],
                  ["high", "Alta conf."],
                  ["low", "Baixa conf."],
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
                  Cancelar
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
                  A analisar {progress.completed} de {progress.total} faixas ({progressPct}%) · em cache:{" "}
                  {progress.from_cache}
                </span>
              </>
            ) : analysisError ? (
              <span className="status-msg-err">Erro na análise: {analysisError}</span>
            ) : lastSummary ? (
              <span>
                {lastSummary.cancelled ? "Análise cancelada" : "Análise concluída"} · {lastSummary.from_cache} em cache
                {" · "}
                {lastSummary.analyzed} analisadas
                {lastSummary.errors > 0 ? ` · ${lastSummary.errors} erro(s)` : ""}
              </span>
            ) : null}
          </div>
        )}

        {loadingLib && activeView ? (
          <div className="skeleton-list" aria-label="A carregar biblioteca">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="skeleton-row" />
            ))}
          </div>
        ) : libError ? (
          <div className="state-panel">
            <h2>Não foi possível ler a biblioteca do Rekordbox</h2>
            <p>{libError}</p>
            <button type="button" className="btn" onClick={() => void loadLibrary()}>
              Tentar novamente
            </button>
          </div>
        ) : !activeView ? (
          <section className="welcome-view" aria-labelledby="welcome-heading">
            <div className="welcome-content">
              <div className="welcome-header">
                <h2 id="welcome-heading" className="welcome-title">
                  Selecione uma playlist para começar
                </h2>
                <p className="welcome-lead">
                  Revê e corrige as tonalidades da tua biblioteca Rekordbox diretamente na <code>master.db</code>, sem
                  nunca modificar os ficheiros de áudio.
                </p>
              </div>

              <ol className="welcome-steps">
                <li className="welcome-step-card">
                  <span className="welcome-step-num" aria-hidden="true">1</span>
                  <strong>Fecha o Rekordbox antes de gravar</strong>
                  <span>
                    Podes navegar e analisar com ele aberto; a escrita e o restauro desbloqueiam automaticamente ao
                    fechar.
                  </span>
                </li>
                <li className="welcome-step-card">
                  <span className="welcome-step-num" aria-hidden="true">2</span>
                  <strong>Escolhe uma playlist ou «Adicionadas recentemente»</strong>
                  <span>
                    Seleciona na barra lateral um lote focado sem carregar toda a biblioteca de uma vez.
                  </span>
                </li>
                <li className="welcome-step-card">
                  <span className="welcome-step-num" aria-hidden="true">3</span>
                  <strong>Analisa, revê a confiança e aplica</strong>
                  <span>
                    Cada escrita cria um backup atómico verificado por SHA-256 com rollback completo nas Definições.
                  </span>
                </li>
              </ol>

              {library && (
                <div className="welcome-actions">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => handleSelectView({ kind: "recent" })}
                  >
                    Abrir «Adicionadas recentemente» ({library.recently_added_ids.length})
                  </button>
                  <button
                    type="button"
                    className="btn btn-subtle"
                    onClick={() => setSettingsOpen(true)}
                  >
                    Definições e Backups
                  </button>
                </div>
              )}
            </div>
          </section>
        ) : (
          <ReviewTable
            tracks={visibleTracks}
            analyses={analyses}
            selectedIds={selectedIds}
            notation={notation}
            threshold={threshold}
            visibleColumns={columns}
            busyOp={busyOp}
            activeTrackId={activeSingleTrackId}
            onToggleTrack={handleToggleTrack}
            onToggleHeaderCheckbox={handleToggleHeaderCheckbox}
            onClearSelection={handleClearSelection}
            onAnalyzeTrack={handleAnalyzeSingleTrack}
          />
        )}

        <footer className="statusbar">
          <div className="statusbar-left">
            <span>
              {activeView
                ? `${visibleTracks.length.toLocaleString("pt-PT")} visíveis · ${selectedInViewIds.length.toLocaleString("pt-PT")} selecionadas`
                : library
                  ? `${library.local_track_count.toLocaleString("pt-PT")} faixas locais · escolhe uma playlist`
                  : "A carregar biblioteca…"}
            </span>

            {activeView && eligibleDivergentIds.length > 0 && (
              <button
                type="button"
                className="btn btn-subtle"
                disabled={busyOp}
                onClick={handleSelectDivergents}
                title={`Selecionar faixas divergentes com confiança ≥ ${Math.round(threshold * 100)}%`}
              >
                {allDivergentAlreadySelected
                  ? "Limpar seleção"
                  : `Selecionar divergentes (${eligibleDivergentIds.length})`}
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
                    Ver detalhes do backup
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
                  ? `Processos ativos: ${rbStatus.processes.join(", ")} (verificação automática)`
                  : "Nenhum processo rekordbox.exe ou rekordboxAgent.exe detetado (verificação automática)"
              }
            >
              <span className="rb-dot" aria-hidden="true" />
              {rbStatus === null
                ? "A verificar RB…"
                : rbStatus.is_running
                  ? `Rekordbox aberto (${rbStatus.processes.join(", ")})`
                  : "Rekordbox fechado"}
            </span>
            <button
              type="button"
              className="btn btn-primary"
              disabled={applicableChanges.length === 0 || rbOpen || busyOp}
              onClick={() => void handleOpenApplyModal()}
              title={
                rbOpen
                  ? "Fecha o Rekordbox e o rekordboxAgent para ativar a escrita"
                  : applicableChanges.length === 0
                    ? "Marca pelo menos uma faixa analisada com key divergente"
                    : "Aplicar alterações selecionadas em master.db"
              }
            >
              Aplicar alterações ({applicableChanges.length})
            </button>
          </div>
        </footer>
      </main>

      <SettingsDrawer
        open={settingsOpen}
        prefs={prefs}
        busy={busyOp}
        onChangePrefs={handleUpdatePrefs}
        onClose={() => setSettingsOpen(false)}
        onOpenBackups={() => void handleOpenBackupsModal(null)}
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
              Confirmar análise de lote grande
            </h2>
            <p className="modal-desc">
              Estás prestes a analisar <strong>{pendingLargeBatchIds.length.toLocaleString("pt-PT")}</strong> faixas.
              Dependendo do que já estiver em cache, este processo pode demorar vários minutos.
            </p>
            <div className="modal-notice">
              Faixas já analisadas são reutilizadas instantaneamente a partir da cache local e podes cancelar a análise
              a qualquer momento sem afetar a biblioteca.
            </div>
            <div className="modal-footer">
              <button type="button" className="btn" onClick={() => setPendingLargeBatchIds(null)}>
                Cancelar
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
                Iniciar análise ({pendingLargeBatchIds.length.toLocaleString("pt-PT")})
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
              Confirmar escrita em master.db
            </h2>
            <p className="modal-desc">
              Vão ser atualizadas <strong>{applicableChanges.length}</strong> faixa(s) locais em{" "}
              <code>djmdContent.KeyID</code> (com <code>TrackInfoUpdated + 1</code> e USN sincronizado; nenhum
              ficheiro de áudio é alterado).
            </p>
            <div className="modal-notice">
              Antes de escrever, o Keybox cria automaticamente um backup atómico verificado por SHA-256 e valida{" "}
              <code>cipher_integrity_check</code> + <code>quick_check</code>. Qualquer falha dispara rollback
              automático bit-exact.
            </div>
            <div className="modal-preview" aria-label="Resumo das primeiras alterações">
              {applicableChanges.slice(0, 8).map(({ track, analysis }) => (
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
                      canonical={analysis.key}
                      camelotFallback={analysis.camelot}
                      notation={notation}
                      compact
                    />
                  </span>
                </div>
              ))}
              {applicableChanges.length > 8 && (
                <div className="modal-preview-more">
                  … e mais {applicableChanges.length - 8} faixa(s).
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
                Cancelar
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={applying}
                onClick={() => void handleConfirmApply()}
              >
                {applying ? "A aplicar e verificar…" : `Confirmar e aplicar (${applicableChanges.length})`}
              </button>
            </div>
          </div>
        </div>
      )}

      <BackupsModal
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
    </div>
  );
}

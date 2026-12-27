import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Sidebar, type ActiveView } from "./components/Sidebar";
import { ReviewTable } from "./components/ReviewTable";
import {
  formatCanonicalKey,
  isSupportedFormat,
  keysEqual,
  shouldAutoPreselect,
  type ApplyOutcome,
  type BackupRecord,
  type BatchSummary,
  type KeyChangeRequest,
  type KeyNotation,
  type LibrarySnapshot,
  type PlaylistNode,
  type ProgressEvent,
  type QuickFilter,
  type RekordboxStatus,
  type RestoreReport,
  type TrackAnalysisEvent,
  type TrackSummary,
} from "./types";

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
    <svg className="search-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-3.5-3.5" />
    </svg>
  );
}

function PlayIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M6 4l15 8-15 8V4z" />
    </svg>
  );
}

function StopIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="5" y="5" width="14" height="14" rx="2" />
    </svg>
  );
}

function formatUtcShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("pt-PT", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function backupStatusLabel(status: string): string {
  if (status === "applied") return "Aplicado";
  if (status === "restored") return "Restaurado";
  if (status === "rolled_back_auto") return "Rollback auto";
  if (status === "failed") return "Falhou";
  return status;
}

export default function App() {
  const [library, setLibrary] = useState<LibrarySnapshot | null>(null);
  const [loadingLib, setLoadingLib] = useState(true);
  const [libError, setLibError] = useState<string | null>(null);

  const [activeView, setActiveView] = useState<ActiveView>({ kind: "recent" });
  const [notation, setNotation] = useState<KeyNotation>("camelot");
  const [threshold, setThreshold] = useState(0.65);
  const [quickFilter, setQuickFilter] = useState<QuickFilter>("all");
  const [search, setSearch] = useState("");

  const [analyses, setAnalyses] = useState<Record<string, TrackAnalysisEvent>>({});
  const [manualOverrides, setManualOverrides] = useState<Record<string, boolean>>({});
  const [analyzing, setAnalyzing] = useState(false);
  const [progress, setProgress] = useState<ProgressEvent | null>(null);
  const [lastSummary, setLastSummary] = useState<BatchSummary | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);

  const [rbStatus, setRbStatus] = useState<RekordboxStatus | null>(null);
  const [checkingRb, setCheckingRb] = useState(false);
  const [confirmApplyOpen, setConfirmApplyOpen] = useState(false);
  const [applying, setApplying] = useState(false);
  const [backupsOpen, setBackupsOpen] = useState(false);
  const [backups, setBackups] = useState<BackupRecord[]>([]);
  const [loadingBackups, setLoadingBackups] = useState(false);
  const [confirmRestore, setConfirmRestore] = useState<BackupRecord | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [actionNotice, setActionNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const refreshRbStatus = useCallback(async (): Promise<RekordboxStatus | null> => {
    setCheckingRb(true);
    try {
      const status = await invoke<RekordboxStatus>("check_rekordbox_status");
      setRbStatus(status);
      return status;
    } catch (e) {
      setActionNotice({ kind: "err", text: `Erro ao verificar Rekordbox: ${String(e)}` });
      return null;
    } finally {
      setCheckingRb(false);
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
    void refreshRbStatus();
  }, [loadLibrary, refreshRbStatus]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape" || applying || restoring) return;
      if (confirmRestore) setConfirmRestore(null);
      else if (confirmApplyOpen) setConfirmApplyOpen(false);
      else if (backupsOpen) setBackupsOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [applying, restoring, confirmApplyOpen, backupsOpen, confirmRestore]);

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
    if (!library) return [];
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

  const checkedIds = useMemo(() => {
    const set = new Set<string>();
    for (const t of viewTracks) {
      const manual = manualOverrides[t.id];
      if (manual !== undefined) {
        if (manual && isSupportedFormat(t.folder_path)) set.add(t.id);
      } else if (shouldAutoPreselect(t, analyses[t.id], threshold)) {
        set.add(t.id);
      }
    }
    return set;
  }, [viewTracks, manualOverrides, analyses, threshold]);

  const applicableChanges = useMemo(() => {
    const list: { track: TrackSummary; analysis: TrackAnalysisEvent; request: KeyChangeRequest }[] = [];
    for (const t of viewTracks) {
      if (!checkedIds.has(t.id)) continue;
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
  }, [viewTracks, checkedIds, analyses]);

  async function handleOpenApplyModal() {
    if (applicableChanges.length === 0 || applying || analyzing) return;
    setActionNotice(null);
    const status = await refreshRbStatus();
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
    const status = await refreshRbStatus();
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
      setManualOverrides({});
      setActionNotice({
        kind: "ok",
        text: `${outcome.applied_count} faixa(s) atualizada(s) em master.db (backup ${outcome.backup_id}).`,
      });
      await loadLibrary();
      await refreshRbStatus();
    } catch (e) {
      setConfirmApplyOpen(false);
      setActionNotice({ kind: "err", text: String(e) });
    } finally {
      setApplying(false);
    }
  }

  async function handleOpenBackupsModal() {
    setBackupsOpen(true);
    setConfirmRestore(null);
    setLoadingBackups(true);
    try {
      const [list] = await Promise.all([
        invoke<BackupRecord[]>("list_backups"),
        refreshRbStatus(),
      ]);
      setBackups(list);
    } catch (e) {
      setActionNotice({ kind: "err", text: `Erro ao listar backups: ${String(e)}` });
    } finally {
      setLoadingBackups(false);
    }
  }

  async function handleConfirmRestore() {
    if (!confirmRestore || restoring) return;
    const status = await refreshRbStatus();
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
        backupId: confirmRestore.backup_id,
      });
      setConfirmRestore(null);
      setBackupsOpen(false);
      setManualOverrides({});
      setActionNotice({
        kind: "ok",
        text: `Backup ${report.backup_id} restaurado bit-exact (SHA-256 ${report.restored_sha256.slice(0, 10)}…).`,
      });
      await loadLibrary();
      await refreshRbStatus();
    } catch (e) {
      setActionNotice({ kind: "err", text: `Erro ao restaurar: ${String(e)}` });
    } finally {
      setRestoring(false);
    }
  }

  function handleToggleTrack(id: string) {
    setManualOverrides((prev) => ({ ...prev, [id]: !checkedIds.has(id) }));
  }

  function handleToggleAllVisible(selectAll: boolean) {
    setManualOverrides((prev) => {
      const next = { ...prev };
      for (const t of visibleTracks) {
        if (isSupportedFormat(t.folder_path)) next[t.id] = selectAll;
      }
      return next;
    });
  }

  async function handleStartAnalysis() {
    if (!library || analyzing) return;
    // Analisa faixas visiveis (apenas formatos suportados)
    const ids = visibleTracks.filter((t) => isSupportedFormat(t.folder_path)).map((t) => t.id);
    if (ids.length === 0) return;

    setAnalyzing(true);
    setAnalysisError(null);
    setLastSummary(null);
    setProgress({ completed: 0, total: ids.length, from_cache: 0, content_id: "" });
    try {
      const summary = await invoke<BatchSummary>("start_analysis", { trackIds: ids });
      setLastSummary(summary);
    } catch (e) {
      setAnalysisError(String(e));
    } finally {
      setAnalyzing(false);
    }
  }

  async function handleCancelAnalysis() {
    try {
      await invoke("cancel_analysis");
    } catch {
      // ignora se ja terminou
    }
  }

  const supportedVisibleCount = useMemo(
    () => visibleTracks.filter((t) => isSupportedFormat(t.folder_path)).length,
    [visibleTracks],
  );
  const progressPct =
    progress && progress.total > 0 ? Math.min(100, Math.round((progress.completed / progress.total) * 100)) : 0;

  const rbOpen = rbStatus?.is_running ?? true;

  return (
    <div className="app-shell">
      <Sidebar
        library={library}
        rbStatus={rbStatus}
        loading={loadingLib}
        activeView={activeView}
        onSelectView={setActiveView}
        onReload={() => {
          void loadLibrary();
          void refreshRbStatus();
        }}
      />

      <main className="workspace">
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

          <div className="segmented" role="group" aria-label="Notação de tonalidade">
            {(
              [
                ["camelot", "Camelot"],
                ["classic", "Classic"],
                ["openkey", "Open Key"],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                className={`seg-btn${notation === val ? " active" : ""}`}
                onClick={() => setNotation(val)}
              >
                {label}
              </button>
            ))}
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

          <label className="threshold-control" title="Limiar mínimo de confiança para pré-seleção automática">
            <span>Limiar</span>
            <input
              type="range"
              min={0.4}
              max={0.95}
              step={0.05}
              value={threshold}
              onChange={(e) => setThreshold(Number(e.target.value))}
              aria-label="Limiar de confiança"
            />
            <strong>{Math.round(threshold * 100)}%</strong>
          </label>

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
                disabled={!library || supportedVisibleCount === 0}
                onClick={() => void handleStartAnalysis()}
              >
                <PlayIcon />
                Analisar seleção ({supportedVisibleCount})
              </button>
            )}
          </div>
        </header>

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
                  {progress.completed}/{progress.total} ({progressPct}%) · em cache: {progress.from_cache} · analisadas:{" "}
                  {Math.max(0, progress.completed - progress.from_cache)}
                </span>
              </>
            ) : analysisError ? (
              <span style={{ color: "var(--err)" }}>Erro na análise: {analysisError}</span>
            ) : lastSummary ? (
              <span>
                {lastSummary.cancelled ? "Análise cancelada" : "Análise concluída"}: {lastSummary.from_cache} em cache ·{" "}
                {lastSummary.analyzed} analisadas · {lastSummary.errors} erro(s)
              </span>
            ) : null}
          </div>
        )}

        {loadingLib ? (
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
        ) : (
          <ReviewTable
            tracks={visibleTracks}
            analyses={analyses}
            checkedIds={checkedIds}
            notation={notation}
            threshold={threshold}
            onToggleTrack={handleToggleTrack}
            onToggleAllVisible={handleToggleAllVisible}
          />
        )}

        <footer className="statusbar">
          <div className="statusbar-left">
            <span>
              {visibleTracks.length.toLocaleString("pt-PT")} visíveis ·{" "}
              {applicableChanges.length.toLocaleString("pt-PT")} pronta(s) para aplicar (≥{" "}
              {Math.round(threshold * 100)}%)
            </span>
            {actionNotice && (
              <span className={actionNotice.kind === "err" ? "status-msg-err" : "status-msg-ok"}>
                {actionNotice.text}
              </span>
            )}
          </div>

          <div className="statusbar-actions">
            <span
              className={`rb-pill ${rbStatus === null ? "is-unknown" : rbStatus.is_running ? "is-open" : "is-closed"}`}
              title={
                rbStatus?.is_running
                  ? `Processos ativos: ${rbStatus.processes.join(", ")}`
                  : "Nenhum processo rekordbox.exe ou rekordboxAgent.exe detetado"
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
              className="btn btn-subtle"
              disabled={checkingRb || applying || restoring}
              onClick={() => void refreshRbStatus()}
              title="Atualizar estado do Rekordbox"
            >
              {checkingRb ? "…" : "Verificar"}
            </button>
            <button
              type="button"
              className="btn btn-subtle"
              disabled={applying || restoring || analyzing}
              onClick={() => void handleOpenBackupsModal()}
            >
              Backups / Rollback
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={applicableChanges.length === 0 || rbOpen || analyzing || applying || restoring}
              onClick={() => void handleOpenApplyModal()}
              title={
                rbOpen
                  ? "Fecha o Rekordbox e o rekordboxAgent para ativar a escrita"
                  : applicableChanges.length === 0
                    ? "Seleciona pelo menos uma faixa analisada com key divergente"
                    : "Aplicar alterações selecionadas em master.db"
              }
            >
              Aplicar alterações ({applicableChanges.length})
            </button>
          </div>
        </footer>
      </main>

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
                    {track.key_canonical ? formatCanonicalKey(track.key_canonical, notation) : track.key_raw || "—"} →{" "}
                    <strong>{formatCanonicalKey(analysis.key, notation)}</strong>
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

      {backupsOpen && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={() => {
            if (!restoring) {
              setConfirmRestore(null);
              setBackupsOpen(false);
            }
          }}
        >
          <div
            className="modal-card modal-card-wide"
            role="dialog"
            aria-modal="true"
            aria-labelledby="backups-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="backups-modal-title" className="modal-title">
              Backups / Rollback
            </h2>
            {rbStatus?.is_running && (
              <div className="lib-notice">
                Rekordbox aberto ({rbStatus.processes.join(", ")}) — fecha-o para poderes restaurar um backup.
              </div>
            )}

            {confirmRestore ? (
              <div className="modal-confirm-box">
                <p className="modal-desc">
                  Confirmas o restauro bit-exact do backup <code>{confirmRestore.backup_id}</code> (
                  {formatUtcShort(confirmRestore.created_at_utc)}, {confirmRestore.track_count} faixa(s))?
                </p>
                <p className="modal-desc">
                  A <code>master.db</code> atual será movida para uma pasta de quarentena antes de repor o backup e
                  validar SHA-256 + integridade SQLCipher.
                </p>
                <div className="modal-footer">
                  <button
                    type="button"
                    className="btn"
                    disabled={restoring}
                    onClick={() => setConfirmRestore(null)}
                  >
                    Voltar
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={restoring || rbOpen}
                    onClick={() => void handleConfirmRestore()}
                  >
                    {restoring ? "A restaurar…" : "Confirmar restauro"}
                  </button>
                </div>
              </div>
            ) : loadingBackups ? (
              <p className="modal-desc">A carregar histórico de backups…</p>
            ) : backups.length === 0 ? (
              <p className="modal-desc">Ainda não existem backups registados.</p>
            ) : (
              <div className="backup-list">
                {backups.map((bk) => (
                  <div key={bk.backup_id} className="backup-row">
                    <div className="backup-row-info">
                      <div>
                        <strong>{formatUtcShort(bk.created_at_utc)}</strong>{" "}
                        <span className="status-tag st-cached">{backupStatusLabel(bk.status)}</span>
                      </div>
                      <div className="backup-row-meta">
                        {bk.track_count} faixa(s) · ID <code>{bk.backup_id}</code> · SHA-256{" "}
                        <code>{bk.backup_sha256.slice(0, 12)}</code>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-subtle"
                      disabled={rbOpen || restoring}
                      onClick={() => setConfirmRestore(bk)}
                    >
                      Restaurar
                    </button>
                  </div>
                ))}
              </div>
            )}

            {!confirmRestore && (
              <div className="modal-footer">
                <button
                  type="button"
                  className="btn"
                  disabled={restoring}
                  onClick={() => setBackupsOpen(false)}
                >
                  Fechar
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

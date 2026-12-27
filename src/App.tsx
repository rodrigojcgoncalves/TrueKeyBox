import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Sidebar, type ActiveView } from "./components/Sidebar";
import { ReviewTable } from "./components/ReviewTable";
import {
  isSupportedFormat,
  keysEqual,
  shouldAutoPreselect,
  type BatchSummary,
  type KeyNotation,
  type LibrarySnapshot,
  type PlaylistNode,
  type ProgressEvent,
  type QuickFilter,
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

  return (
    <div className="app-shell">
      <Sidebar
        library={library}
        loading={loadingLib}
        activeView={activeView}
        onSelectView={setActiveView}
        onReload={() => void loadLibrary()}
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
          <span>
            {visibleTracks.length.toLocaleString("pt-PT")} visíveis · {checkedIds.size.toLocaleString("pt-PT")}{" "}
            pré-selecionadas (≥ {Math.round(threshold * 100)}%)
          </span>
          <span className="statusbar-note">
            Modo só leitura — a escrita segura em master.db será ativada na Etapa 2.
          </span>
        </footer>
      </main>
    </div>
  );
}

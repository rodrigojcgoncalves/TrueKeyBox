import { useEffect, useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { KeyBadge } from "./KeyBadge";
import {
  extractExt,
  formatCamelotInNotation,
  formatCanonicalKey,
  isSupportedFormat,
  keysEqual,
  parseCommentKey,
  type KeyNotation,
  type TrackAnalysisEvent,
  type TrackSummary,
  type VisibleColumns,
} from "../types";

interface ReviewTableProps {
  tracks: TrackSummary[];
  analyses: Record<string, TrackAnalysisEvent>;
  selectedIds: Set<string>;
  notation: KeyNotation;
  threshold: number;
  visibleColumns: VisibleColumns;
  busyOp: boolean;
  activeTrackId: string | null;
  onToggleTrack: (id: string) => void;
  onToggleHeaderCheckbox: () => void;
  onClearSelection: () => void;
  onAnalyzeTrack: (id: string) => void;
}

function AnalyzeSingleIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polygon points="6 4 20 12 6 20 6 4" />
    </svg>
  );
}

export function ReviewTable({
  tracks,
  analyses,
  selectedIds,
  notation,
  threshold,
  visibleColumns,
  busyOp,
  activeTrackId,
  onToggleTrack,
  onToggleHeaderCheckbox,
  onClearSelection,
  onAnalyzeTrack,
}: ReviewTableProps) {
  const parentRef = useRef<HTMLDivElement>(null);
  const headerCheckboxRef = useRef<HTMLInputElement>(null);

  const virtualizer = useVirtualizer({
    count: tracks.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 44,
    overscan: 12,
  });

  const supportedTracks = tracks.filter((t) => isSupportedFormat(t.folder_path));
  const selectedVisibleCount = supportedTracks.filter((t) => selectedIds.has(t.id)).length;
  const allVisibleSelected = supportedTracks.length > 0 && selectedVisibleCount === supportedTracks.length;
  const someVisibleSelected = selectedVisibleCount > 0 && selectedVisibleCount < supportedTracks.length;

  useEffect(() => {
    if (headerCheckboxRef.current) {
      headerCheckboxRef.current.indeterminate = someVisibleSelected;
    }
  }, [someVisibleSelected]);

  const colSpecs: { track: string; minPx: number }[] = [
    { track: "20px", minPx: 20 },
    { track: "minmax(180px, 2fr)", minPx: 180 },
    ...(visibleColumns.artist ? [{ track: "minmax(84px, 1fr)", minPx: 84 }] : []),
    { track: "32px", minPx: 32 },
    { track: "42px", minPx: 42 },
    { track: "50px", minPx: 50 },
    { track: "50px", minPx: 50 },
    { track: "68px", minPx: 68 },
    ...(visibleColumns.top3 ? [{ track: "minmax(108px, 1fr)", minPx: 108 }] : []),
    ...(visibleColumns.comment ? [{ track: "54px", minPx: 54 }] : []),
    { track: "68px", minPx: 68 },
    { track: "26px", minPx: 26 },
  ];

  const gridTemplateColumns = colSpecs.map((c) => c.track).join(" ");
  // Largura minima exata (colunas + gaps de 6px + padding lateral de 28px) para zero scroll em ~980px
  const tableMinWidth =
    colSpecs.reduce((acc, c) => acc + c.minPx, 0) + (colSpecs.length - 1) * 6 + 28;

  if (tracks.length === 0) {
    return (
      <div className="state-panel">
        <h2>Nenhuma faixa corresponde aos filtros</h2>
        <p>Ajusta a pesquisa, o filtro rápido ou seleciona outra playlist na barra lateral.</p>
      </div>
    );
  }

  return (
    <div className="table-wrap">
      <div ref={parentRef} className="table-scroll">
        <div className="table-inner" style={{ minWidth: `${tableMinWidth}px` }}>
          <div className="table-grid table-head" role="row" style={{ gridTemplateColumns }}>
            <div>
              <input
                ref={headerCheckboxRef}
                type="checkbox"
                className="checkbox"
                checked={allVisibleSelected}
                disabled={supportedTracks.length === 0}
                onChange={onToggleHeaderCheckbox}
                onDoubleClick={(e) => {
                  e.preventDefault();
                  onClearSelection();
                }}
                title="Clique para selecionar/limpar visíveis · Duplo clique limpa toda a seleção"
                aria-label="Selecionar ou limpar faixas visíveis"
              />
            </div>
            <div>Título</div>
            {visibleColumns.artist && <div>Artista</div>}
            <div>Fmt</div>
            <div style={{ textAlign: "right" }}>BPM</div>
            <div>Key atual</div>
            <div>Key nova</div>
            <div>Confiança</div>
            {visibleColumns.top3 && <div>Top-3</div>}
            {visibleColumns.comment && <div>Coment.</div>}
            <div>Estado</div>
            <div />
          </div>

          <div
            role="rowgroup"
            style={{ height: `${virtualizer.getTotalSize()}px`, position: "relative", width: "100%" }}
          >
          {virtualizer.getVirtualItems().map((vRow) => {
            const track = tracks[vRow.index];
            const analysis = analyses[track.id];
            const checked = selectedIds.has(track.id);
            const ext = extractExt(track.folder_path);
            const supported = isSupportedFormat(track.folder_path);
            const bpm = track.bpm_x100 ? (track.bpm_x100 / 100).toFixed(1) : "—";

            const isDivergent = Boolean(analysis?.key && !keysEqual(track.key_canonical, analysis.key));
            const conf = analysis?.confidence ?? null;
            const confPct = conf !== null ? Math.round(conf * 100) : null;
            const confClass =
              conf === null ? "" : conf >= threshold ? "conf-high" : conf >= 0.45 ? "conf-mid" : "conf-low";

            const cmtKey = parseCommentKey(track.comment);
            const cmtLabel = cmtKey ? formatCanonicalKey(cmtKey, notation) : "—";

            const top3Label =
              analysis && analysis.top3.length > 0
                ? analysis.top3
                    .map((c) => `${formatCamelotInNotation(c.camelot, notation)} ${Math.round(c.confidence * 100)}%`)
                    .join(" · ")
                : "—";

            let statusEl = <span className="row-status st-pending">Pendente</span>;
            if (!supported) {
              statusEl = <span className="row-status st-unsupported">Não suportado</span>;
            } else if (analysis?.error) {
              statusEl = (
                <span className="row-status st-error" title={analysis.error}>
                  <span className="row-status-dot" aria-hidden="true" />
                  Erro
                </span>
              );
            } else if (analysis?.from_cache) {
              statusEl = <span className="row-status st-cached">Em cache</span>;
            } else if (analysis?.camelot) {
              statusEl = (
                <span className="row-status st-analyzed">
                  <span className="row-status-dot" aria-hidden="true" />
                  Analisada
                </span>
              );
            }

            const isAnalyzingThis = activeTrackId === track.id;

            return (
              <div
                key={track.id}
                role="row"
                className={`table-grid table-row${checked ? " is-checked" : ""}`}
                style={{ transform: `translateY(${vRow.start}px)`, gridTemplateColumns }}
              >
                <div>
                  <input
                    type="checkbox"
                    className="checkbox"
                    checked={checked}
                    disabled={!supported}
                    onChange={() => onToggleTrack(track.id)}
                    aria-label={`Selecionar ${track.title || track.id}`}
                  />
                </div>
                <div className="cell-trunc cell-title" title={track.title || track.folder_path}>
                  {track.title || "(sem título)"}
                </div>
                {visibleColumns.artist && (
                  <div className="cell-trunc cell-muted" title={track.artist}>
                    {track.artist || "—"}
                  </div>
                )}
                <div className="cell-fmt">{ext || "—"}</div>
                <div className="cell-num">{bpm}</div>
                <div>
                  <KeyBadge
                    canonical={track.key_canonical}
                    rawFallback={track.key_raw}
                    notation={notation}
                  />
                </div>
                <div>
                  <KeyBadge
                    canonical={analysis?.key}
                    camelotFallback={analysis?.camelot}
                    notation={notation}
                    emphasis={isDivergent}
                  />
                </div>
                <div className="conf-cell">
                  {confPct !== null ? (
                    <>
                      <div className="conf-bar" aria-hidden="true">
                        <div className={`conf-bar-fill ${confClass}`} style={{ width: `${confPct}%` }} />
                      </div>
                      <span style={{ minWidth: 28, textAlign: "right" }}>{confPct}%</span>
                    </>
                  ) : (
                    <span style={{ color: "var(--text-muted)" }}>—</span>
                  )}
                </div>
                {visibleColumns.top3 && (
                  <div className="cell-trunc top3-text" title={top3Label}>
                    {top3Label}
                  </div>
                )}
                {visibleColumns.comment && (
                  <div className="cell-trunc cell-muted" title={track.comment}>
                    {cmtLabel}
                  </div>
                )}
                <div>{statusEl}</div>
                <div className="row-action-cell">
                  {supported && (
                    <button
                      type="button"
                      className={`row-analyze-btn${isAnalyzingThis ? " is-active" : ""}`}
                      disabled={busyOp}
                      onClick={() => onAnalyzeTrack(track.id)}
                      title="Analisar esta faixa"
                      aria-label={`Analisar ${track.title || track.id}`}
                    >
                      <AnalyzeSingleIcon />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          </div>
        </div>
      </div>
    </div>
  );
}

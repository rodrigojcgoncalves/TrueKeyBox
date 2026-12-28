import { useEffect, useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { KeyBadge } from "./KeyBadge";
import type { Strings } from "../i18n";
import {
  extractExt,
  formatCamelotInNotation,
  formatCanonicalKey,
  isSupportedFormat,
  keysEqual,
  parseCommentKey,
  type KeyNotation,
  type SortKey,
  type SortState,
  type TrackAnalysisEvent,
  type TrackSummary,
  type VisibleColumns,
} from "../types";

interface ReviewTableProps {
  t: Strings;
  tracks: TrackSummary[];
  analyses: Record<string, TrackAnalysisEvent>;
  selectedIds: Set<string>;
  notation: KeyNotation;
  threshold: number;
  visibleColumns: VisibleColumns;
  sort: SortState | null;
  busyOp: boolean;
  activeTrackId: string | null;
  onToggleSort: (key: SortKey) => void;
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

function SortAscIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 19V5M6 11l6-6 6 6" />
    </svg>
  );
}

function SortDescIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 5v14M6 13l6 6 6-6" />
    </svg>
  );
}

interface SortableHeaderProps {
  colKey: SortKey;
  label: string;
  sort: SortState | null;
  alignRight?: boolean;
  onToggleSort: (key: SortKey) => void;
}

function SortableHeader({ colKey, label, sort, alignRight = false, onToggleSort }: SortableHeaderProps) {
  const active = sort?.key === colKey;
  const ariaSort = active ? (sort.direction === "asc" ? "ascending" : "descending") : "none";

  return (
    <div
      role="columnheader"
      aria-sort={ariaSort}
      className={`table-head-cell${alignRight ? " is-right" : ""}`}
    >
      <button
        type="button"
        className={`table-sort-btn${active ? " is-active" : ""}`}
        onClick={() => onToggleSort(colKey)}
      >
        <span className="table-sort-label">{label}</span>
        {active && (
          <span className="table-sort-icon">
            {sort.direction === "asc" ? <SortAscIcon /> : <SortDescIcon />}
          </span>
        )}
      </button>
    </div>
  );
}

export function ReviewTable({
  t,
  tracks,
  analyses,
  selectedIds,
  notation,
  threshold,
  visibleColumns,
  sort,
  busyOp,
  activeTrackId,
  onToggleSort,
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

  const supportedTracks = tracks.filter((tr) => isSupportedFormat(tr.folder_path));
  const selectedVisibleCount = supportedTracks.filter((tr) => selectedIds.has(tr.id)).length;
  const allVisibleSelected = supportedTracks.length > 0 && selectedVisibleCount === supportedTracks.length;
  const someVisibleSelected = selectedVisibleCount > 0 && selectedVisibleCount < supportedTracks.length;

  useEffect(() => {
    if (headerCheckboxRef.current) {
      headerCheckboxRef.current.indeterminate = someVisibleSelected;
    }
  }, [someVisibleSelected]);

  // Larguras minimas folgadas para EN e PT com espaco para a seta de ordenacao sem colisoes nem quebra de linha
  const colSpecs: { track: string; minPx: number }[] = [
    { track: "20px", minPx: 20 },
    { track: "minmax(160px, 2fr)", minPx: 160 },
    ...(visibleColumns.artist ? [{ track: "minmax(88px, 1.1fr)", minPx: 88 }] : []),
    { track: "44px", minPx: 44 },
    { track: "48px", minPx: 48 },
    { track: "80px", minPx: 80 },
    { track: "76px", minPx: 76 },
    { track: "96px", minPx: 96 },
    ...(visibleColumns.top3 ? [{ track: "minmax(112px, 1fr)", minPx: 112 }] : []),
    ...(visibleColumns.comment ? [{ track: "78px", minPx: 78 }] : []),
    { track: "78px", minPx: 78 },
    { track: "26px", minPx: 26 },
  ];

  const gridTemplateColumns = colSpecs.map((c) => c.track).join(" ");
  // Largura minima exata (colunas + column-gap 10px + padding lateral 28px)
  const tableMinWidth =
    colSpecs.reduce((acc, c) => acc + c.minPx, 0) + (colSpecs.length - 1) * 10 + 28;

  if (tracks.length === 0) {
    return (
      <div className="state-panel">
        <h2>{t.states.emptyFilterTitle}</h2>
        <p>{t.states.emptyFilterBody}</p>
      </div>
    );
  }

  return (
    <div className="table-wrap">
      <div ref={parentRef} className="table-scroll">
        <div className="table-inner" style={{ minWidth: `${tableMinWidth}px` }}>
          <div className="table-grid table-head" role="row" style={{ gridTemplateColumns }}>
            <div className="table-head-cell">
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
                title={t.table.selectAllTitle}
                aria-label={t.table.selectAllAriaLabel}
              />
            </div>
            <SortableHeader colKey="title" label={t.table.colTitle} sort={sort} onToggleSort={onToggleSort} />
            {visibleColumns.artist && (
              <SortableHeader colKey="artist" label={t.table.colArtist} sort={sort} onToggleSort={onToggleSort} />
            )}
            <SortableHeader colKey="fmt" label={t.table.colFmt} sort={sort} onToggleSort={onToggleSort} />
            <SortableHeader
              colKey="bpm"
              label={t.table.colBpm}
              sort={sort}
              alignRight
              onToggleSort={onToggleSort}
            />
            <SortableHeader
              colKey="currentKey"
              label={t.table.colCurrentKey}
              sort={sort}
              onToggleSort={onToggleSort}
            />
            <SortableHeader colKey="newKey" label={t.table.colNewKey} sort={sort} onToggleSort={onToggleSort} />
            <SortableHeader
              colKey="confidence"
              label={t.table.colConfidence}
              sort={sort}
              onToggleSort={onToggleSort}
            />
            {visibleColumns.top3 && (
              <div role="columnheader" className="table-head-cell">
                {t.table.colTop3}
              </div>
            )}
            {visibleColumns.comment && (
              <SortableHeader colKey="comment" label={t.table.colComment} sort={sort} onToggleSort={onToggleSort} />
            )}
            <SortableHeader colKey="status" label={t.table.colStatus} sort={sort} onToggleSort={onToggleSort} />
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

              let statusEl = <span className="row-status st-pending">{t.table.statusPending}</span>;
              if (!supported) {
                statusEl = <span className="row-status st-unsupported">{t.table.statusUnsupported}</span>;
              } else if (analysis?.error) {
                statusEl = (
                  <span className="row-status st-error" title={analysis.error}>
                    <span className="row-status-dot" aria-hidden="true" />
                    {t.table.statusError}
                  </span>
                );
              } else if (analysis?.from_cache) {
                statusEl = <span className="row-status st-cached">{t.table.statusCached}</span>;
              } else if (analysis?.camelot) {
                statusEl = (
                  <span className="row-status st-analyzed">
                    <span className="row-status-dot" aria-hidden="true" />
                    {t.table.statusAnalyzed}
                  </span>
                );
              }

              const isAnalyzingThis = activeTrackId === track.id;
              const displayName = track.title || track.id;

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
                      aria-label={t.table.selectTrackAriaLabel(displayName)}
                    />
                  </div>
                  <div className="cell-trunc cell-title" title={track.title || track.folder_path}>
                    {track.title || t.table.untitled}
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
                        <span style={{ minWidth: 30, textAlign: "right" }}>{confPct}%</span>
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
                        title={t.table.analyzeSingleTitle}
                        aria-label={t.table.analyzeSingleAriaLabel(displayName)}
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

import { useEffect, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { KeyBadge } from "./KeyBadge";
import type { Strings } from "../i18n";
import {
  camelotToCanonical,
  extractExt,
  formatAnalysisError,
  formatCamelotInNotation,
  formatCanonicalKey,
  getEffectiveNewKey,
  isPreviewableFormat,
  isSupportedFormat,
  keysEqual,
  parseCommentKey,
  type CanonicalKey,
  type KeyNotation,
  type PreviewStateEvent,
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
  manualKeyOverrides: Record<string, CanonicalKey>;
  selectedIds: Set<string>;
  previewState: PreviewStateEvent;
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
  onSelectManualKey: (trackId: string, key: CanonicalKey) => void;
  onRevertManualKey: (trackId: string) => void;
  onRevealTrack: (trackId: string) => void;
  onTogglePreview: (trackId: string) => void;
}

interface PopoverState {
  trackId: string;
  left: number;
  top: number;
  flipUp: boolean;
}

function AnalyzeSingleIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 13v-2M8 16V8M12 19V5M16 15V9M20 13v-2" />
    </svg>
  );
}

function PreviewPlayIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polygon points="6 4 20 12 6 20 6 4" />
    </svg>
  );
}

function PreviewPauseIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="6" y="5" width="4" height="14" rx="1" />
      <rect x="14" y="5" width="4" height="14" rx="1" />
    </svg>
  );
}

function FolderOpenIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
    </svg>
  );
}

function ManualPencilIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" />
    </svg>
  );
}

function RevertIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 7v6h6" />
      <path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13" />
    </svg>
  );
}

function ChevronDownIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 6L9 17l-5-5" />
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
  manualKeyOverrides,
  selectedIds,
  previewState,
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
  onSelectManualKey,
  onRevertManualKey,
  onRevealTrack,
  onTogglePreview,
}: ReviewTableProps) {
  const parentRef = useRef<HTMLDivElement>(null);
  const headerCheckboxRef = useRef<HTMLInputElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [popover, setPopover] = useState<PopoverState | null>(null);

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

  useEffect(() => {
    if (!popover) return;
    const close = () => setPopover(null);
    const onPointerDown = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (popoverRef.current?.contains(target)) return;
      if (target?.closest(".new-key-trigger")) return;
      close();
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.stopPropagation();
        close();
      }
    };
    const scrollEl = parentRef.current;
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", close);
    scrollEl?.addEventListener("scroll", close, { passive: true });
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", close);
      scrollEl?.removeEventListener("scroll", close);
    };
  }, [popover]);

  function handleTogglePopover(trackId: string, anchorEl: HTMLElement) {
    if (popover?.trackId === trackId) {
      setPopover(null);
      return;
    }
    const rect = anchorEl.getBoundingClientRect();
    const popWidth = 212;
    const estHeight = 172;
    const flipUp = rect.bottom + estHeight > window.innerHeight - 16;
    const left = Math.min(Math.max(12, rect.left), window.innerWidth - popWidth - 12);
    const top = flipUp ? Math.max(12, rect.top - 6) : rect.bottom + 6;
    setPopover({ trackId, left, top, flipUp });
  }

  function handlePromoteCandidate(trackId: string, camelot: string, primaryKey: CanonicalKey | null) {
    const candidateKey = camelotToCanonical(camelot);
    if (!candidateKey) return;
    if (primaryKey && keysEqual(candidateKey, primaryKey)) {
      onRevertManualKey(trackId);
    } else {
      onSelectManualKey(trackId, candidateKey);
    }
    setPopover(null);
  }

  // Larguras minimas folgadas para EN e PT com espaco para ordenacao, indicador manual e acoes da linha
  const colSpecs: { track: string; minPx: number }[] = [
    { track: "20px", minPx: 20 },
    { track: "minmax(160px, 2fr)", minPx: 160 },
    ...(visibleColumns.artist ? [{ track: "minmax(88px, 1.1fr)", minPx: 88 }] : []),
    { track: "44px", minPx: 44 },
    { track: "48px", minPx: 48 },
    { track: "80px", minPx: 80 },
    { track: "106px", minPx: 106 },
    { track: "96px", minPx: 96 },
    ...(visibleColumns.top3 ? [{ track: "minmax(168px, 1.35fr)", minPx: 168 }] : []),
    ...(visibleColumns.comment ? [{ track: "78px", minPx: 78 }] : []),
    { track: "78px", minPx: 78 },
    { track: "56px", minPx: 56 },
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

  const popoverAnalysis = popover ? analyses[popover.trackId] : undefined;
  const popoverOverride = popover ? manualKeyOverrides[popover.trackId] : undefined;
  const popoverPrimaryKey =
    popoverAnalysis && !popoverAnalysis.error
      ? (popoverAnalysis.key ?? camelotToCanonical(popoverAnalysis.camelot))
      : null;
  const popoverEffectiveKey = getEffectiveNewKey(popoverAnalysis, popoverOverride);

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
              const manualOverride = manualKeyOverrides[track.id];
              const primaryKey =
                analysis && !analysis.error
                  ? (analysis.key ?? camelotToCanonical(analysis.camelot))
                  : null;
              const effectiveKey = getEffectiveNewKey(analysis, manualOverride);
              const isManual = Boolean(manualOverride && primaryKey && !keysEqual(manualOverride, primaryKey));

              const checked = selectedIds.has(track.id);
              const ext = extractExt(track.folder_path);
              const supported = isSupportedFormat(track.folder_path);
              const bpm = track.bpm_x100 ? (track.bpm_x100 / 100).toFixed(1) : "—";

              const isDivergent = Boolean(effectiveKey && !keysEqual(track.key_canonical, effectiveKey));
              const conf = analysis?.confidence ?? null;
              const confPct = conf !== null ? Math.round(conf * 100) : null;
              const confClass =
                conf === null ? "" : conf >= threshold ? "conf-high" : conf >= 0.45 ? "conf-mid" : "conf-low";

              const cmtKey = parseCommentKey(track.comment);
              const cmtLabel = cmtKey ? formatCanonicalKey(cmtKey, notation) : "—";
              const primaryLabel = primaryKey ? formatCanonicalKey(primaryKey, notation) : "—";
              const hasAlternatives = Boolean(analysis && !analysis.error && analysis.top3.length > 1);
              const friendlyError = analysis?.error ? formatAnalysisError(analysis.error, t) : null;

              let statusEl = <span className="row-status st-pending">{t.table.statusPending}</span>;
              if (!supported) {
                statusEl = <span className="row-status st-unsupported">{t.table.statusUnsupported}</span>;
              } else if (friendlyError) {
                statusEl = (
                  <span className="row-status st-error is-diagnostic" title={friendlyError}>
                    <span className="row-status-dot" aria-hidden="true" />
                    {t.table.statusError}
                  </span>
                );
              } else if (analysis?.from_cache) {
                statusEl = <span className="row-status st-cached">{t.table.statusCached}</span>;
              } else if (effectiveKey) {
                statusEl = (
                  <span className="row-status st-analyzed">
                    <span className="row-status-dot" aria-hidden="true" />
                    {t.table.statusAnalyzed}
                  </span>
                );
              }

              const isAnalyzingThis = activeTrackId === track.id;
              const displayName = track.title || track.id;
              const canPreview = isPreviewableFormat(track.folder_path);
              const isPreviewTrack =
                previewState.trackId === track.id && previewState.status !== "stopped";
              const isPlayingThis = isPreviewTrack && previewState.status === "playing";
              const isPausedThis = isPreviewTrack && previewState.status === "paused";

              return (
                <div
                  key={track.id}
                  role="row"
                  className={`table-grid table-row${checked ? " is-checked" : ""}${isPreviewTrack ? " is-previewing" : ""}`}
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
                  <div className="title-cell-inner">
                    {canPreview && (
                      <button
                        type="button"
                        className={`row-preview-btn${isPlayingThis ? " is-playing" : isPausedThis ? " is-paused" : ""}`}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          onTogglePreview(track.id);
                        }}
                        title={
                          isPlayingThis
                            ? t.table.previewPauseTitle
                            : isPausedThis
                              ? t.table.previewResumeTitle
                              : t.table.previewPlayTitle
                        }
                        aria-label={
                          isPlayingThis
                            ? t.table.previewPauseAriaLabel(displayName)
                            : isPausedThis
                              ? t.table.previewResumeAriaLabel(displayName)
                              : t.table.previewPlayAriaLabel(displayName)
                        }
                        aria-pressed={isPlayingThis}
                      >
                        {isPlayingThis ? <PreviewPauseIcon /> : <PreviewPlayIcon />}
                      </button>
                    )}
                    <span className="cell-trunc cell-title" title={track.title || track.folder_path}>
                      {track.title || t.table.untitled}
                    </span>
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
                  <div className="new-key-cell">
                    {hasAlternatives ? (
                      <button
                        type="button"
                        className={`new-key-trigger${popover?.trackId === track.id ? " is-open" : ""}`}
                        onClick={(ev) => handleTogglePopover(track.id, ev.currentTarget)}
                        title={
                          isManual
                            ? `${t.table.manualOverrideTooltip(primaryLabel)} · ${t.table.chooseAlternativeTitle}`
                            : t.table.chooseAlternativeTitle
                        }
                        aria-haspopup="menu"
                        aria-expanded={popover?.trackId === track.id}
                      >
                        <KeyBadge
                          canonical={effectiveKey}
                          camelotFallback={analysis?.camelot}
                          notation={notation}
                          emphasis={isDivergent}
                        />
                        <span className="new-key-chevron" aria-hidden="true">
                          <ChevronDownIcon />
                        </span>
                      </button>
                    ) : (
                      <KeyBadge
                        canonical={effectiveKey}
                        camelotFallback={analysis?.camelot}
                        notation={notation}
                        emphasis={isDivergent}
                      />
                    )}
                    {isManual && (
                      <>
                        <span
                          className="manual-key-indicator"
                          title={t.table.manualOverrideTooltip(primaryLabel)}
                          aria-label={t.table.manualOverrideLabel}
                        >
                          <ManualPencilIcon />
                        </span>
                        <button
                          type="button"
                          className="manual-revert-btn"
                          onClick={() => onRevertManualKey(track.id)}
                          title={t.table.revertManualTitle(primaryLabel)}
                          aria-label={t.table.revertManualAriaLabel(displayName, primaryLabel)}
                        >
                          <RevertIcon />
                        </button>
                      </>
                    )}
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
                    <div className="top3-cell">
                      {analysis && !analysis.error && analysis.top3.length > 0 ? (
                        <div className="top3-list">
                          {analysis.top3.slice(0, 3).map((cand, idx) => {
                            const candCanon = camelotToCanonical(cand.camelot);
                            const isSelected = Boolean(candCanon && effectiveKey && keysEqual(candCanon, effectiveKey));
                            const keyLabel = formatCamelotInNotation(cand.camelot, notation);
                            const pct = Math.round(cand.confidence * 100);
                            return (
                              <button
                                key={`${cand.camelot}-${idx}`}
                                type="button"
                                className={`top3-chip${isSelected ? " is-active" : ""}`}
                                onClick={() => handlePromoteCandidate(track.id, cand.camelot, primaryKey)}
                                title={
                                  idx === 0 && isManual
                                    ? t.table.revertManualTitle(keyLabel)
                                    : t.table.promoteCandidateTitle(keyLabel, pct)
                                }
                              >
                                <span className="top3-chip-key">{keyLabel}</span>
                                <span className="top3-chip-pct">{pct}%</span>
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <span className="top3-text">—</span>
                      )}
                    </div>
                  )}
                  {visibleColumns.comment && (
                    <div className="cell-trunc cell-muted" title={track.comment}>
                      {cmtLabel}
                    </div>
                  )}
                  <div>{statusEl}</div>
                  <div className="row-action-cell">
                    {analysis?.error && (
                      <button
                        type="button"
                        className="row-reveal-btn"
                        onClick={() => onRevealTrack(track.id)}
                        title={t.table.revealInExplorerTitle}
                        aria-label={t.table.revealInExplorerAriaLabel(displayName)}
                      >
                        <FolderOpenIcon />
                      </button>
                    )}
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

      {popover && popoverAnalysis && !popoverAnalysis.error && popoverAnalysis.top3.length > 0 && (
        <div
          ref={popoverRef}
          className={`key-alt-popover${popover.flipUp ? " is-flip-up" : ""}`}
          role="menu"
          style={{ left: `${popover.left}px`, top: `${popover.top}px` }}
        >
          <div className="key-alt-header">{t.table.alternativesHeading}</div>
          <div className="key-alt-list">
            {popoverAnalysis.top3.slice(0, 3).map((cand, idx) => {
              const candCanon = camelotToCanonical(cand.camelot);
              const isSelected = Boolean(
                candCanon && popoverEffectiveKey && keysEqual(candCanon, popoverEffectiveKey),
              );
              const pct = Math.round(cand.confidence * 100);
              return (
                <button
                  key={`${cand.camelot}-${idx}`}
                  type="button"
                  role="menuitemradio"
                  aria-checked={isSelected}
                  className={`key-alt-item${isSelected ? " is-active" : ""}`}
                  onClick={() => handlePromoteCandidate(popover.trackId, cand.camelot, popoverPrimaryKey)}
                >
                  <span className="key-alt-rank">#{idx + 1}</span>
                  <KeyBadge canonical={candCanon} camelotFallback={cand.camelot} notation={notation} compact />
                  <span className="key-alt-pct">{pct}%</span>
                  <span className="key-alt-check" aria-hidden="true">
                    {isSelected ? <CheckIcon /> : null}
                  </span>
                </button>
              );
            })}
          </div>
          {popoverOverride && popoverPrimaryKey && !keysEqual(popoverOverride, popoverPrimaryKey) && (
            <button
              type="button"
              className="key-alt-revert"
              onClick={() => {
                onRevertManualKey(popover.trackId);
                setPopover(null);
              }}
            >
              <RevertIcon />
              <span>{t.table.revertManualTitle(formatCanonicalKey(popoverPrimaryKey, notation))}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

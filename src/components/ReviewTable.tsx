import { useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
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
} from "../types";

interface ReviewTableProps {
  tracks: TrackSummary[];
  analyses: Record<string, TrackAnalysisEvent>;
  checkedIds: Set<string>;
  notation: KeyNotation;
  threshold: number;
  onToggleTrack: (id: string) => void;
  onToggleAllVisible: (selectAll: boolean) => void;
}

export function ReviewTable({
  tracks,
  analyses,
  checkedIds,
  notation,
  threshold,
  onToggleTrack,
  onToggleAllVisible,
}: ReviewTableProps) {
  const parentRef = useRef<HTMLDivElement>(null);

  const virtualizer = useVirtualizer({
    count: tracks.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 36,
    overscan: 14,
  });

  const allChecked = tracks.length > 0 && tracks.every((t) => checkedIds.has(t.id));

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
      <div className="table-grid table-head" role="row">
        <div>
          <input
            type="checkbox"
            className="checkbox"
            checked={allChecked}
            onChange={(e) => onToggleAllVisible(e.target.checked)}
            aria-label="Selecionar todas as faixas visíveis"
          />
        </div>
        <div>Título</div>
        <div>Artista</div>
        <div>Fmt</div>
        <div style={{ textAlign: "right" }}>BPM</div>
        <div>Key atual</div>
        <div>Key nova</div>
        <div>Confiança</div>
        <div>Top-3</div>
        <div>Coment.</div>
        <div>Estado</div>
      </div>

      <div ref={parentRef} className="table-scroll" role="rowgroup">
        <div style={{ height: `${virtualizer.getTotalSize()}px`, position: "relative", width: "100%" }}>
          {virtualizer.getVirtualItems().map((vRow) => {
            const track = tracks[vRow.index];
            const analysis = analyses[track.id];
            const checked = checkedIds.has(track.id);
            const ext = extractExt(track.folder_path);
            const supported = isSupportedFormat(track.folder_path);
            const bpm = track.bpm_x100 ? (track.bpm_x100 / 100).toFixed(1) : "—";

            const curLabel = track.key_canonical
              ? formatCanonicalKey(track.key_canonical, notation)
              : track.key_raw || "—";
            const newLabel = analysis?.key
              ? formatCanonicalKey(analysis.key, notation)
              : formatCamelotInNotation(analysis?.camelot ?? null, notation);

            const isDivergent = Boolean(analysis?.key && !keysEqual(track.key_canonical, analysis.key));
            const isSame = Boolean(analysis?.key && keysEqual(track.key_canonical, analysis.key));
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

            let statusEl = <span className="status-tag st-pending">Pendente</span>;
            if (!supported) {
              statusEl = <span className="status-tag st-unsupported">Não suportado</span>;
            } else if (analysis?.error) {
              statusEl = (
                <span className="status-tag st-error" title={analysis.error}>
                  Erro
                </span>
              );
            } else if (analysis?.from_cache) {
              statusEl = <span className="status-tag st-cached">Em cache</span>;
            } else if (analysis?.camelot) {
              statusEl = <span className="status-tag st-analyzed">Analisada</span>;
            }

            return (
              <div
                key={track.id}
                role="row"
                className={`table-grid table-row${checked ? " is-checked" : ""}`}
                style={{ transform: `translateY(${vRow.start}px)` }}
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
                <div className="cell-trunc" title={track.title || track.folder_path}>
                  {track.title || "(sem título)"}
                </div>
                <div className="cell-trunc cell-muted" title={track.artist}>
                  {track.artist || "—"}
                </div>
                <div>
                  <span className="fmt-pill">{ext || "?"}</span>
                </div>
                <div className="cell-num">{bpm}</div>
                <div>
                  <span className={`key-pill${!track.key_canonical && !track.key_raw ? " is-empty" : ""}`}>
                    {curLabel}
                  </span>
                </div>
                <div>
                  <span
                    className={`key-pill${
                      !analysis?.camelot ? " is-empty" : isDivergent ? " is-diff" : isSame ? " is-same" : ""
                    }`}
                  >
                    {newLabel}
                  </span>
                </div>
                <div className="conf-cell">
                  {confPct !== null ? (
                    <>
                      <div className="conf-bar" aria-hidden="true">
                        <div className={`conf-bar-fill ${confClass}`} style={{ width: `${confPct}%` }} />
                      </div>
                      <span style={{ minWidth: 32, textAlign: "right" }}>{confPct}%</span>
                    </>
                  ) : (
                    <span style={{ color: "var(--text-muted)" }}>—</span>
                  )}
                </div>
                <div className="cell-trunc top3-text" title={top3Label}>
                  {top3Label}
                </div>
                <div className="cell-trunc cell-muted" title={track.comment}>
                  {cmtLabel}
                </div>
                <div>{statusEl}</div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

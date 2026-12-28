import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { KeyBadge } from "./KeyBadge";
import type {
  BackupDetails,
  BackupRecord,
  KeyNotation,
  RekordboxStatus,
} from "../types";

interface BackupsModalProps {
  open: boolean;
  backups: BackupRecord[];
  loading: boolean;
  restoring: boolean;
  rbStatus: RekordboxStatus | null;
  notation: KeyNotation;
  initialExpandedBackupId: string | null;
  onClose: () => void;
  onRestore: (backup: BackupRecord) => Promise<void>;
}

function CloseIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6L6 18M6 6l12 12" />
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
  if (status === "rolled_back_auto") return "Rollback automático";
  if (status === "failed") return "Falhou";
  return status;
}

export function BackupsModal({
  open,
  backups,
  loading,
  restoring,
  rbStatus,
  notation,
  initialExpandedBackupId,
  onClose,
  onRestore,
}: BackupsModalProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [detailsById, setDetailsById] = useState<Record<string, BackupDetails>>({});
  const [loadingDetailId, setLoadingDetailId] = useState<string | null>(null);
  const [detailErrors, setDetailErrors] = useState<Record<string, string>>({});
  const [confirmRestore, setConfirmRestore] = useState<BackupRecord | null>(null);

  const ensureDetails = useCallback(
    async (backupId: string): Promise<BackupDetails | null> => {
      if (detailsById[backupId]) return detailsById[backupId];
      setLoadingDetailId(backupId);
      setDetailErrors((prev) => {
        const next = { ...prev };
        delete next[backupId];
        return next;
      });
      try {
        const data = await invoke<BackupDetails>("get_backup_details", { backupId });
        setDetailsById((prev) => ({ ...prev, [backupId]: data }));
        return data;
      } catch (e) {
        setDetailErrors((prev) => ({ ...prev, [backupId]: String(e) }));
        return null;
      } finally {
        setLoadingDetailId((cur) => (cur === backupId ? null : cur));
      }
    },
    [detailsById],
  );

  useEffect(() => {
    if (!open) {
      setExpandedId(null);
      setDetailsById({});
      setDetailErrors({});
      setConfirmRestore(null);
    }
  }, [open]);

  useEffect(() => {
    if (open && initialExpandedBackupId && !loading) {
      setExpandedId(initialExpandedBackupId);
      void ensureDetails(initialExpandedBackupId);
    }
  }, [open, initialExpandedBackupId, loading, ensureDetails]);

  if (!open) return null;

  const rbOpen = rbStatus?.is_running ?? true;

  async function handleToggleDetails(backupId: string) {
    if (expandedId === backupId) {
      setExpandedId(null);
      return;
    }
    setExpandedId(backupId);
    await ensureDetails(backupId);
  }

  async function handleRequestRestore(bk: BackupRecord) {
    setConfirmRestore(bk);
    await ensureDetails(bk.backup_id);
  }

  const confirmDetails = confirmRestore ? detailsById[confirmRestore.backup_id] : null;

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={() => {
        if (!restoring) onClose();
      }}
    >
      <div
        className="modal-card modal-card-wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="backups-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header-row">
          <h2 id="backups-modal-title" className="modal-title">
            Backups e Rollback
          </h2>
          <button
            type="button"
            className="btn btn-icon-only btn-subtle"
            disabled={restoring}
            onClick={onClose}
            aria-label="Fechar janela de backups"
          >
            <CloseIcon />
          </button>
        </div>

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

            {confirmDetails?.has_subsequent_db_changes && (
              <div className="warn-banner" role="alert">
                <strong>Alterações posteriores detetadas na master.db:</strong> restaurar este backup repõe o ficheiro{" "}
                <code>master.db</code> inteiro e substitui edições feitas depois no Rekordbox (novos cues, playlists ou
                faixas importadas). A versão atual é movida para quarentena antes do restauro.
              </div>
            )}

            <p className="modal-desc">
              A <code>master.db</code> atual será preservada em quarentena antes de repor o backup e validar SHA-256 e
              integridade SQLCipher.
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
                onClick={() => void onRestore(confirmRestore)}
              >
                {restoring ? "A restaurar…" : "Confirmar restauro"}
              </button>
            </div>
          </div>
        ) : loading ? (
          <p className="modal-desc">A carregar histórico de backups…</p>
        ) : backups.length === 0 ? (
          <p className="modal-desc">Ainda não existem backups registados.</p>
        ) : (
          <div className="backup-list">
            {backups.map((bk) => {
              const isExpanded = expandedId === bk.backup_id;
              const details = detailsById[bk.backup_id];
              const isLoadingDetail = loadingDetailId === bk.backup_id;
              const detailErr = detailErrors[bk.backup_id];
              const statusClass =
                bk.status === "applied"
                  ? " is-applied"
                  : bk.status === "failed"
                    ? " is-failed"
                    : "";

              return (
                <div key={bk.backup_id} className="backup-item">
                  <div className="backup-row">
                    <div className="backup-row-info">
                      <div className="backup-row-head">
                        <strong>{formatUtcShort(bk.created_at_utc)}</strong>
                        <span className={`backup-status-label${statusClass}`}>
                          {backupStatusLabel(bk.status)}
                        </span>
                      </div>
                      <div className="backup-row-meta">
                        {bk.track_count} faixa(s) · <code>{bk.backup_id}</code> · SHA-256{" "}
                        <code>{bk.backup_sha256.slice(0, 12)}</code>
                      </div>
                    </div>
                    <div className="backup-row-actions">
                      <button
                        type="button"
                        className="btn btn-subtle"
                        aria-expanded={isExpanded}
                        onClick={() => void handleToggleDetails(bk.backup_id)}
                      >
                        {isExpanded ? "Ocultar detalhes" : "Ver detalhes"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-subtle"
                        disabled={rbOpen || restoring}
                        onClick={() => void handleRequestRestore(bk)}
                      >
                        Restaurar
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="backup-details">
                      {isLoadingDetail ? (
                        <div className="backup-details-empty">A carregar detalhes do manifesto…</div>
                      ) : detailErr ? (
                        <div className="status-msg-err">Erro ao ler detalhes: {detailErr}</div>
                      ) : details ? (
                        <>
                          {details.has_subsequent_db_changes && (
                            <div className="warn-banner" role="alert">
                              <strong>Alterações posteriores na master.db:</strong> restaurar repõe o ficheiro{" "}
                              <code>master.db</code> inteiro e substitui edições feitas depois no Rekordbox (a versão
                              atual fica guardada em quarentena).
                            </div>
                          )}
                          {details.changes.length === 0 ? (
                            <div className="backup-details-empty">Sem alterações de faixas registadas neste manifesto.</div>
                          ) : (
                            <>
                              <div className="backup-details-caption">
                                Reversão prevista ao restaurar ({details.changes.length} faixa(s)):
                              </div>
                              <div className="backup-changes-list">
                                {details.changes.map((ch) => {
                                  const oldFallback =
                                    ch.old_key_id === "" || ch.old_key_id === "0" ? "—" : "(anterior)";
                                  return (
                                    <div key={ch.content_id} className="modal-preview-row">
                                      <span className="cell-trunc" title={ch.title || ch.content_id}>
                                        {ch.title || `Faixa #${ch.content_id}`}
                                      </span>
                                      <span className="modal-preview-keys">
                                        <KeyBadge
                                          canonical={ch.new_key}
                                          camelotFallback={ch.new_camelot}
                                          notation={notation}
                                          compact
                                        />
                                        <ArrowRightIcon />
                                        <KeyBadge
                                          canonical={ch.old_key}
                                          rawFallback={oldFallback}
                                          notation={notation}
                                          compact
                                        />
                                      </span>
                                    </div>
                                  );
                                })}
                              </div>
                            </>
                          )}
                        </>
                      ) : null}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {!confirmRestore && (
          <div className="modal-footer">
            <button type="button" className="btn" disabled={restoring} onClick={onClose}>
              Fechar
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

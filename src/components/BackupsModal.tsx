import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { KeyBadge } from "./KeyBadge";
import type { Strings } from "../i18n";
import type {
  BackupDetails,
  BackupRecord,
  KeyNotation,
  RekordboxStatus,
} from "../types";

interface BackupsModalProps {
  t: Strings;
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

function formatUtcShort(iso: string, locale: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(locale, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function backupStatusLabel(status: string, t: Strings): string {
  if (status === "applied") return t.backups.statusApplied;
  if (status === "restored") return t.backups.statusRestored;
  if (status === "rolled_back_auto") return t.backups.statusRolledBackAuto;
  if (status === "failed") return t.backups.statusFailed;
  return status;
}

export function BackupsModal({
  t,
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

  const confirmDetails = confirmRestore ? detailsById[confirmRestore.backup_id] ?? null : null;
  const confirmLoading = Boolean(confirmRestore && loadingDetailId === confirmRestore.backup_id);
  const confirmDetailErr = confirmRestore ? detailErrors[confirmRestore.backup_id] : undefined;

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
            {t.backups.title}
          </h2>
          <button
            type="button"
            className="btn btn-icon-only btn-subtle"
            disabled={restoring}
            onClick={onClose}
            aria-label={t.backups.closeAriaLabel}
          >
            <CloseIcon />
          </button>
        </div>

        {rbStatus?.is_running && (
          <div className="lib-notice">{t.backups.rbOpenWarning(rbStatus.processes.join(", "))}</div>
        )}

        {confirmRestore ? (
          <div className="modal-confirm-box">
            <p className="modal-desc">
              {t.backups.confirmRestoreLead(
                confirmRestore.backup_id,
                formatUtcShort(confirmRestore.created_at_utc, t.locale),
                confirmRestore.track_count,
              )}
            </p>

            {confirmLoading ? (
              <div className="modal-notice">{t.backups.loadingManifest}</div>
            ) : confirmDetails?.has_subsequent_db_changes ? (
              <div className="warn-banner" role="alert">
                <strong>{t.backups.subsequentWarningTitle}</strong>
                {t.backups.subsequentWarningBodyBeforeCode}
                <code>master.db</code>
                {t.backups.subsequentWarningBodyAfterCode}
              </div>
            ) : confirmDetailErr || confirmDetails === null ? (
              <div className="warn-banner" role="alert">
                <strong>{t.backups.subsequentUnverifiedTitle}</strong>
                {t.backups.subsequentUnverifiedBodyBeforeCode}
                <code>master.db</code>
                {t.backups.subsequentUnverifiedBodyAfterCode}
              </div>
            ) : null}

            <p className="modal-desc">
              {t.backups.quarantineNoteBeforeCode}
              <code>master.db</code>
              {t.backups.quarantineNoteAfterCode}
            </p>

            <div className="modal-footer">
              <button
                type="button"
                className="btn"
                disabled={restoring}
                onClick={() => setConfirmRestore(null)}
              >
                {t.backups.back}
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={restoring || rbOpen || confirmLoading}
                onClick={() => void onRestore(confirmRestore)}
              >
                {restoring ? t.backups.restoring : t.backups.confirmRestore}
              </button>
            </div>
          </div>
        ) : loading ? (
          <p className="modal-desc">{t.backups.loadingHistory}</p>
        ) : backups.length === 0 ? (
          <p className="modal-desc">{t.backups.emptyHistory}</p>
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
                        <strong>{formatUtcShort(bk.created_at_utc, t.locale)}</strong>
                        <span className={`backup-status-label${statusClass}`}>
                          {backupStatusLabel(bk.status, t)}
                        </span>
                      </div>
                      <div className="backup-row-meta">
                        {t.backups.tracksLabel(bk.track_count)} · <code>{bk.backup_id}</code> · SHA-256{" "}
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
                        {isExpanded ? t.backups.hideDetails : t.backups.viewDetails}
                      </button>
                      <button
                        type="button"
                        className="btn btn-subtle"
                        disabled={rbOpen || restoring}
                        onClick={() => void handleRequestRestore(bk)}
                      >
                        {t.backups.restore}
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="backup-details">
                      {isLoadingDetail ? (
                        <div className="backup-details-empty">{t.backups.loadingManifest}</div>
                      ) : detailErr ? (
                        <div className="status-msg-err">{t.backups.detailsError(detailErr)}</div>
                      ) : details ? (
                        <>
                          {details.has_subsequent_db_changes && (
                            <div className="warn-banner" role="alert">
                              <strong>{t.backups.subsequentInlineTitle}</strong>
                              {t.backups.subsequentInlineBodyBeforeCode}
                              <code>master.db</code>
                              {t.backups.subsequentInlineBodyAfterCode}
                            </div>
                          )}
                          {details.changes.length === 0 ? (
                            <div className="backup-details-empty">{t.backups.noChangesInManifest}</div>
                          ) : (
                            <>
                              <div className="backup-details-caption">
                                {t.backups.revertCaption(details.changes.length)}
                              </div>
                              <div className="backup-changes-list">
                                {details.changes.map((ch) => {
                                  const oldFallback =
                                    ch.old_key_id === "" || ch.old_key_id === "0"
                                      ? "—"
                                      : t.backups.previousKeyFallback;
                                  return (
                                    <div key={ch.content_id} className="modal-preview-row">
                                      <span className="cell-trunc" title={ch.title || ch.content_id}>
                                        {ch.title || t.backups.trackFallback(ch.content_id)}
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
              {t.backups.close}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

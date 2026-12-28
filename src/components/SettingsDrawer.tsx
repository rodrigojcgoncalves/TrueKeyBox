import { useState, type ReactNode } from "react";
import { KeyBadge } from "./KeyBadge";
import type { KeyNotation, ThemeMode, UserPrefs, VisibleColumns } from "../types";

type SettingsTab = "general" | "view";

interface SettingsDrawerProps {
  open: boolean;
  prefs: UserPrefs;
  busy: boolean;
  onChangePrefs: (next: UserPrefs) => void;
  onClose: () => void;
  onOpenBackups: () => void;
}

function CloseIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6L6 18M6 6l12 12" />
    </svg>
  );
}

function SlidersIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" />
    </svg>
  );
}

function EyeIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function MusicNoteIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 18V5l12-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="16" r="3" />
    </svg>
  );
}

function GaugeIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 14l4-4" />
      <path d="M3.34 19a10 10 0 1 1 17.32 0" />
    </svg>
  );
}

function ShieldIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    </svg>
  );
}

function ContrastIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 3v18" />
      <path d="M12 8l5-3M12 13l7-4M12 18l5-3" />
    </svg>
  );
}

function SunIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 12.79A9 9 0 1 1 11.21 3a7 7 0 0 0 9.79 9.79z" />
    </svg>
  );
}

function ColumnsIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16M15 4v16" />
    </svg>
  );
}

function UserIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="8" r="4" />
      <path d="M4 20a8 8 0 0 1 16 0" />
    </svg>
  );
}

function BarsIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 18h16M7 14v-4M12 14V6M17 14v-6" />
    </svg>
  );
}

function CommentIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  );
}

const SAMPLE_KEY = { tonic: 9, mode: "Minor" as const }; // 8A / Am / 1m

interface ToggleSwitchProps {
  icon: ReactNode;
  label: string;
  checked: boolean;
  onChange: () => void;
}

function ToggleSwitch({ icon, label, checked, onChange }: ToggleSwitchProps) {
  return (
    <div className="switch-row" onClick={onChange}>
      <span className="switch-label">
        {icon}
        <span>{label}</span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        className={`switch-btn${checked ? " is-on" : ""}`}
        onClick={(e) => {
          e.stopPropagation();
          onChange();
        }}
      >
        <span className="switch-thumb" aria-hidden="true" />
      </button>
    </div>
  );
}

export function SettingsDrawer({
  open,
  prefs,
  busy,
  onChangePrefs,
  onClose,
  onOpenBackups,
}: SettingsDrawerProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>("general");

  if (!open) return null;

  function setTheme(theme: ThemeMode) {
    onChangePrefs({ ...prefs, theme });
  }

  function setNotation(notation: KeyNotation) {
    onChangePrefs({ ...prefs, notation });
  }

  function setThreshold(threshold: number) {
    onChangePrefs({ ...prefs, threshold });
  }

  function toggleColumn(col: keyof VisibleColumns) {
    onChangePrefs({
      ...prefs,
      columns: { ...prefs.columns, [col]: !prefs.columns[col] },
    });
  }

  return (
    <div className="drawer-backdrop" role="presentation" onClick={onClose}>
      <aside
        className="drawer-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-drawer-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="drawer-header">
          <h2 id="settings-drawer-title" className="modal-title">
            Definições
          </h2>
          <button
            type="button"
            className="btn btn-icon-only btn-subtle"
            onClick={onClose}
            aria-label="Fechar definições"
          >
            <CloseIcon />
          </button>
        </div>

        <div className="drawer-tabs" role="tablist" aria-label="Secções de definições">
          <button
            type="button"
            role="tab"
            id="tab-settings-general"
            aria-selected={activeTab === "general"}
            aria-controls="panel-settings-general"
            className={`drawer-tab${activeTab === "general" ? " active" : ""}`}
            onClick={() => setActiveTab("general")}
          >
            <SlidersIcon />
            Geral
          </button>
          <button
            type="button"
            role="tab"
            id="tab-settings-view"
            aria-selected={activeTab === "view"}
            aria-controls="panel-settings-view"
            className={`drawer-tab${activeTab === "view" ? " active" : ""}`}
            onClick={() => setActiveTab("view")}
          >
            <EyeIcon />
            Ver
          </button>
        </div>

        <div
          className="drawer-body"
          role="tabpanel"
          id={activeTab === "general" ? "panel-settings-general" : "panel-settings-view"}
          aria-labelledby={activeTab === "general" ? "tab-settings-general" : "tab-settings-view"}
        >
          {activeTab === "general" ? (
            <>
              <section className="settings-section">
                <div className="settings-heading-row">
                  <span className="settings-heading-icon">
                    <MusicNoteIcon />
                  </span>
                  <h3 className="settings-heading">Notação de tonalidade</h3>
                </div>
                <div className="settings-sample-row">
                  <span>Exemplo (Lá menor):</span>
                  <KeyBadge canonical={SAMPLE_KEY} notation={prefs.notation} compact />
                </div>
                <div className="segmented segmented-full" role="group" aria-label="Notação de tonalidade">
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
                      className={`seg-btn${prefs.notation === val ? " active" : ""}`}
                      onClick={() => setNotation(val)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </section>

              <section className="settings-section">
                <div className="settings-row-head">
                  <div className="settings-heading-row">
                    <span className="settings-heading-icon">
                      <GaugeIcon />
                    </span>
                    <h3 className="settings-heading">Limiar de confiança alta</h3>
                  </div>
                  <strong className="settings-value">{Math.round(prefs.threshold * 100)}%</strong>
                </div>
                <p className="settings-hint">
                  Define o mínimo usado no filtro «Alta conf.» e no atalho «Selecionar divergentes».
                </p>
                <input
                  type="range"
                  className="settings-range"
                  min={0.4}
                  max={0.95}
                  step={0.05}
                  value={prefs.threshold}
                  onChange={(e) => setThreshold(Number(e.target.value))}
                  aria-label="Limiar de confiança alta"
                />
              </section>

              <section className="settings-section">
                <div className="settings-heading-row">
                  <span className="settings-heading-icon">
                    <ShieldIcon />
                  </span>
                  <h3 className="settings-heading">Segurança e Backups</h3>
                </div>
                <p className="settings-hint">
                  Consulta o histórico de lotes gravados na <code>master.db</code>, inspeciona cada faixa alterada e
                  restaura qualquer backup verificado por SHA-256.
                </p>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => {
                    onClose();
                    onOpenBackups();
                  }}
                >
                  <ShieldIcon />
                  Backups / Rollback
                </button>
              </section>
            </>
          ) : (
            <>
              <section className="settings-section">
                <div className="settings-heading-row">
                  <span className="settings-heading-icon">
                    <ContrastIcon />
                  </span>
                  <h3 className="settings-heading">Aparência</h3>
                </div>
                <p className="settings-hint">Alterna instantaneamente entre o modo Claro suave e o modo Escuro.</p>
                <div className="segmented segmented-two" role="group" aria-label="Tema da interface">
                  <button
                    type="button"
                    className={`seg-btn${prefs.theme === "light" ? " active" : ""}`}
                    onClick={() => setTheme("light")}
                  >
                    <SunIcon />
                    Claro
                  </button>
                  <button
                    type="button"
                    className={`seg-btn${prefs.theme === "dark" ? " active" : ""}`}
                    onClick={() => setTheme("dark")}
                  >
                    <MoonIcon />
                    Escuro
                  </button>
                </div>
              </section>

              <section className="settings-section">
                <div className="settings-heading-row">
                  <span className="settings-heading-icon">
                    <ColumnsIcon />
                  </span>
                  <h3 className="settings-heading">Colunas da tabela</h3>
                </div>
                <p className="settings-hint">
                  Ativa ou oculta colunas secundárias para manter a tabela compacta sem scroll horizontal.
                </p>
                <div className="settings-switches">
                  <ToggleSwitch
                    icon={<UserIcon />}
                    label="Artista"
                    checked={prefs.columns.artist}
                    onChange={() => toggleColumn("artist")}
                  />
                  <ToggleSwitch
                    icon={<BarsIcon />}
                    label="Alternativas (Top-3)"
                    checked={prefs.columns.top3}
                    onChange={() => toggleColumn("top3")}
                  />
                  <ToggleSwitch
                    icon={<CommentIcon />}
                    label="Comentários"
                    checked={prefs.columns.comment}
                    onChange={() => toggleColumn("comment")}
                  />
                </div>
              </section>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}

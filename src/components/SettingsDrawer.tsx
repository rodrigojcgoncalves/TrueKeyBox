import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { KeyBadge } from "./KeyBadge";
import type { Language, Strings } from "../i18n";
import type { KeyNotation, ThemeMode, UserPrefs, VisibleColumns } from "../types";
import { APP_VERSION, type UpdateCheckResult } from "../updates";

export type SettingsTabId = "general" | "view";

interface SettingsTabDef {
  id: SettingsTabId;
  label: string;
  icon: ReactNode;
}

interface SettingsDrawerProps {
  t: Strings;
  open: boolean;
  activeTab: SettingsTabId;
  prefs: UserPrefs;
  busy: boolean;
  updateInfo: UpdateCheckResult | null;
  onChangeTab: (tab: SettingsTabId) => void;
  onChangePrefs: (next: UserPrefs) => void;
  onClose: () => void;
  onOpenBackups: () => void;
  onReportBug: () => void;
  onOpenReleasePage: () => void;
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

function GlobeIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18" />
      <path d="M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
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

function InfoIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 16v-4" />
      <path d="M12 8h.01" />
    </svg>
  );
}

function BugIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 7a4 4 0 0 1 8 0" />
      <rect x="7" y="7" width="10" height="12" rx="5" />
      <path d="M12 7v12" />
      <path d="M7 11H4M20 11h-3M7 15H4M20 15h-3M8 8L5 5M16 8l3-3" />
    </svg>
  );
}

function ExternalLinkIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 4h6v6" />
      <path d="M10 14L20 4" />
      <path d="M19 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5" />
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
  t,
  open,
  activeTab,
  prefs,
  busy,
  updateInfo,
  onChangeTab,
  onChangePrefs,
  onClose,
  onOpenBackups,
  onReportBug,
  onOpenReleasePage,
}: SettingsDrawerProps) {
  const tabRefs = useRef<Partial<Record<SettingsTabId, HTMLButtonElement | null>>>({});
  const [indicator, setIndicator] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  });

  const tabs: SettingsTabDef[] = [
    { id: "general", label: t.settings.tabGeneral, icon: <SlidersIcon /> },
    { id: "view", label: t.settings.tabView, icon: <EyeIcon /> },
  ];

  const measureIndicator = useCallback(() => {
    const btn = tabRefs.current[activeTab];
    if (!btn) return;
    setIndicator({
      left: btn.offsetLeft,
      width: btn.offsetWidth,
      ready: true,
    });
  }, [activeTab]);

  useLayoutEffect(() => {
    if (!open) return;
    measureIndicator();
  }, [open, activeTab, prefs.language, measureIndicator]);

  useEffect(() => {
    if (!open) return;
    window.addEventListener("resize", measureIndicator);
    return () => window.removeEventListener("resize", measureIndicator);
  }, [open, measureIndicator]);

  if (!open) return null;

  const activeIndex = Math.max(
    0,
    tabs.findIndex((tab) => tab.id === activeTab),
  );

  function setLanguage(language: Language) {
    onChangePrefs({ ...prefs, language });
  }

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

  function renderTabPanel(tabId: SettingsTabId): ReactNode {
    if (tabId === "general") {
      return (
        <>
          <section className="settings-section">
            <div className="settings-heading-row">
              <span className="settings-heading-icon">
                <GlobeIcon />
              </span>
              <h3 className="settings-heading">{t.settings.languageHeading}</h3>
            </div>
            <p className="settings-hint">{t.settings.languageHint}</p>
            <div className="segmented segmented-two" role="group" aria-label={t.settings.languageGroupAriaLabel}>
              <button
                type="button"
                className={`seg-btn${prefs.language === "en" ? " active" : ""}`}
                onClick={() => setLanguage("en")}
              >
                English
              </button>
              <button
                type="button"
                className={`seg-btn${prefs.language === "pt" ? " active" : ""}`}
                onClick={() => setLanguage("pt")}
              >
                Português
              </button>
            </div>
          </section>

          <section className="settings-section">
            <div className="settings-heading-row">
              <span className="settings-heading-icon">
                <MusicNoteIcon />
              </span>
              <h3 className="settings-heading">{t.settings.notationHeading}</h3>
            </div>
            <div className="settings-sample-row">
              <span>{t.settings.notationSample}</span>
              <KeyBadge canonical={SAMPLE_KEY} notation={prefs.notation} compact />
            </div>
            <div className="segmented segmented-full" role="group" aria-label={t.settings.notationGroupAriaLabel}>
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
                <h3 className="settings-heading">{t.settings.thresholdHeading}</h3>
              </div>
              <strong className="settings-value">{Math.round(prefs.threshold * 100)}%</strong>
            </div>
            <p className="settings-hint">{t.settings.thresholdHint}</p>
            <input
              type="range"
              className="settings-range"
              min={0.4}
              max={0.95}
              step={0.05}
              value={prefs.threshold}
              onChange={(e) => setThreshold(Number(e.target.value))}
              aria-label={t.settings.thresholdAriaLabel}
            />
          </section>

          <section className="settings-section">
            <div className="settings-heading-row">
              <span className="settings-heading-icon">
                <ShieldIcon />
              </span>
              <h3 className="settings-heading">{t.settings.safetyHeading}</h3>
            </div>
            <p className="settings-hint">
              {t.settings.safetyHintBeforeCode}
              <code>master.db</code>
              {t.settings.safetyHintAfterCode}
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
              {t.settings.openBackups}
            </button>
          </section>

          <section className="settings-section">
            <div className="settings-row-head">
              <div className="settings-heading-row">
                <span className="settings-heading-icon">
                  <InfoIcon />
                </span>
                <h3 className="settings-heading">{t.settings.aboutHeading}</h3>
              </div>
              <span
                className="settings-version-pill"
                aria-label={t.settings.versionAriaLabel(APP_VERSION)}
              >
                v{APP_VERSION}
              </span>
            </div>
            <p className="settings-hint">{t.settings.aboutHint}</p>

            {updateInfo?.hasUpdate && (
              <div className="update-banner" role="status">
                <div className="update-banner-copy">
                  <strong>{t.settings.updateAvailableTitle(updateInfo.latestVersion)}</strong>
                  <span>{t.settings.updateAvailableHint}</span>
                </div>
                <button
                  type="button"
                  className="btn btn-primary btn-compact"
                  onClick={onOpenReleasePage}
                >
                  <ExternalLinkIcon />
                  {t.settings.openRelease}
                </button>
              </div>
            )}

            <div>
              <button type="button" className="btn" onClick={onReportBug}>
                <BugIcon />
                {t.settings.reportBug}
              </button>
            </div>
          </section>
        </>
      );
    }

    return (
      <>
        <section className="settings-section">
          <div className="settings-heading-row">
            <span className="settings-heading-icon">
              <ContrastIcon />
            </span>
            <h3 className="settings-heading">{t.settings.appearanceHeading}</h3>
          </div>
          <p className="settings-hint">{t.settings.appearanceHint}</p>
          <div className="segmented segmented-two" role="group" aria-label={t.settings.themeGroupAriaLabel}>
            <button
              type="button"
              className={`seg-btn${prefs.theme === "light" ? " active" : ""}`}
              onClick={() => setTheme("light")}
            >
              <SunIcon />
              {t.settings.themeLight}
            </button>
            <button
              type="button"
              className={`seg-btn${prefs.theme === "dark" ? " active" : ""}`}
              onClick={() => setTheme("dark")}
            >
              <MoonIcon />
              {t.settings.themeDark}
            </button>
          </div>
        </section>

        <section className="settings-section">
          <div className="settings-heading-row">
            <span className="settings-heading-icon">
              <ColumnsIcon />
            </span>
            <h3 className="settings-heading">{t.settings.columnsHeading}</h3>
          </div>
          <p className="settings-hint">{t.settings.columnsHint}</p>
          <div className="settings-switches">
            <ToggleSwitch
              icon={<UserIcon />}
              label={t.settings.colArtist}
              checked={prefs.columns.artist}
              onChange={() => toggleColumn("artist")}
            />
            <ToggleSwitch
              icon={<BarsIcon />}
              label={t.settings.colTop3}
              checked={prefs.columns.top3}
              onChange={() => toggleColumn("top3")}
            />
            <ToggleSwitch
              icon={<CommentIcon />}
              label={t.settings.colComments}
              checked={prefs.columns.comment}
              onChange={() => toggleColumn("comment")}
            />
          </div>
        </section>
      </>
    );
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
            {t.settings.title}
          </h2>
          <button
            type="button"
            className="btn btn-icon-only btn-subtle"
            onClick={onClose}
            aria-label={t.settings.closeAriaLabel}
          >
            <CloseIcon />
          </button>
        </div>

        <div className="drawer-tabs" role="tablist" aria-label={t.settings.tabsAriaLabel}>
          {tabs.map((tab) => {
            const isActive = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[tab.id] = el;
                }}
                type="button"
                role="tab"
                id={`tab-settings-${tab.id}`}
                aria-selected={isActive}
                aria-controls={`panel-settings-${tab.id}`}
                className={`drawer-tab${isActive ? " active" : ""}`}
                onClick={() => onChangeTab(tab.id)}
              >
                {tab.icon}
                {tab.label}
              </button>
            );
          })}
          {indicator.ready && (
            <span
              className="drawer-tab-indicator"
              aria-hidden="true"
              style={{
                transform: `translateX(${indicator.left}px)`,
                width: `${indicator.width}px`,
              }}
            />
          )}
        </div>

        <div className="drawer-panels-viewport">
          <div
            className="drawer-panels-track"
            style={{ transform: `translateX(-${activeIndex * 100}%)` }}
          >
            {tabs.map((tab) => {
              const isActive = tab.id === activeTab;
              return (
                <div
                  key={tab.id}
                  className="drawer-panel-slide"
                  role="tabpanel"
                  id={`panel-settings-${tab.id}`}
                  aria-labelledby={`tab-settings-${tab.id}`}
                  aria-hidden={!isActive}
                  inert={!isActive}
                >
                  {renderTabPanel(tab.id)}
                </div>
              );
            })}
          </div>
        </div>
      </aside>
    </div>
  );
}

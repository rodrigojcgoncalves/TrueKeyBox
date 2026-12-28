import { useState } from "react";
import { BrandMark } from "./BrandMark";
import type { Strings } from "../i18n";
import type { KeyNotation, LibrarySnapshot, PlaylistNode, RekordboxStatus, ThemeMode } from "../types";
import type { UpdateCheckResult } from "../updates";

export type ActiveView =
  | { kind: "all" }
  | { kind: "recent" }
  | { kind: "playlist"; id: string; name: string };

interface SidebarProps {
  t: Strings;
  library: LibrarySnapshot | null;
  rbStatus: RekordboxStatus | null;
  loading: boolean;
  activeView: ActiveView | null;
  theme: ThemeMode;
  notation: KeyNotation;
  threshold: number;
  updateInfo: UpdateCheckResult | null;
  onSelectView: (view: ActiveView) => void;
  onReload: () => void;
  onOpenSettings: () => void;
  onOpenUpdateNotice: () => void;
  onToggleTheme: () => void;
}

function RefreshIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </svg>
  );
}

function ChevronIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 18l6-6-6-6" />
    </svg>
  );
}

function FolderIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
    </svg>
  );
}

function PlaylistIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 6h16M4 12h16M4 18h10" />
    </svg>
  );
}

function LibraryIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 18V5l12-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="16" r="3" />
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

function SettingsIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.08a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}

function SunIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 12.79A9 9 0 1 1 11.21 3a7 7 0 0 0 9.79 9.79z" />
    </svg>
  );
}

function UpdateIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 16V8M8.5 11.5L12 8l3.5 3.5" />
    </svg>
  );
}

function notationShortLabel(n: KeyNotation): string {
  if (n === "classic") return "Classic";
  if (n === "openkey") return "Open Key";
  return "Camelot";
}

function countSubtreeTracks(node: PlaylistNode): number {
  if (!node.is_folder) return node.track_ids.length;
  return node.children.reduce((acc, c) => acc + countSubtreeTracks(c), 0);
}

export function Sidebar({
  t,
  library,
  rbStatus,
  loading,
  activeView,
  theme,
  notation,
  threshold,
  updateInfo,
  onSelectView,
  onReload,
  onOpenSettings,
  onOpenUpdateNotice,
  onToggleTheme,
}: SidebarProps) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [playlistsOpen, setPlaylistsOpen] = useState(true);

  function toggleFolder(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function renderNode(node: PlaylistNode, depth: number) {
    const isOpen = expanded.has(node.id);
    const isActive = activeView?.kind === "playlist" && activeView.id === node.id;
    const count = countSubtreeTracks(node);

    return (
      <div key={node.id}>
        <button
          type="button"
          className={`nav-item${isActive ? " active" : ""}`}
          style={{ paddingLeft: `${10 + depth * 14}px` }}
          aria-expanded={node.is_folder ? isOpen : undefined}
          onClick={() => {
            if (node.is_folder) {
              toggleFolder(node.id);
            } else {
              onSelectView({ kind: "playlist", id: node.id, name: node.name });
            }
          }}
        >
          {node.is_folder ? (
            <span className={`tree-chevron${isOpen ? " open" : ""}`}>
              <ChevronIcon />
            </span>
          ) : (
            <span style={{ width: 14, flexShrink: 0 }} />
          )}
          {node.is_folder ? <FolderIcon /> : <PlaylistIcon />}
          <span className="nav-item-name" title={node.name}>
            {node.name || t.sidebar.unnamedPlaylist}
          </span>
          <span className="nav-count">{count}</span>
        </button>
        {node.is_folder && isOpen && node.children.map((child) => renderNode(child, depth + 1))}
      </div>
    );
  }

  return (
    <aside className="sidebar" aria-label={t.sidebar.ariaLabel}>
      <div className="sidebar-header">
        <div className="brand-row">
          <div className="brand-lockup">
            <BrandMark size={22} />
            <h1 className="brand-title">TrueKeyBox</h1>
          </div>
          <button
            type="button"
            className="btn btn-icon-only btn-subtle"
            onClick={onReload}
            disabled={loading}
            title={t.sidebar.reloadTitle}
            aria-label={t.sidebar.reloadTitle}
          >
            <RefreshIcon />
          </button>
        </div>

        <div className="lib-meta">
          <span>
            {library
              ? t.sidebar.localTracks(library.local_track_count.toLocaleString(t.locale))
              : loading
                ? t.sidebar.openingDb
                : t.sidebar.noLibrary}
          </span>
        </div>

        {(rbStatus?.is_running || library?.rekordbox_running) && (
          <div className="lib-notice">{t.sidebar.rbOpenNotice}</div>
        )}
      </div>

      <nav className="sidebar-nav" aria-label={t.sidebar.navAriaLabel}>
        <div className="nav-section-label">{t.sidebar.sectionCollection}</div>
        <button
          type="button"
          className={`nav-item${activeView?.kind === "recent" ? " active" : ""}`}
          onClick={() => onSelectView({ kind: "recent" })}
        >
          <ClockIcon />
          <span className="nav-item-name">{t.sidebar.recentlyAdded}</span>
          <span className="nav-count">{library ? library.recently_added_ids.length : 0}</span>
        </button>
        <button
          type="button"
          className={`nav-item${activeView?.kind === "all" ? " active" : ""}`}
          onClick={() => onSelectView({ kind: "all" })}
        >
          <LibraryIcon />
          <span className="nav-item-name">{t.sidebar.allTracks}</span>
          <span className="nav-count">{library ? library.local_track_count : 0}</span>
        </button>

        <button
          type="button"
          className="nav-section-toggle"
          aria-expanded={playlistsOpen}
          aria-label={t.sidebar.togglePlaylistsLabel(playlistsOpen)}
          onClick={() => setPlaylistsOpen((prev) => !prev)}
        >
          <span className={`tree-chevron${playlistsOpen ? " open" : ""}`}>
            <ChevronIcon />
          </span>
          <span>{t.sidebar.sectionPlaylists}</span>
        </button>

        <div className={`playlists-collapse${playlistsOpen ? " is-open" : ""}`} aria-hidden={!playlistsOpen}>
          <div className="playlists-collapse-inner" inert={!playlistsOpen}>
            {library && library.playlist_tree.length > 0 ? (
              library.playlist_tree.map((node) => renderNode(node, 0))
            ) : (
              <div style={{ padding: "8px 10px", color: "var(--text-muted)", fontSize: 12 }}>
                {loading ? t.sidebar.loadingTree : t.sidebar.noPlaylists}
              </div>
            )}
          </div>
        </div>
      </nav>

      <div className="sidebar-footer">
        {updateInfo?.hasUpdate && (
          <button
            type="button"
            className="sidebar-update-btn"
            onClick={onOpenUpdateNotice}
            title={t.sidebar.updateAvailableTooltip(updateInfo.latestVersion)}
          >
            <UpdateIcon />
            <span className="sidebar-update-text">
              {t.sidebar.updateAvailable(updateInfo.latestVersion)}
            </span>
          </button>
        )}
        <div className="sidebar-footer-row">
          <button type="button" className="sidebar-settings-btn" onClick={onOpenSettings}>
            <SettingsIcon />
            <span className="sidebar-settings-label">{t.sidebar.settings}</span>
            <span className="sidebar-prefs-hint">
              {notationShortLabel(notation)} · {Math.round(threshold * 100)}%
            </span>
          </button>
          <button
            type="button"
            className="sidebar-theme-btn"
            onClick={onToggleTheme}
            title={theme === "dark" ? t.sidebar.switchToLight : t.sidebar.switchToDark}
            aria-label={theme === "dark" ? t.sidebar.switchToLight : t.sidebar.switchToDark}
          >
            {theme === "dark" ? <SunIcon /> : <MoonIcon />}
          </button>
        </div>
      </div>
    </aside>
  );
}

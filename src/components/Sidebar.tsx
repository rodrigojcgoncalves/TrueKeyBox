import { useState } from "react";
import type { LibrarySnapshot, PlaylistNode, RekordboxStatus } from "../types";

export type ActiveView =
  | { kind: "all" }
  | { kind: "recent" }
  | { kind: "playlist"; id: string; name: string };

interface SidebarProps {
  library: LibrarySnapshot | null;
  rbStatus: RekordboxStatus | null;
  loading: boolean;
  activeView: ActiveView;
  onSelectView: (view: ActiveView) => void;
  onReload: () => void;
}

function ShieldIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    </svg>
  );
}

function RefreshIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </svg>
  );
}

function ChevronIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M9 18l6-6-6-6" />
    </svg>
  );
}

function FolderIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
    </svg>
  );
}

function ListIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

function countSubtreeTracks(node: PlaylistNode): number {
  if (!node.is_folder) return node.track_ids.length;
  return node.children.reduce((acc, c) => acc + countSubtreeTracks(c), 0);
}

export function Sidebar({ library, rbStatus, loading, activeView, onSelectView, onReload }: SidebarProps) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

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
    const isActive = activeView.kind === "playlist" && activeView.id === node.id;
    const count = countSubtreeTracks(node);

    return (
      <div key={node.id}>
        <button
          type="button"
          className={`nav-item${isActive ? " active" : ""}`}
          style={{ paddingLeft: `${8 + depth * 14}px` }}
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
          {node.is_folder ? <FolderIcon /> : <ListIcon />}
          <span className="nav-item-name" title={node.name}>
            {node.name || "(sem nome)"}
          </span>
          <span className="nav-count">{count}</span>
        </button>
        {node.is_folder && isOpen && node.children.map((child) => renderNode(child, depth + 1))}
      </div>
    );
  }

  return (
    <aside className="sidebar" aria-label="Biblioteca Rekordbox">
      <div className="sidebar-header">
        <div className="brand-row">
          <h1 className="brand-title">Keybox</h1>
          <span
            className={`badge-ro${rbStatus?.is_running ? " is-warn" : ""}`}
            title={
              rbStatus?.is_running
                ? `Processos ativos: ${rbStatus.processes.join(", ")}`
                : "Escrita protegida com backup automático e rollback"
            }
          >
            <ShieldIcon />
            {rbStatus?.is_running ? "RB Aberto" : "Seguro"}
          </span>
        </div>

        <div className="lib-meta">
          <span>
            {library
              ? `${library.local_track_count.toLocaleString("pt-PT")} faixas locais`
              : loading
                ? "A abrir master.db…"
                : "Sem biblioteca"}
          </span>
          <button
            type="button"
            className="btn btn-icon-only"
            onClick={onReload}
            disabled={loading}
            title="Recarregar biblioteca"
            aria-label="Recarregar biblioteca"
          >
            <RefreshIcon />
          </button>
        </div>

        {(rbStatus?.is_running || library?.rekordbox_running) && (
          <div className="lib-notice">
            Rekordbox aberto — leitura segura sobre cópia temporária; escrita bloqueada.
          </div>
        )}
      </div>

      <nav className="sidebar-nav" aria-label="Vistas e playlists">
        <div className="nav-section-label">Coleção</div>
        <button
          type="button"
          className={`nav-item${activeView.kind === "recent" ? " active" : ""}`}
          onClick={() => onSelectView({ kind: "recent" })}
        >
          <ClockIcon />
          <span className="nav-item-name">Adicionadas recentemente</span>
          <span className="nav-count">{library ? library.recently_added_ids.length : 0}</span>
        </button>
        <button
          type="button"
          className={`nav-item${activeView.kind === "all" ? " active" : ""}`}
          onClick={() => onSelectView({ kind: "all" })}
        >
          <ListIcon />
          <span className="nav-item-name">Todas as faixas</span>
          <span className="nav-count">{library ? library.local_track_count : 0}</span>
        </button>

        <div className="nav-section-label">Playlists</div>
        {library && library.playlist_tree.length > 0 ? (
          library.playlist_tree.map((node) => renderNode(node, 0))
        ) : (
          <div style={{ padding: "8px", color: "var(--text-muted)", fontSize: 12 }}>
            {loading ? "A carregar árvore…" : "Nenhuma playlist normal encontrada."}
          </div>
        )}
      </nav>
    </aside>
  );
}

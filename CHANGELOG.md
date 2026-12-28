# Changelog

All notable changes to **TrueKeyBox** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.1] - 2026-12-28

### Added
- **In-App Bug Reporting & GitHub Issue Template:** Added `.github/ISSUE_TEMPLATE/bug_report.yml` with structured fields and a privacy check reminding users never to attach `master.db` or personal data, paired with a new **About & Support** section in Settings (`General` / `Geral`) showing `v0.1.1` and a `Report a bug` / `Reportar erro` button.
- **Safe External GitHub Link Opener (`src-tauri`):** Added a lightweight Rust command `open_github_url` that strictly validates URLs against the `https://github.com/rodrigojcgoncalves/TrueKeyBox/` prefix before opening them in the system's default browser without invoking a shell.
- **Silent Update Check (`src/updates.ts`):** Added a startup check against GitHub Releases (`releases/latest`) with a short timeout, session-scoped memory cache, silent failure handling when offline or rate-limited, and real semantic version (`major.minor.patch`) comparison. When a newer release exists, a discrete indicator appears in the sidebar footer and an update banner with a release link appears in Settings (`General` / `Geral`).
- **"Unanalyzed" Quick Filter:** Added `Unanalyzed` (`Por analisar`) to the toolbar segmented filter to isolate tracks in the active view/playlist without a completed or cached analysis, with refined toolbar spacing for ~980px windows in both EN and PT.
- **Basic Keyboard Shortcuts:** `Ctrl+F` / `Cmd+F` prevents native WebView find and focuses/selects the toolbar search input; `Esc` closes the topmost open modal or Settings drawer, or clears the focused search field when no dialog is open.

## [0.1.0] - 2026-12-28

### Added
- **Local S-KEY Neural Key Detection (`crates/analysis`):** Pure-Rust audio decoding via `Symphonia` (WAV, AIFF, FLAC, MP3 — no FFmpeg required), 22.05 kHz mono resampling via `rubato`, 30-second sliding windows (15s step, trimming 10% intro/outro) with confidence-weighted aggregation, ONNX Runtime inference (`skey.onnx`), and multi-threaded batch processing (`rayon`) with cooperative cancellation.
- **Persistent Local Analysis Cache (`crates/app-store`):** Unencrypted app-owned SQLite database (`app.db`) storing analysis results keyed by fast file fingerprints (path, size, mtime, head/tail 1 MiB SHA-256), model hash, and pipeline version, plus persistent backup and write history.
- **Rekordbox 7.2.18 Library Reader & Safe Writer (`crates/rb-library`):** Read-only discovery via `rbox` (`options.json`) with automatic temporary copy reading when Rekordbox is open, local-only filtering (`ServiceID == 0`), playlist folder tree (excluding Smart Playlists), `"Recently Added"` view (capped at the latest 100 local tracks), and contract-exact single-transaction key updates (`KeyID`, `TrackInfoUpdated + 1`, `rb_local_usn`, `updated_at`, and `agentRegistry.localUpdateCount`) via `rbox::ModelUpdate::update_all`.
- **Multi-Layer Database Safety & Rollback (`crates/safety`):** Real-time Windows detection of `rekordbox.exe` and `rekordboxAgent.exe`, Windows exclusive file locking (`share_mode(0)`), SQLCipher `PRAGMA cipher_integrity_check` and `PRAGMA quick_check` validation, isolated atomic SHA-256 pre-write backups with canonical per-track `manifest.json` details, automatic bit-exact rollback with quarantine on any mid-batch or post-write failure, and manual restore with subsequent-change detection (`has_subsequent_db_changes`).
- **Desktop Interface (`src/`):**
  - Clean empty welcome screen with 3-step onboarding and collapsible `PLAYLISTS` tree.
  - Virtualized high-density review table with **Camelot** (`1A`–`12B`), **Classic**, and **Open Key** notations and WCAG AA Camelot color badges.
  - Explicit zero-by-default track selection, indeterminate header checkbox (double-click to clear all), per-row single-track analysis button, smart toolbar Analyze button (`selected` vs `visible`) with confirmation guard for batches over 200 tracks, and one-click `Select mismatches` shortcut.
  - 3-state clickable column sorting (`asc` / `desc` / natural playlist order) with musical key ordering (`1A`–`12B` / `1d`–`12m` / chromatic Classic) and empty values always pinned to the bottom.
  - Slide-over **Settings** drawer with scalable animated tabs (`General` / `View`), soft Light and Dark themes persisted in `localStorage`, table column toggles, and live **English / Português** language switching (English default).
  - **Backups & Rollback** modal with expandable per-track key reversion previews (`New -> Previous`), subsequent database change warnings, and one-click verified restore.
- **Branding, Licensing & Windows Packaging:** Circular transparent 12-segment Camelot + geometric key vector logo (`assets/truekeybox-icon.svg`, `.png`, `.ico`), adaptive Light/Dark GitHub README banners, GNU GPL-3.0 `LICENSE`, bilingual `README.md` / `README.pt.md`, and Windows x64 NSIS installer (`TrueKeyBox_0.1.0_x64-setup.exe`) with bundled `skey.onnx`.

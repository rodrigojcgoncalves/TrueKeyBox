# Changelog

All notable changes to **TrueKeyBox** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.0] - 2026-12-29

### Added
- **Native Rust Audio Preview (`rodio` + `symphonia`):** Dedicated non-blocking audio thread playing local `.wav`, `.aif`/`.aiff`, `.mp3`, `.flac`, and `.m4a` tracks directly from ~40% of track duration (falling back cleanly to `0s` when duration or seek is unavailable), with per-row play/pause buttons, a compact bottom playback bar, automatic stop on view switch or reload, and immediate Windows file handle release before writes, restores, or window close.
- **One-Click Top-3 Key Promotion:** Click any 2nd or 3rd S-KEY suggestion (from the New Key popover or the Top-3 column) to promote it as a session-scoped manual override without modifying `app.db`, complete with a discrete manual indicator, one-click revert to S-KEY #1, and full integration across notations, sorting, `Mismatches`, `Select mismatches`, and `apply_key_changes`.
- **Per-Track Error Diagnostics & Open in Windows Explorer:** Readable EN/PT error tooltips on failed rows paired with a native Windows Shell reveal action (`CoInitializeEx` + `ILCreateFromPathW` + `SHOpenFolderAndSelectItems` / `ShellExecuteW`, resolving exclusively by `track_id`) that selects the file or opens the nearest existing parent folder when the file is missing.
- **Window Close Protection:** Intercepts `WindowEvent::CloseRequested` in Rust to block closing during active `master.db` writes or restores (with a high-visibility warning) and prompt for confirmation before cancelling an in-progress analysis batch via `confirm_cancel_and_close`.
- **"Unanalyzed" Quick Filter & Keyboard Shortcuts:** Added `Unanalyzed` (`Por analisar`) to the toolbar filter; `Ctrl+F` / `Cmd+F` focuses the search input and `Esc` closes active modals/drawers or clears search.
- **Silent GitHub Update Check & In-App Bug Reporting:** Startup check against GitHub Releases (`releases/latest`) with real SemVer comparison, offline-safe fallback, sidebar/Settings update notice, `v0.2.0` **About & Support** section, `Report a bug` action (`open_github_url`), and `.github/ISSUE_TEMPLATE/bug_report.yml`.

### Security
- **Strict CSP & Minimal Capabilities:** Enabled a restrictive Content Security Policy in `tauri.conf.json` while keeping `capabilities/default.json` limited to `"core:default"`.
- **ONNX Model Integrity & Closed IPC Surface:** Removed arbitrary `model_path` overrides from IPC, gated the `CARGO_MANIFEST_DIR` fallback under `#[cfg(debug_assertions)]`, validated `skey.onnx` bytes against its pinned SHA-256 hash before initializing ONNX Runtime, and blocked percent-encoded path traversal (`%`) in `validate_github_url`.
- **Hardened `master.db` Write & Restore Integrity:** Closed the pre-write TOCTOU window (re-checking Rekordbox processes and `master.db` SHA-256 before `OpenMode::ReadWrite`), switched writes to `BEGIN IMMEDIATE` with fresh-row optimistic guard revalidation, enforced strict `manifest.json` / `backup_id` / `expected_target_db` validation, added staged atomic restore with automatic quarantine rollback guard, restricted quarantine copy fallback to cross-device errors with exclusive locking, enforced canonical path confinement (`\\?\` normalized), and replaced non-Windows `open_exclusive` fail-open with `compile_error!`.
- **Operational Synchronization & Fail-Closed Guards:** Serialized library loading against writes/restores, added atomic `Closing` state to prevent writes starting during shutdown, validated `get_backup_details` against the active `master.db`, enforced fail-closed restore confirmation warnings in `BackupsModal`, and updated yanked `field-offset` (`0.3.7` -> `0.3.8`).

### Fixed
- **Panic & OOM Hardening:** Made `CanonicalKey.tonic` private with Serde `0..=11` validation and `NaN`/non-finite guards in `should_preselect`; fixed multi-byte UTF-8 slicing in `parse_scale_name`; replaced panicking `outputs["probs"]` indexing; validated sample rates (`8_000..=384_000 Hz`), sample ceilings (`try_reserve`), zero-channel/zero-frame packets, and cooperative cancellation during decoding and resampling; rejected zero-channel/zero-rate decoders in audio preview; eliminated truncating/unchecked integer casts in `app-store` and `rb-library`; added `busy_timeout(5s)` and explicit error reporting for `app.db` backup history writes.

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

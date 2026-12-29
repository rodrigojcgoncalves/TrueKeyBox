<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/banner-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="assets/banner-light.svg">
  <img alt="TrueKeyBox — Safe, S-KEY powered harmonic key analysis for Rekordbox" src="assets/banner-dark.svg" width="100%">
</picture>

<br>

[![Release](https://img.shields.io/github/v/release/rodrigojcgoncalves/TrueKeyBox?style=for-the-badge&color=0A84FF)](https://github.com/rodrigojcgoncalves/TrueKeyBox/releases/latest)
[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-1C1E22?style=for-the-badge)](LICENSE)
[![Platform: Windows x64](https://img.shields.io/badge/Platform-Windows%20x64-1C1E22?style=for-the-badge)](https://github.com/rodrigojcgoncalves/TrueKeyBox/releases/latest)
[![Rekordbox 7.2.18+](https://img.shields.io/badge/Rekordbox-7.2.18%2B-1C1E22?style=for-the-badge)](#safety--architecture)
[![Stack: Tauri 2 · Rust · React](https://img.shields.io/badge/Stack-Tauri%202%20%C2%B7%20Rust%20%C2%B7%20React-1C1E22?style=for-the-badge)](#tech-stack)

<p>
  <strong>English</strong> | <a href="README.pt.md">Português</a>
</p>

<p>
  <a href="#features">Features</a> &middot;
  <a href="#screenshots">Screenshots</a> &middot;
  <a href="#safety--architecture">Safety &amp; Architecture</a> &middot;
  <a href="#installation">Installation</a> &middot;
  <a href="#usage">Usage</a> &middot;
  <a href="#tech-stack">Tech Stack</a> &middot;
  <a href="#roadmap">Roadmap</a> &middot;
  <a href="CHANGELOG.md">Changelog</a>
</p>

</div>

---

**TrueKeyBox** is an open-source Windows desktop application that detects musical keys locally using the **S-KEY** neural model (`skey.onnx`) and writes updates directly into Rekordbox's encrypted `master.db` inside a verified atomic backup workflow.
Your audio files (`.wav`, `.aif`, `.aiff`, `.mp3`, `.flac`) are opened strictly **read-only** and are never modified — eliminating WAV header corruption and CDJ `E-8305` risks.

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="img/dark_analysis.png">
  <source media="(prefers-color-scheme: light)" srcset="img/hero-light.png">
  <img alt="TrueKeyBox harmonic review table with Camelot color badges" src="img/dark_analysis.png" width="100%">
</picture>
</div>

---

## Features

Everything below is shipped and verified in **v0.2.0**:

- **Local S-KEY Neural Engine (`skey.onnx`):** Pure Rust decoding (`Symphonia`, no FFmpeg required), resampling (`rubato` to 22.05 kHz mono), weighted 30s window aggregation, SHA-256 verified ONNX model loading, and parallel CPU inference (`ort` + `rayon`) with cooperative cancellation.
- **Fast Native Audio Preview (`rodio` + `symphonia`):** Preview tracks directly from the review table starting at ~40% of the track with a compact bottom control bar (play/pause/stop), supporting `.wav`, `.aif`/`.aiff`, `.mp3`, `.flac`, and `.m4a` while releasing file handles immediately before database writes or restores.
- **One-Click Top-3 Key Promotion:** Click the 2nd or 3rd S-KEY alternative from the New Key popover or Top-3 column to override a track's target key for the session (with a discrete manual indicator and one-click revert to S-KEY #1), reflected consistently across sorting, `Mismatches`, `Select mismatches`, and `Apply changes`.
- **Error Diagnostics & Reveal in Explorer:** Readable EN/PT error tooltips on failed tracks paired with a one-click button to reveal the file (or nearest existing parent folder) in Windows Explorer using native Windows Shell APIs.
- **Persistent Local Cache (`app.db`):** Fingerprints tracks by path, size, modification time, and partial SHA-256 (head/tail 1 MiB) so previously analyzed tracks resolve instantaneously across playlists and sessions.
- **Harmonic Notation & Color Wheel:** Full support for **Camelot** (`1A`–`12B`), **Classic** (`Am`–`C`), and **Open Key** (`1m`–`1d`) with consistent WCAG AA Camelot color badges while preserving Rekordbox's native Alphanumeric/Classic display toggle.
- **Flexible Analysis & Filtering Workflow:** Filter by `All`, `Unanalyzed`, `Mismatches`, `High conf.`, or `Low conf.`, use `Ctrl+F` / `Esc` shortcuts, analyze a single track, selected tracks, or visible tracks in one click (with a confirmation guard above 200 tracks), and sort musically across all columns.
- **Clean Desktop UX & Support:** Adaptive soft Light and Dark themes, bilingual **English / Português** interface, collapsible playlist tree, `"Recently Added"` view (latest 100 local tracks), silent GitHub update check, in-app bug reporting, and window close protection during active analysis, write, or restore operations.
- **Database Protection & One-Click Rollback:** Real-time detection of `rekordbox.exe` and `rekordboxAgent.exe`, `BEGIN IMMEDIATE` transactional writes with pre-write TOCTOU verification, atomic SHA-256 verified backups, per-track reversion preview (`9A -> 1B`), and atomic bit-exact restore with automatic quarantine rollback guard.

---

## Screenshots

| Welcome Screen | Settings (General & View) | Backups & Rollback Details |
| :---: | :---: | :---: |
| <img src="img/load.png" alt="TrueKeyBox welcome screen with 3-step workflow" width="100%"> | <img src="img/settings.png" alt="TrueKeyBox Settings drawer with language, notation and threshold" width="100%"> | <img src="img/backups.png" alt="TrueKeyBox Backups and Rollback modal showing per-track key reversion" width="100%"> |

---

## Safety & Architecture

TrueKeyBox treats Rekordbox's `master.db` as a trust boundary and fails closed whenever any pre-flight or post-write verification is inconclusive.

```mermaid
flowchart LR
    A["Audio Files (Read-Only)"] --> B["S-KEY ONNX Engine"]
    B --> C["Local Cache (app.db)"]
    C --> D["Pre-flight Checks (Process + Exclusive Lock + SHA-256 Backup)"]
    D --> E["Rekordbox master.db (SQLCipher)"]
```

### Multi-Layer Write Protection

1. **Live Process Guard:** Lightweight background polling (every 4s while focused, paused when minimized) plus an enforced backend check blocks writes and restores whenever `rekordbox.exe` or `rekordboxAgent.exe` is running. Browsing while Rekordbox is open automatically reads from an isolated temporary copy.
2. **Windows Exclusive Lock:** Acquires a zero-share OS file handle (`share_mode(0)`) on `master.db` and any existing `-wal`/`-shm`/`-journal` sidecars before snapshotting to guarantee no other process or cloud sync agent holds the database open.
3. **Pre-Write Integrity & Atomic Backup:** Runs SQLCipher `PRAGMA cipher_integrity_check` (must return 0 errors) and `PRAGMA quick_check` (must return `ok`), copies `master.db` and sidecars into an isolated app-managed backup folder (`%APPDATA%\org.truekeybox.app\backups\`), verifies SHA-256 hashes, writes a `manifest.json` with per-track canonical key changes, and atomically publishes the backup before opening the database for writing.
4. **Contract-Exact Transactional Write:** Re-checks Rekordbox processes and `master.db` SHA-256 right before opening `ReadWrite`, then runs a single `BEGIN IMMEDIATE` SQLite transaction that re-reads each target row, revalidates the optimistic `KeyID` guard, updates strictly `djmdContent.KeyID` (mapping exclusively to existing Camelot entries in `djmdKey`, never creating new rows), increments `TrackInfoUpdated + 1`, updates `rb_local_usn` / `updated_at`, and advances `agentRegistry.localUpdateCount`. Streaming tracks (`ServiceID != 0`) are always excluded.
5. **Post-Write Verification & Automatic Rollback:** Re-verifies `cipher_integrity_check`, `quick_check`, table row counts (`djmdContent`, `djmdKey`, `djmdCue`, `djmdSongPlaylist`), `localUpdateCount`, and every modified track's `KeyID`. Any error mid-batch or post-write automatically quarantines the altered file and restores the pre-write backup bit-exact using staged temporary files and an automatic rollback guard.
6. **Subsequent-Change Detection on Manual Restore:** Before manual rollback, TrueKeyBox compares the current `master.db` SHA-256 against `post_write_sha256` and checks for newer backups, warning explicitly if restoring will overwrite later Rekordbox edits while preserving the current database in `%APPDATA%\org.truekeybox.app\quarantine\`.

---

## Installation

### For DJs (Windows x64)

1. Download the latest Windows installer (`TrueKeyBox_0.2.0_x64-setup.exe`) from the [GitHub Releases](https://github.com/rodrigojcgoncalves/TrueKeyBox/releases/latest) page.
2. Run the installer (WebView2 is included in Windows 10/11; the S-KEY ONNX model is bundled automatically).
3. Launch **TrueKeyBox** — your local Rekordbox library is detected automatically via Rekordbox's `options.json`.

### Build from Source (Developers)

**Prerequisites (Windows x64):**
- [Rust toolchain](https://rustup.rs/) (stable MSVC target)
- [Node.js](https://nodejs.org/) (v20+)
- Visual Studio 2022 Build Tools (`Desktop development with C++`) and Perl (for vendored OpenSSL/SQLCipher compilation)
- Microsoft Edge WebView2 Runtime (pre-installed on Windows 10/11)

```powershell
git clone https://github.com/rodrigojcgoncalves/TrueKeyBox.git
cd TrueKeyBox
npm install

# Run in development mode
npm run tauri dev

# Build production executable and Windows NSIS installer
npm run tauri build
```

---

## Usage

1. **Close Rekordbox before writing:** You can browse playlists and analyze tracks while Rekordbox is open, but both `rekordbox.exe` and `rekordboxAgent.exe` must be closed to unlock **Apply changes** and **Restore**.
2. **Select a playlist or `"Recently Added"`:** Pick a focused playlist from the sidebar (or `"Recently Added"` for your latest 100 local tracks). Click **Analyze visible**, check specific tracks for **Analyze selected**, or click the play icon on any single row.
3. **Review and apply safely:** Inspect Camelot badges, confidence scores, and mismatches (use **Select mismatches** to mark high-confidence updates in one click). Confirm **Apply changes** — TrueKeyBox backs up `master.db`, applies the batch, and verifies integrity automatically. Open Rekordbox to see the updated keys with all cues, beatgrids, and waveforms intact.

> **Tip:** Avoid running *"Reload Tags"* inside Rekordbox on updated tracks, and consider disabling Rekordbox's automatic key analysis in `Preferences > Analysis` so Rekordbox does not overwrite your curated keys.

---

## Tech Stack

| Layer | Technology | Role |
| --- | --- | --- |
| Desktop Shell | **Tauri 2.0** | Native Windows shell, typed IPC commands, NSIS installer |
| Backend Core | **Rust** (`key-core`, `safety`, `rb-library`, `analysis`, `app-store`) | Audio decoding, key inference, SQLCipher safety pipeline |
| Frontend UI | **React 19 + TypeScript + Vite** | Virtualized review table, Light/Dark themes, EN/PT i18n |
| Rekordbox DB | **SQLCipher / `rbox` 0.3.2** | Read-only library discovery and contract-exact transactional writes |
| Audio & ML | **Symphonia + rubato + `rodio` + `ort` + S-KEY ONNX** | Pure-Rust audio decoding, 22.05 kHz resampling, native 40% audio preview, local 24-key neural model |

---

## Roadmap

| Status | Version | Scope |
| --- | --- | --- |
| **Shipped** | `v0.1.0` | Local S-KEY ONNX engine, persistent cache (`app.db`), Camelot/Classic/Open Key, single & batch analysis, musical column sorting, Light/Dark themes, EN/PT i18n, atomic SHA-256 backups, per-track reversion preview, bit-exact rollback & quarantine, Windows x64 NSIS installer |
| **Shipped** | `v0.2.0` | Native Rust 40% audio preview (`rodio`), one-click Top-3 key promotion & revert, per-track error diagnostics & reveal in Windows Explorer, window close protection, `Unanalyzed` filter, `Ctrl+F`/`Esc` shortcuts, silent GitHub update check, in-app bug reporting, and full security/TOCTOU/CSP/ONNX integrity hardening |
| **Planned** | `v0.3+` | Album cover art display, interactive Camelot wheel filter, macOS support, waveform/cue inspection tools, optional custom tag sync workflows |

---

## Disclaimer & License

TrueKeyBox is an independent, community-built open-source project and is **not affiliated with, endorsed by, or associated with AlphaTheta Corporation or Pioneer DJ**. Always keep independent backups of your DJ library.

See [CHANGELOG.md](CHANGELOG.md) for full release notes.
Licensed under the **GNU General Public License v3.0** — see [LICENSE](LICENSE) for details.

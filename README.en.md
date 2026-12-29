<p align="center">
  <img src="./assets/icon.png" alt="QwenNote Sync" width="128" height="128" />
</p>

# QwenNote Sync

[简体中文](README.md) | English

Sync personal QwenNote Minutes (通义听悟) AI summaries into your Obsidian vault as clean, read-only Markdown notes.

## Features

- **Direct OAuth 2.1 connection (zero external daemon or relay)**: Connects directly to the remote Streamable-HTTP MCP endpoint (`https://minutes.qwennote.cn/mcp`) using PKCE S256, dynamic client registration, and automatic `refresh_token` renewal with the minimal read-only scope (`qwennote:read`).
- **Cloud-sync safe credential isolation**: Stores all OAuth credentials outside your vault using Obsidian's native encrypted `app.secretStorage` (OS keychain / Windows DPAPI on desktop, Android Keystore / iOS Keychain on mobile, namespaced per vault ID). No secrets are ever written to `data.json` or `synced-uuids.json`, making it safe for vaults synced via iCloud, OneDrive, Dropbox, Nutstore, or Git.
- **Zero runtime dependencies**: Built with a dedicated Streamable-HTTP MCP client over Obsidian's `requestUrl`, respecting system proxies cleanly with a lightweight bundle.
- **Automatic bilingual UI (English & Simplified Chinese)**: Adapts automatically to Obsidian's configured language (`getLanguage()`) and device locale across desktop and mobile settings, sign-in modal, commands, status bar, and notices.
- **Controlled initial backfill and startup incremental sync**: Trigger initial historical backfill manually (with an optional start date filter and cancellation). Subsequent Obsidian startups automatically run a 30-day rolling lookback sync after `metadataCache` resolves.
- **Skip empty summaries and never overwrite**: Notes whose AI summary is still generating (`null` or empty) are skipped without entering the synced ledger so they are picked up on a later sync. Existing local notes are never modified or overwritten, and locally deleted notes stay deleted via `synced-uuids.json`.
- **Structured frontmatter and safe filenames**: Writes local datetimes (`YYYY-MM-DD HH:mm:ss`), AI keywords, duration, share link, and static source tags via Obsidian's `stringifyYaml()`, with cross-platform filename sanitization and collision disambiguation.

## Platform Support & Requirements

- **Obsidian Desktop & Mobile `>= 1.13.0`** (`v1.1.0+`, `isDesktopOnly: false`; supports Windows, macOS, Linux, Android — verified on real Android devices — and iOS).
- **Automatic language detection**: Displays Simplified Chinese for `zh*` locales and English for all other locales, following Obsidian's `getLanguage()` setting with graceful fallbacks to `moment.locale()`, stored preference, and `navigator.language`.
- **Desktop vs. Mobile sign-in**: Desktop completes OAuth 2.1 automatically via a temporary local loopback listener (`127.0.0.1`). Because mobile WebViews cannot run a local HTTP server, Android/iOS sign-in uses a single copy-paste step of the `127.0.0.1` callback address with zero third-party relay hosting and an independent token pair per device.
- **Personal notes only**: Syncs personal QwenNote Minutes AI summaries only. Organization/team notes, raw transcripts, todos, remote tags, and `audio_memos` are out of scope.

## Privacy, Network & Account Disclosures

In accordance with Obsidian's Developer Policies:

- **Account requirement**: You must have a personal QwenNote Minutes (通义听悟 / QwenNote) account and sign in through OAuth 2.1 with read-only permission (`qwennote:read`).
- **Network usage**: This plugin contacts only the official QwenNote Minutes service (`https://minutes.qwennote.cn`) to authenticate and read your personal meeting summaries:
  - `https://minutes.qwennote.cn/.well-known/oauth-protected-resource/mcp` and `https://minutes.qwennote.cn/.well-known/oauth-authorization-server` for OAuth 2.1 endpoint discovery.
  - Discovered OAuth endpoints strictly pinned to `https://minutes.qwennote.cn` for dynamic client registration, browser authorization, and token refresh.
  - `https://minutes.qwennote.cn/mcp` for read-only MCP calls (`list_my_minutes`, `batch_get_minutes_details`, `get_minutes_ai_summary`, `get_minutes_keywords`).
  - On desktop, during interactive sign-in only, the plugin temporarily binds an ephemeral local HTTP callback server on `127.0.0.1` (`http://127.0.0.1:<port>/callback`) to receive the OAuth authorization code from your system browser; the listener shuts down immediately after callback handling, timeout (3 minutes), or plugin unload. On mobile, no local server is started: the plugin registers an unused `http://127.0.0.1:<port>/callback` URI and exchanges the authorization code after you paste that address back into Obsidian.
  - No other remote endpoints, relays, or third-party services are contacted.
- **File access**:
  - Synced Markdown notes are created exclusively inside your configured target folder within the active Obsidian vault via Obsidian's Vault API. Existing files are never overwritten or deleted.
  - Plugin settings (`data.json`) and the synced-ID ledger (`synced-uuids.json`) are stored inside your vault's plugin directory (`.obsidian/plugins/qwennote-sync/`).
  - OAuth tokens and client registration records are stored outside the vault via Obsidian's built-in encrypted `app.secretStorage` so credentials are never exposed in synced vault files.
  - No other files outside the Obsidian vault are read or modified.
- **Telemetry & advertisements**: This plugin contains no telemetry, analytics, tracking, or advertisements. Sync is strictly one-way and read-only; local vault content is never uploaded.

## Installation

### From Obsidian Community Plugins

1. Open **Settings -> Community plugins** and turn off **Restricted mode** if enabled.
2. Select **Browse**, search for **QwenNote Sync**, and select **Install**.
3. Enable **QwenNote Sync** in the installed plugins list.

### Manual Installation (GitHub Release)

1. Download `main.js`, `manifest.json`, and `styles.css` from the latest [GitHub Release](https://github.com/lj5409/Obsidian-QwenNote-Sync/releases/latest).
2. Create the plugin folder in your vault and copy the three files into it:

```text
<Your-Vault>/.obsidian/plugins/qwennote-sync/
├── manifest.json
├── main.js
└── styles.css
```

3. Open **Settings -> Community plugins**, reload the list, and enable **QwenNote Sync**.

### Build From Source

```bash
git clone https://github.com/lj5409/Obsidian-QwenNote-Sync.git
cd Obsidian-QwenNote-Sync
npm install
npm run build
```

Copy `manifest.json`, `main.js`, and `styles.css` into `<Your-Vault>/.obsidian/plugins/qwennote-sync/`.

## Usage & Settings

1. Open **Settings -> QwenNote Sync**.
2. Set your **Target folder** (default: `QwenNote`) and optional **Static tags** (default: `qwennote`).
3. Click **Connect account** to complete read-only OAuth sign-in:
   - **Desktop**: Approve read-only access in the system browser window that opens automatically, then close the tab and return to Obsidian.
   - **Android / Mobile (real-device verified)**:
     1. Tap **Open sign-in page** in the sign-in modal (or **Copy link** to open it manually) and approve read-only access in your system browser.
     2. Your browser will redirect to `http://127.0.0.1:<port>/callback?code=...&state=...` and display a connection-refused error page ("This site can't be reached"). This is expected.
     3. Copy the full URL from the browser address bar (starting with `http://127.0.0.1` and containing `code=` and `state=`), return to Obsidian, tap **Paste** (or long-press the input box to paste), and tap **Connect**.
4. Optionally enter an **Initial sync start date** (`YYYY-MM-DD`), then click **Start initial sync** to backfill eligible personal minutes.
5. Once initial sync completes, opening Obsidian automatically runs a 30-day rolling incremental sync (controlled by **Auto-sync on startup**). You can also run syncs manually from settings, the ribbon / mobile action menu, or the Command Palette:
   - `QwenNote Sync: Run incremental sync`
   - `QwenNote Sync: Run full reconcile`
   - `QwenNote Sync: Cancel current sync`

### Mobile (Android) Notes & Caveats

- **No status bar on mobile**: Obsidian mobile does not display a status bar; check Notices or **Recent sync runs** in settings for sync status.
- **Sign-in session lifetime**: The manual mobile sign-in session expires after 10 minutes. If Android terminates Obsidian in the background under memory pressure while you are in the browser, simply reopen settings and tap **Connect account** again.
- **Clipboard fallback**: If Android WebView blocks the **Paste** button from reading the clipboard, long-press the text field and paste manually.

### Settings Preview

![QwenNote Sync settings tab](./assets/settings-screenshot.png)

### Multi-Device Vault Sync

Because OAuth tokens stay strictly on the local device (`app.secretStorage`) and are never synced with your vault, opening a cloud-synced vault on another desktop or mobile device silently skips startup sync (showing `QwenNote: sign in required` in the desktop status bar) until you sign in once on that device. Each device holds its own independent OAuth client and token pair.

## Output Format

Each synced note uses the filename pattern `YYYY-MM-DD <sanitized-title>.md` (appending ` - <short-uuid>` on collision) with YAML frontmatter followed by the AI summary Markdown:

```markdown
---
qwennote_uuid: "example-note-uuid-001"
title: Weekly Product Sync
created: 2026-12-12 20:12:50
duration_seconds: 1377
keywords:
  - Architecture
  - Roadmap
source: qwennote
synced_at: 2026-12-13 22:05:10
tags:
  - qwennote
share_url: https://...
---

# AI Summary
...
```

## Deletion & Recovery Behavior

- **Local edits**: Existing files in the target folder are never modified or overwritten.
- **Local deletions**: Deleted notes remain suppressed via `.obsidian/plugins/qwennote-sync/synced-uuids.json` so they are not re-downloaded.
- **Recovery**: Restore accidentally deleted files from Obsidian's `.trash`, OS Recycle Bin, or cloud sync history, or use **Reset sync history** in plugin settings (which clears the ledger and local watermark without deleting any Markdown files) and re-sync.

## Development & Verification

```bash
npm install
npm run typecheck       # TypeScript strict check
npm run lint            # ESLint v9 type-aware checks
npm run test:coverage   # Vitest unit tests (>= 85% statements & branches on core modules)
npm run build           # Production esbuild bundle -> main.js
```

## Security

See [SECURITY.md](SECURITY.md) for credential storage details, OAuth hardening, and vulnerability reporting.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for development guidelines and pull request expectations.

## License

[MIT](LICENSE) © 2026 lj5409

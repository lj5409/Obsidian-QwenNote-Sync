# Obsidian QwenNote Sync

English | [简体中文](README.zh-CN.md)

A desktop-only Obsidian plugin that performs **one-way, read-only synchronization** of personal QwenNote Minutes (通义听悟) AI summaries into a designated folder in your Obsidian Vault.

## Features

- **Direct OAuth 2.1 Connection (Zero External Daemon)**: Connects directly to the remote Streamable-HTTP MCP endpoint (`https://minutes.qwennote.cn/mcp`) with PKCE S256, dynamic client registration, and automatic `refresh_token` renewal using the minimal read-only scope (`qwennote:read`).
- **Cloud-Sync Safe Credential Isolation**: Stores all OAuth credentials outside your Vault using Obsidian's native encrypted `app.secretStorage` (Windows DPAPI / OS keychain, namespaced per Vault ID). Nothing sensitive is ever written to `data.json` or `synced-uuids.json`, making it safe for Vaults synced via Nutstore, OneDrive, iCloud, Dropbox, or Git.
- **Zero Runtime Third-Party Dependencies**: Built with a dedicated Streamable-HTTP MCP client over Obsidian's `requestUrl`, inheriting OS system proxies cleanly while keeping the bundle small (~47 KB).
- **Controlled Initial Backfill & Startup Incremental Sync**: Trigger the initial historical backfill manually (with optional start date filter and cancellation). Subsequent Obsidian startups automatically run a 30-day rolling lookback sync after `metadataCache` resolves.
- **Skip Empty Summaries & Never Overwrite**: Notes whose AI summary is still generating (`null` or empty) are skipped without entering the synced ledger so they are automatically fetched on a later sync. Existing local notes are never overwritten, and locally deleted notes stay deleted via `synced-uuids.json`.
- **Clean Structured Frontmatter & Safe Filenames**: Writes standard local datetimes (`YYYY-MM-DD HH:mm:ss`), AI keywords, duration, share link, and static source tags via Obsidian's `stringifyYaml()`, with Windows/Obsidian filename sanitization and collision disambiguation.

## Requirements

- **Obsidian Desktop `>= 1.11.4`** (verified on Windows Obsidian `1.15.1`).
- Desktop only (`isDesktopOnly: true`; mobile is not supported due to loopback OAuth).
- Personal QwenNote Minutes notes only (organization/team notes, raw transcripts, todos, remote tags, and `audio_memos` are out of scope).

## Installation

### From Source

```bash
git clone https://github.com/lj5409/Obsidian-QwenNote-Sync.git
cd Obsidian-QwenNote-Sync
npm install
npm run build
```

Copy the generated plugin files into your Vault:

```text
<Your-Vault>/.obsidian/plugins/obsidian-qwennote-sync/
├── manifest.json
├── main.js
└── styles.css
```

Then open Obsidian **Settings -> Community plugins**, reload the list, and enable **QwenNote Sync**.

## Usage

1. Open **Settings -> QwenNote Sync**.
2. Configure your **Target Folder** (default: `QwenNote`) and optional **Static Source Tags** (default: `qwennote`).
3. Click **Connect QwenNote Account** to complete read-only OAuth sign-in in your system browser.
4. Optionally set an **Initial Sync Start Date** (`YYYY-MM-DD`), then click **Start Initial Sync** to backfill eligible personal minutes.
5. After initial sync completes, opening Obsidian will automatically run a 30-day rolling incremental sync (you can also run **Incremental Sync**, **Full Reconcile**, or **Cancel Sync** from the Command Palette or ribbon icon).

### Multi-Device Vault Sync Note

Because OAuth tokens stay strictly on the local machine (`app.secretStorage`) and are never synced with your Vault, opening a cloud-synced Vault on a second computer will quietly display a non-blocking status bar prompt until you sign in once on that device.

## Output Format

Each synced note uses the filename pattern `YYYY-MM-DD <sanitized-title>.md` (appending `- <short-uuid>` on collision) and contains YAML Frontmatter followed by the AI summary Markdown:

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

- **Local Edits**: Existing files in the target folder are never modified or overwritten.
- **Local Deletions**: Deleted notes remain suppressed via `.obsidian/plugins/obsidian-qwennote-sync/synced-uuids.json` so they are not re-downloaded.
- **Recovery**: Restore accidentally deleted files from Obsidian's `.trash`, OS Recycle Bin, or cloud sync history—or use **Reset Sync History** in plugin settings (which clears the ledger and watermark without touching existing Markdown files) and re-sync.

## Development & Verification

```bash
npm install
npm run typecheck       # TypeScript strict check
npm run lint            # ESLint v9 type-aware checks
npm run test:coverage   # Vitest unit tests (>= 85% statements & branches on core modules)
npm run build           # Production esbuild bundle -> main.js
```

## Security & Privacy

See [SECURITY.md](SECURITY.md) for credential storage details, OAuth hardening, and vulnerability reporting.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for development guidelines and pull request expectations.

## License

[MIT](LICENSE) © 2026 lj5409

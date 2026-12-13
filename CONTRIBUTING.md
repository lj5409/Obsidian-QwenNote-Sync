# Contributing to Obsidian QwenNote Sync

Thank you for your interest in contributing!

## Development Setup

Requirements:
- Node.js `>= 20` (tested on Node 24)
- npm `>= 10`
- Obsidian Desktop `>= 1.11.4` for manual end-to-end verification

```bash
npm install
npm run dev   # watch build -> main.js
```

## Quality Gates

Before opening a pull request, all checks must pass cleanly:

```bash
npm run typecheck
npm run lint
npm run test:coverage
npm run build
```

Core non-UI modules (`src/{auth,mcp,net,storage,sync,writer}/**/*.ts`) must maintain **>= 85% statement and branch coverage**.

## Architecture Principles

1. **Read-Only Scope**: Do not request write or device-control OAuth scopes (`qwennote:write`, `qwennote:device_control`).
2. **Zero Credentials in Vault**: Never write OAuth tokens, client IDs, auth codes, or PKCE verifiers into `.obsidian/plugins/<id>/data.json`, `synced-uuids.json`, or any Vault path. All secrets must go through `app.secretStorage` (fail-closed).
3. **Zero Runtime Dependencies**: Keep `package.json` `"dependencies": {}` empty so the plugin stays lightweight and auditable.
4. **Never Overwrite User Notes**: Always use `app.vault.create()` with collision disambiguation; never overwrite existing Markdown files.
5. **No Global `fetch` Mutation**: Route HTTP calls through `src/net/requestHelper.ts` (`requestUrl`).

## Reporting Bugs

Please open a GitHub issue with:
- Obsidian version & OS
- Steps to reproduce
- Redacted diagnostics from **Settings -> QwenNote Sync -> Copy Diagnostics** (verify no personal tokens or note contents are included)

# Changelog

All notable changes to **QwenNote Sync** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.0] - 2026-12-29

### Added
- **Android / Mobile Obsidian support (`isDesktopOnly: false`, `minAppVersion: 1.13.0`)**:
  - Replaced `node:crypto` / `Buffer` with a platform-neutral pure-TypeScript SHA-256 and Web Crypto helper (`src/util/crypto.ts`) while keeping vault secret key derivation byte-identical for desktop backwards compatibility.
  - Added mobile manual loopback OAuth 2.1 flow (`beginManualLogin`, `MobileLoginModal`) with PKCE S256, `state` verification, 10-minute session TTL, zero third-party relay servers, and touch-friendly modal styling; verified end-to-end on real Android Obsidian.
  - Added `esbuild` browser-target build hardening, ESLint mobile-safety import/global guards, and a Node-free Android VM sandbox bundle test (`tests/mobileBundle.test.ts`).
- **Automatic Bilingual UI (Simplified Chinese / English)**:
  - Added platform-neutral i18n (`src/i18n/`) adapting automatically to Obsidian's `getLanguage()` (with fallbacks to `moment.locale()`, stored language, and `navigator.language`), covering Settings, Mobile Sign-In Modal, Commands, Ribbon, Status Bar, Notices, and user-facing auth/storage messages.

### Changed
- Guarded desktop-only `addStatusBarItem()`, `FileSystemAdapter` checks, and `window.require("http" | "electron")` strictly behind `Platform.isDesktopApp` so mobile never crashes on startup or sync.

## [1.0.1] - 2026-12-13

### Changed
- Raised `minAppVersion` to `1.13.0` and migrated `QwenNoteSettingTab` to Obsidian's declarative settings API (`getSettingDefinitions()`, `getControlValue()`, `setControlValue()`, `update()`) for native settings search support.
- Replaced deprecated `setWarning()` with `setDestructive()` / `setDestructive().setCta()`, and replaced native DOM element creation with Obsidian's `createFragment()`, `createDiv()`, and `createSpan()` helpers.
- Replaced `globalThis` and bare `setTimeout`/`clearTimeout` with `window` / `window.setTimeout` / `window.clearTimeout` for popout window compatibility.
- Added GitHub Actions build provenance artifact attestations (`actions/attest-build-provenance@v4`) for `main.js`, `manifest.json`, and `styles.css`.
- Adopted `eslint-plugin-obsidianmd` in ESLint and CI checks.
- Switched default `README.md` to Simplified Chinese with English documentation preserved in `README.en.md`.

## [1.0.0] - 2026-12-13

### Added
- Desktop-only Obsidian plugin (`id: qwennote-sync`, `minAppVersion: 1.11.4`, `isDesktopOnly: true`) for one-way, read-only sync of personal QwenNote Minutes AI summaries.
- Direct OAuth 2.1 client (`qwennote:read`, RFC 9728/8414 discovery with HTTPS/issuer pinning, RFC 7591 dynamic client registration, PKCE S256, `127.0.0.1` loopback callback, single-flight token refresh).
- Vault-external encrypted credential storage via Obsidian `app.secretStorage` (namespaced per vault ID, fail-closed, safe for cloud-synced vaults).
- Zero-runtime-dependency Streamable-HTTP MCP client (`2025-03-26`) over Obsidian `requestUrl` with `AbortSignal`/timeout racing, `application/json` & finite SSE parsing, session recovery, and `Retry-After` backoff.
- Controlled manual initial backfill, 30-day rolling lookback incremental sync, full reconcile, non-overwrite Markdown writer (`YYYY-MM-DD HH:mm:ss` local datetimes, cross-platform filename sanitization, collision disambiguation), and `synced-uuids.json` deletion suppression with fail-closed corruption backup.
- English sentence-case declarative Settings tab (`getSettingDefinitions()`), Command Palette actions, ribbon trigger, status bar progress, native confirmation modal, and redacted diagnostics copy.
- GitHub Actions release workflow publishing `main.js`, `manifest.json`, and `styles.css` with build provenance artifact attestations.

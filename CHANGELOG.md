# Changelog

All notable changes to **Obsidian QwenNote Sync** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-13

### Added
- Desktop-only Obsidian plugin (`minAppVersion: 1.11.4`, `isDesktopOnly: true`) for one-way read-only sync of personal QwenNote Minutes AI summaries.
- Direct OAuth 2.1 client (`qwennote:read`, RFC 9728/8414 discovery with HTTPS/issuer pinning, RFC 7591 dynamic client registration, PKCE S256, `127.0.0.1` loopback callback, single-flight token refresh).
- Vault-external encrypted credential storage via Obsidian `app.secretStorage` (namespaced per Vault ID, fail-closed, compatible with cloud-synced Vaults).
- Zero-runtime-dependency Streamable-HTTP MCP client (`2025-03-26`) over Obsidian `requestUrl` with `AbortSignal`/timeout racing, `application/json` & finite SSE parsing, session recovery, and `Retry-After` backoff.
- Controlled manual initial backfill, 30-day rolling lookback incremental sync, full reconcile, non-overwrite Markdown writer (`YYYY-MM-DD HH:mm:ss` local datetimes, Windows/Obsidian filename sanitization, collision disambiguation), and `synced-uuids.json` deletion suppression with fail-closed corruption backup.
- Settings tab, Command Palette actions, ribbon trigger, status bar progress, reset confirmation modal, and redacted diagnostics copy.

# Security Policy

## Security Design

QwenNote Sync is designed for vaults that may be synced to cloud drives (iCloud, OneDrive, Dropbox, Nutstore) or Git repositories:

- **Minimal Privilege**: OAuth 2.1 requests only the read-only scope `qwennote:read`.
- **Vault-External Secret Storage**: OAuth tokens and client registrations are stored exclusively in Obsidian's native `app.secretStorage` (backed by Windows DPAPI / OS credential encryption on desktop and Android Keystore / iOS Keychain on mobile, outside the Vault), namespaced per Vault ID. The plugin fails closed if `app.secretStorage` is unavailable and never falls back to `data.json`.
- **OAuth Hardening**:
  - PKCE `S256` with high-entropy `state` validation on both desktop loopback callbacks and mobile copy-paste callbacks.
  - Strict `https://` scheme and `https://minutes.qwennote.cn` issuer pinning on discovered OAuth endpoints.
  - On desktop: ephemeral loopback listener strictly bound to `127.0.0.1` with static HTML responses (no query parameter reflection), `Connection: close`, 3-minute timeout, and `Plugin.onunload()` teardown.
  - On mobile: fresh public client registered against an unused ephemeral `127.0.0.1` loopback URI with zero third-party relay servers, 10-minute session TTL, single-use code exchange, and never echoing pasted callback input in error messages.
- **No Secret Logging**: Console logs and the "Copy Diagnostics" feature never emit `Authorization` headers, tokens, authorization codes, pasted callback URLs, `code_verifier`, `share_url`, or note contents.

## Reporting a Vulnerability

If you discover a security vulnerability, please **do not** open a public issue containing exploit details or credentials. Report it via GitHub Security Advisories on this repository or contact the maintainer directly.

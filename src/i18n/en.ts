export const EN_MESSAGES = {
  // Ribbon & commands
  "ribbon.syncTooltip": "Sync QwenNote minutes",
  "command.syncIncremental": "Run incremental sync",
  "command.syncFullReconcile": "Run full reconcile",
  "command.syncCancel": "Cancel current sync",

  // Status bar (desktop only)
  "status.signInRequired": "QwenNote: sign in required",
  "status.offlineSkipped": "QwenNote: offline, skipped",
  "status.syncing": "QwenNote: syncing...",
  "status.ready": "QwenNote: ready",
  "status.waitingAuth": "QwenNote: waiting for authorization...",
  "status.progress": "QwenNote: +{created} / {skipped} skipped",
  "status.ledgerCorrupted": "QwenNote: ledger corrupted",
  "status.syncError": "QwenNote: sync error",

  // Notices
  "notice.initialSyncRequiredRibbon":
    "Confirm your target folder and run initial sync in QwenNote Sync settings first.",
  "notice.initialSyncRequired":
    "Run initial sync in QwenNote Sync settings first.",
  "notice.cancelRequested": "Cancellation requested for QwenNote sync.",
  "notice.cancelRequestedShort": "Cancellation requested...",
  "notice.noSyncRunning": "No QwenNote sync is currently running.",
  "notice.accountConnected": "QwenNote account connected.",
  "notice.signInFailed": "QwenNote sign-in failed: {message}",
  "notice.credentialsCleared": "Cleared local QwenNote credentials.",
  "notice.syncFinished":
    "QwenNote sync finished: {created} created, {skipped} skipped (summary pending), {ignored} already synced, {failed} failed.",
  "notice.syncTruncated":
    "{status} Page limit reached; run full reconcile to sync older notes.",
  "notice.syncCancelled": "QwenNote sync cancelled: {created} notes created.",
  "notice.syncAlreadyRunning": "QwenNote sync is already in progress.",
  "notice.ledgerCorrupted":
    "synced-uuids.json is corrupted and backed up to {backupPath}. Sync aborted to avoid restoring deleted notes.",
  "notice.credentialsMissingOrExpired":
    "QwenNote credentials are missing or expired. Reconnect your account in settings.",
  "notice.syncFailed": "QwenNote sync failed: {message}",
  "notice.historyReset":
    "Sync history and watermark reset. You can run initial sync again.",
  "notice.diagnosticsCopied": "Copied redacted diagnostics to clipboard.",
  "notice.diagnosticsConsoleFallback":
    "Clipboard unavailable. Redacted diagnostics were written to the developer console.",

  // Settings tab
  "settings.scopeSecurity.name": "Scope and security",
  "settings.scopeSecurity.scopeDesc":
    "Scope: one-way, read-only sync of personal QwenNote Minutes AI summaries (excludes team notes, raw transcripts, remote tags, and audio memos).",
  "settings.scopeSecurity.securityDesc":
    "Security: OAuth credentials are stored outside your vault in Obsidian's encrypted secret storage and are never written to data.json.",
  "settings.account.name": "QwenNote account",
  "settings.account.mobileHint":
    "On mobile, sign-in finishes with one copy-paste step: after approving access in your browser, copy the 127.0.0.1 address it shows and paste it back into Obsidian.",
  "settings.account.disconnect": "Disconnect",
  "settings.account.connect": "Connect account",
  "settings.account.authorizing": "Authorizing...",
  "settings.authState.authenticated": "Connected on this device",
  "settings.authState.authenticating": "Waiting for browser authorization...",
  "settings.authState.refreshing": "Refreshing access token...",
  "settings.authState.reauthRequired": "Session expired, sign in again",
  "settings.authState.unauthenticated": "Not connected on this device",
  "settings.targetFolder.name": "Target folder",
  "settings.targetFolder.desc":
    "Relative path inside your vault (for example, QwenNote or Meetings/QwenNote). Leave empty to use the vault root.",
  "settings.staticTags.name": "Static tags",
  "settings.staticTags.desc":
    "Comma-separated tags added to each note's frontmatter (leave empty to omit tags).",
  "settings.autoSync.name": "Auto-sync on startup",
  "settings.autoSync.desc":
    "Run a 30-day rolling incremental sync 8 seconds after startup once initial sync is complete.",
  "settings.group.syncControls": "Sync controls",
  "settings.startDate.name": "Initial sync start date",
  "settings.startDate.desc":
    "Optional local start date in YYYY-MM-DD format. Leave empty to sync all eligible personal minutes.",
  "settings.initialBackfill.name": "Initial backfill",
  "settings.initialBackfill.descDone":
    "Initial sync is complete. Use full reconcile below to check older notes.",
  "settings.initialBackfill.descPending":
    "Connect your account and confirm your target folder before starting initial sync.",
  "settings.initialBackfill.startBtn": "Start initial sync",
  "settings.initialBackfill.cancelBtn": "Cancel sync",
  "settings.manualSync.name": "Manual sync",
  "settings.manualSync.desc":
    "Run a 30-day incremental sync, or run a full reconcile to fetch older summaries that finished generating later.",
  "settings.manualSync.syncNowBtn": "Sync now",
  "settings.manualSync.fullReconcileBtn": "Full reconcile",
  "settings.resetHistory.name": "Reset sync history",
  "settings.resetHistory.desc":
    "Clear synced-uuids.json and the local watermark without deleting any Markdown files in your vault.",
  "settings.resetHistory.btn": "Reset sync history",
  "settings.group.diagnostics": "Diagnostics",
  "settings.copyDiagnostics.name": "Copy diagnostics",
  "settings.copyDiagnostics.desc":
    "Copy a redacted JSON summary without tokens, headers, share URLs, or note contents.",
  "settings.copyDiagnostics.btn": "Copy diagnostics",
  "settings.recentRuns.name": "Recent sync runs",
  "settings.recentRuns.empty": "No sync runs recorded yet.",

  // Run summary formatting
  "runs.flag.cancelled": "cancelled",
  "runs.flag.truncated": "page limit reached",
  "runs.flag.error": "error: {message}",
  "runs.line":
    "{startedAt} ({mode}) — created {created} / skipped (summary pending) {skipped} / ignored {ignored} / failed {failed}{suffix}",

  // Reset confirmation modal
  "resetModal.title": "Reset sync history",
  "resetModal.body1":
    "This clears synced-uuids.json, resets the local incremental watermark, and marks initial sync as incomplete.",
  "resetModal.body2":
    "Existing Markdown files in your vault are never deleted or overwritten. Notes you previously deleted from the target folder will be synced again on the next run.",
  "resetModal.cancel": "Cancel",
  "resetModal.confirm": "Reset",

  // Mobile sign-in modal
  "mobileLogin.title": "Connect QwenNote account",
  "mobileLogin.step1":
    "Tap \"open sign-in page\", sign in to QwenNote in your browser and approve read-only access.",
  "mobileLogin.step2":
    "Your browser then shows an error page such as \"this site can't be reached\" for 127.0.0.1. This is expected.",
  "mobileLogin.step3":
    "Copy the full address from the browser address bar (it starts with http://127.0.0.1 and contains code= and state=), return to Obsidian, paste it below, and tap \"connect\".",
  "mobileLogin.signInPage.name": "Sign-in page",
  "mobileLogin.signInPage.openBtn": "Open sign-in page",
  "mobileLogin.signInPage.copyBtn": "Copy link",
  "mobileLogin.address.name": "Browser address",
  "mobileLogin.address.desc":
    "Paste the full http://127.0.0.1 address here. It is used once and never stored.",
  "mobileLogin.address.pasteBtn": "Paste",
  "mobileLogin.cancel": "Cancel",
  "mobileLogin.connect": "Connect",
  "mobileLogin.connecting": "Connecting...",
  "mobileLogin.linkCopied": "Sign-in link copied.",
  "mobileLogin.errOpenBrowser":
    "Could not open the browser. Tap \"copy link\" and open it in your browser manually.",
  "mobileLogin.errClipboardCopy":
    "Clipboard is unavailable. Use \"open sign-in page\" instead.",
  "mobileLogin.errClipboardPaste":
    "Clipboard access was denied. Long-press the box and paste manually.",

  // Auth & storage user-visible messages
  "auth.desktopRequired":
    "Automatic browser sign-in requires the Obsidian desktop app.",
  "auth.openBrowserFailed": "Unable to open system browser.",
  "auth.pasteFirst": "Paste the full address from your browser first.",
  "auth.invalidAddress":
    "That does not look like the sign-in address. Copy the full address starting with http://127.0.0.1.",
  "auth.wrongCallback":
    "That address is not the QwenNote sign-in callback. Copy the address starting with http://127.0.0.1.",
  "auth.stateMismatch":
    "OAuth state validation failed. Make sure you pasted the address from the latest sign-in attempt.",
  "auth.denied": "OAuth authorization denied: {error}",
  "auth.missingCode": "OAuth callback missing authorization code.",
  "auth.sessionClosed": "This sign-in attempt has ended. Start a new sign-in.",
  "auth.inProgress": "Sign-in is already being completed.",
  "auth.manualTimeout":
    "This sign-in attempt expired after 10 minutes. Start a new sign-in.",
  "auth.desktopTimeout": "OAuth sign-in timed out after 3 minutes.",
  "auth.cancelled": "OAuth sign-in cancelled.",
  "auth.aborted": "OAuth sign-in aborted.",
  "auth.tokenExchangeFailed": "OAuth token exchange failed with HTTP {status}.",
  "auth.notConnected": "QwenNote account is not connected on this device.",
  "auth.noRefreshToken": "No refresh token available. Please sign in again.",
  "auth.missingClient":
    "Missing OAuth client registration. Please sign in again.",
  "auth.sessionExpired": "OAuth session expired ({detail}). Please sign in again.",
  "auth.refreshFailed": "OAuth token refresh failed with HTTP {status}.",
  "auth.discoveryPrFailed":
    "Protected resource discovery failed with HTTP {status}.",
  "auth.discoveryAsFailed":
    "Authorization server metadata discovery failed with HTTP {status}.",
  "auth.registrationFailed":
    "Dynamic client registration failed with HTTP {status}.",
  "storage.secretStorageUnavailable":
    "Obsidian app.secretStorage is unavailable. Update Obsidian (desktop or mobile) to 1.11.4 or later.",
} as const;

export type MessageKey = keyof typeof EN_MESSAGES;

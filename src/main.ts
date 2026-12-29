import { Notice, Platform, Plugin } from "obsidian";
import {
  AuthCoordinator,
  AuthError,
  defaultOpenExternalUrl,
  type ManualLoginSession,
} from "./auth/authCoordinator";
import { QwenNoteClient } from "./mcp/qwenNoteClient";
import { SecretCredentialStore } from "./storage/secretCredentialStore";
import {
  CorruptLedgerError,
  SettingsAndLedgerStore,
} from "./storage/settingsAndLedgerStore";
import {
  InitialSyncRequiredError,
  SyncAlreadyRunningError,
  SyncEngine,
} from "./sync/syncEngine";
import { DEFAULT_SETTINGS, type PluginSettings, type SyncMode } from "./types";
import { QwenNoteSettingTab } from "./ui/settingsTab";
import { MobileLoginModal } from "./ui/mobileLoginModal";
import { MarkdownWriter } from "./writer/markdownWriter";

const STARTUP_DELAY_MS = 8_000;
const METADATA_FALLBACK_TIMEOUT_MS = 10_000;

export default class QwenNoteSyncPlugin extends Plugin {
  public settings: PluginSettings = { ...DEFAULT_SETTINGS };
  public secretStore!: SecretCredentialStore;
  public store!: SettingsAndLedgerStore;
  public authCoordinator!: AuthCoordinator;
  public client!: QwenNoteClient;
  public writer!: MarkdownWriter;
  public syncEngine!: SyncEngine;

  private statusBarEl: HTMLElement | null = null;
  private activeLoginModal: MobileLoginModal | null = null;
  private metadataResolved = false;
  private metadataWaiters: Array<() => void> = [];
  private readonly activeTimers = new Set<number>();
  private unloaded = false;

  async onload(): Promise<void> {
    this.unloaded = false;

    // Register 'resolved' listener early in onload() to avoid startup deadlock
    // when metadataCache resolves before onLayoutReady().
    this.registerEvent(
      this.app.metadataCache.on("resolved", () => {
        this.metadataResolved = true;
        const waiters = this.metadataWaiters;
        this.metadataWaiters = [];
        for (const resolve of waiters) {
          resolve();
        }
      }),
    );

    this.secretStore = new SecretCredentialStore(this.app);
    this.store = new SettingsAndLedgerStore(this);
    this.settings = await this.store.loadSettings();

    this.authCoordinator = new AuthCoordinator({
      secretStore: this.secretStore,
      onStateChange: () => {
        this.refreshStatusBar();
      },
    });
    this.client = new QwenNoteClient({
      auth: this.authCoordinator,
      clientVersion: this.manifest.version,
    });
    this.writer = new MarkdownWriter(this.app);
    this.syncEngine = new SyncEngine({
      app: this.app,
      store: this.store,
      client: this.client,
      writer: this.writer,
    });

    if (Platform.isDesktopApp) {
      this.statusBarEl = this.addStatusBarItem();
      this.refreshStatusBar();
    }

    this.addRibbonIcon("refresh-cw", "Sync QwenNote minutes", () => {
      if (!this.settings.initialSyncCompleted) {
        new Notice(
          "Confirm your target folder and run initial sync in QwenNote Sync settings first.",
        );
        return;
      }
      void this.triggerSync("incremental");
    });

    this.addCommand({
      id: "sync-incremental",
      name: "Run incremental sync",
      callback: () => {
        void this.triggerSync("incremental");
      },
    });

    this.addCommand({
      id: "sync-full-reconcile",
      name: "Run full reconcile",
      callback: () => {
        void this.triggerSync("full_reconcile");
      },
    });

    this.addCommand({
      id: "sync-cancel",
      name: "Cancel current sync",
      callback: () => {
        if (this.syncEngine.isRunning()) {
          this.syncEngine.cancel();
          new Notice("Cancellation requested for QwenNote sync.");
        } else {
          new Notice("No QwenNote sync is currently running.");
        }
      },
    });

    this.addSettingTab(new QwenNoteSettingTab(this.app, this));

    this.app.workspace.onLayoutReady(() => {
      void this.runStartupAutoSyncGate();
    });
  }

  onunload(): void {
    this.unloaded = true;
    for (const timerId of this.activeTimers) {
      window.clearTimeout(timerId);
    }
    this.activeTimers.clear();
    this.metadataWaiters = [];
    this.syncEngine?.cancel();
    this.activeLoginModal?.close();
    this.activeLoginModal = null;
    this.authCoordinator?.dispose();
  }

  private delayWithCleanup(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const id = window.setTimeout(() => {
        this.activeTimers.delete(id);
        resolve();
      }, ms);
      this.activeTimers.add(id);
    });
  }

  private waitForMetadataReady(): Promise<void> {
    if (this.metadataResolved) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      let settled = false;
      const done = (): void => {
        if (settled) return;
        settled = true;
        window.clearTimeout(fallbackTimer);
        this.activeTimers.delete(fallbackTimer);
        resolve();
      };
      this.metadataWaiters.push(done);
      const fallbackTimer = window.setTimeout(done, METADATA_FALLBACK_TIMEOUT_MS);
      this.activeTimers.add(fallbackTimer);
    });
  }

  private async runStartupAutoSyncGate(): Promise<void> {
    if (this.unloaded) return;
    if (!this.settings.initialSyncCompleted || !this.settings.autoSyncOnStartup) {
      return;
    }

    await this.waitForMetadataReady();
    if (this.unloaded) return;

    await this.delayWithCleanup(STARTUP_DELAY_MS);
    if (this.unloaded) return;

    const authState = this.authCoordinator.getState();
    if (authState === "unauthenticated" || authState === "reauth_required") {
      this.setStatusBarText("QwenNote: sign in required");
      return;
    }

    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      this.setStatusBarText("QwenNote: offline, skipped");
      return;
    }

    await this.triggerSync("incremental", { silentStartup: true });
  }

  async persistSettings(): Promise<void> {
    await this.store.saveSettings(this.settings);
  }

  setStatusBarText(text: string): void {
    if (this.statusBarEl) {
      this.statusBarEl.setText(text);
    }
  }

  refreshStatusBar(): void {
    if (!this.statusBarEl) return;
    const state = this.authCoordinator.getState();
    if (state === "unauthenticated" || state === "reauth_required") {
      this.statusBarEl.setText("QwenNote: sign in required");
    } else if (this.syncEngine.isRunning()) {
      this.statusBarEl.setText("QwenNote: syncing...");
    } else {
      this.statusBarEl.setText("QwenNote: ready");
    }
  }

  async startInteractiveLogin(): Promise<void> {
    if (!Platform.isDesktopApp) {
      await this.startMobileLogin();
      return;
    }
    try {
      this.setStatusBarText("QwenNote: waiting for authorization...");
      await this.authCoordinator.startLogin();
      new Notice("QwenNote account connected.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      new Notice(`QwenNote sign-in failed: ${msg}`);
      console.warn("[QwenNote Sync] Interactive login failed:", msg);
    } finally {
      this.refreshStatusBar();
    }
  }

  /**
   * Obsidian mobile cannot host a loopback callback server, so sign-in uses a
   * copy-paste step. Resolves once the sign-in dialog is closed.
   */
  private async startMobileLogin(): Promise<void> {
    let session: ManualLoginSession;
    try {
      session = await this.authCoordinator.beginManualLogin();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      new Notice(`QwenNote sign-in failed: ${msg}`);
      console.warn("[QwenNote Sync] Mobile login preparation failed:", msg);
      this.refreshStatusBar();
      return;
    }

    await new Promise<void>((resolve) => {
      const modal = new MobileLoginModal(
        this.app,
        session,
        defaultOpenExternalUrl,
        () => {
          if (this.activeLoginModal === modal) {
            this.activeLoginModal = null;
          }
          this.refreshStatusBar();
          resolve();
        },
      );
      this.activeLoginModal = modal;
      modal.open();
    });
  }

  async triggerSync(
    mode: SyncMode,
    options?: { silentStartup?: boolean },
  ): Promise<void> {
    const silent = options?.silentStartup === true;
    try {
      this.setStatusBarText("QwenNote: syncing...");
      const summary = await this.syncEngine.run(mode, {
        onProgress: (p) => {
          this.setStatusBarText(
            `QwenNote: +${p.created} / ${p.skippedNoSummary} skipped`,
          );
        },
      });
      this.settings = await this.store.loadSettings();

      const statusMsg = `QwenNote sync finished: ${summary.created} created, ${summary.skippedNoSummary} skipped (summary pending), ${summary.ignoredSynced} already synced, ${summary.failed} failed.`;
      this.setStatusBarText(
        `QwenNote: +${summary.created} / ${summary.skippedNoSummary} skipped`,
      );

      if (summary.truncated) {
        new Notice(
          `${statusMsg} Page limit reached; run full reconcile to sync older notes.`,
          8000,
        );
      } else if (summary.cancelled) {
        new Notice(
          `QwenNote sync cancelled: ${summary.created} notes created.`,
        );
      } else if (!silent || summary.created > 0 || summary.failed > 0) {
        new Notice(statusMsg);
      }
    } catch (err) {
      if (err instanceof SyncAlreadyRunningError) {
        if (!silent) new Notice("QwenNote sync is already in progress.");
        return;
      }
      if (err instanceof InitialSyncRequiredError) {
        if (!silent) {
          new Notice("Run initial sync in QwenNote Sync settings first.");
        }
        return;
      }
      if (err instanceof CorruptLedgerError) {
        new Notice(
          `synced-uuids.json is corrupted and backed up to ${err.backupPath}. Sync aborted to avoid restoring deleted notes.`,
          10000,
        );
        this.setStatusBarText("QwenNote: ledger corrupted");
        return;
      }
      if (err instanceof AuthError) {
        this.setStatusBarText("QwenNote: sign in required");
        if (!silent) {
          new Notice(
            "QwenNote credentials are missing or expired. Reconnect your account in settings.",
          );
        }
        return;
      }

      const msg = err instanceof Error ? err.message : String(err);
      if (silent && /network|fetch|enotfound|econn|offline|timeout/i.test(msg)) {
        this.setStatusBarText("QwenNote: offline, skipped");
        return;
      }
      this.setStatusBarText("QwenNote: sync error");
      console.error("[QwenNote Sync] Sync failed:", msg);
      if (!silent) {
        new Notice(`QwenNote sync failed: ${msg}`);
      }
    }
  }

  buildRedactedDiagnostics(): Record<string, unknown> {
    return {
      pluginVersion: this.manifest.version,
      minAppVersion: this.manifest.minAppVersion,
      platform: Platform.isDesktopApp
        ? "desktop"
        : Platform.isAndroidApp
          ? "android"
          : Platform.isIosApp
            ? "ios"
            : "mobile",
      authState: this.authCoordinator.getState(),
      settings: {
        schemaVersion: this.settings.schemaVersion,
        targetFolder: this.settings.targetFolder,
        autoSyncOnStartup: this.settings.autoSyncOnStartup,
        initialSyncCompleted: this.settings.initialSyncCompleted,
        staticTags: this.settings.staticTags,
        initialSyncAfterDate: this.settings.initialSyncAfterDate,
      },
      highWaterMarkMs: this.store.loadHighWaterMarkMs(),
      recentRuns: this.syncEngine.getRecentRuns(),
    };
  }
}

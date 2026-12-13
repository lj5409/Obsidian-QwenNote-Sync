import { Notice, Plugin } from "obsidian";
import { AuthCoordinator, AuthError } from "./auth/authCoordinator";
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

    this.statusBarEl = this.addStatusBarItem();
    this.refreshStatusBar();

    this.addRibbonIcon("refresh-cw", "QwenNote: 立即同步听记", () => {
      if (!this.settings.initialSyncCompleted) {
        new Notice("请先在 QwenNote Sync 设置页确认目录并点击“开始首次同步”。");
        return;
      }
      void this.triggerSync("incremental");
    });

    this.addCommand({
      id: "sync-incremental",
      name: "立即增量同步通义听悟听记",
      callback: () => {
        void this.triggerSync("incremental");
      },
    });

    this.addCommand({
      id: "sync-full-reconcile",
      name: "全量对账补漏通义听悟听记",
      callback: () => {
        void this.triggerSync("full_reconcile");
      },
    });

    this.addCommand({
      id: "sync-cancel",
      name: "取消当前通义听悟同步",
      callback: () => {
        if (this.syncEngine.isRunning()) {
          this.syncEngine.cancel();
          new Notice("已请求取消 QwenNote 同步。");
        } else {
          new Notice("当前没有正在进行的 QwenNote 同步。");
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
      this.setStatusBarText("QwenNote: 需在本机登录");
      return;
    }

    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      this.setStatusBarText("QwenNote: 离线已跳过");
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
      this.statusBarEl.setText("QwenNote: 需在本机登录");
    } else if (this.syncEngine.isRunning()) {
      this.statusBarEl.setText("QwenNote: 同步中…");
    } else {
      this.statusBarEl.setText("QwenNote: 就绪");
    }
  }

  async startInteractiveLogin(): Promise<void> {
    try {
      this.setStatusBarText("QwenNote: 等待授权…");
      await this.authCoordinator.startLogin();
      new Notice("QwenNote 账号连接成功。");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      new Notice(`QwenNote 登录失败：${msg}`);
      console.warn("[QwenNote Sync] Interactive login failed:", msg);
    } finally {
      this.refreshStatusBar();
    }
  }

  async triggerSync(
    mode: SyncMode,
    options?: { silentStartup?: boolean },
  ): Promise<void> {
    const silent = options?.silentStartup === true;
    try {
      this.setStatusBarText("QwenNote: 同步中…");
      const summary = await this.syncEngine.run(mode, {
        onProgress: (p) => {
          this.setStatusBarText(
            `QwenNote: 新增 ${p.created} / 跳过 ${p.skippedNoSummary}`,
          );
        },
      });
      this.settings = await this.store.loadSettings();

      const statusMsg = `QwenNote 同步完成：新增 ${summary.created} / 跳过（摘要未就绪）${summary.skippedNoSummary} / 已同步忽略 ${summary.ignoredSynced} / 失败 ${summary.failed}`;
      this.setStatusBarText(
        `QwenNote: +${summary.created} / 跳过${summary.skippedNoSummary}`,
      );

      if (summary.truncated) {
        new Notice(`${statusMsg}（已达页数上限，请运行“全量对账补漏”）`, 8000);
      } else if (summary.cancelled) {
        new Notice(`QwenNote 同步已取消：本次已落盘 ${summary.created} 篇。`);
      } else if (!silent || summary.created > 0 || summary.failed > 0) {
        new Notice(statusMsg);
      }
    } catch (err) {
      if (err instanceof SyncAlreadyRunningError) {
        if (!silent) new Notice("QwenNote 同步正在进行中，请稍候。");
        return;
      }
      if (err instanceof InitialSyncRequiredError) {
        if (!silent) new Notice("请先在设置页点击“开始首次同步”。");
        return;
      }
      if (err instanceof CorruptLedgerError) {
        new Notice(
          `synced-uuids.json 已损坏并备份至 ${err.backupPath}，同步已中止以防误恢复已删笔记。`,
          10000,
        );
        this.setStatusBarText("QwenNote: 账本损坏");
        return;
      }
      if (err instanceof AuthError) {
        this.setStatusBarText("QwenNote: 需在本机登录");
        if (!silent) {
          new Notice("QwenNote 登录凭证不可用或已失效，请在设置页重新连接账号。");
        }
        return;
      }

      const msg = err instanceof Error ? err.message : String(err);
      if (silent && /network|fetch|enotfound|econn|offline|timeout/i.test(msg)) {
        this.setStatusBarText("QwenNote: 离线已跳过");
        return;
      }
      this.setStatusBarText("QwenNote: 同步出错");
      console.error("[QwenNote Sync] Sync failed:", msg);
      if (!silent) {
        new Notice(`QwenNote 同步失败：${msg}`);
      }
    }
  }

  buildRedactedDiagnostics(): Record<string, unknown> {
    return {
      pluginVersion: this.manifest.version,
      minAppVersion: this.manifest.minAppVersion,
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

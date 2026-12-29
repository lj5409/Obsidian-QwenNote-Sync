import {
  Modal,
  Notice,
  PluginSettingTab,
  Platform,
  Setting,
  type App,
  type SettingDefinitionItem,
} from "obsidian";
import { t } from "../i18n";
import type QwenNoteSyncPlugin from "../main";
import type { AuthState, SyncRunSummary } from "../types";

export class ResetConfirmModal extends Modal {
  private readonly onConfirm: () => Promise<void>;

  constructor(app: App, onConfirm: () => Promise<void>) {
    super(app);
    this.onConfirm = onConfirm;
  }

  onOpen(): void {
    this.setTitle(t("resetModal.title"));
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("p", {
      text: t("resetModal.body1"),
    });
    contentEl.createEl("p", {
      text: t("resetModal.body2"),
    });

    new Setting(contentEl)
      .addButton((btn) =>
        btn.setButtonText(t("resetModal.cancel")).onClick(() => {
          this.close();
        }),
      )
      .addButton((btn) =>
        btn
          .setButtonText(t("resetModal.confirm"))
          .setDestructive()
          .setCta()
          .onClick(() => {
            void this.handleConfirm();
          }),
      );
  }

  private async handleConfirm(): Promise<void> {
    this.close();
    await this.onConfirm();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

function formatAuthStateLabel(state: AuthState): { text: string; cls: string } {
  switch (state) {
    case "authenticated":
      return { text: t("settings.authState.authenticated"), cls: "is-authenticated" };
    case "authenticating":
      return { text: t("settings.authState.authenticating"), cls: "" };
    case "refreshing":
      return { text: t("settings.authState.refreshing"), cls: "" };
    case "reauth_required":
      return { text: t("settings.authState.reauthRequired"), cls: "is-warning" };
    default:
      return { text: t("settings.authState.unauthenticated"), cls: "is-warning" };
  }
}

export function formatRunSummaryLine(run: SyncRunSummary): string {
  const flags: string[] = [];
  if (run.cancelled) flags.push(t("runs.flag.cancelled"));
  if (run.truncated) flags.push(t("runs.flag.truncated"));
  if (run.errorMessage) {
    flags.push(t("runs.flag.error", { message: run.errorMessage }));
  }
  const suffix = flags.length > 0 ? ` [${flags.join(", ")}]` : "";
  return t("runs.line", {
    startedAt: run.startedAt,
    mode: run.mode,
    created: run.created,
    skipped: run.skippedNoSummary,
    ignored: run.ignoredSynced,
    failed: run.failed,
    suffix,
  });
}

export class QwenNoteSettingTab extends PluginSettingTab {
  private readonly plugin: QwenNoteSyncPlugin;

  constructor(app: App, plugin: QwenNoteSyncPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  override getControlValue(key: string): unknown {
    switch (key) {
      case "targetFolder":
        return this.plugin.settings.targetFolder;
      case "staticTags":
        return this.plugin.settings.staticTags.join(", ");
      case "autoSyncOnStartup":
        return this.plugin.settings.autoSyncOnStartup;
      case "initialSyncAfterDate":
        return this.plugin.settings.initialSyncAfterDate;
      default:
        return super.getControlValue(key);
    }
  }

  override async setControlValue(key: string, value: unknown): Promise<void> {
    switch (key) {
      case "targetFolder":
        this.plugin.settings.targetFolder =
          typeof value === "string" ? value.trim() : "";
        await this.plugin.persistSettings();
        return;
      case "staticTags":
        this.plugin.settings.staticTags = (typeof value === "string" ? value : "")
          .split(",")
          .map((s) => s.trim())
          .filter((s) => s.length > 0);
        await this.plugin.persistSettings();
        return;
      case "autoSyncOnStartup":
        this.plugin.settings.autoSyncOnStartup = Boolean(value);
        await this.plugin.persistSettings();
        return;
      case "initialSyncAfterDate":
        this.plugin.settings.initialSyncAfterDate =
          typeof value === "string" ? value.trim() : "";
        await this.plugin.persistSettings();
        return;
      default:
        await super.setControlValue(key, value);
    }
  }

  override getSettingDefinitions(): SettingDefinitionItem[] {
    const authState = this.plugin.authCoordinator.getState();
    const badgeInfo = formatAuthStateLabel(authState);
    const running = this.plugin.syncEngine.isRunning();
    const recentRuns = this.plugin.syncEngine.getRecentRuns();

    return [
      {
        name: t("settings.scopeSecurity.name"),
        searchable: false,
        desc: createFragment((frag) => {
          const banner = frag.createDiv({ cls: "qwennote-sync-banner" });
          banner.createDiv({
            text: t("settings.scopeSecurity.scopeDesc"),
          });
          banner.createDiv({
            text: t("settings.scopeSecurity.securityDesc"),
          });
        }),
      },
      {
        name: t("settings.account.name"),
        desc: createFragment((frag) => {
          frag.createSpan({
            cls: `qwennote-sync-status ${badgeInfo.cls}`.trim(),
            text: badgeInfo.text,
          });
          if (
            !Platform.isDesktopApp &&
            authState !== "authenticated" &&
            authState !== "refreshing"
          ) {
            frag.createDiv({
              cls: "qwennote-sync-mobile-hint",
              text: t("settings.account.mobileHint"),
            });
          }
        }),
        render: (setting) => {
          if (authState === "authenticated" || authState === "refreshing") {
            setting.addButton((btn) =>
              btn.setButtonText(t("settings.account.disconnect")).onClick(() => {
                this.plugin.authCoordinator.disconnect();
                this.plugin.refreshStatusBar();
                new Notice(t("notice.credentialsCleared"));
                this.update();
              }),
            );
          } else {
            setting.addButton((btn) =>
              btn
                .setButtonText(
                  authState === "authenticating"
                    ? t("settings.account.authorizing")
                    : t("settings.account.connect"),
                )
                .setCta()
                .setDisabled(authState === "authenticating")
                .onClick(() => {
                  void this.plugin.startInteractiveLogin().finally(() => {
                    this.update();
                  });
                  this.update();
                }),
            );
          }
        },
      },
      {
        name: t("settings.targetFolder.name"),
        desc: t("settings.targetFolder.desc"),
        control: {
          type: "text",
          key: "targetFolder",
          placeholder: "QwenNote",
          defaultValue: "",
        },
      },
      {
        name: t("settings.staticTags.name"),
        desc: t("settings.staticTags.desc"),
        control: {
          type: "text",
          key: "staticTags",
          placeholder: "qwennote",
          defaultValue: "",
        },
      },
      {
        name: t("settings.autoSync.name"),
        desc: t("settings.autoSync.desc"),
        control: {
          type: "toggle",
          key: "autoSyncOnStartup",
          defaultValue: true,
        },
      },
      {
        type: "group",
        heading: t("settings.group.syncControls"),
        items: [
          {
            name: t("settings.startDate.name"),
            desc: t("settings.startDate.desc"),
            control: {
              type: "text",
              key: "initialSyncAfterDate",
              placeholder: "2026-01-01",
              defaultValue: "",
            },
          },
          {
            name: t("settings.initialBackfill.name"),
            desc: this.plugin.settings.initialSyncCompleted
              ? t("settings.initialBackfill.descDone")
              : t("settings.initialBackfill.descPending"),
            render: (setting) => {
              setting.addButton((btn) =>
                btn
                  .setButtonText(
                    running
                      ? t("settings.initialBackfill.cancelBtn")
                      : t("settings.initialBackfill.startBtn"),
                  )
                  .setCta()
                  .onClick(() => {
                    if (this.plugin.syncEngine.isRunning()) {
                      this.plugin.syncEngine.cancel();
                      new Notice(t("notice.cancelRequestedShort"));
                    } else {
                      void this.plugin
                        .triggerSync("initial_backfill")
                        .finally(() => {
                          this.update();
                        });
                      this.update();
                    }
                  }),
              );
            },
          },
          {
            name: t("settings.manualSync.name"),
            desc: t("settings.manualSync.desc"),
            render: (setting) => {
              setting
                .addButton((btn) =>
                  btn
                    .setButtonText(t("settings.manualSync.syncNowBtn"))
                    .setDisabled(
                      running || !this.plugin.settings.initialSyncCompleted,
                    )
                    .onClick(() => {
                      void this.plugin
                        .triggerSync("incremental")
                        .finally(() => {
                          this.update();
                        });
                      this.update();
                    }),
                )
                .addButton((btn) =>
                  btn
                    .setButtonText(t("settings.manualSync.fullReconcileBtn"))
                    .setDisabled(running)
                    .onClick(() => {
                      void this.plugin
                        .triggerSync("full_reconcile")
                        .finally(() => {
                          this.update();
                        });
                      this.update();
                    }),
                );
            },
          },
          {
            name: t("settings.resetHistory.name"),
            desc: t("settings.resetHistory.desc"),
            render: (setting) => {
              setting.addButton((btn) =>
                btn
                  .setButtonText(t("settings.resetHistory.btn"))
                  .setDestructive()
                  .setDisabled(running)
                  .onClick(() => {
                    new ResetConfirmModal(this.app, async () => {
                      await this.plugin.syncEngine.resetSyncHistory();
                      this.plugin.settings =
                        await this.plugin.store.loadSettings();
                      new Notice(t("notice.historyReset"));
                      this.update();
                    }).open();
                  }),
              );
            },
          },
        ],
      },
      {
        type: "group",
        heading: t("settings.group.diagnostics"),
        items: [
          {
            name: t("settings.copyDiagnostics.name"),
            desc: t("settings.copyDiagnostics.desc"),
            render: (setting) => {
              setting.addButton((btn) =>
                btn
                  .setButtonText(t("settings.copyDiagnostics.btn"))
                  .onClick(() => {
                    void this.copyDiagnostics();
                  }),
              );
            },
          },
          {
            name: t("settings.recentRuns.name"),
            searchable: false,
            desc: createFragment((frag) => {
              const runsEl = frag.createDiv({ cls: "qwennote-sync-runs" });
              runsEl.setText(
                recentRuns.length === 0
                  ? t("settings.recentRuns.empty")
                  : recentRuns.map(formatRunSummaryLine).join("\n"),
              );
            }),
          },
        ],
      },
    ];
  }

  private async copyDiagnostics(): Promise<void> {
    const diagnostics = this.plugin.buildRedactedDiagnostics();
    const text = JSON.stringify(diagnostics, null, 2);
    try {
      await navigator.clipboard.writeText(text);
      new Notice(t("notice.diagnosticsCopied"));
    } catch {
      console.warn("[QwenNote Sync] Redacted diagnostics:\n", text);
      new Notice(t("notice.diagnosticsConsoleFallback"));
    }
  }
}

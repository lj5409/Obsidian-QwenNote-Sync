import {
  Modal,
  Notice,
  PluginSettingTab,
  Platform,
  Setting,
  type App,
  type SettingDefinitionItem,
} from "obsidian";
import type QwenNoteSyncPlugin from "../main";
import type { AuthState, SyncRunSummary } from "../types";

export class ResetConfirmModal extends Modal {
  private readonly onConfirm: () => Promise<void>;

  constructor(app: App, onConfirm: () => Promise<void>) {
    super(app);
    this.onConfirm = onConfirm;
  }

  onOpen(): void {
    this.setTitle("Reset sync history");
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("p", {
      text: "This clears synced-uuids.json, resets the local incremental watermark, and marks initial sync as incomplete.",
    });
    contentEl.createEl("p", {
      text: "Existing Markdown files in your vault are never deleted or overwritten. Notes you previously deleted from the target folder will be synced again on the next run.",
    });

    new Setting(contentEl)
      .addButton((btn) =>
        btn.setButtonText("Cancel").onClick(() => {
          this.close();
        }),
      )
      .addButton((btn) =>
        btn
          .setButtonText("Reset")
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
      return { text: "Connected on this device", cls: "is-authenticated" };
    case "authenticating":
      return { text: "Waiting for browser authorization...", cls: "" };
    case "refreshing":
      return { text: "Refreshing access token...", cls: "" };
    case "reauth_required":
      return { text: "Session expired, sign in again", cls: "is-warning" };
    default:
      return { text: "Not connected on this device", cls: "is-warning" };
  }
}

export function formatRunSummaryLine(run: SyncRunSummary): string {
  const flags: string[] = [];
  if (run.cancelled) flags.push("cancelled");
  if (run.truncated) flags.push("page limit reached");
  if (run.errorMessage) flags.push(`error: ${run.errorMessage}`);
  const suffix = flags.length > 0 ? ` [${flags.join(", ")}]` : "";
  return `${run.startedAt} (${run.mode}) — created ${run.created} / skipped (summary pending) ${run.skippedNoSummary} / ignored ${run.ignoredSynced} / failed ${run.failed}${suffix}`;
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
        name: "Scope and security",
        searchable: false,
        desc: createFragment((frag) => {
          const banner = frag.createDiv({ cls: "qwennote-sync-banner" });
          banner.createDiv({
            text: "Scope: one-way, read-only sync of personal QwenNote Minutes AI summaries (excludes team notes, raw transcripts, remote tags, and audio memos).",
          });
          banner.createDiv({
            text: "Security: OAuth credentials are stored outside your vault in Obsidian's encrypted secret storage and are never written to data.json.",
          });
        }),
      },
      {
        name: "QwenNote account",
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
              text: "On mobile, sign-in finishes with one copy-paste step: after approving access in your browser, copy the 127.0.0.1 address it shows and paste it back into Obsidian.",
            });
          }
        }),
        render: (setting) => {
          if (authState === "authenticated" || authState === "refreshing") {
            setting.addButton((btn) =>
              btn.setButtonText("Disconnect").onClick(() => {
                this.plugin.authCoordinator.disconnect();
                this.plugin.refreshStatusBar();
                new Notice("Cleared local QwenNote credentials.");
                this.update();
              }),
            );
          } else {
            setting.addButton((btn) =>
              btn
                .setButtonText(
                  authState === "authenticating"
                    ? "Authorizing..."
                    : "Connect account",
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
        name: "Target folder",
        desc: "Relative path inside your vault (for example, QwenNote or Meetings/QwenNote). Leave empty to use the vault root.",
        control: {
          type: "text",
          key: "targetFolder",
          placeholder: "QwenNote",
          defaultValue: "",
        },
      },
      {
        name: "Static tags",
        desc: "Comma-separated tags added to each note's frontmatter (leave empty to omit tags).",
        control: {
          type: "text",
          key: "staticTags",
          placeholder: "qwennote",
          defaultValue: "",
        },
      },
      {
        name: "Auto-sync on startup",
        desc: "Run a 30-day rolling incremental sync 8 seconds after startup once initial sync is complete.",
        control: {
          type: "toggle",
          key: "autoSyncOnStartup",
          defaultValue: true,
        },
      },
      {
        type: "group",
        heading: "Sync controls",
        items: [
          {
            name: "Initial sync start date",
            desc: "Optional local start date in YYYY-MM-DD format. Leave empty to sync all eligible personal minutes.",
            control: {
              type: "text",
              key: "initialSyncAfterDate",
              placeholder: "2026-01-01",
              defaultValue: "",
            },
          },
          {
            name: "Initial backfill",
            desc: this.plugin.settings.initialSyncCompleted
              ? "Initial sync is complete. Use full reconcile below to check older notes."
              : "Connect your account and confirm your target folder before starting initial sync.",
            render: (setting) => {
              setting.addButton((btn) =>
                btn
                  .setButtonText(running ? "Cancel sync" : "Start initial sync")
                  .setCta()
                  .onClick(() => {
                    if (this.plugin.syncEngine.isRunning()) {
                      this.plugin.syncEngine.cancel();
                      new Notice("Cancellation requested...");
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
            name: "Manual sync",
            desc: "Run a 30-day incremental sync, or run a full reconcile to fetch older summaries that finished generating later.",
            render: (setting) => {
              setting
                .addButton((btn) =>
                  btn
                    .setButtonText("Sync now")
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
                    .setButtonText("Full reconcile")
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
            name: "Reset sync history",
            desc: "Clear synced-uuids.json and the local watermark without deleting any Markdown files in your vault.",
            render: (setting) => {
              setting.addButton((btn) =>
                btn
                  .setButtonText("Reset sync history")
                  .setDestructive()
                  .setDisabled(running)
                  .onClick(() => {
                    new ResetConfirmModal(this.app, async () => {
                      await this.plugin.syncEngine.resetSyncHistory();
                      this.plugin.settings =
                        await this.plugin.store.loadSettings();
                      new Notice(
                        "Sync history and watermark reset. You can run initial sync again.",
                      );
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
        heading: "Diagnostics",
        items: [
          {
            name: "Copy diagnostics",
            desc: "Copy a redacted JSON summary without tokens, headers, share URLs, or note contents.",
            render: (setting) => {
              setting.addButton((btn) =>
                btn.setButtonText("Copy diagnostics").onClick(() => {
                  void this.copyDiagnostics();
                }),
              );
            },
          },
          {
            name: "Recent sync runs",
            searchable: false,
            desc: createFragment((frag) => {
              const runsEl = frag.createDiv({ cls: "qwennote-sync-runs" });
              runsEl.setText(
                recentRuns.length === 0
                  ? "No sync runs recorded yet."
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
      new Notice("Copied redacted diagnostics to clipboard.");
    } catch {
      console.warn("[QwenNote Sync] Redacted diagnostics:\n", text);
      new Notice(
        "Clipboard unavailable. Redacted diagnostics were written to the developer console.",
      );
    }
  }
}

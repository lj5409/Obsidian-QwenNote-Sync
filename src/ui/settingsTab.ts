import { Modal, Notice, PluginSettingTab, Setting, type App } from "obsidian";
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
          .setWarning()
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

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    const banner = containerEl.createDiv({ cls: "qwennote-sync-banner" });
    banner.createEl("div", {
      text: "Scope: one-way, read-only sync of personal QwenNote Minutes AI summaries (excludes team notes, raw transcripts, remote tags, and audio memos).",
    });
    banner.createEl("div", {
      text: "Security: OAuth credentials are stored outside your vault in Obsidian's encrypted secret storage and are never written to data.json.",
    });

    const authState = this.plugin.authCoordinator.getState();
    const badgeInfo = formatAuthStateLabel(authState);

    const authSetting = new Setting(containerEl).setName("QwenNote account");
    const descFrag = document.createDocumentFragment();
    const badge = document.createElement("span");
    badge.className = `qwennote-sync-status ${badgeInfo.cls}`.trim();
    badge.textContent = badgeInfo.text;
    descFrag.appendChild(badge);
    authSetting.setDesc(descFrag);

    if (authState === "authenticated" || authState === "refreshing") {
      authSetting.addButton((btn) =>
        btn.setButtonText("Disconnect").onClick(() => {
          this.plugin.authCoordinator.disconnect();
          this.plugin.refreshStatusBar();
          new Notice("Cleared local QwenNote credentials.");
          this.display();
        }),
      );
    } else {
      authSetting.addButton((btn) =>
        btn
          .setButtonText(
            authState === "authenticating" ? "Authorizing..." : "Connect account",
          )
          .setCta()
          .setDisabled(authState === "authenticating")
          .onClick(() => {
            void this.plugin.startInteractiveLogin().finally(() => {
              this.display();
            });
          }),
      );
    }

    new Setting(containerEl)
      .setName("Target folder")
      .setDesc(
        "Relative path inside your vault (for example, QwenNote or Meetings/QwenNote). Leave empty to use the vault root.",
      )
      .addText((text) =>
        text
          .setPlaceholder("QwenNote")
          .setValue(this.plugin.settings.targetFolder)
          .onChange((value) => {
            this.plugin.settings.targetFolder = value.trim();
            void this.plugin.persistSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Static tags")
      .setDesc(
        "Comma-separated tags added to each note's frontmatter (leave empty to omit tags).",
      )
      .addText((text) =>
        text
          .setPlaceholder("qwennote")
          .setValue(this.plugin.settings.staticTags.join(", "))
          .onChange((value) => {
            this.plugin.settings.staticTags = value
              .split(",")
              .map((s) => s.trim())
              .filter((s) => s.length > 0);
            void this.plugin.persistSettings();
          }),
      );

    new Setting(containerEl)
      .setName("Auto-sync on startup")
      .setDesc(
        "Run a 30-day rolling incremental sync 8 seconds after startup once initial sync is complete.",
      )
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.autoSyncOnStartup)
          .onChange((value) => {
            this.plugin.settings.autoSyncOnStartup = value;
            void this.plugin.persistSettings();
          }),
      );

    new Setting(containerEl).setName("Sync controls").setHeading();

    new Setting(containerEl)
      .setName("Initial sync start date")
      .setDesc(
        "Optional local start date in YYYY-MM-DD format. Leave empty to sync all eligible personal minutes.",
      )
      .addText((text) =>
        text
          .setPlaceholder("2026-01-01")
          .setValue(this.plugin.settings.initialSyncAfterDate)
          .onChange((value) => {
            this.plugin.settings.initialSyncAfterDate = value.trim();
            void this.plugin.persistSettings();
          }),
      );

    const running = this.plugin.syncEngine.isRunning();

    new Setting(containerEl)
      .setName("Initial backfill")
      .setDesc(
        this.plugin.settings.initialSyncCompleted
          ? "Initial sync is complete. Use full reconcile below to check older notes."
          : "Connect your account and confirm your target folder before starting initial sync.",
      )
      .addButton((btn) =>
        btn
          .setButtonText(running ? "Cancel sync" : "Start initial sync")
          .setCta()
          .onClick(() => {
            if (this.plugin.syncEngine.isRunning()) {
              this.plugin.syncEngine.cancel();
              new Notice("Cancellation requested...");
            } else {
              void this.plugin.triggerSync("initial_backfill").finally(() => {
                this.display();
              });
            }
          }),
      );

    new Setting(containerEl)
      .setName("Manual sync")
      .setDesc(
        "Run a 30-day incremental sync, or run a full reconcile to fetch older summaries that finished generating later.",
      )
      .addButton((btn) =>
        btn
          .setButtonText("Sync now")
          .setDisabled(running || !this.plugin.settings.initialSyncCompleted)
          .onClick(() => {
            void this.plugin.triggerSync("incremental").finally(() => {
              this.display();
            });
          }),
      )
      .addButton((btn) =>
        btn
          .setButtonText("Full reconcile")
          .setDisabled(running)
          .onClick(() => {
            void this.plugin.triggerSync("full_reconcile").finally(() => {
              this.display();
            });
          }),
      );

    new Setting(containerEl)
      .setName("Reset sync history")
      .setDesc(
        "Clear synced-uuids.json and the local watermark without deleting any Markdown files in your vault.",
      )
      .addButton((btn) =>
        btn
          .setButtonText("Reset sync history")
          .setWarning()
          .setDisabled(running)
          .onClick(() => {
            new ResetConfirmModal(this.app, async () => {
              await this.plugin.syncEngine.resetSyncHistory();
              this.plugin.settings = await this.plugin.store.loadSettings();
              new Notice(
                "Sync history and watermark reset. You can run initial sync again.",
              );
              this.display();
            }).open();
          }),
      );

    new Setting(containerEl).setName("Diagnostics").setHeading();

    new Setting(containerEl)
      .setName("Copy diagnostics")
      .setDesc(
        "Copy a redacted JSON summary without tokens, headers, share URLs, or note contents.",
      )
      .addButton((btn) =>
        btn.setButtonText("Copy diagnostics").onClick(() => {
          void this.copyDiagnostics();
        }),
      );

    const recentRuns = this.plugin.syncEngine.getRecentRuns();
    const runsEl = containerEl.createDiv({ cls: "qwennote-sync-runs" });
    if (recentRuns.length === 0) {
      runsEl.setText("No sync runs recorded yet.");
    } else {
      runsEl.setText(recentRuns.map(formatRunSummaryLine).join("\n"));
    }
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

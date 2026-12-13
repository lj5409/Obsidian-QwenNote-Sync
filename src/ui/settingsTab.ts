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
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h3", { text: "确认重置同步记录？" });
    contentEl.createEl("p", {
      text: "该操作将清空 synced-uuids.json 账本、清除本机增量水位线，并将首次同步标记重置为未完成。",
    });
    contentEl.createEl("p", {
      text: "此操作不会删除或覆盖 Vault 中已存在的 Markdown 文件；此前在目标目录手动删除的听记将在下次同步时重新拉取。",
    });

    new Setting(contentEl)
      .addButton((btn) =>
        btn.setButtonText("取消").onClick(() => {
          this.close();
        }),
      )
      .addButton((btn) =>
        btn
          .setButtonText("确认重置")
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
      return { text: "已连接（本机有效）", cls: "is-authenticated" };
    case "authenticating":
      return { text: "正在等待浏览器授权…", cls: "" };
    case "refreshing":
      return { text: "正在刷新访问令牌…", cls: "" };
    case "reauth_required":
      return { text: "登录已失效，需重新授权", cls: "is-warning" };
    default:
      return { text: "未连接（需在本机登录）", cls: "is-warning" };
  }
}

export function formatRunSummaryLine(run: SyncRunSummary): string {
  const flags: string[] = [];
  if (run.cancelled) flags.push("已取消");
  if (run.truncated) flags.push("达页数上限");
  if (run.errorMessage) flags.push(`错误: ${run.errorMessage}`);
  const suffix = flags.length > 0 ? ` [${flags.join(", ")}]` : "";
  return `${run.startedAt} (${run.mode}) — 新增 ${run.created} / 跳过（摘要未就绪）${run.skippedNoSummary} / 已同步忽略 ${run.ignoredSynced} / 失败 ${run.failed}${suffix}`;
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

    containerEl.createEl("h2", { text: "QwenNote Sync" });

    const banner = containerEl.createDiv({ cls: "qwennote-sync-banner" });
    banner.createEl("div", {
      text: "范围说明：仅单向只读同步个人自建通义听悟听记的 AI 摘要（不含企业/组织听记、原文转写、远端标签或语音备忘）。",
    });
    banner.createEl("div", {
      text: "安全说明：登录凭证仅保存在本机 app.secretStorage（Windows DPAPI 加密），不写入 data.json，不会随坚果云同步。",
    });

    const authState = this.plugin.authCoordinator.getState();
    const badgeInfo = formatAuthStateLabel(authState);

    const authSetting = new Setting(containerEl).setName("QwenNote 账号连接");
    const descFrag = document.createDocumentFragment();
    const badge = document.createElement("span");
    badge.className = `qwennote-sync-status ${badgeInfo.cls}`.trim();
    badge.textContent = badgeInfo.text;
    descFrag.appendChild(badge);
    authSetting.setDesc(descFrag);

    if (authState === "authenticated" || authState === "refreshing") {
      authSetting.addButton((btn) =>
        btn.setButtonText("退出登录").onClick(() => {
          this.plugin.authCoordinator.disconnect();
          this.plugin.refreshStatusBar();
          new Notice("已清除本机 QwenNote 登录凭证。");
          this.display();
        }),
      );
    } else {
      authSetting.addButton((btn) =>
        btn
          .setButtonText(
            authState === "authenticating" ? "授权中…" : "连接 QwenNote 账号",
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
      .setName("目标同步目录")
      .setDesc("Vault 内相对路径（例如 QwenNote 或 Meetings/QwenNote；留空表示 Vault 根目录）。")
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
      .setName("静态来源标签")
      .setDesc("写入每篇笔记 Frontmatter tags 字段的固定标签（多个用英文逗号分隔，留空则不写 tags）。")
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
      .setName("打开 Obsidian 时自动同步")
      .setDesc("首次全量同步完成后生效，会在 Vault 索引就绪并延迟 8 秒后执行 30 天滚动窗口增量同步。")
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.autoSyncOnStartup)
          .onChange((value) => {
            this.plugin.settings.autoSyncOnStartup = value;
            void this.plugin.persistSettings();
          }),
      );

    containerEl.createEl("h3", { text: "首次同步与手动控制" });

    new Setting(containerEl)
      .setName("首次同步起始日期（可选）")
      .setDesc("格式 YYYY-MM-DD（本地时区 00:00 起）。留空则补齐账号内全部历史个人听记。")
      .addText((text) =>
        text
          .setPlaceholder("例如 2026-01-01")
          .setValue(this.plugin.settings.initialSyncAfterDate)
          .onChange((value) => {
            this.plugin.settings.initialSyncAfterDate = value.trim();
            void this.plugin.persistSettings();
          }),
      );

    const running = this.plugin.syncEngine.isRunning();

    new Setting(containerEl)
      .setName("首次全量同步")
      .setDesc(
        this.plugin.settings.initialSyncCompleted
          ? "首次全量同步已完成；如需重跑历史补漏可使用下方“全量对账补漏”。"
          : "请先完成账号连接并确认目标目录后，手动点击开始首次同步。",
      )
      .addButton((btn) =>
        btn
          .setButtonText(running ? "取消同步" : "开始首次同步")
          .setCta()
          .onClick(() => {
            if (this.plugin.syncEngine.isRunning()) {
              this.plugin.syncEngine.cancel();
              new Notice("已请求取消同步…");
            } else {
              void this.plugin.triggerSync("initial_backfill").finally(() => {
                this.display();
              });
            }
          }),
      );

    new Setting(containerEl)
      .setName("日常同步操作")
      .setDesc("手动执行 30 天窗口增量同步，或执行全量对账补漏（捞回超过 30 天后才生成摘要的旧听记）。")
      .addButton((btn) =>
        btn
          .setButtonText("立即增量同步")
          .setDisabled(running || !this.plugin.settings.initialSyncCompleted)
          .onClick(() => {
            void this.plugin.triggerSync("incremental").finally(() => {
              this.display();
            });
          }),
      )
      .addButton((btn) =>
        btn
          .setButtonText("全量对账补漏")
          .setDisabled(running)
          .onClick(() => {
            void this.plugin.triggerSync("full_reconcile").finally(() => {
              this.display();
            });
          }),
      );

    new Setting(containerEl)
      .setName("重置同步记录")
      .setDesc("清空已同步账本与本机水位线（不删除 Vault 中任何 Markdown 文件），用于误删恢复或重新初始化。")
      .addButton((btn) => {
        btn
          .setButtonText("重置同步记录")
          .setDisabled(running)
          .onClick(() => {
            new ResetConfirmModal(this.app, async () => {
              await this.plugin.syncEngine.resetSyncHistory();
              this.plugin.settings = await this.plugin.store.loadSettings();
              new Notice("已重置同步记录与水位线，可重新执行首次同步。");
              this.display();
            }).open();
          });
        btn.buttonEl.addClass("qwennote-sync-danger-btn");
      });

    containerEl.createEl("h3", { text: "最近运行汇总与诊断" });

    new Setting(containerEl)
      .setName("复制诊断信息")
      .setDesc("复制不含任何令牌、授权头、分享链接或笔记正文的纯文本诊断摘要。")
      .addButton((btn) =>
        btn.setButtonText("复制诊断信息").onClick(() => {
          void this.copyDiagnostics();
        }),
      );

    const recentRuns = this.plugin.syncEngine.getRecentRuns();
    const runsEl = containerEl.createDiv({ cls: "qwennote-sync-runs" });
    if (recentRuns.length === 0) {
      runsEl.setText("尚无运行记录。");
    } else {
      runsEl.setText(recentRuns.map(formatRunSummaryLine).join("\n"));
    }
  }

  private async copyDiagnostics(): Promise<void> {
    const diagnostics = this.plugin.buildRedactedDiagnostics();
    const text = JSON.stringify(diagnostics, null, 2);
    try {
      await navigator.clipboard.writeText(text);
      new Notice("已复制脱敏诊断信息到剪贴板。");
    } catch {
      console.info("[QwenNote Sync] Redacted Diagnostics:\n", text);
      new Notice("剪贴板不可用，已将脱敏诊断信息输出到开发者控制台。");
    }
  }
}

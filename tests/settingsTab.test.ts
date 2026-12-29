import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { App, SettingDefinitionGroup, SettingDefinitionItem } from "obsidian";
import {
  MockApp,
  __resetMockLanguage,
  __resetMockPlatform,
  __setMockAndroidPlatform,
  __setMockLanguage,
} from "./__mocks__/obsidian";
import type QwenNoteSyncPlugin from "../src/main";
import { DEFAULT_SETTINGS, type AuthState, type PluginSettings } from "../src/types";
import {
  QwenNoteSettingTab,
  formatRunSummaryLine,
} from "../src/ui/settingsTab";

interface MockElement {
  cls?: string;
  text?: string;
  children: MockElement[];
  createDiv: (opts?: { cls?: string; text?: string }) => MockElement;
  createSpan: (opts?: { cls?: string; text?: string }) => MockElement;
  setText: (text: string) => void;
}

function makeMockNode(opts?: { cls?: string; text?: string }): MockElement {
  const node: MockElement = {
    cls: opts?.cls,
    text: opts?.text,
    children: [],
    createDiv(childOpts) {
      const child = makeMockNode(childOpts);
      node.children.push(child);
      return child;
    },
    createSpan(childOpts) {
      const child = makeMockNode(childOpts);
      node.children.push(child);
      return child;
    },
    setText(text: string) {
      node.text = text;
    },
  };
  return node;
}

function createFakePlugin(
  overrides?: Partial<PluginSettings>,
  authState: AuthState = "unauthenticated",
): {
  plugin: QwenNoteSyncPlugin;
  persistSpy: ReturnType<typeof vi.fn>;
} {
  const persistSpy = vi.fn().mockResolvedValue(undefined);
  const settings: PluginSettings = {
    ...DEFAULT_SETTINGS,
    staticTags: [...DEFAULT_SETTINGS.staticTags],
    ...overrides,
  };
  const plugin = {
    settings,
    persistSettings: persistSpy,
    authCoordinator: {
      getState: () => authState,
      disconnect: vi.fn(),
    },
    syncEngine: {
      isRunning: () => false,
      getRecentRuns: () => [],
      cancel: vi.fn(),
      resetSyncHistory: vi.fn().mockResolvedValue(undefined),
    },
    store: {
      loadSettings: vi.fn().mockResolvedValue(settings),
    },
    refreshStatusBar: vi.fn(),
    startInteractiveLogin: vi.fn().mockResolvedValue(undefined),
    triggerSync: vi.fn().mockResolvedValue(undefined),
    buildRedactedDiagnostics: vi.fn().mockReturnValue({ ok: true }),
  } as unknown as QwenNoteSyncPlugin;

  return { plugin, persistSpy };
}

describe("QwenNoteSettingTab", () => {
  const originalCreateFragment = (
    globalThis as unknown as { createFragment?: unknown }
  ).createFragment;

  beforeEach(() => {
    (globalThis as unknown as { createFragment: unknown }).createFragment = (
      cb?: (frag: MockElement) => void,
    ) => {
      const frag = makeMockNode();
      cb?.(frag);
      return frag as unknown as DocumentFragment;
    };
  });

  afterEach(() => {
    __resetMockPlatform();
    __resetMockLanguage();
    if (originalCreateFragment === undefined) {
      delete (globalThis as unknown as { createFragment?: unknown })
        .createFragment;
    } else {
      (globalThis as unknown as { createFragment?: unknown }).createFragment =
        originalCreateFragment;
    }
  });

  it("returns declarative setting definitions including groups and searchable controls", () => {
    const app = new MockApp();
    const { plugin } = createFakePlugin();
    const tab = new QwenNoteSettingTab(app as unknown as App, plugin);

    const defs: SettingDefinitionItem[] = tab.getSettingDefinitions();
    const topNames = defs
      .filter((item): item is Exclude<SettingDefinitionItem, SettingDefinitionGroup> => !("type" in item))
      .map((item) => item.name);
    expect(topNames).toEqual([
      "Scope and security",
      "QwenNote account",
      "Target folder",
      "Static tags",
      "Auto-sync on startup",
    ]);

    const groups = defs.filter(
      (item): item is SettingDefinitionGroup =>
        "type" in item && item.type === "group",
    );
    expect(groups.map((g) => g.heading)).toEqual([
      "Sync controls",
      "Diagnostics",
    ]);
  });

  it("reads and persists control values via getControlValue and setControlValue", async () => {
    const app = new MockApp();
    const { plugin, persistSpy } = createFakePlugin({
      targetFolder: "Meetings",
      staticTags: ["qwennote", "ai"],
      autoSyncOnStartup: true,
      initialSyncAfterDate: "2026-01-01",
    });
    const tab = new QwenNoteSettingTab(app as unknown as App, plugin);

    expect(tab.getControlValue("targetFolder")).toBe("Meetings");
    expect(tab.getControlValue("staticTags")).toBe("qwennote, ai");
    expect(tab.getControlValue("autoSyncOnStartup")).toBe(true);
    expect(tab.getControlValue("initialSyncAfterDate")).toBe("2026-01-01");

    await tab.setControlValue("targetFolder", "  Work/Notes  ");
    await tab.setControlValue("staticTags", " tag1, , tag2 , ");
    await tab.setControlValue("autoSyncOnStartup", false);
    await tab.setControlValue("initialSyncAfterDate", " 2026-06-01 ");

    expect(plugin.settings.targetFolder).toBe("Work/Notes");
    expect(plugin.settings.staticTags).toEqual(["tag1", "tag2"]);
    expect(plugin.settings.autoSyncOnStartup).toBe(false);
    expect(plugin.settings.initialSyncAfterDate).toBe("2026-06-01");
    expect(persistSpy).toHaveBeenCalledTimes(4);
  });

  it("formats run summary lines with optional status flags", () => {
    expect(
      formatRunSummaryLine({
        runId: "r1",
        mode: "incremental",
        startedAt: "2026-12-13 22:00:00",
        durationMs: 500,
        created: 3,
        skippedNoSummary: 1,
        ignoredSynced: 5,
        failed: 0,
        truncated: true,
        cancelled: true,
        errorMessage: "timeout",
      }),
    ).toContain("[cancelled, page limit reached, error: timeout]");
  });

  it("shows mobile copy-paste sign-in hint on Android only when not yet connected", () => {
    const app = new MockApp();

    // Desktop unauthenticated -> no mobile hint
    const desktopTab = new QwenNoteSettingTab(
      app as unknown as App,
      createFakePlugin(undefined, "unauthenticated").plugin,
    );
    const getAccountDescChildren = (tab: QwenNoteSettingTab): MockElement[] => {
      const accountItem = tab
        .getSettingDefinitions()
        .find((d) => !("type" in d) && d.name === "QwenNote account");
      const desc =
        accountItem && !("type" in accountItem)
          ? (accountItem.desc as unknown as MockElement)
          : undefined;
      return desc?.children ?? [];
    };
    expect(
      getAccountDescChildren(desktopTab).some(
        (c) => c.cls === "qwennote-sync-mobile-hint",
      ),
    ).toBe(false);

    // Android unauthenticated -> shows mobile hint
    __setMockAndroidPlatform();
    const androidUnauthTab = new QwenNoteSettingTab(
      app as unknown as App,
      createFakePlugin(undefined, "unauthenticated").plugin,
    );
    expect(
      getAccountDescChildren(androidUnauthTab).some(
        (c) => c.cls === "qwennote-sync-mobile-hint",
      ),
    ).toBe(true);

    // Android authenticated -> hides redundant hint
    const androidAuthTab = new QwenNoteSettingTab(
      app as unknown as App,
      createFakePlugin(undefined, "authenticated").plugin,
    );
    expect(
      getAccountDescChildren(androidAuthTab).some(
        (c) => c.cls === "qwennote-sync-mobile-hint",
      ),
    ).toBe(false);
  });

  it("renders settings definitions and run summaries in Simplified Chinese when locale is zh", () => {
    __setMockLanguage("zh-CN");
    __setMockAndroidPlatform();
    const app = new MockApp();
    const { plugin } = createFakePlugin();
    const tab = new QwenNoteSettingTab(app as unknown as App, plugin);

    const defs: SettingDefinitionItem[] = tab.getSettingDefinitions();
    const topNames = defs
      .filter((item): item is Exclude<SettingDefinitionItem, SettingDefinitionGroup> => !("type" in item))
      .map((item) => item.name);
    expect(topNames).toEqual([
      "同步范围与安全说明",
      "通义听悟账号",
      "目标文件夹",
      "静态标签",
      "启动时自动增量同步",
    ]);

    const groups = defs.filter(
      (item): item is SettingDefinitionGroup =>
        "type" in item && item.type === "group",
    );
    expect(groups.map((g) => g.heading)).toEqual(["同步控制", "诊断信息"]);

    const accountItem = defs.find(
      (d) => !("type" in d) && d.name === "通义听悟账号",
    );
    const desc =
      accountItem && !("type" in accountItem)
        ? (accountItem.desc as unknown as MockElement)
        : undefined;
    expect(desc?.children[0]?.text).toBe("当前设备未连接");
    expect(desc?.children[1]?.text).toContain("127.0.0.1");

    expect(
      formatRunSummaryLine({
        runId: "r-zh",
        mode: "incremental",
        startedAt: "2026-12-29 13:00:00",
        durationMs: 300,
        created: 2,
        skippedNoSummary: 1,
        ignoredSynced: 3,
        failed: 0,
        truncated: true,
        cancelled: true,
        errorMessage: "timeout",
      }),
    ).toContain("[已取消, 已达分页上限, 错误：timeout]");
  });
});

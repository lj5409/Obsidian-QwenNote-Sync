/**
 * Sandboxed bundle-load check for Obsidian mobile.
 *
 * Builds the real production bundle with esbuild.config.mjs, then evaluates
 * main.js inside a fresh `vm` context that mimics the Capacitor WebView used by
 * Obsidian Android: no Node.js `require`, `process`, `Buffer`, `__dirname`, or
 * Electron, `FileSystemAdapter` omitted, and `Platform.isMobile = true` /
 * `Platform.isDesktopApp = false`. The only module the bundle may require is
 * "obsidian".
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { webcrypto } from "node:crypto";
import vm from "node:vm";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { RequestUrlParam, RequestUrlResponse } from "obsidian";
import * as obsidianMock from "./__mocks__/obsidian";
import {
  MockApp,
  Modal,
  Setting,
  createMockDomElement,
  type MockDomElement,
} from "./__mocks__/obsidian";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
let bundleSource = "";

interface LoadedBundle {
  pluginClass: new (app: MockApp, manifest: unknown) => Record<string, unknown>;
  requested: string[];
  windowOpenCalls: string[];
}

function loadBundleInMobileSandbox(): LoadedBundle {
  const requested: string[] = [];
  const windowOpenCalls: string[] = [];
  // Mirror Obsidian Android where FileSystemAdapter is unavailable.
  const mobileObsidian = {
    ...obsidianMock,
    FileSystemAdapter: undefined,
  };
  const sandboxRequire = (id: string): unknown => {
    requested.push(id);
    if (id === "obsidian") return mobileObsidian;
    throw new Error(`Mobile sandbox: module "${id}" is not available`);
  };
  const module = { exports: {} as Record<string, unknown> };
  const mobileWindow = {
    setTimeout: (fn: () => void, ms?: number): number =>
      setTimeout(fn, ms) as unknown as number,
    clearTimeout: (id?: number): void => clearTimeout(id),
    open: (url: string): void => {
      windowOpenCalls.push(url);
    },
  };
  const context = vm.createContext({
    module,
    exports: module.exports,
    require: sandboxRequire,
    window: mobileWindow,
    navigator: { onLine: true, clipboard: { writeText: () => Promise.resolve() } },
    console,
    crypto: webcrypto,
    TextEncoder,
    btoa,
    atob,
    URL,
    URLSearchParams,
    AbortController,
    createFragment: (cb: (frag: unknown) => void) => {
      const frag = createMockDomElement("div");
      cb(frag);
      return frag;
    },
  });
  vm.runInContext(bundleSource, context, { filename: "main.js" });
  const exported = module.exports;
  const pluginClass = (exported.default ?? exported) as LoadedBundle["pluginClass"];
  return { pluginClass, requested, windowOpenCalls };
}

describe("production bundle loads in a simulated Obsidian Android sandbox", () => {
  beforeAll(() => {
    execFileSync(process.execPath, ["esbuild.config.mjs", "production"], {
      cwd: repoRoot,
      stdio: "pipe",
    });
    bundleSource = readFileSync(resolve(repoRoot, "main.js"), "utf8");
  }, 60_000);

  afterEach(() => {
    obsidianMock.__resetMockPlatform();
    obsidianMock.__resetMockLanguage();
    Setting.instances = [];
    Modal.lastOpened = null;
  });

  it("declares version 1.1.0, minAppVersion 1.13.0, isDesktopOnly: false in manifest.json and contains no unconditional Node/Electron requires", () => {
    const manifest = JSON.parse(
      readFileSync(resolve(repoRoot, "manifest.json"), "utf8"),
    ) as { version?: string; minAppVersion?: string; isDesktopOnly?: boolean };
    expect(manifest.version).toBe("1.1.0");
    expect(manifest.minAppVersion).toBe("1.13.0");
    expect(manifest.isDesktopOnly).toBe(false);

    const literalRequires = Array.from(
      bundleSource.matchAll(/require\(\s*["']([^"']+)["']\s*\)/g),
      (m) => m[1],
    );
    const allowed = new Set(["obsidian", "electron", "http"]);
    for (const id of literalRequires) {
      expect(allowed.has(id ?? "")).toBe(true);
    }
    expect(bundleSource).not.toMatch(/require\(\s*["']node:/);
    expect(bundleSource).not.toMatch(/\bBuffer\.from\b/);
  });

  it("evaluates, runs onload(), completes mobile OAuth sign-in, and syncs a note on Android without Node/Electron", async () => {
    obsidianMock.__setMockAndroidPlatform();
    const { pluginClass, requested, windowOpenCalls } = loadBundleInMobileSandbox();
    expect(typeof pluginClass).toBe("function");

    const issuer = "https://minutes.qwennote.cn";
    obsidianMock.__setMockRequestUrlHandler((param: RequestUrlParam): Promise<RequestUrlResponse> => {
      const ok = (body: unknown, headers: Record<string, string> = {}): RequestUrlResponse => ({
        status: 200,
        headers: { "content-type": "application/json", ...headers },
        text: JSON.stringify(body),
        json: body,
        arrayBuffer: new ArrayBuffer(0),
      });

      if (param.url === `${issuer}/.well-known/oauth-protected-resource/mcp`) {
        return Promise.resolve(ok({ resource: `${issuer}/mcp`, authorization_servers: [issuer] }));
      }
      if (param.url === `${issuer}/.well-known/oauth-authorization-server`) {
        return Promise.resolve(
          ok({
            issuer,
            authorization_endpoint: `${issuer}/authorize`,
            token_endpoint: `${issuer}/token`,
            registration_endpoint: `${issuer}/register`,
          }),
        );
      }
      if (param.url === `${issuer}/register`) {
        return Promise.resolve({
          ...ok({ client_id: "android-client-1" }),
          status: 201,
        });
      }
      if (param.url === `${issuer}/token`) {
        return Promise.resolve(
          ok({
            access_token: "android-at-1",
            refresh_token: "android-rt-1",
            expires_in: 3600,
            scope: "qwennote:read",
          }),
        );
      }
      if (param.url === `${issuer}/mcp`) {
        const rawBody = typeof param.body === "string" ? param.body : "{}";
        const rpc = JSON.parse(rawBody) as {
          id?: number;
          method: string;
          params?: { name?: string };
        };
        if (rpc.method === "initialize") {
          return Promise.resolve(
            ok({ jsonrpc: "2.0", id: rpc.id, result: {} }, { "mcp-session-id": "m-sess-1" }),
          );
        }
        if (rpc.method === "notifications/initialized") {
          return Promise.resolve({
            status: 202,
            headers: {},
            text: "",
            json: null,
            arrayBuffer: new ArrayBuffer(0),
          });
        }
        if (rpc.params?.name === "list_my_minutes") {
          return Promise.resolve(
            ok({
              jsonrpc: "2.0",
              id: rpc.id,
              result: {
                structuredContent: {
                  hasMore: false,
                  nextToken: null,
                  items: [
                    {
                      uuid: "android-note-1",
                      title: "Android Sync Test",
                      gmtCreate: new Date(2026, 11, 13, 10, 0, 0).getTime(),
                      durationMillis: 45_000,
                      summaryExtractStatus: 2,
                    },
                  ],
                },
              },
            }),
          );
        }
        if (rpc.params?.name === "batch_get_minutes_details") {
          return Promise.resolve(
            ok({ jsonrpc: "2.0", id: rpc.id, result: { structuredContent: { items: [] } } }),
          );
        }
        if (rpc.params?.name === "get_minutes_ai_summary") {
          return Promise.resolve(
            ok({
              jsonrpc: "2.0",
              id: rpc.id,
              result: {
                structuredContent: { hasSummary: true, fullSummary: "# Summary\nSynced on Android." },
              },
            }),
          );
        }
        if (rpc.params?.name === "get_minutes_keywords") {
          return Promise.resolve(
            ok({
              jsonrpc: "2.0",
              id: rpc.id,
              result: { structuredContent: { keywords: ["Android"] } },
            }),
          );
        }
      }
      return Promise.resolve({
        status: 404,
        headers: {},
        text: "not found",
        json: null,
        arrayBuffer: new ArrayBuffer(0),
      });
    });

    const app = new MockApp();
    let statusBarCalled = false;
    const plugin = new pluginClass(app, {
      id: "qwennote-sync",
      name: "QwenNote Sync",
      version: "1.1.0",
      minAppVersion: "1.13.0",
      dir: ".obsidian/plugins/qwennote-sync",
    }) as unknown as obsidianMock.Plugin & {
      onload: () => Promise<void>;
      onunload: () => void;
      startInteractiveLogin: () => Promise<void>;
      triggerSync: (mode: string) => Promise<void>;
      buildRedactedDiagnostics: () => { platform: string };
      authCoordinator: { getState: () => string };
    };
    plugin.addStatusBarItem = () => {
      statusBarCalled = true;
      return { setText: () => undefined, text: "" };
    };

    await plugin.onload();
    for (const cb of app.workspace.layoutReadyCallbacks) cb();

    // Desktop-only status bar API is skipped on mobile
    expect(statusBarCalled).toBe(false);
    expect(plugin.buildRedactedDiagnostics().platform).toBe("android");
    expect(plugin.__commands.map((c) => c.id)).toEqual(
      expect.arrayContaining(["sync-incremental", "sync-full-reconcile", "sync-cancel"]),
    );
    expect(plugin.authCoordinator.getState()).toBe("unauthenticated");

    const tab = plugin.__settingTab as { getSettingDefinitions: () => unknown[] };
    expect(tab.getSettingDefinitions().length).toBeGreaterThan(0);

    // Run full Option A mobile sign-in through MobileLoginModal inside the sandbox
    const loginPromise = plugin.startInteractiveLogin();
    await new Promise((r) => setTimeout(r, 20));
    const modal = Modal.lastOpened;
    expect(modal).not.toBeNull();

    const openBtn = Setting.instances
      .flatMap((s) => s.buttons)
      .find((b) => b.text === "Open sign-in page");
    openBtn?.click();
    expect(windowOpenCalls).toHaveLength(1);

    const authUrl = new URL(windowOpenCalls[0] ?? "");
    const redirectUri = authUrl.searchParams.get("redirect_uri") ?? "";
    const state = authUrl.searchParams.get("state") ?? "";

    const textarea = (modal!.contentEl as unknown as MockDomElement).querySelector("textarea")!;
    textarea.value = `${redirectUri}?code=sandbox-code&state=${state}`;
    textarea.dispatchEvent("input");

    const connectBtn = Setting.instances
      .flatMap((s) => s.buttons)
      .find((b) => b.text === "Connect");
    connectBtn?.click();
    await loginPromise;

    expect(plugin.authCoordinator.getState()).toBe("authenticated");

    // Run initial_backfill sync on Android sandbox and verify Markdown creation
    await plugin.triggerSync("initial_backfill");
    expect(app.vault.__getContent("QwenNote/2026-12-13 Android Sync Test.md")).toContain(
      "Synced on Android.",
    );

    plugin.onunload();
    expect(requested.every((id) => id === "obsidian")).toBe(true);
  });

  it("renders Chinese UI inside the Android sandbox when Obsidian language is zh-CN", async () => {
    obsidianMock.__setMockAndroidPlatform();
    obsidianMock.__setMockLanguage("zh-CN");
    const { pluginClass, requested } = loadBundleInMobileSandbox();

    const app = new MockApp();
    const plugin = new pluginClass(app, {
      id: "qwennote-sync",
      name: "QwenNote Sync",
      version: "1.1.0",
      minAppVersion: "1.13.0",
      dir: ".obsidian/plugins/qwennote-sync",
    }) as unknown as obsidianMock.Plugin & {
      onload: () => Promise<void>;
      onunload: () => void;
    };

    await plugin.onload();
    expect(plugin.__commands.map((c) => c.name)).toEqual([
      "执行增量同步",
      "执行全量对账",
      "取消当前同步",
    ]);
    const tab = plugin.__settingTab as {
      getSettingDefinitions: () => Array<{ name?: string; heading?: string }>;
    };
    const names = tab.getSettingDefinitions().map((d) => d.name ?? d.heading);
    expect(names).toContain("通义听悟账号");
    expect(names).toContain("同步控制");

    plugin.onunload();
    expect(requested.every((id) => id === "obsidian")).toBe(true);
  });
});

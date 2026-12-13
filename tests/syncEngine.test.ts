import { describe, expect, it, vi } from "vitest";
import type { App, Plugin, PluginManifest } from "obsidian";
import { MockApp, Plugin as MockPlugin } from "./__mocks__/obsidian";
import { AuthError } from "../src/auth/authCoordinator";
import type { QwenNoteClient } from "../src/mcp/qwenNoteClient";
import { SettingsAndLedgerStore } from "../src/storage/settingsAndLedgerStore";
import {
  InitialSyncRequiredError,
  SyncAlreadyRunningError,
  SyncEngine,
  parseLocalDateStartMs,
} from "../src/sync/syncEngine";
import type { MinuteListPage } from "../src/types";
import { MarkdownWriter } from "../src/writer/markdownWriter";

function setupHarness(nowMs = new Date(2026, 11, 13, 12, 0, 0).getTime()) {
  const app = new MockApp({ basePath: "C:\\Vault", appId: "vault-sync-test" });
  const manifest: PluginManifest = {
    id: "obsidian-qwennote-sync",
    name: "QwenNote Sync",
    version: "0.1.0",
    minAppVersion: "1.11.4",
    description: "test",
    author: "lj5409",
    isDesktopOnly: true,
  };
  const plugin = new MockPlugin(app, manifest);
  const store = new SettingsAndLedgerStore(plugin as unknown as Plugin);
  const writer = new MarkdownWriter(app as unknown as App);

  const listMyMinutes = vi.fn();
  const batchGetShareUrls = vi.fn().mockResolvedValue(new Map());
  const getAiSummary = vi.fn();
  const getKeywords = vi.fn().mockResolvedValue(["AI", "Sync"]);

  const client = {
    listMyMinutes,
    batchGetShareUrls,
    getAiSummary,
    getKeywords,
  } as unknown as QwenNoteClient;

  const engine = new SyncEngine({
    app: app as unknown as App,
    store,
    client,
    writer,
    nowFn: () => nowMs,
  });

  return {
    app,
    store,
    writer,
    engine,
    mocks: { listMyMinutes, batchGetShareUrls, getAiSummary, getKeywords },
  };
}

describe("SyncEngine", () => {
  it("parses valid YYYY-MM-DD local dates and rejects invalid dates", () => {
    const ms = parseLocalDateStartMs("2026-12-13");
    expect(ms).toBe(new Date(2026, 11, 13, 0, 0, 0, 0).getTime());
    expect(parseLocalDateStartMs("")).toBeNull();
    expect(parseLocalDateStartMs("2026-02-31")).toBeNull();
  });

  it("requires initial_backfill before incremental sync", async () => {
    const { engine } = setupHarness();
    await expect(engine.run("incremental")).rejects.toThrow(InitialSyncRequiredError);
  });

  it("performs initial_backfill with per-page flush, skips empty summaries, suppresses deleted notes, and supports reset", async () => {
    const { app, store, engine, mocks } = setupHarness();
    const saveLedgerSpy = vi.spyOn(store, "saveLedger");

    const t1 = new Date(2026, 11, 13, 10, 0, 0).getTime();
    const t2 = new Date(2026, 11, 12, 10, 0, 0).getTime();
    const t3 = new Date(2026, 11, 11, 10, 0, 0).getTime();

    mocks.listMyMinutes
      .mockResolvedValueOnce({
        items: [
          { uuid: "u1", title: "Ready Note", gmtCreateMs: t1, durationMillis: 60000, summaryReady: true },
          { uuid: "u2", title: "No Summary Yet", gmtCreateMs: t2, durationMillis: 30000, summaryReady: false },
        ],
        hasMore: true,
        nextToken: "p2",
      } satisfies MinuteListPage)
      .mockResolvedValueOnce({
        items: [
          { uuid: "u3", title: "Older Note", gmtCreateMs: t3, durationMillis: 90000, summaryReady: true },
        ],
        hasMore: false,
        nextToken: null,
      } satisfies MinuteListPage);

    mocks.batchGetShareUrls.mockResolvedValue(
      new Map([["u1", { uuid: "u1", shareUrl: "https://shanji.dingtalk.com/u1" }]]),
    );
    mocks.getAiSummary.mockImplementation((uuid: string) =>
      Promise.resolve({ hasSummary: true, fullSummary: `Summary for ${uuid}` }),
    );

    const run1 = await engine.run("initial_backfill");
    expect(run1.created).toBe(2);
    expect(run1.skippedNoSummary).toBe(1);
    expect(run1.failed).toBe(0);
    // Flushed once per page with new writes (2 pages)
    expect(saveLedgerSpy).toHaveBeenCalledTimes(2);
    expect((await store.loadSettings()).initialSyncCompleted).toBe(true);
    expect(store.loadHighWaterMarkMs()).toBe(t1);
    expect(Array.from(await store.loadLedger())).toEqual(["u1", "u3"]);

    // User edits u1 locally, deletes u3 locally, and u2 summary becomes ready
    app.vault.__deleteFile("QwenNote/2026-12-11 Older Note.md");
    app.metadataCache.__setFileCache("QwenNote/2026-12-13 Ready Note.md", {
      frontmatter: { qwennote_uuid: "u1", created: "2026-12-13 10:00:00" },
    });

    mocks.listMyMinutes.mockResolvedValueOnce({
      items: [
        { uuid: "u1", title: "Ready Note Renamed", gmtCreateMs: t1, durationMillis: 60000, summaryReady: true },
        { uuid: "u2", title: "No Summary Yet", gmtCreateMs: t2, durationMillis: 30000, summaryReady: true },
        { uuid: "u3", title: "Older Note", gmtCreateMs: t3, durationMillis: 90000, summaryReady: true },
      ],
      hasMore: false,
      nextToken: null,
    } satisfies MinuteListPage);

    const run2 = await engine.run("incremental");
    expect(run2.created).toBe(1); // u2 now created!
    expect(run2.ignoredSynced).toBe(2); // u1 preserved & u3 stays deleted!
    expect(app.vault.__getContent("QwenNote/2026-12-11 Older Note.md")).toBeUndefined();
    expect(app.vault.__getContent("QwenNote/2026-12-12 No Summary Yet.md")).toContain(
      "Summary for u2",
    );

    // Reset clears ledger, watermark, and initialSyncCompleted without deleting files
    await engine.resetSyncHistory();
    expect((await store.loadLedger()).size).toBe(0);
    expect(store.loadHighWaterMarkMs()).toBeNull();
    expect((await store.loadSettings()).initialSyncCompleted).toBe(false);
    expect(app.vault.__getContent("QwenNote/2026-12-13 Ready Note.md")).toBeDefined();
  });

  it("bootstraps missing highWaterMarkMs on secondary Nutstore PC (CUJ 4) from target folder frontmatter", async () => {
    const { app, store, engine, mocks } = setupHarness();
    await store.saveSettings({
      schemaVersion: 1,
      targetFolder: "QwenNote",
      autoSyncOnStartup: true,
      initialSyncCompleted: true,
      staticTags: ["qwennote"],
      initialSyncAfterDate: "",
    });
    // Local highWaterMarkMs is null (fresh second PC)
    await app.vault.createFolder("QwenNote");
    await app.vault.create("QwenNote/2026-12-10 Existing.md", "---\nqwennote_uuid: u-old\n---");
    const existingCreated = "2026-12-10 08:00:00";
    app.metadataCache.__setFileCache("QwenNote/2026-12-10 Existing.md", {
      frontmatter: { qwennote_uuid: "u-old", created: existingCreated },
    });

    mocks.listMyMinutes.mockResolvedValueOnce({
      items: [],
      hasMore: false,
      nextToken: null,
    } satisfies MinuteListPage);

    await engine.run("incremental");
    const callArgs = mocks.listMyMinutes.mock.calls[0]?.[0] as { createdAfterMs?: number };
    expect(callArgs.createdAfterMs).toBe(
      Date.parse(existingCreated) - 30 * 24 * 60 * 60 * 1000,
    );
  });

  it("isolates poison-pill item failures without stalling watermark and refuses ledger write when vault.create fails", async () => {
    const { store, writer, engine, mocks } = setupHarness();
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await store.saveSettings({
      schemaVersion: 1,
      targetFolder: "QwenNote",
      autoSyncOnStartup: true,
      initialSyncCompleted: true,
      staticTags: ["qwennote"],
      initialSyncAfterDate: "",
    });
    const baseMs = new Date(2026, 11, 10, 10, 0, 0).getTime();
    store.saveHighWaterMarkMs(baseMs);

    const tNew1 = new Date(2026, 11, 13, 11, 0, 0).getTime();
    const tNew2 = new Date(2026, 11, 13, 9, 0, 0).getTime();

    mocks.listMyMinutes.mockResolvedValueOnce({
      items: [
        { uuid: "poison", title: "Poison", gmtCreateMs: tNew1, durationMillis: 1000, summaryReady: true },
        { uuid: "good", title: "Good", gmtCreateMs: tNew2, durationMillis: 1000, summaryReady: true },
      ],
      hasMore: false,
      nextToken: null,
    } satisfies MinuteListPage);

    mocks.getAiSummary.mockImplementation((uuid: string) => {
      if (uuid === "poison") return Promise.reject(new Error("HTTP 500 permanent"));
      return Promise.resolve({ hasSummary: true, fullSummary: "Good body" });
    });

    const writeSpy = vi.spyOn(writer, "writeNote").mockRejectedValueOnce(new Error("Disk full"));
    const run = await engine.run("incremental");
    expect(run.failed).toBe(2);
    expect(run.created).toBe(0);
    // Watermark STILL advanced past poison pill because pagination succeeded cleanly
    expect(store.loadHighWaterMarkMs()).toBe(tNew1);
    // Neither failed note polluted synced-uuids.json
    expect((await store.loadLedger()).size).toBe(0);

    writeSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it("enforces duplicate nextToken circuit breaker, prevents watermark advancement, and guards non-reentrant concurrency", async () => {
    const { store, engine, mocks } = setupHarness();
    await store.saveSettings({
      schemaVersion: 1,
      targetFolder: "QwenNote",
      autoSyncOnStartup: true,
      initialSyncCompleted: true,
      staticTags: ["qwennote"],
      initialSyncAfterDate: "",
    });
    const oldHwm = new Date(2026, 11, 1, 0, 0, 0).getTime();
    store.saveHighWaterMarkMs(oldHwm);

    let releaseFirst!: () => void;
    mocks.listMyMinutes
      .mockImplementationOnce(
        () =>
          new Promise<MinuteListPage>((resolve) => {
            releaseFirst = () =>
              resolve({
                items: [
                  { uuid: "u-dup", title: "X", gmtCreateMs: oldHwm + 10_000, durationMillis: 1000, summaryReady: false },
                ],
                hasMore: true,
                nextToken: "loop-token",
              });
          }),
      )
      .mockResolvedValueOnce({
        items: [],
        hasMore: true,
        nextToken: "loop-token",
      } satisfies MinuteListPage);

    const firstRun = engine.run("incremental");
    await expect(engine.run("incremental")).rejects.toThrow(SyncAlreadyRunningError);
    releaseFirst();

    const summary = await firstRun;
    expect(summary.truncated).toBe(true);
    expect(summary.errorMessage).toContain("duplicate nextToken");
    expect(store.loadHighWaterMarkMs()).toBe(oldHwm);
  });

  it("rethrows AuthError to abort sync immediately and respects initialSyncAfterDate early stop", async () => {
    const { store, engine, mocks } = setupHarness();
    await store.saveSettings({
      schemaVersion: 1,
      targetFolder: "QwenNote",
      autoSyncOnStartup: true,
      initialSyncCompleted: false,
      staticTags: ["qwennote"],
      initialSyncAfterDate: "2026-12-12",
    });

    const beforeCutoff = new Date(2026, 11, 11, 23, 0, 0).getTime();
    const afterCutoff = new Date(2026, 11, 12, 8, 0, 0).getTime();

    mocks.listMyMinutes.mockResolvedValueOnce({
      items: [
        { uuid: "u-after", title: "After", gmtCreateMs: afterCutoff, durationMillis: 1000, summaryReady: true },
        { uuid: "u-before", title: "Before", gmtCreateMs: beforeCutoff, durationMillis: 1000, summaryReady: true },
      ],
      hasMore: true,
      nextToken: "should-not-fetch",
    } satisfies MinuteListPage);
    mocks.getAiSummary.mockRejectedValueOnce(new AuthError("reauth_required", "expired"));

    await expect(engine.run("initial_backfill")).rejects.toThrow(AuthError);
    expect(mocks.listMyMinutes).toHaveBeenCalledTimes(1);
    expect(engine.getRecentRuns().length).toBe(1);
  });

  it("supports cancellation mid-sync, full_reconcile fallback when secondary PC has empty folder, and skips summary-false from API", async () => {
    const { store, engine, mocks } = setupHarness();
    await store.saveSettings({
      schemaVersion: 1,
      targetFolder: "",
      autoSyncOnStartup: true,
      initialSyncCompleted: true,
      staticTags: ["qwennote"],
      initialSyncAfterDate: "",
    });

    // Empty root folder & no highWaterMarkMs -> auto-falls back to full_reconcile
    mocks.listMyMinutes.mockResolvedValueOnce({
      items: [
        { uuid: "u-empty-sum", title: "Empty", gmtCreateMs: 1797077570000, durationMillis: 1000, summaryReady: false },
        { uuid: "u-cancel", title: "CancelMe", gmtCreateMs: 1797077560000, durationMillis: 1000, summaryReady: true },
      ],
      hasMore: false,
      nextToken: null,
    } satisfies MinuteListPage);

    mocks.getAiSummary.mockImplementation((uuid: string) => {
      if (uuid === "u-empty-sum") {
        engine.cancel();
        return Promise.resolve({ hasSummary: false, fullSummary: "" });
      }
      return Promise.resolve({ hasSummary: true, fullSummary: "Should not run" });
    });

    const progressUpdates: number[] = [];
    const summary = await engine.run("incremental", {
      onProgress: (p) => progressUpdates.push(p.page),
    });

    expect(summary.cancelled).toBe(true);
    expect(summary.skippedNoSummary).toBe(1);
    expect(summary.created).toBe(0);
    expect(progressUpdates).toEqual([1]);
  });

  it("caps recentRuns at 5 and uses initialSyncAfterDate fallback on secondary PC with empty target folder", async () => {
    const { store, engine, mocks } = setupHarness();
    await store.saveSettings({
      schemaVersion: 1,
      targetFolder: "MissingFolder",
      autoSyncOnStartup: true,
      initialSyncCompleted: true,
      staticTags: ["qwennote"],
      initialSyncAfterDate: "2026-12-01",
    });

    mocks.listMyMinutes.mockResolvedValue({
      items: [],
      hasMore: false,
      nextToken: null,
    } satisfies MinuteListPage);

    for (let i = 0; i < 6; i += 1) {
      await engine.run("incremental");
    }
    expect(engine.getRecentRuns().length).toBe(5);
    const firstArgs = mocks.listMyMinutes.mock.calls[0]?.[0] as { createdAfterMs?: number };
    expect(firstArgs.createdAfterMs).toBe(
      new Date(2026, 11, 1, 0, 0, 0, 0).getTime(),
    );
  });
});

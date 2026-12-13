import { TFile, TFolder, normalizePath, type App } from "obsidian";
import { AuthError } from "../auth/authCoordinator";
import type { QwenNoteClient } from "../mcp/qwenNoteClient";
import { RequestAbortError } from "../net/requestHelper";
import type { SettingsAndLedgerStore } from "../storage/settingsAndLedgerStore";
import { formatLocalDateTime, type MarkdownWriter } from "../writer/markdownWriter";
import type {
  MinuteDetail,
  MinuteListItem,
  SyncMode,
  SyncProgress,
  SyncRunSummary,
} from "../types";

const ROLLING_LOOKBACK_MS = 30 * 24 * 60 * 60 * 1000;
const INCREMENTAL_MAX_PAGES = 50;
const FULL_MAX_PAGES = 500;
const MAX_RECENT_RUNS = 5;

export class SyncAlreadyRunningError extends Error {
  constructor() {
    super("A QwenNote sync is already in progress.");
    this.name = "SyncAlreadyRunningError";
  }
}

export class InitialSyncRequiredError extends Error {
  constructor() {
    super("Please run Initial Sync from QwenNote Sync settings first.");
    this.name = "InitialSyncRequiredError";
  }
}

export function parseLocalDateStartMs(dateStr: string): number | null {
  const trimmed = dateStr.trim();
  if (!trimmed) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day, 0, 0, 0, 0);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date.getTime();
}

export interface TargetScanResult {
  uuids: Set<string>;
  existingLowerNames: Set<string>;
  maxCreatedMs: number | null;
}

export function scanTargetDirectory(
  app: App,
  targetFolder: string,
): TargetScanResult {
  const uuids = new Set<string>();
  const existingLowerNames = new Set<string>();
  let maxCreatedMs: number | null = null;

  const trimmed = targetFolder.trim();
  const folder =
    trimmed === "" || trimmed === "/"
      ? app.vault.getRoot()
      : app.vault.getAbstractFileByPath(normalizePath(trimmed));

  if (!(folder instanceof TFolder)) {
    return { uuids, existingLowerNames, maxCreatedMs };
  }

  for (const child of folder.children) {
    if (!(child instanceof TFile) || child.extension !== "md") {
      continue;
    }
    existingLowerNames.add(child.name.toLowerCase());
    const fm: Record<string, unknown> | undefined =
      app.metadataCache.getFileCache(child)?.frontmatter;
    if (!fm) continue;

    if (typeof fm.qwennote_uuid === "string" && fm.qwennote_uuid.trim().length > 0) {
      uuids.add(fm.qwennote_uuid.trim());
    }

    if (typeof fm.created === "string" && fm.created.trim().length > 0) {
      const parsedMs = Date.parse(fm.created);
      if (!Number.isNaN(parsedMs) && (maxCreatedMs === null || parsedMs > maxCreatedMs)) {
        maxCreatedMs = parsedMs;
      }
    }
  }

  return { uuids, existingLowerNames, maxCreatedMs };
}

export interface SyncEngineOptions {
  app: App;
  store: SettingsAndLedgerStore;
  client: QwenNoteClient;
  writer: MarkdownWriter;
  nowFn?: () => number;
}

export interface SyncRunOptions {
  onProgress?: (progress: SyncProgress) => void;
}

export class SyncEngine {
  private readonly app: App;
  private readonly store: SettingsAndLedgerStore;
  private readonly client: QwenNoteClient;
  private readonly writer: MarkdownWriter;
  private readonly nowFn: () => number;

  private isSyncRunning = false;
  private activeAbortController: AbortController | null = null;
  private readonly recentRuns: SyncRunSummary[] = [];

  constructor(options: SyncEngineOptions) {
    this.app = options.app;
    this.store = options.store;
    this.client = options.client;
    this.writer = options.writer;
    this.nowFn = options.nowFn ?? Date.now;
  }

  isRunning(): boolean {
    return this.isSyncRunning;
  }

  cancel(): void {
    this.activeAbortController?.abort();
  }

  getRecentRuns(): SyncRunSummary[] {
    return [...this.recentRuns];
  }

  private recordRun(summary: SyncRunSummary): void {
    this.recentRuns.unshift(summary);
    if (this.recentRuns.length > MAX_RECENT_RUNS) {
      this.recentRuns.length = MAX_RECENT_RUNS;
    }
  }

  async resetSyncHistory(): Promise<void> {
    if (this.isSyncRunning) {
      throw new SyncAlreadyRunningError();
    }
    const settings = await this.store.loadSettings();
    await this.store.resetLedger();
    this.store.saveHighWaterMarkMs(null);
    await this.store.saveSettings({
      ...settings,
      initialSyncCompleted: false,
    });
  }

  async run(mode: SyncMode, options?: SyncRunOptions): Promise<SyncRunSummary> {
    if (this.isSyncRunning) {
      throw new SyncAlreadyRunningError();
    }

    this.isSyncRunning = true;
    const controller = new AbortController();
    this.activeAbortController = controller;
    const startedMs = this.nowFn();
    const runId = `run-${startedMs}`;

    let created = 0;
    let skippedNoSummary = 0;
    let ignoredSynced = 0;
    let failed = 0;
    let truncated = false;
    let cancelled = false;
    let errorMessage: string | undefined;

    let ledgerDirty = false;
    let ledgerSet: Set<string> | null = null;

    const flushLedgerIfDirty = async (): Promise<void> => {
      if (ledgerDirty && ledgerSet) {
        await this.store.saveLedger(ledgerSet);
        ledgerDirty = false;
      }
    };

    try {
      const settings = await this.store.loadSettings();
      if (mode === "incremental" && !settings.initialSyncCompleted) {
        throw new InitialSyncRequiredError();
      }

      // Fail-closed: CorruptLedgerError propagates and aborts sync immediately.
      ledgerSet = await this.store.loadLedger();
      const scan = scanTargetDirectory(this.app, settings.targetFolder);
      const knownUuids = new Set<string>([...ledgerSet, ...scan.uuids]);
      const afterCutoffMs = parseLocalDateStartMs(settings.initialSyncAfterDate);

      let effectiveMode: SyncMode = mode;
      let createdAfterMs: number | undefined;
      let maxPages = FULL_MAX_PAGES;

      if (mode === "incremental") {
        let hwm = this.store.loadHighWaterMarkMs();
        if (hwm === null) {
          if (scan.maxCreatedMs !== null) {
            hwm = scan.maxCreatedMs;
          } else if (afterCutoffMs !== null) {
            hwm = afterCutoffMs;
          }
        }

        if (hwm !== null) {
          const lookbackStart = Math.max(0, hwm - ROLLING_LOOKBACK_MS);
          createdAfterMs =
            afterCutoffMs !== null
              ? Math.max(lookbackStart, afterCutoffMs)
              : lookbackStart;
          maxPages = INCREMENTAL_MAX_PAGES;
        } else {
          // Empty target folder and no cutoff on secondary device: run bounded full reconcile.
          effectiveMode = "full_reconcile";
          maxPages = FULL_MAX_PAGES;
        }
      } else if (afterCutoffMs !== null) {
        createdAfterMs = afterCutoffMs;
      }

      const seenTokens = new Set<string>();
      let nextToken: string | undefined;
      let pageNum = 0;
      let maxObservedGmtCreateMs = 0;
      let paginationCompletedCleanly = true;

      while (true) {
        if (controller.signal.aborted) {
          cancelled = true;
          paginationCompletedCleanly = false;
          break;
        }

        pageNum += 1;
        const page = await this.client.listMyMinutes(
          { createdAfterMs, nextToken },
          controller.signal,
        );

        const candidates: MinuteListItem[] = [];
        let hitDateCutoff = false;

        for (const item of page.items) {
          if (item.gmtCreateMs > maxObservedGmtCreateMs) {
            maxObservedGmtCreateMs = item.gmtCreateMs;
          }
          if (
            afterCutoffMs !== null &&
            item.gmtCreateMs > 0 &&
            item.gmtCreateMs < afterCutoffMs
          ) {
            hitDateCutoff = true;
            break;
          }
          if (knownUuids.has(item.uuid)) {
            ignoredSynced += 1;
            continue;
          }
          if (effectiveMode !== "full_reconcile" && !item.summaryReady) {
            skippedNoSummary += 1;
            continue;
          }
          candidates.push(item);
        }

        const shareUrlMap: Map<string, MinuteDetail> =
          candidates.length > 0
            ? await this.client.batchGetShareUrls(
                candidates.map((c) => c.uuid),
                controller.signal,
              )
            : new Map<string, MinuteDetail>();

        // Sequential processing (concurrency = 1) eliminates ledger/filename races.
        for (const item of candidates) {
          if (controller.signal.aborted) {
            cancelled = true;
            paginationCompletedCleanly = false;
            break;
          }

          try {
            const summary = await this.client.getAiSummary(
              item.uuid,
              controller.signal,
            );
            if (!summary.hasSummary) {
              skippedNoSummary += 1;
              continue;
            }
            const keywords = await this.client.getKeywords(
              item.uuid,
              controller.signal,
            );
            const shareUrl = shareUrlMap.get(item.uuid)?.shareUrl ?? null;

            await this.writer.writeNote({
              targetFolder: settings.targetFolder,
              existingLowerNames: scan.existingLowerNames,
              uuid: item.uuid,
              title: item.title,
              gmtCreateMs: item.gmtCreateMs,
              durationMillis: item.durationMillis,
              keywords,
              staticTags: settings.staticTags,
              shareUrl,
              fullSummary: summary.fullSummary,
              nowMs: this.nowFn(),
            });

            // Write-before-ledger invariant: only record UUID after vault.create succeeds.
            ledgerSet.add(item.uuid);
            knownUuids.add(item.uuid);
            ledgerDirty = true;
            created += 1;
          } catch (itemErr) {
            if (itemErr instanceof RequestAbortError || controller.signal.aborted) {
              cancelled = true;
              paginationCompletedCleanly = false;
              break;
            }
            if (itemErr instanceof AuthError) {
              paginationCompletedCleanly = false;
              throw itemErr;
            }
            // Poison-pill isolation: per-item errors do not block watermark advancement.
            failed += 1;
            console.warn(`[QwenNote Sync] Failed to sync note ${item.uuid}`);
          }
        }

        options?.onProgress?.({
          mode: effectiveMode,
          page: pageNum,
          created,
          skippedNoSummary,
          ignoredSynced,
          failed,
        });

        // Flush ledger per page during multi-page backfill/reconcile.
        if (effectiveMode !== "incremental") {
          await flushLedgerIfDirty();
        }

        if (cancelled || hitDateCutoff || !page.hasMore || !page.nextToken) {
          break;
        }

        if (seenTokens.has(page.nextToken)) {
          truncated = true;
          paginationCompletedCleanly = false;
          errorMessage = "Pagination aborted: duplicate nextToken received.";
          break;
        }
        seenTokens.add(page.nextToken);

        if (pageNum >= maxPages) {
          truncated = true;
          paginationCompletedCleanly = false;
          break;
        }

        nextToken = page.nextToken;
      }

      if (paginationCompletedCleanly && !truncated && !cancelled) {
        const currentHwm = this.store.loadHighWaterMarkMs() ?? 0;
        if (maxObservedGmtCreateMs > currentHwm) {
          this.store.saveHighWaterMarkMs(maxObservedGmtCreateMs);
        } else if (currentHwm === 0) {
          this.store.saveHighWaterMarkMs(this.nowFn());
        }

        if (mode === "initial_backfill" && !settings.initialSyncCompleted) {
          await this.store.saveSettings({
            ...settings,
            initialSyncCompleted: true,
          });
        }
      }
    } catch (err) {
      if (err instanceof RequestAbortError || controller.signal.aborted) {
        cancelled = true;
      } else {
        errorMessage = err instanceof Error ? err.message : String(err);
        throw err;
      }
    } finally {
      try {
        await flushLedgerIfDirty();
      } catch (flushErr) {
        console.error("[QwenNote Sync] Failed to flush synced-uuids.json", flushErr);
      }

      this.activeAbortController = null;
      this.isSyncRunning = false;

      const summary: SyncRunSummary = {
        runId,
        mode,
        startedAt: formatLocalDateTime(startedMs),
        durationMs: Math.max(0, this.nowFn() - startedMs),
        created,
        skippedNoSummary,
        ignoredSynced,
        failed,
        truncated,
        cancelled,
        errorMessage,
      };
      this.recordRun(summary);
    }

    const latest = this.recentRuns[0];
    if (!latest) {
      throw new Error("Internal error: missing sync summary.");
    }
    return latest;
  }
}

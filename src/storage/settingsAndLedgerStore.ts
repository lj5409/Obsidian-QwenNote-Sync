import { normalizePath, type App, type Plugin } from "obsidian";
import {
  DEFAULT_SETTINGS,
  type PluginSettings,
  type SyncedLedger,
} from "../types";

export const HIGH_WATER_MARK_STORAGE_KEY =
  "qwennote-sync:high-water-mark-ms";

export class CorruptLedgerError extends Error {
  public readonly backupPath: string;

  constructor(message: string, backupPath: string) {
    super(message);
    this.name = "CorruptLedgerError";
    this.backupPath = backupPath;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function formatBackupTimestamp(now: Date): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return (
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  );
}

export function normalizeTargetFolder(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "/") {
    return "";
  }
  const normalized = normalizePath(trimmed);
  return normalized === "/" ? "" : normalized;
}

export function sanitizeStaticTag(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^#+/, "")
    .replace(/\s+/g, "-")
    .replace(/[^\p{L}\p{N}_/-]/gu, "");
  if (!cleaned || /^\d+$/.test(cleaned)) {
    return "";
  }
  return cleaned;
}

export class SettingsAndLedgerStore {
  private readonly plugin: Plugin;
  private readonly app: App;
  public readonly pluginDir: string;
  public readonly ledgerPath: string;

  constructor(plugin: Plugin) {
    this.plugin = plugin;
    this.app = plugin.app;
    this.pluginDir = normalizePath(
      plugin.manifest.dir ??
        `${this.app.vault.configDir}/plugins/${plugin.manifest.id}`,
    );
    this.ledgerPath = normalizePath(`${this.pluginDir}/synced-uuids.json`);
  }

  async loadSettings(): Promise<PluginSettings> {
    const raw: unknown = await this.plugin.loadData();
    if (!isRecord(raw)) {
      return { ...DEFAULT_SETTINGS, staticTags: [...DEFAULT_SETTINGS.staticTags] };
    }

    const rawTags = Array.isArray(raw.staticTags)
      ? raw.staticTags
          .filter((item): item is string => typeof item === "string")
          .map(sanitizeStaticTag)
          .filter((tag) => tag.length > 0)
      : [...DEFAULT_SETTINGS.staticTags];

    return {
      schemaVersion: 1,
      targetFolder:
        typeof raw.targetFolder === "string"
          ? normalizeTargetFolder(raw.targetFolder)
          : DEFAULT_SETTINGS.targetFolder,
      autoSyncOnStartup:
        typeof raw.autoSyncOnStartup === "boolean"
          ? raw.autoSyncOnStartup
          : DEFAULT_SETTINGS.autoSyncOnStartup,
      initialSyncCompleted:
        typeof raw.initialSyncCompleted === "boolean"
          ? raw.initialSyncCompleted
          : DEFAULT_SETTINGS.initialSyncCompleted,
      staticTags: rawTags,
      initialSyncAfterDate:
        typeof raw.initialSyncAfterDate === "string"
          ? raw.initialSyncAfterDate.trim()
          : DEFAULT_SETTINGS.initialSyncAfterDate,
    };
  }

  async saveSettings(settings: PluginSettings): Promise<void> {
    const cleanSettings: PluginSettings = {
      schemaVersion: 1,
      targetFolder: normalizeTargetFolder(settings.targetFolder),
      autoSyncOnStartup: settings.autoSyncOnStartup,
      initialSyncCompleted: settings.initialSyncCompleted,
      staticTags: settings.staticTags
        .map(sanitizeStaticTag)
        .filter((tag) => tag.length > 0),
      initialSyncAfterDate: settings.initialSyncAfterDate.trim(),
    };
    await this.plugin.saveData(cleanSettings);
  }

  async loadLedger(now: Date = new Date()): Promise<Set<string>> {
    // Vault API excludes hidden files under vault.configDir, so plugin-private
    // ledger files inside pluginDir must be accessed via vault.adapter.
    const adapter = this.app.vault.adapter;
    const exists = await adapter.exists(this.ledgerPath);
    if (!exists) {
      return new Set<string>();
    }

    const raw = await adapter.read(this.ledgerPath);
    try {
      const parsed: unknown = JSON.parse(raw);
      if (
        !isRecord(parsed) ||
        parsed.schemaVersion !== 1 ||
        !Array.isArray(parsed.uuids) ||
        !parsed.uuids.every((item) => typeof item === "string")
      ) {
        throw new Error("Invalid synced-uuids.json schema.");
      }
      return new Set<string>(parsed.uuids);
    } catch (err) {
      const backupPath = normalizePath(
        `${this.pluginDir}/synced-uuids.corrupt-${formatBackupTimestamp(now)}.json`,
      );
      await adapter.write(backupPath, raw);
      const detail = err instanceof Error ? err.message : String(err);
      throw new CorruptLedgerError(
        `synced-uuids.json is corrupted (${detail}). Backed up to ${backupPath}. Sync aborted to avoid resurrecting deleted notes.`,
        backupPath,
      );
    }
  }

  async saveLedger(uuids: Iterable<string>): Promise<void> {
    const sorted = Array.from(new Set(uuids)).sort();
    const payload: SyncedLedger = {
      schemaVersion: 1,
      uuids: sorted,
    };
    await this.app.vault.adapter.write(
      this.ledgerPath,
      `${JSON.stringify(payload, null, 2)}\n`,
    );
  }

  async resetLedger(): Promise<void> {
    await this.saveLedger([]);
  }

  loadHighWaterMarkMs(): number | null {
    const val: unknown = this.app.loadLocalStorage(HIGH_WATER_MARK_STORAGE_KEY);
    if (typeof val === "number" && Number.isFinite(val) && val > 0) {
      return val;
    }
    return null;
  }

  saveHighWaterMarkMs(value: number | null): void {
    this.app.saveLocalStorage(HIGH_WATER_MARK_STORAGE_KEY, value);
  }
}

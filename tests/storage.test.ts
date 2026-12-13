import { describe, expect, it, vi } from "vitest";
import type { App, Plugin, PluginManifest } from "obsidian";
import { MockApp, Plugin as MockPlugin } from "./__mocks__/obsidian";
import {
  SecretCredentialStore,
  SecretStorageUnavailableError,
} from "../src/storage/secretCredentialStore";
import {
  CorruptLedgerError,
  SettingsAndLedgerStore,
  sanitizeStaticTag,
} from "../src/storage/settingsAndLedgerStore";
import { DEFAULT_SETTINGS } from "../src/types";

function createTestPlugin(options?: {
  appId?: string;
  manifestDir?: string;
  configDir?: string;
}): { app: MockApp; plugin: MockPlugin; store: SettingsAndLedgerStore } {
  const app = new MockApp({ appId: options?.appId ?? "vault-alpha" });
  if (options?.configDir) {
    app.vault.configDir = options.configDir;
  }
  const manifest: PluginManifest = {
    id: "obsidian-qwennote-sync",
    name: "QwenNote Sync",
    version: "0.1.0",
    minAppVersion: "1.11.4",
    description: "test",
    author: "lj5409",
    isDesktopOnly: true,
    dir: options?.manifestDir,
  };
  const plugin = new MockPlugin(app, manifest);
  const store = new SettingsAndLedgerStore(plugin as unknown as Plugin);
  return { app, plugin, store };
}

describe("SecretCredentialStore", () => {
  it("namespaces secret IDs per vault using lowercase alphanumeric and hyphens", () => {
    const appA = new MockApp({ appId: "Vault_Alpha_1" });
    const appB = new MockApp({ appId: "Vault_Beta_2" });
    const storeA = new SecretCredentialStore(appA as unknown as App);
    const storeB = new SecretCredentialStore(appB as unknown as App);

    expect(storeA.clientSecretId).toMatch(/^[a-z0-9-]+$/);
    expect(storeA.tokenSecretId).toMatch(/^[a-z0-9-]+$/);
    expect(storeA.tokenSecretId).not.toBe(storeB.tokenSecretId);
  });

  it("saves, loads, and clears client and token records via empty-string guard", () => {
    const app = new MockApp({ appId: "vault-1" });
    const store = new SecretCredentialStore(app as unknown as App);

    expect(store.loadClient()).toBeNull();
    expect(store.loadTokens()).toBeNull();

    store.saveClient({
      clientId: "cid-1",
      redirectUri: "http://127.0.0.1:4567/callback",
      registeredAtMs: 1700000000000,
    });
    store.saveTokens({
      accessToken: "at-1",
      refreshToken: "rt-1",
      expiresAtMs: 1700003600000,
      scope: "qwennote:read",
    });

    expect(store.loadClient()?.clientId).toBe("cid-1");
    expect(store.loadTokens()?.accessToken).toBe("at-1");

    store.clearTokens();
    expect(store.loadTokens()).toBeNull();
    expect(store.loadClient()?.clientId).toBe("cid-1");

    store.clearAll();
    expect(store.loadClient()).toBeNull();

    // Runtime deleteSecret path (Obsidian 1.15.1+)
    const deleteSpy = vi.fn();
    (app.secretStorage as unknown as { deleteSecret?: (id: string) => void }).deleteSecret =
      deleteSpy;
    store.clearTokens();
    expect(deleteSpy).toHaveBeenCalledWith(store.tokenSecretId);
  });

  it("returns null on malformed stored JSON without crashing", () => {
    const app = new MockApp({ appId: "vault-malformed" });
    const store = new SecretCredentialStore(app as unknown as App);

    app.secretStorage.setSecret(store.clientSecretId, "{not-json");
    app.secretStorage.setSecret(store.tokenSecretId, JSON.stringify({ wrong: 1 }));

    expect(store.loadClient()).toBeNull();
    expect(store.loadTokens()).toBeNull();
  });

  it("fails closed when app.secretStorage is missing or throws", () => {
    const appWithoutStorage = { vault: { getName: () => "v" } } as unknown as App;
    const missingStore = new SecretCredentialStore(appWithoutStorage);
    expect(() => missingStore.loadTokens()).toThrow(SecretStorageUnavailableError);

    const app = new MockApp({ appId: "vault-err" });
    app.secretStorage.throwOnAccess = new Error("DPAPI locked");
    const errStore = new SecretCredentialStore(app as unknown as App);
    expect(() => errStore.loadTokens()).toThrow(SecretStorageUnavailableError);
    expect(() => errStore.clearTokens()).toThrow(SecretStorageUnavailableError);
  });
});

describe("SettingsAndLedgerStore", () => {
  it("resolves pluginDir from manifest.dir or custom configDir fallback", () => {
    const withDir = createTestPlugin({ manifestDir: ".obsidian/plugins/custom-dir" });
    expect(withDir.store.pluginDir).toBe(".obsidian/plugins/custom-dir");

    const withConfigDir = createTestPlugin({ configDir: ".my-obsidian" });
    expect(withConfigDir.store.pluginDir).toBe(
      ".my-obsidian/plugins/obsidian-qwennote-sync",
    );
  });

  it("merges default settings and sanitizes static tags", async () => {
    const { store } = createTestPlugin();
    expect(await store.loadSettings()).toEqual(DEFAULT_SETTINGS);

    await store.saveSettings({
      ...DEFAULT_SETTINGS,
      targetFolder: "  Meetings/Qwen  ",
      staticTags: ["#qwennote", "ai summary", "12345", "project/v1!@#"],
      initialSyncCompleted: true,
    });

    const loaded = await store.loadSettings();
    expect(loaded.targetFolder).toBe("Meetings/Qwen");
    expect(loaded.staticTags).toEqual(["qwennote", "ai-summary", "project/v1"]);
    expect(loaded.initialSyncCompleted).toBe(true);
    expect(sanitizeStaticTag("   ")).toBe("");
  });

  it("performs zero disk writes on empty load and saves sorted deduplicated flat UUIDs", async () => {
    const { app, store } = createTestPlugin();
    const writeSpy = vi.spyOn(app.vault.adapter, "write");

    const empty = await store.loadLedger();
    expect(empty.size).toBe(0);
    expect(writeSpy).not.toHaveBeenCalled();

    await store.saveLedger(["uuid-b", "uuid-a", "uuid-b"]);
    const raw = app.vault.adapter.__getRawFile(store.ledgerPath);
    expect(raw).toBeDefined();
    expect(JSON.parse(raw ?? "")).toEqual({
      schemaVersion: 1,
      uuids: ["uuid-a", "uuid-b"],
    });

    const reloaded = await store.loadLedger();
    expect(Array.from(reloaded)).toEqual(["uuid-a", "uuid-b"]);

    await store.resetLedger();
    expect((await store.loadLedger()).size).toBe(0);
  });

  it("backs up corrupt synced-uuids.json and throws CorruptLedgerError (fail-closed)", async () => {
    const { app, store } = createTestPlugin();
    app.vault.adapter.__setRawFile(store.ledgerPath, "{broken-json");

    const fixedDate = new Date(2026, 11, 13, 10, 20, 30);
    await expect(store.loadLedger(fixedDate)).rejects.toThrow(CorruptLedgerError);

    const backupPath =
      ".obsidian/plugins/obsidian-qwennote-sync/synced-uuids.corrupt-20261213-102030.json";
    expect(app.vault.adapter.__getRawFile(backupPath)).toBe("{broken-json");
  });

  it("backs up schema-invalid synced-uuids.json and throws CorruptLedgerError", async () => {
    const { app, store } = createTestPlugin();
    app.vault.adapter.__setRawFile(
      store.ledgerPath,
      JSON.stringify({ schemaVersion: 2, uuids: [123] }),
    );

    await expect(store.loadLedger(new Date(2026, 0, 2, 3, 4, 5))).rejects.toThrow(
      CorruptLedgerError,
    );
  });

  it("persists and clears highWaterMarkMs scalar in localStorage", () => {
    const { store } = createTestPlugin();
    expect(store.loadHighWaterMarkMs()).toBeNull();

    store.saveHighWaterMarkMs(1797077570000);
    expect(store.loadHighWaterMarkMs()).toBe(1797077570000);

    store.saveHighWaterMarkMs(null);
    expect(store.loadHighWaterMarkMs()).toBeNull();
  });
});

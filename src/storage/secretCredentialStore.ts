import type { App } from "obsidian";
import type { OAuthClientRecord, OAuthTokenBundle } from "../types";
import { sha256Hex } from "../util/crypto";

export class SecretStorageUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SecretStorageUnavailableError";
  }
}

interface SecretStorageLike {
  getSecret(id: string): string | null;
  setSecret(id: string, secret: string): void;
  deleteSecret?: (id: string) => void;
}

export function getVaultKeyHash(vaultIdentity: string): string {
  // Must stay byte-identical to the former node:crypto implementation so
  // secret IDs (and therefore existing desktop credentials) remain stable.
  return sha256Hex(vaultIdentity || "default-vault").slice(0, 12);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export class SecretCredentialStore {
  private readonly app: App;
  public readonly clientSecretId: string;
  public readonly tokenSecretId: string;

  constructor(app: App, vaultIdentity?: string) {
    this.app = app;
    const identity =
      vaultIdentity ??
      (app as unknown as { appId?: string }).appId ??
      app.vault.getName?.() ??
      "default-vault";
    const hash = getVaultKeyHash(identity);
    this.clientSecretId = `qwennote-${hash}-client`;
    this.tokenSecretId = `qwennote-${hash}-tokens`;
  }

  private requireSecretStorage(): SecretStorageLike {
    const storage = (
      this.app as unknown as { secretStorage?: Partial<SecretStorageLike> }
    ).secretStorage;
    if (
      !storage ||
      typeof storage.getSecret !== "function" ||
      typeof storage.setSecret !== "function"
    ) {
      throw new SecretStorageUnavailableError(
        "Obsidian app.secretStorage is unavailable. Update Obsidian (desktop or mobile) to 1.11.4 or later.",
      );
    }
    return storage as SecretStorageLike;
  }

  private readRaw(id: string): string | null {
    const storage = this.requireSecretStorage();
    try {
      const raw = storage.getSecret(id);
      if (raw === null || raw.trim() === "") {
        return null;
      }
      return raw;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new SecretStorageUnavailableError(
        `Failed to read secret from app.secretStorage: ${msg}`,
      );
    }
  }

  private writeRaw(id: string, value: string): void {
    const storage = this.requireSecretStorage();
    try {
      storage.setSecret(id, value);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new SecretStorageUnavailableError(
        `Failed to write secret to app.secretStorage: ${msg}`,
      );
    }
  }

  loadClient(): OAuthClientRecord | null {
    const raw = this.readRaw(this.clientSecretId);
    if (!raw) return null;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (
        !isRecord(parsed) ||
        typeof parsed.clientId !== "string" ||
        typeof parsed.redirectUri !== "string" ||
        typeof parsed.registeredAtMs !== "number"
      ) {
        return null;
      }
      return {
        clientId: parsed.clientId,
        redirectUri: parsed.redirectUri,
        registeredAtMs: parsed.registeredAtMs,
      };
    } catch {
      return null;
    }
  }

  saveClient(client: OAuthClientRecord): void {
    this.writeRaw(this.clientSecretId, JSON.stringify(client));
  }

  loadTokens(): OAuthTokenBundle | null {
    const raw = this.readRaw(this.tokenSecretId);
    if (!raw) return null;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (
        !isRecord(parsed) ||
        typeof parsed.accessToken !== "string" ||
        typeof parsed.refreshToken !== "string" ||
        typeof parsed.expiresAtMs !== "number" ||
        typeof parsed.scope !== "string"
      ) {
        return null;
      }
      return {
        accessToken: parsed.accessToken,
        refreshToken: parsed.refreshToken,
        expiresAtMs: parsed.expiresAtMs,
        scope: parsed.scope,
      };
    } catch {
      return null;
    }
  }

  saveTokens(tokens: OAuthTokenBundle): void {
    this.writeRaw(this.tokenSecretId, JSON.stringify(tokens));
  }

  private clearRaw(id: string): void {
    const storage = this.requireSecretStorage();
    try {
      if (typeof storage.deleteSecret === "function") {
        storage.deleteSecret(id);
      } else {
        storage.setSecret(id, "");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new SecretStorageUnavailableError(
        `Failed to clear secret in app.secretStorage: ${msg}`,
      );
    }
  }

  clearTokens(): void {
    this.clearRaw(this.tokenSecretId);
  }

  clearAll(): void {
    this.clearRaw(this.tokenSecretId);
    this.clearRaw(this.clientSecretId);
  }
}

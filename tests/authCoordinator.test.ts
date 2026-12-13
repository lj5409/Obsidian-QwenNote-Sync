import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { App } from "obsidian";
import { MockApp } from "./__mocks__/obsidian";
import {
  AuthCoordinator,
  AuthError,
  QWENNOTE_AUTH_SERVER_METADATA_URL,
  QWENNOTE_ISSUER,
  QWENNOTE_PROTECTED_RESOURCE_URL,
  generatePkcePair,
} from "../src/auth/authCoordinator";
import { SecretCredentialStore } from "../src/storage/secretCredentialStore";
import type { HttpRequest, HttpResponse } from "../src/types";

function makeDiscoveryMock(overrides?: {
  tokenStatus?: number;
  tokenBody?: string;
  refreshBody?: string;
  refreshStatus?: number;
  registerStatus?: number;
  asIssuer?: string;
  authEndpoint?: string;
}): {
  requestFn: (req: HttpRequest) => Promise<HttpResponse>;
  refreshCalls: () => number;
} {
  let refreshCount = 0;
  const requestFn = (req: HttpRequest): Promise<HttpResponse> => {
    if (req.url === QWENNOTE_PROTECTED_RESOURCE_URL) {
      return Promise.resolve({
        status: 200,
        headers: { "content-type": "application/json" },
        text: JSON.stringify({
          resource: `${QWENNOTE_ISSUER}/mcp`,
          authorization_servers: [QWENNOTE_ISSUER],
        }),
      });
    }
    if (req.url === QWENNOTE_AUTH_SERVER_METADATA_URL) {
      return Promise.resolve({
        status: 200,
        headers: { "content-type": "application/json" },
        text: JSON.stringify({
          issuer: overrides?.asIssuer ?? QWENNOTE_ISSUER,
          authorization_endpoint:
            overrides?.authEndpoint ?? `${QWENNOTE_ISSUER}/authorize`,
          token_endpoint: `${QWENNOTE_ISSUER}/token`,
          registration_endpoint: `${QWENNOTE_ISSUER}/register`,
        }),
      });
    }
    if (req.url === `${QWENNOTE_ISSUER}/register`) {
      return Promise.resolve({
        status: overrides?.registerStatus ?? 201,
        headers: { "content-type": "application/json" },
        text: JSON.stringify({ client_id: "dyn-client-123" }),
      });
    }
    if (req.url === `${QWENNOTE_ISSUER}/token`) {
      const form = new URLSearchParams(req.body ?? "");
      if (form.get("grant_type") === "refresh_token") {
        refreshCount += 1;
        return new Promise((resolve) => {
          setTimeout(() => {
            resolve({
              status: overrides?.refreshStatus ?? 200,
              headers: { "content-type": "application/json" },
              text:
                overrides?.refreshBody ??
                JSON.stringify({
                  access_token: `new-at-${refreshCount}`,
                  expires_in: 3600,
                  scope: "qwennote:read",
                }),
            });
          }, 15);
        });
      }
      return Promise.resolve({
        status: overrides?.tokenStatus ?? 200,
        headers: { "content-type": "application/json" },
        text:
          overrides?.tokenBody ??
          JSON.stringify({
            access_token: "initial-at",
            refresh_token: "initial-rt",
            expires_in: 3600,
            scope: "qwennote:read",
          }),
      });
    }
    return Promise.resolve({ status: 404, headers: {}, text: "Not found" });
  };

  return { requestFn, refreshCalls: () => refreshCount };
}

describe("AuthCoordinator", () => {
  it("generates valid RFC 7636 PKCE S256 verifier and challenge", () => {
    const { verifier, challenge } = generatePkcePair();
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    const expected = createHash("sha256")
      .update(verifier)
      .digest("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");
    expect(challenge).toBe(expected);
  });

  it("rejects non-HTTPS or mismatched issuer endpoints during discovery", async () => {
    const app = new MockApp();
    const secretStore = new SecretCredentialStore(app as unknown as App);

    const badIssuer = makeDiscoveryMock({ asIssuer: "https://evil.example.com" });
    const coord1 = new AuthCoordinator({
      secretStore,
      requestFn: badIssuer.requestFn,
    });
    await expect(coord1.discoverEndpoints()).rejects.toThrow(AuthError);

    const badScheme = makeDiscoveryMock({
      authEndpoint: "http://minutes.qwennote.cn/authorize",
    });
    const coord2 = new AuthCoordinator({
      secretStore,
      requestFn: badScheme.requestFn,
    });
    await expect(coord2.discoverEndpoints()).rejects.toThrow(AuthError);
  });

  it("completes full loopback OAuth 2.1 login, verifies state, returns static HTML with Connection: close, and persists tokens", async () => {
    const app = new MockApp();
    const secretStore = new SecretCredentialStore(app as unknown as App);
    const mock = makeDiscoveryMock();
    let callbackResponseText = "";
    let callbackConnectionHeader = "";

    const coord = new AuthCoordinator({
      secretStore,
      requestFn: mock.requestFn,
      nowFn: () => 1_700_000_000_000,
      openExternalUrl: async (authUrlStr) => {
        const authUrl = new URL(authUrlStr);
        expect(authUrl.searchParams.get("scope")).toBe("qwennote:read");
        expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256");
        const redirectUri = authUrl.searchParams.get("redirect_uri") ?? "";
        const state = authUrl.searchParams.get("state") ?? "";
        expect(redirectUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);

        // Non-callback path returns 404 without killing login
        const notFoundRes = await fetch(redirectUri.replace("/callback", "/other"));
        expect(notFoundRes.status).toBe(404);

        const cbRes = await fetch(
          `${redirectUri}?code=test-auth-code&state=${encodeURIComponent(state)}`,
        );
        expect(cbRes.status).toBe(200);
        callbackResponseText = await cbRes.text();
        callbackConnectionHeader = cbRes.headers.get("connection") ?? "";
      },
    });

    await coord.startLogin();
    expect(coord.getState()).toBe("authenticated");
    expect(callbackResponseText).toContain("Authorization complete");
    expect(callbackConnectionHeader.toLowerCase()).toBe("close");
    expect(secretStore.loadTokens()?.accessToken).toBe("initial-at");
    expect(secretStore.loadClient()?.clientId).toBe("dyn-client-123");

    coord.disconnect();
    expect(coord.getState()).toBe("unauthenticated");
    expect(secretStore.loadTokens()).toBeNull();
    expect(secretStore.loadClient()).toBeNull();
  });

  it("rejects mismatched state on loopback callback without reflecting query params", async () => {
    const app = new MockApp();
    const secretStore = new SecretCredentialStore(app as unknown as App);
    const mock = makeDiscoveryMock();
    let html = "";

    const coord = new AuthCoordinator({
      secretStore,
      requestFn: mock.requestFn,
      openExternalUrl: async (authUrlStr) => {
        const authUrl = new URL(authUrlStr);
        const redirectUri = authUrl.searchParams.get("redirect_uri") ?? "";
        const res = await fetch(
          `${redirectUri}?code=c1&state=wrong-state&error_description=<script>alert(1)</script>`,
        );
        expect(res.status).toBe(400);
        html = await res.text();
      },
    });

    await expect(coord.startLogin()).rejects.toThrow(/state/i);
    expect(html).not.toContain("<script>");
    expect(coord.getState()).toBe("unauthenticated");
  });

  it("coalesces concurrent refresh calls into a single refresh_token POST and preserves existing refresh_token when omitted", async () => {
    const app = new MockApp();
    const secretStore = new SecretCredentialStore(app as unknown as App);
    const now = 1_700_000_000_000;

    secretStore.saveClient({
      clientId: "dyn-client-123",
      redirectUri: "http://127.0.0.1:12345/callback",
      registeredAtMs: now - 10_000,
    });
    secretStore.saveTokens({
      accessToken: "expiring-at",
      refreshToken: "keep-this-rt",
      expiresAtMs: now + 10_000, // within 60s proactive margin
      scope: "qwennote:read",
    });

    const mock = makeDiscoveryMock();
    const coord = new AuthCoordinator({
      secretStore,
      requestFn: mock.requestFn,
      nowFn: () => now,
    });

    const tokens = await Promise.all([
      coord.getValidAccessToken(),
      coord.getValidAccessToken(true),
      coord.getValidAccessToken(true),
    ]);

    expect(mock.refreshCalls()).toBe(1);
    expect(tokens).toEqual(["new-at-1", "new-at-1", "new-at-1"]);
    expect(secretStore.loadTokens()?.refreshToken).toBe("keep-this-rt");
  });

  it("transitions to reauth_required and clears tokens on invalid_grant", async () => {
    const app = new MockApp();
    const secretStore = new SecretCredentialStore(app as unknown as App);
    const stateEvents: string[] = [];
    const now = 1_700_000_000_000;

    secretStore.saveClient({
      clientId: "dyn-client-123",
      redirectUri: "http://127.0.0.1:12345/callback",
      registeredAtMs: now - 10_000,
    });
    secretStore.saveTokens({
      accessToken: "old-at",
      refreshToken: "revoked-rt",
      expiresAtMs: now - 1000,
      scope: "qwennote:read",
    });

    const mock = makeDiscoveryMock({
      refreshStatus: 400,
      refreshBody: JSON.stringify({ error: "invalid_grant" }),
    });
    const coord = new AuthCoordinator({
      secretStore,
      requestFn: mock.requestFn,
      nowFn: () => now,
      onStateChange: (s) => stateEvents.push(s),
    });

    await expect(coord.getValidAccessToken()).rejects.toThrow(/expired/i);
    expect(coord.getState()).toBe("reauth_required");
    expect(secretStore.loadTokens()).toBeNull();
    expect(stateEvents).toContain("reauth_required");
  });

  it("rejects login when token response omits required qwennote:read scope", async () => {
    const app = new MockApp();
    const secretStore = new SecretCredentialStore(app as unknown as App);
    const mock = makeDiscoveryMock({
      tokenBody: JSON.stringify({
        access_token: "at",
        refresh_token: "rt",
        expires_in: 3600,
        scope: "other:scope",
      }),
    });

    const coord = new AuthCoordinator({
      secretStore,
      requestFn: mock.requestFn,
      openExternalUrl: async (authUrlStr) => {
        const authUrl = new URL(authUrlStr);
        const redirectUri = authUrl.searchParams.get("redirect_uri") ?? "";
        const state = authUrl.searchParams.get("state") ?? "";
        await fetch(`${redirectUri}?code=abc&state=${encodeURIComponent(state)}`);
      },
    });

    await expect(coord.startLogin()).rejects.toThrow(/scope/i);
  });

  it("aborts active loopback login cleanly on dispose()", async () => {
    const app = new MockApp();
    const secretStore = new SecretCredentialStore(app as unknown as App);
    const mock = makeDiscoveryMock();
    const openSpy = vi.fn().mockResolvedValue(undefined);

    const coord = new AuthCoordinator({
      secretStore,
      requestFn: mock.requestFn,
      openExternalUrl: openSpy,
    });

    const loginPromise = coord.startLogin();
    await vi.waitFor(() => expect(openSpy).toHaveBeenCalled());
    coord.dispose();
    await expect(loginPromise).rejects.toThrow(/aborted|cancelled/i);
  });

  it("handles loopback oauth_denied, missing_code, timeout, and discovery/register/token HTTP failures", async () => {
    const app = new MockApp();
    const secretStore = new SecretCredentialStore(app as unknown as App);

    // Discovery HTTP error
    const failPr = new AuthCoordinator({
      secretStore,
      requestFn: () => Promise.resolve({ status: 500, headers: {}, text: "err" }),
    });
    await expect(failPr.discoverEndpoints()).rejects.toThrow(/Protected resource discovery/);

    // Loopback oauth_denied & missing_code
    const mock = makeDiscoveryMock();
    const deniedCoord = new AuthCoordinator({
      secretStore,
      requestFn: mock.requestFn,
      openExternalUrl: async (urlStr) => {
        const u = new URL(urlStr);
        const cb = u.searchParams.get("redirect_uri") ?? "";
        const st = u.searchParams.get("state") ?? "";
        await fetch(`${cb}?error=access_denied&state=${encodeURIComponent(st)}`);
      },
    });
    await expect(deniedCoord.startLogin()).rejects.toThrow(/denied/i);

    const missingCodeCoord = new AuthCoordinator({
      secretStore,
      requestFn: mock.requestFn,
      openExternalUrl: async (urlStr) => {
        const u = new URL(urlStr);
        const cb = u.searchParams.get("redirect_uri") ?? "";
        const st = u.searchParams.get("state") ?? "";
        await fetch(`${cb}?state=${encodeURIComponent(st)}`);
      },
    });
    await expect(missingCodeCoord.startLogin()).rejects.toThrow(/missing authorization code/i);

    // Loopback timeout
    const timeoutCoord = new AuthCoordinator({
      secretStore,
      requestFn: mock.requestFn,
      loopbackTimeoutMs: 25,
      openExternalUrl: () => Promise.resolve(),
    });
    await expect(timeoutCoord.startLogin()).rejects.toThrow(/timed out/i);

    // Register failure
    const regFailMock = makeDiscoveryMock({ registerStatus: 400 });
    const regFailCoord = new AuthCoordinator({
      secretStore,
      requestFn: regFailMock.requestFn,
      openExternalUrl: () => Promise.resolve(),
    });
    await expect(regFailCoord.startLogin()).rejects.toThrow(/registration failed/i);

    // Token exchange HTTP error
    const tokFailMock = makeDiscoveryMock({ tokenStatus: 500 });
    const tokFailCoord = new AuthCoordinator({
      secretStore,
      requestFn: tokFailMock.requestFn,
      openExternalUrl: async (urlStr) => {
        const u = new URL(urlStr);
        const cb = u.searchParams.get("redirect_uri") ?? "";
        const st = u.searchParams.get("state") ?? "";
        await fetch(`${cb}?code=c1&state=${encodeURIComponent(st)}`);
      },
    });
    await expect(tokFailCoord.startLogin()).rejects.toThrow(/token exchange failed/i);
  });

  it("handles unauthenticated getValidAccessToken, missing refreshToken, missing client, and 500 refresh error", async () => {
    const app = new MockApp();
    const secretStore = new SecretCredentialStore(app as unknown as App);
    const now = 1_700_000_000_000;

    const coord = new AuthCoordinator({
      secretStore,
      requestFn: makeDiscoveryMock({ refreshStatus: 503, refreshBody: "down" }).requestFn,
      nowFn: () => now,
    });

    await expect(coord.getValidAccessToken()).rejects.toThrow(/not connected/i);

    // Valid non-expiring token returns directly without refresh
    secretStore.saveTokens({
      accessToken: "fresh-at",
      refreshToken: "rt",
      expiresAtMs: now + 3_600_000,
      scope: "qwennote:read",
    });
    expect(await coord.getValidAccessToken()).toBe("fresh-at");

    // Missing client record triggers reauth_required
    await expect(coord.getValidAccessToken(true)).rejects.toThrow(/Missing OAuth client/);
    expect(coord.getState()).toBe("reauth_required");

    // Missing refreshToken triggers reauth_required
    secretStore.saveTokens({
      accessToken: "at-no-rt",
      refreshToken: "",
      expiresAtMs: now - 1000,
      scope: "qwennote:read",
    });
    await expect(coord.getValidAccessToken()).rejects.toThrow(/No refresh token/);

    // 503 during refresh keeps authenticated state and throws refresh_failed
    secretStore.saveClient({
      clientId: "cid",
      redirectUri: "http://127.0.0.1:1/callback",
      registeredAtMs: now,
    });
    secretStore.saveTokens({
      accessToken: "at-2",
      refreshToken: "rt-2",
      expiresAtMs: now - 1000,
      scope: "qwennote:read",
    });
    await expect(coord.getValidAccessToken()).rejects.toThrow(/HTTP 503/);
    expect(coord.getState()).toBe("authenticated");
  });

  it("handles pre-aborted signal during startLogin and invalid token payload missing access_token", async () => {
    const app = new MockApp();
    const secretStore = new SecretCredentialStore(app as unknown as App);
    const mock = makeDiscoveryMock({
      tokenBody: JSON.stringify({ refresh_token: "rt-only" }),
    });

    const coord = new AuthCoordinator({
      secretStore,
      requestFn: mock.requestFn,
      openExternalUrl: async (urlStr) => {
        const u = new URL(urlStr);
        const cb = u.searchParams.get("redirect_uri") ?? "";
        const st = u.searchParams.get("state") ?? "";
        await fetch(`${cb}?code=c1&state=${encodeURIComponent(st)}`);
      },
    });

    await expect(coord.startLogin()).rejects.toThrow(/missing access_token/i);

    const aborted = new AbortController();
    aborted.abort();
    await expect(coord.startLogin(aborted.signal)).rejects.toThrow(/cancelled/i);
  });
});

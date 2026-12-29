import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { App } from "obsidian";
import {
  MockApp,
  __resetMockPlatform,
  __setMockAndroidPlatform,
} from "./__mocks__/obsidian";
import {
  AuthCoordinator,
  AuthError,
  MANUAL_LOGIN_TTL_MS,
  QWENNOTE_AUTH_SERVER_METADATA_URL,
  QWENNOTE_ISSUER,
  QWENNOTE_PROTECTED_RESOURCE_URL,
  buildManualRedirectUri,
  defaultOpenExternalUrl,
  generatePkcePair,
  loadDesktopHttpModule,
  parseManualCallbackInput,
} from "../src/auth/authCoordinator";
import { RequestAbortError } from "../src/net/requestHelper";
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

describe("mobile manual OAuth (Option A) and platform guards", () => {
  afterEach(() => {
    __resetMockPlatform();
  });

  it("refuses loopback HTTP loading on mobile and uses window.open for external URLs", async () => {
    __setMockAndroidPlatform();
    const win = window as unknown as {
      require?: unknown;
      open?: (url: string) => void;
    };
    const origRequire = win.require;
    const origOpen = win.open;
    const opened: string[] = [];

    try {
      delete win.require;
      expect(() => loadDesktopHttpModule()).toThrow(/desktop app/i);

      win.open = (url: string) => {
        opened.push(url);
      };
      await defaultOpenExternalUrl("https://minutes.qwennote.cn/authorize");
      expect(opened).toEqual(["https://minutes.qwennote.cn/authorize"]);

      delete win.open;
      await expect(
        defaultOpenExternalUrl("https://minutes.qwennote.cn/authorize"),
      ).rejects.toThrow(/Unable to open system browser/i);
    } finally {
      win.require = origRequire;
      win.open = origOpen;
    }
  });

  it("generates ephemeral high-port loopback redirect URIs for manual login", () => {
    for (let i = 0; i < 10; i += 1) {
      const uri = buildManualRedirectUri();
      const parsed = new URL(uri);
      expect(parsed.protocol).toBe("http:");
      expect(parsed.hostname).toBe("127.0.0.1");
      expect(parsed.pathname).toBe("/callback");
      const port = Number(parsed.port);
      expect(port).toBeGreaterThanOrEqual(49152);
      expect(port).toBeLessThanOrEqual(65535);
    }
  });

  it("parses valid manual callback inputs and rejects invalid ones without echoing user input", () => {
    const expectedRedirect = "http://127.0.0.1:54321/callback";
    const expectedState = "state-token-xyz";

    expect(
      parseManualCallbackInput(
        `http://127.0.0.1:54321/callback?code=code-1&state=${expectedState}`,
        expectedState,
        expectedRedirect,
      ),
    ).toBe("code-1");

    // Scheme stripped by mobile browser address bar
    expect(
      parseManualCallbackInput(
        `127.0.0.1:54321/callback?code=code-2&state=${expectedState}`,
        expectedState,
        expectedRedirect,
      ),
    ).toBe("code-2");

    // localhost alias + wrapped whitespace
    expect(
      parseManualCallbackInput(
        `http://localhost:54321/callback?\ncode=code-3 &\nstate=${expectedState}`,
        expectedState,
        expectedRedirect,
      ),
    ).toBe("code-3");

    // Query string only (with or without ?)
    expect(
      parseManualCallbackInput(
        `?code=code-4&state=${expectedState}`,
        expectedState,
        expectedRedirect,
      ),
    ).toBe("code-4");
    expect(
      parseManualCallbackInput(
        `code=code-5&state=${expectedState}`,
        expectedState,
        expectedRedirect,
      ),
    ).toBe("code-5");

    // Embedded inside Android Chrome connection-refused error text
    expect(
      parseManualCallbackInput(
        `The webpage at http://127.0.0.1:54321/callback?code=code-6&state=${expectedState} could not be loaded because: net::ERR_CONNECTION_REFUSED`,
        expectedState,
        expectedRedirect,
      ),
    ).toBe("code-6");

    // Error cases (never echo sensitive pasted value)
    expect(() =>
      parseManualCallbackInput("   ", expectedState, expectedRedirect),
    ).toThrow(/Paste the full address/i);

    const secretJunk = "https://evil.example.com/callback?code=SUPERSECRET&state=abc";
    try {
      parseManualCallbackInput(secretJunk, expectedState, expectedRedirect);
      expect.unreachable("should throw");
    } catch (err) {
      expect(err).toBeInstanceOf(AuthError);
      expect((err as Error).message).not.toContain("SUPERSECRET");
    }

    expect(() =>
      parseManualCallbackInput("not-a-url-at-all", expectedState, expectedRedirect),
    ).toThrow(/does not look like/i);

    expect(() =>
      parseManualCallbackInput(
        `http://127.0.0.1:54321/wrong?code=c&state=${expectedState}`,
        expectedState,
        expectedRedirect,
      ),
    ).toThrow(/not the QwenNote sign-in callback/i);

    expect(() =>
      parseManualCallbackInput(
        "http://127.0.0.1:54321/callback?code=c&state=wrong-state",
        expectedState,
        expectedRedirect,
      ),
    ).toThrow(/state validation failed/i);

    expect(() =>
      parseManualCallbackInput(
        `http://127.0.0.1:54321/callback?error=access_denied&state=${expectedState}`,
        expectedState,
        expectedRedirect,
      ),
    ).toThrow(/denied: access_denied/i);

    expect(() =>
      parseManualCallbackInput(
        `http://127.0.0.1:54321/callback?state=${expectedState}`,
        expectedState,
        expectedRedirect,
      ),
    ).toThrow(/missing authorization code/i);
  });

  it("completes manual mobile login with PKCE S256, allows retry on paste typo, and persists tokens", async () => {
    __setMockAndroidPlatform();
    const app = new MockApp();
    const secretStore = new SecretCredentialStore(app as unknown as App);
    let capturedTokenForm: URLSearchParams | null = null;
    const baseMock = makeDiscoveryMock();

    const coord = new AuthCoordinator({
      secretStore,
      nowFn: () => 1_700_000_000_000,
      requestFn: async (req) => {
        if (req.url === `${QWENNOTE_ISSUER}/token`) {
          capturedTokenForm = new URLSearchParams(req.body ?? "");
        }
        return baseMock.requestFn(req);
      },
    });

    const session = await coord.beginManualLogin();
    expect(coord.getState()).toBe("authenticating");
    expect(session.isFinished()).toBe(false);

    const authUrl = new URL(session.authorizationUrl);
    expect(authUrl.searchParams.get("client_id")).toBe("dyn-client-123");
    expect(authUrl.searchParams.get("redirect_uri")).toBe(session.redirectUri);
    expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authUrl.searchParams.get("scope")).toBe("qwennote:read");
    const state = authUrl.searchParams.get("state") ?? "";
    const challenge = authUrl.searchParams.get("code_challenge") ?? "";

    // Recoverable validation error keeps the session open for retry
    await expect(session.complete("wrong input")).rejects.toThrow(/does not look like/i);
    expect(session.isFinished()).toBe(false);
    expect(coord.getState()).toBe("authenticating");

    // Valid pasted callback URL completes token exchange
    await session.complete(`${session.redirectUri}?code=mobile-code-99&state=${state}`);
    expect(session.isFinished()).toBe(true);
    expect(coord.getState()).toBe("authenticated");
    expect(secretStore.loadTokens()?.accessToken).toBe("initial-at");

    // Verify PKCE code_verifier hashes to the advertised code_challenge
    const verifier = capturedTokenForm!.get("code_verifier") ?? "";
    const expectedChallenge = createHash("sha256")
      .update(verifier)
      .digest("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");
    expect(expectedChallenge).toBe(challenge);
    expect(capturedTokenForm!.get("code")).toBe("mobile-code-99");
    expect(capturedTokenForm!.get("redirect_uri")).toBe(session.redirectUri);

    // Calling complete() after finish throws login_session_closed
    await expect(
      session.complete(`${session.redirectUri}?code=mobile-code-99&state=${state}`),
    ).rejects.toThrow(/attempt has ended/i);
  });

  it("enforces manual login TTL, single-use exchange failures, concurrent submit guard, and cancel/dispose", async () => {
    __setMockAndroidPlatform();
    const app = new MockApp();
    const secretStore = new SecretCredentialStore(app as unknown as App);
    let now = 1_700_000_000_000;

    // 1. TTL expiry
    const coord = new AuthCoordinator({
      secretStore,
      requestFn: makeDiscoveryMock().requestFn,
      nowFn: () => now,
    });
    const expiredSession = await coord.beginManualLogin();
    const expiredState = new URL(expiredSession.authorizationUrl).searchParams.get("state") ?? "";
    now += MANUAL_LOGIN_TTL_MS + 1;
    await expect(
      expiredSession.complete(`${expiredSession.redirectUri}?code=c&state=${expiredState}`),
    ).rejects.toThrow(/expired after 10 minutes/i);
    expect(expiredSession.isFinished()).toBe(true);
    expect(coord.getState()).toBe("unauthenticated");

    // 2. Single-use fatal token exchange failure ends attempt and restores state
    const failCoord = new AuthCoordinator({
      secretStore,
      requestFn: makeDiscoveryMock({ tokenStatus: 400 }).requestFn,
      nowFn: () => now,
    });
    const failSession = await failCoord.beginManualLogin();
    const failState = new URL(failSession.authorizationUrl).searchParams.get("state") ?? "";
    await expect(
      failSession.complete(`${failSession.redirectUri}?code=bad&state=${failState}`),
    ).rejects.toThrow(/token exchange failed/i);
    expect(failSession.isFinished()).toBe(true);
    expect(failCoord.getState()).toBe("unauthenticated");

    // 3. Concurrent complete() rejected with login_in_progress, and cancel() aborts in-flight exchange
    let abortObserved = false;
    let releaseTokenReq!: () => void;
    const baseMock = makeDiscoveryMock();
    const slowCoord = new AuthCoordinator({
      secretStore,
      nowFn: () => now,
      requestFn: (req, signal) => {
        if (req.url === `${QWENNOTE_ISSUER}/token`) {
          return new Promise<HttpResponse>((resolve, reject) => {
            signal?.addEventListener("abort", () => {
              abortObserved = true;
              reject(new RequestAbortError());
            });
            releaseTokenReq = () => {
              resolve({
                status: 200,
                headers: { "content-type": "application/json" },
                text: JSON.stringify({
                  access_token: "late-at",
                  refresh_token: "late-rt",
                  expires_in: 3600,
                  scope: "qwennote:read",
                }),
              });
            };
          });
        }
        return baseMock.requestFn(req);
      },
    });
    const slowSession = await slowCoord.beginManualLogin();
    const slowState = new URL(slowSession.authorizationUrl).searchParams.get("state") ?? "";
    const firstComplete = slowSession.complete(
      `${slowSession.redirectUri}?code=c1&state=${slowState}`,
    );
    await expect(
      slowSession.complete(`${slowSession.redirectUri}?code=c1&state=${slowState}`),
    ).rejects.toThrow(/already being completed/i);

    slowSession.cancel();
    await expect(firstComplete).rejects.toThrow(RequestAbortError);
    expect(abortObserved).toBe(true);
    expect(slowSession.isFinished()).toBe(true);
    expect(slowCoord.getState()).toBe("unauthenticated");
    expect(secretStore.loadTokens()).toBeNull();
    releaseTokenReq?.();

    // 4. Starting a new manual session cancels the prior one; pre-aborted signal fails fast;
    //    registration failure restores state
    const s1 = await coord.beginManualLogin();
    const s2 = await coord.beginManualLogin();
    expect(s1.isFinished()).toBe(true);
    expect(s2.isFinished()).toBe(false);
    coord.dispose();
    expect(s2.isFinished()).toBe(true);

    const aborted = new AbortController();
    aborted.abort();
    await expect(coord.beginManualLogin(aborted.signal)).rejects.toThrow(/cancelled/i);

    const regFailCoord = new AuthCoordinator({
      secretStore,
      requestFn: makeDiscoveryMock({ registerStatus: 500 }).requestFn,
    });
    await expect(regFailCoord.beginManualLogin()).rejects.toThrow(/registration failed/i);
    expect(regFailCoord.getState()).toBe("unauthenticated");
  });
});

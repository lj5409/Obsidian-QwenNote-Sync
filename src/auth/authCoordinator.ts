// Type-only Node imports are erased at build time; the runtime `http` module is
// loaded lazily on desktop only (see loadDesktopHttpModule) so the bundle never
// executes a Node/Electron require on Obsidian mobile.
import type { createServer as CreateServerFn, IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Platform } from "obsidian";
import { sendRequestWithAbort } from "../net/requestHelper";
import { base64UrlEncode, randomBytes, sha256, utf8Encode } from "../util/crypto";
import type { SecretCredentialStore } from "../storage/secretCredentialStore";
import type {
  AuthState,
  OAuthEndpoints,
  OAuthTokenBundle,
  RequestFn,
} from "../types";

export const QWENNOTE_ISSUER = "https://minutes.qwennote.cn";
export const QWENNOTE_PROTECTED_RESOURCE_URL =
  "https://minutes.qwennote.cn/.well-known/oauth-protected-resource/mcp";
export const QWENNOTE_AUTH_SERVER_METADATA_URL =
  "https://minutes.qwennote.cn/.well-known/oauth-authorization-server";
export const QWENNOTE_READ_SCOPE = "qwennote:read";

const REFRESH_PROACTIVE_MARGIN_MS = 60_000;
const LOOPBACK_TIMEOUT_MS = 180_000;

const SUCCESS_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>QwenNote authorization complete</title>
<style>body{font-family:sans-serif;max-width:480px;margin:48px auto;text-align:center;}</style>
</head>
<body>
<h2>Authorization complete</h2>
<p>Read-only access to QwenNote Minutes has been granted. You may close this tab and return to Obsidian.</p>
</body>
</html>`;

const ERROR_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>QwenNote authorization incomplete</title>
<style>body{font-family:sans-serif;max-width:480px;margin:48px auto;text-align:center;}</style>
</head>
<body>
<h2>Authorization incomplete</h2>
<p>Authorization was cancelled or could not be verified. Close this tab and try again from Obsidian settings.</p>
</body>
</html>`;

export class AuthError extends Error {
  public readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "AuthError";
    this.code = code;
  }
}

export function generatePkcePair(): { verifier: string; challenge: string } {
  const verifier = base64UrlEncode(randomBytes(32));
  const challenge = base64UrlEncode(sha256(utf8Encode(verifier)));
  return { verifier, challenge };
}

export function generateOAuthState(): string {
  return base64UrlEncode(randomBytes(24));
}

export interface NodeHttpModule {
  createServer: typeof CreateServerFn;
}

export type HttpModuleLoader = () => NodeHttpModule;

/**
 * Lazily resolves Node's `http` module through Electron's renderer `require`.
 * Only callable on the desktop app; on mobile this throws a typed AuthError
 * instead of crashing at module-load time.
 */
export function loadDesktopHttpModule(): NodeHttpModule {
  const nodeRequire = (window as unknown as { require?: (id: string) => unknown })
    .require;
  if (!Platform.isDesktopApp || typeof nodeRequire !== "function") {
    throw new AuthError(
      "loopback_unavailable",
      "Automatic browser sign-in requires the Obsidian desktop app.",
    );
  }
  const mod = nodeRequire("http") as Partial<NodeHttpModule> | null;
  if (!mod || typeof mod.createServer !== "function") {
    throw new AuthError("loopback_unavailable", "Node http module is unavailable.");
  }
  return mod as NodeHttpModule;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function assertPinnedHttpsUrl(raw: unknown, fieldName: string): string {
  if (typeof raw !== "string" || raw.trim() === "") {
    throw new AuthError("invalid_metadata", `Missing OAuth endpoint: ${fieldName}`);
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new AuthError("invalid_metadata", `Invalid OAuth URL for ${fieldName}`);
  }
  if (parsed.protocol !== "https:" || parsed.origin !== QWENNOTE_ISSUER) {
    throw new AuthError(
      "invalid_metadata",
      `OAuth endpoint ${fieldName} must use HTTPS on ${QWENNOTE_ISSUER}`,
    );
  }
  return parsed.toString();
}

export function defaultOpenExternalUrl(url: string): Promise<void> {
  const win = window as unknown as {
    require?: (mod: string) => unknown;
    open?: (targetUrl: string) => void;
  };
  if (Platform.isDesktopApp && typeof win.require === "function") {
    try {
      const electron = win.require("electron") as {
        shell?: { openExternal?: (targetUrl: string) => Promise<void> };
      };
      if (electron?.shell?.openExternal) {
        return electron.shell.openExternal(url);
      }
    } catch {
      // Fall through to window.open only if electron require is unavailable
    }
  }
  if (typeof win.open === "function") {
    win.open(url);
    return Promise.resolve();
  }
  return Promise.reject(new AuthError("browser_open_failed", "Unable to open system browser."));
}

export class LoopbackCallbackServer {
  private server: Server | null = null;
  private timerId: number | null = null;
  private rejectPending: ((err: Error) => void) | null = null;
  private abortCleanup: (() => void) | null = null;
  private readonly loadHttp: HttpModuleLoader;

  constructor(loadHttp: HttpModuleLoader = loadDesktopHttpModule) {
    this.loadHttp = loadHttp;
  }

  async start(
    expectedState: string,
    timeoutMs = LOOPBACK_TIMEOUT_MS,
    signal?: AbortSignal,
  ): Promise<{ redirectUri: string; waitForCode: Promise<string> }> {
    this.dispose();
    const { createServer } = this.loadHttp();

    let resolveCode!: (code: string) => void;
    let rejectCode!: (err: Error) => void;

    const waitForCode = new Promise<string>((resolve, reject) => {
      resolveCode = resolve;
      rejectCode = reject;
    });
    this.rejectPending = rejectCode;

    let settled = false;
    const finishOk = (code: string): void => {
      if (settled) return;
      settled = true;
      this.rejectPending = null;
      this.cleanupServer();
      resolveCode(code);
    };
    const finishErr = (err: Error): void => {
      if (settled) return;
      settled = true;
      this.rejectPending = null;
      this.cleanupServer();
      rejectCode(err);
    };

    const server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const method = req.method ?? "";
      const rawUrl = req.url ?? "/";
      let parsed: URL;
      try {
        parsed = new URL(rawUrl, "http://127.0.0.1");
      } catch {
        res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8", Connection: "close" });
        res.end("Bad Request");
        return;
      }

      if (method !== "GET" || parsed.pathname !== "/callback") {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", Connection: "close" });
        res.end("Not Found");
        return;
      }

      const returnedState = parsed.searchParams.get("state");
      const errorParam = parsed.searchParams.get("error");
      const code = parsed.searchParams.get("code");

      if (returnedState !== expectedState) {
        res.writeHead(400, { "Content-Type": "text/html; charset=utf-8", Connection: "close" });
        res.end(ERROR_HTML);
        finishErr(new AuthError("state_mismatch", "OAuth state validation failed."));
        return;
      }

      if (errorParam) {
        res.writeHead(400, { "Content-Type": "text/html; charset=utf-8", Connection: "close" });
        res.end(ERROR_HTML);
        finishErr(new AuthError("oauth_denied", `OAuth authorization denied: ${errorParam}`));
        return;
      }

      if (!code || code.trim() === "") {
        res.writeHead(400, { "Content-Type": "text/html; charset=utf-8", Connection: "close" });
        res.end(ERROR_HTML);
        finishErr(new AuthError("missing_code", "OAuth callback missing authorization code."));
        return;
      }

      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", Connection: "close" });
      res.end(SUCCESS_HTML);
      finishOk(code);
    });

    this.server = server;

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        server.off("error", reject);
        resolve();
      });
    });

    const address = server.address() as AddressInfo | null;
    if (!address || typeof address.port !== "number") {
      this.cleanupServer();
      throw new AuthError("loopback_bind_failed", "Failed to determine ephemeral loopback port.");
    }

    this.timerId = window.setTimeout(() => {
      finishErr(new AuthError("login_timeout", "OAuth sign-in timed out after 3 minutes."));
    }, timeoutMs);

    if (signal) {
      if (signal.aborted) {
        finishErr(new AuthError("login_cancelled", "OAuth sign-in cancelled."));
      } else {
        const onAbort = (): void => {
          finishErr(new AuthError("login_cancelled", "OAuth sign-in cancelled."));
        };
        signal.addEventListener("abort", onAbort, { once: true });
        this.abortCleanup = () => {
          signal.removeEventListener("abort", onAbort);
        };
      }
    }

    return {
      redirectUri: `http://127.0.0.1:${address.port}/callback`,
      waitForCode,
    };
  }

  private cleanupServer(): void {
    if (this.abortCleanup !== null) {
      this.abortCleanup();
      this.abortCleanup = null;
    }
    if (this.timerId !== null) {
      window.clearTimeout(this.timerId);
      this.timerId = null;
    }
    if (this.server) {
      const srv = this.server;
      this.server = null;
      srv.close();
      if (typeof srv.closeAllConnections === "function") {
        srv.closeAllConnections();
      }
    }
  }

  dispose(): void {
    const pendingReject = this.rejectPending;
    this.rejectPending = null;
    this.cleanupServer();
    if (pendingReject) {
      pendingReject(new AuthError("login_cancelled", "OAuth sign-in aborted."));
    }
  }
}

export const MANUAL_LOGIN_TTL_MS = 10 * 60_000;
const MANUAL_REDIRECT_PORT_MIN = 49152;
const MANUAL_REDIRECT_PORT_RANGE = 16384;

export interface ManualLoginSession {
  /** Authorization URL to open in the system browser. */
  readonly authorizationUrl: string;
  /** Loopback redirect URI the browser will be sent to (nothing listens there). */
  readonly redirectUri: string;
  /** Validates the pasted redirect URL and exchanges the code for tokens. */
  complete(pastedInput: string, signal?: AbortSignal): Promise<void>;
  /** Abandons the attempt and restores the previous auth state. */
  cancel(): void;
  isFinished(): boolean;
}

export function buildAuthorizationUrl(
  endpoints: OAuthEndpoints,
  clientId: string,
  redirectUri: string,
  stateParam: string,
  challenge: string,
): string {
  const authUrl = new URL(endpoints.authorizationEndpoint);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("client_id", clientId);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("scope", QWENNOTE_READ_SCOPE);
  authUrl.searchParams.set("state", stateParam);
  authUrl.searchParams.set("code_challenge", challenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  return authUrl.toString();
}

/** Random high loopback port so the redirect target is very unlikely to be served. */
export function buildManualRedirectUri(): string {
  const bytes = randomBytes(2);
  const n = ((bytes[0] ?? 0) << 8) | (bytes[1] ?? 0);
  const port = MANUAL_REDIRECT_PORT_MIN + (n % MANUAL_REDIRECT_PORT_RANGE);
  return `http://127.0.0.1:${port}/callback`;
}

/**
 * Extracts the authorization code from what the user pasted: the full
 * redirect URL (with or without the http:// prefix that some mobile browsers
 * hide), text copied from a browser error page containing that URL, or just
 * its query string. Never echoes the pasted value in errors.
 */
export function parseManualCallbackInput(
  rawInput: string,
  expectedState: string,
  expectedRedirectUri: string,
): string {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new AuthError("invalid_callback_url", "Paste the full address from your browser first.");
  }

  let input: string;
  if (/^(https?:\/\/|(127\.0\.0\.1|localhost)(:\d+)?\/|\?|(code|state|error)=)/i.test(trimmed)) {
    input = trimmed.replace(/\s+/g, "");
  } else {
    const embedded = trimmed.match(
      /https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\/[^\s"'<>]+/i,
    );
    input = embedded ? embedded[0] : trimmed.replace(/\s+/g, "");
  }

  const expected = new URL(expectedRedirectUri);
  let parsed: URL;
  try {
    if (/^https?:\/\//i.test(input)) {
      parsed = new URL(input);
    } else if (/^(127\.0\.0\.1|localhost)(:\d+)?\//i.test(input)) {
      parsed = new URL(`http://${input}`);
    } else if (input.startsWith("?") || /^(code|state|error)=/i.test(input)) {
      parsed = new URL(`${expected.origin}${expected.pathname}${input.startsWith("?") ? "" : "?"}${input}`);
    } else {
      throw new Error("unrecognized");
    }
  } catch {
    throw new AuthError(
      "invalid_callback_url",
      "That does not look like the sign-in address. Copy the full address starting with http://127.0.0.1.",
    );
  }

  const loopbackHost = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
  if (!loopbackHost || parsed.pathname !== expected.pathname) {
    throw new AuthError(
      "invalid_callback_url",
      "That address is not the QwenNote sign-in callback. Copy the address starting with http://127.0.0.1.",
    );
  }

  const returnedState = parsed.searchParams.get("state");
  if (returnedState !== expectedState) {
    throw new AuthError(
      "state_mismatch",
      "OAuth state validation failed. Make sure you pasted the address from the latest sign-in attempt.",
    );
  }

  const errorParam = parsed.searchParams.get("error");
  if (errorParam) {
    throw new AuthError("oauth_denied", `OAuth authorization denied: ${errorParam}`);
  }

  const code = parsed.searchParams.get("code");
  if (!code || code.trim() === "") {
    throw new AuthError("missing_code", "OAuth callback missing authorization code.");
  }
  return code;
}

export interface AuthCoordinatorOptions {
  secretStore: SecretCredentialStore;
  requestFn?: RequestFn;
  openExternalUrl?: (url: string) => Promise<void>;
  loopbackTimeoutMs?: number;
  nowFn?: () => number;
  onStateChange?: (state: AuthState) => void;
}

export class AuthCoordinator {
  private readonly secretStore: SecretCredentialStore;
  private readonly requestFn: RequestFn;
  private readonly openExternalUrl: (url: string) => Promise<void>;
  private readonly loopbackTimeoutMs: number;
  private readonly nowFn: () => number;
  private readonly onStateChange?: (state: AuthState) => void;

  private state: AuthState = "unauthenticated";
  private endpoints: OAuthEndpoints | null = null;
  private refreshInFlight: Promise<string> | null = null;
  private activeLoopback: LoopbackCallbackServer | null = null;
  private activeManualLogin: ManualLoginSession | null = null;

  constructor(options: AuthCoordinatorOptions) {
    this.secretStore = options.secretStore;
    this.requestFn = options.requestFn ?? sendRequestWithAbort;
    this.openExternalUrl = options.openExternalUrl ?? defaultOpenExternalUrl;
    this.loopbackTimeoutMs = options.loopbackTimeoutMs ?? LOOPBACK_TIMEOUT_MS;
    this.nowFn = options.nowFn ?? Date.now;
    this.onStateChange = options.onStateChange;

    try {
      const existing = this.secretStore.loadTokens();
      this.state = existing ? "authenticated" : "unauthenticated";
    } catch {
      this.state = "unauthenticated";
    }
  }

  getState(): AuthState {
    return this.state;
  }

  private setState(next: AuthState): void {
    if (this.state !== next) {
      this.state = next;
      this.onStateChange?.(next);
    }
  }

  async discoverEndpoints(signal?: AbortSignal): Promise<OAuthEndpoints> {
    if (this.endpoints) {
      return this.endpoints;
    }

    const prRes = await this.requestFn(
      { url: QWENNOTE_PROTECTED_RESOURCE_URL, method: "GET" },
      signal,
    );
    if (prRes.status !== 200) {
      throw new AuthError(
        "discovery_failed",
        `Protected resource discovery failed with HTTP ${prRes.status}.`,
      );
    }
    const prJson: unknown = JSON.parse(prRes.text);
    if (
      !isRecord(prJson) ||
      !Array.isArray(prJson.authorization_servers) ||
      !prJson.authorization_servers.includes(QWENNOTE_ISSUER)
    ) {
      throw new AuthError(
        "invalid_metadata",
        `Protected resource does not authorize expected issuer ${QWENNOTE_ISSUER}.`,
      );
    }

    const asRes = await this.requestFn(
      { url: QWENNOTE_AUTH_SERVER_METADATA_URL, method: "GET" },
      signal,
    );
    if (asRes.status !== 200) {
      throw new AuthError(
        "discovery_failed",
        `Authorization server metadata discovery failed with HTTP ${asRes.status}.`,
      );
    }
    const asJson: unknown = JSON.parse(asRes.text);
    if (!isRecord(asJson) || asJson.issuer !== QWENNOTE_ISSUER) {
      throw new AuthError(
        "invalid_metadata",
        `Authorization server issuer mismatch: expected ${QWENNOTE_ISSUER}.`,
      );
    }

    const endpoints: OAuthEndpoints = {
      issuer: QWENNOTE_ISSUER,
      authorizationEndpoint: assertPinnedHttpsUrl(
        asJson.authorization_endpoint,
        "authorization_endpoint",
      ),
      tokenEndpoint: assertPinnedHttpsUrl(asJson.token_endpoint, "token_endpoint"),
      registrationEndpoint: assertPinnedHttpsUrl(
        asJson.registration_endpoint,
        "registration_endpoint",
      ),
    };
    this.endpoints = endpoints;
    return endpoints;
  }

  private async registerClient(
    endpoints: OAuthEndpoints,
    redirectUri: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const res = await this.requestFn(
      {
        url: endpoints.registrationEndpoint,
        method: "POST",
        contentType: "application/json",
        body: JSON.stringify({
          client_name: "QwenNote Sync",
          redirect_uris: [redirectUri],
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
          scope: QWENNOTE_READ_SCOPE,
        }),
      },
      signal,
    );

    if (res.status < 200 || res.status >= 300) {
      throw new AuthError(
        "registration_failed",
        `Dynamic client registration failed with HTTP ${res.status}.`,
      );
    }

    const parsed: unknown = JSON.parse(res.text);
    if (!isRecord(parsed) || typeof parsed.client_id !== "string" || !parsed.client_id) {
      throw new AuthError(
        "registration_failed",
        "Dynamic client registration response missing client_id.",
      );
    }

    this.secretStore.saveClient({
      clientId: parsed.client_id,
      redirectUri,
      registeredAtMs: this.nowFn(),
    });
    return parsed.client_id;
  }

  async startLogin(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      throw new AuthError("login_cancelled", "OAuth sign-in cancelled.");
    }
    this.setState("authenticating");
    const loopback = new LoopbackCallbackServer();
    this.activeLoopback = loopback;

    try {
      const endpoints = await this.discoverEndpoints(signal);
      const stateParam = generateOAuthState();
      const { verifier, challenge } = generatePkcePair();

      const { redirectUri, waitForCode } = await loopback.start(
        stateParam,
        this.loopbackTimeoutMs,
        signal,
      );
      // Prevent unhandled rejection if registerClient fails or callback settles early.
      waitForCode.catch(() => undefined);

      // Register fresh public client bound to the exact ephemeral loopback redirect_uri
      // to guarantee compatibility even when the server enforces exact-port matching.
      const clientId = await this.registerClient(endpoints, redirectUri, signal);

      const authUrl = buildAuthorizationUrl(
        endpoints,
        clientId,
        redirectUri,
        stateParam,
        challenge,
      );

      await this.openExternalUrl(authUrl);
      const authCode = await waitForCode;

      await this.exchangeAuthorizationCode(
        endpoints,
        clientId,
        authCode,
        redirectUri,
        verifier,
        signal,
      );
    } catch (err) {
      this.restoreStateAfterFailedLogin();
      throw err;
    } finally {
      loopback.dispose();
      if (this.activeLoopback === loopback) {
        this.activeLoopback = null;
      }
    }
  }

  /**
   * Mobile sign-in (Obsidian Android/iOS) where no loopback HTTP server can run
   * and the QwenNote authorization server rejects custom-scheme redirect URIs.
   *
   * A fresh public client is registered for an unused loopback redirect URI.
   * After the user approves access, the mobile browser fails to load that
   * address; the user copies the full URL from the address bar and pastes it
   * back into Obsidian, where `complete()` validates `state` and exchanges the
   * code with the PKCE verifier that never leaves this device.
   */
  async beginManualLogin(signal?: AbortSignal): Promise<ManualLoginSession> {
    if (signal?.aborted) {
      throw new AuthError("login_cancelled", "OAuth sign-in cancelled.");
    }
    this.activeManualLogin?.cancel();
    this.setState("authenticating");

    let endpoints: OAuthEndpoints;
    let clientId: string;
    const redirectUri = buildManualRedirectUri();
    const stateParam = generateOAuthState();
    const { verifier, challenge } = generatePkcePair();
    try {
      endpoints = await this.discoverEndpoints(signal);
      clientId = await this.registerClient(endpoints, redirectUri, signal);
    } catch (err) {
      this.restoreStateAfterFailedLogin();
      throw err;
    }

    const authorizationUrl = buildAuthorizationUrl(
      endpoints,
      clientId,
      redirectUri,
      stateParam,
      challenge,
    );
    const createdAtMs = this.nowFn();
    const cancelController = new AbortController();
    let finished = false;
    let inFlight = false;

    const finish = (): void => {
      finished = true;
      if (this.activeManualLogin === session) {
        this.activeManualLogin = null;
      }
    };

    const session: ManualLoginSession = {
      authorizationUrl,
      redirectUri,
      isFinished: () => finished,
      complete: async (pastedInput: string, completeSignal?: AbortSignal) => {
        if (finished) {
          throw new AuthError(
            "login_session_closed",
            "This sign-in attempt has ended. Start a new sign-in.",
          );
        }
        if (inFlight) {
          throw new AuthError("login_in_progress", "Sign-in is already being completed.");
        }
        if (this.nowFn() - createdAtMs > MANUAL_LOGIN_TTL_MS) {
          finish();
          this.restoreStateAfterFailedLogin();
          throw new AuthError(
            "login_timeout",
            "This sign-in attempt expired after 10 minutes. Start a new sign-in.",
          );
        }

        // Input/state validation errors are recoverable: the user may paste again.
        const authCode = parseManualCallbackInput(pastedInput, stateParam, redirectUri);

        // Combine session cancellation and caller abort without AbortSignal.any
        // for broad Android WebView compatibility.
        const combined = new AbortController();
        const abortCombined = (): void => {
          combined.abort();
        };
        if (cancelController.signal.aborted || completeSignal?.aborted) {
          combined.abort();
        } else {
          cancelController.signal.addEventListener("abort", abortCombined, { once: true });
          completeSignal?.addEventListener("abort", abortCombined, { once: true });
        }

        inFlight = true;
        try {
          await this.exchangeAuthorizationCode(
            endpoints,
            clientId,
            authCode,
            redirectUri,
            verifier,
            combined.signal,
          );
          finish();
        } catch (err) {
          // Authorization codes are single-use: any exchange failure ends the attempt.
          finish();
          this.restoreStateAfterFailedLogin();
          throw err;
        } finally {
          inFlight = false;
          cancelController.signal.removeEventListener("abort", abortCombined);
          completeSignal?.removeEventListener("abort", abortCombined);
        }
      },
      cancel: () => {
        if (finished) return;
        cancelController.abort();
        finish();
        this.restoreStateAfterFailedLogin();
      },
    };

    this.activeManualLogin = session;
    return session;
  }

  private async exchangeAuthorizationCode(
    endpoints: OAuthEndpoints,
    clientId: string,
    authCode: string,
    redirectUri: string,
    verifier: string,
    signal?: AbortSignal,
  ): Promise<void> {
    const form = new URLSearchParams({
      grant_type: "authorization_code",
      client_id: clientId,
      code: authCode,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    });

    const tokenRes = await this.requestFn(
      {
        url: endpoints.tokenEndpoint,
        method: "POST",
        contentType: "application/x-www-form-urlencoded",
        body: form.toString(),
      },
      signal,
    );

    if (tokenRes.status < 200 || tokenRes.status >= 300) {
      throw new AuthError(
        "token_exchange_failed",
        `OAuth token exchange failed with HTTP ${tokenRes.status}.`,
      );
    }

    if (signal?.aborted) {
      throw new AuthError("login_cancelled", "OAuth sign-in cancelled.");
    }

    const bundle = this.parseTokenResponse(tokenRes.text, null);
    this.secretStore.saveTokens(bundle);
    this.setState("authenticated");
  }

  private restoreStateAfterFailedLogin(): void {
    const hasExisting = this.safeHasTokens();
    this.setState(hasExisting ? "authenticated" : "unauthenticated");
  }

  private safeHasTokens(): boolean {
    try {
      return this.secretStore.loadTokens() !== null;
    } catch {
      return false;
    }
  }

  private parseTokenResponse(
    rawText: string,
    previousRefreshToken: string | null,
  ): OAuthTokenBundle {
    const parsed: unknown = JSON.parse(rawText);
    if (!isRecord(parsed) || typeof parsed.access_token !== "string" || !parsed.access_token) {
      throw new AuthError("invalid_token_response", "Token response missing access_token.");
    }

    const refreshToken =
      typeof parsed.refresh_token === "string" && parsed.refresh_token.length > 0
        ? parsed.refresh_token
        : (previousRefreshToken ?? "");

    const expiresInSec =
      typeof parsed.expires_in === "number" && parsed.expires_in > 0
        ? parsed.expires_in
        : 3600;

    const scope =
      typeof parsed.scope === "string" && parsed.scope.trim().length > 0
        ? parsed.scope.trim()
        : QWENNOTE_READ_SCOPE;

    const grantedScopes = scope.split(/\s+/);
    if (!grantedScopes.includes(QWENNOTE_READ_SCOPE)) {
      throw new AuthError(
        "insufficient_scope",
        `Granted scope "${scope}" does not include required "${QWENNOTE_READ_SCOPE}".`,
      );
    }

    return {
      accessToken: parsed.access_token,
      refreshToken,
      expiresAtMs: this.nowFn() + expiresInSec * 1000,
      scope,
    };
  }

  async getValidAccessToken(forceRefresh = false, signal?: AbortSignal): Promise<string> {
    const tokens = this.secretStore.loadTokens();
    if (!tokens) {
      this.setState("unauthenticated");
      throw new AuthError("unauthenticated", "QwenNote account is not connected on this device.");
    }

    const needsRefresh =
      forceRefresh || tokens.expiresAtMs - this.nowFn() <= REFRESH_PROACTIVE_MARGIN_MS;

    if (!needsRefresh) {
      this.setState("authenticated");
      return tokens.accessToken;
    }

    if (this.refreshInFlight) {
      return this.refreshInFlight;
    }

    const promise = this.performRefresh(tokens, signal).finally(() => {
      if (this.refreshInFlight === promise) {
        this.refreshInFlight = null;
      }
    });
    this.refreshInFlight = promise;
    return promise;
  }

  private async performRefresh(
    tokens: OAuthTokenBundle,
    signal?: AbortSignal,
  ): Promise<string> {
    if (!tokens.refreshToken) {
      this.secretStore.clearTokens();
      this.setState("reauth_required");
      throw new AuthError("reauth_required", "No refresh token available. Please sign in again.");
    }

    const client = this.secretStore.loadClient();
    if (!client) {
      this.secretStore.clearTokens();
      this.setState("reauth_required");
      throw new AuthError("reauth_required", "Missing OAuth client registration. Please sign in again.");
    }

    this.setState("refreshing");
    const endpoints = await this.discoverEndpoints(signal);
    const form = new URLSearchParams({
      grant_type: "refresh_token",
      client_id: client.clientId,
      refresh_token: tokens.refreshToken,
    });

    const res = await this.requestFn(
      {
        url: endpoints.tokenEndpoint,
        method: "POST",
        contentType: "application/x-www-form-urlencoded",
        body: form.toString(),
      },
      signal,
    );

    if (res.status < 200 || res.status >= 300) {
      let errorCode = "";
      try {
        const errBody: unknown = JSON.parse(res.text);
        if (isRecord(errBody) && typeof errBody.error === "string") {
          errorCode = errBody.error;
        }
      } catch {
        // Non-JSON error body
      }

      if (errorCode === "invalid_grant" || errorCode === "invalid_client" || res.status === 400 || res.status === 401) {
        this.secretStore.clearTokens();
        this.setState("reauth_required");
        throw new AuthError(
          "reauth_required",
          `OAuth session expired (${errorCode || `HTTP ${res.status}`}). Please sign in again.`,
        );
      }
      this.setState("authenticated");
      throw new AuthError(
        "refresh_failed",
        `OAuth token refresh failed with HTTP ${res.status}.`,
      );
    }

    const updated = this.parseTokenResponse(res.text, tokens.refreshToken);
    this.secretStore.saveTokens(updated);
    this.setState("authenticated");
    return updated.accessToken;
  }

  disconnect(): void {
    this.activeLoopback?.dispose();
    this.activeManualLogin?.cancel();
    this.secretStore.clearAll();
    this.setState("unauthenticated");
  }

  dispose(): void {
    this.activeLoopback?.dispose();
    this.activeLoopback = null;
    this.activeManualLogin?.cancel();
    this.activeManualLogin = null;
  }
}

import type { AuthCoordinator } from "../auth/authCoordinator";
import { RequestAbortError, sendRequestWithAbort } from "../net/requestHelper";
import type {
  HttpResponse,
  MinuteDetail,
  MinuteListItem,
  MinuteListPage,
  MinuteSummary,
  RequestFn,
} from "../types";

export const QWENNOTE_MCP_URL = "https://minutes.qwennote.cn/mcp";
export const MCP_PROTOCOL_VERSION = "2025-03-26";
export const LIST_PAGE_SIZE_MAX = 20;
export const BATCH_DETAILS_MAX_ITEMS = 50;
const SUMMARY_EXTRACTED_READY_STATUS = 2;

export class McpClientError extends Error {
  public readonly status?: number;
  public readonly retryable: boolean;

  constructor(message: string, options?: { status?: number; retryable?: boolean }) {
    super(message);
    this.name = "McpClientError";
    this.status = options?.status;
    this.retryable = options?.retryable ?? false;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseRetryAfterMs(headerVal: string | undefined): number | null {
  if (!headerVal) return null;
  const seconds = Number(headerVal.trim());
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, 60_000);
  }
  const parsedDate = Date.parse(headerVal);
  if (!Number.isNaN(parsedDate)) {
    return Math.min(Math.max(0, parsedDate - Date.now()), 60_000);
  }
  return null;
}

async function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return;
  if (signal?.aborted) throw new RequestAbortError();
  await new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      window.clearTimeout(timer);
      reject(new RequestAbortError());
    };
    const timer = window.setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function parseJsonRpcFromResponse(res: HttpResponse, expectedId: number): unknown {
  const contentType = (res.headers["content-type"] ?? "").toLowerCase();
  if (contentType.includes("text/event-stream")) {
    const lines = res.text.split(/\r?\n/);
    let matched: unknown = undefined;
    for (const line of lines) {
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        const frame: unknown = JSON.parse(payload);
        if (isRecord(frame) && frame.id === expectedId) {
          matched = frame;
        }
      } catch {
        // Ignore non-JSON SSE comments/keepalive frames
      }
    }
    if (matched === undefined) {
      throw new McpClientError("SSE response contained no matching JSON-RPC result.");
    }
    return matched;
  }

  try {
    return JSON.parse(res.text);
  } catch {
    throw new McpClientError(
      `Invalid JSON response from MCP server (HTTP ${res.status}).`,
      { status: res.status },
    );
  }
}

function unwrapMcpToolResult(rpcResponse: unknown): unknown {
  if (!isRecord(rpcResponse)) {
    throw new McpClientError("Malformed JSON-RPC response.");
  }
  if (isRecord(rpcResponse.error)) {
    const code = typeof rpcResponse.error.code === "number" ? rpcResponse.error.code : -1;
    const msg =
      typeof rpcResponse.error.message === "string"
        ? rpcResponse.error.message
        : "Unknown JSON-RPC error";
    throw new McpClientError(`MCP JSON-RPC error (${code}): ${msg}`);
  }
  const result = rpcResponse.result;
  if (!isRecord(result)) {
    throw new McpClientError("MCP JSON-RPC response missing result object.");
  }
  if (result.isError === true) {
    throw new McpClientError("MCP tool returned isError=true.");
  }
  if (isRecord(result.structuredContent)) {
    return result.structuredContent;
  }
  if (Array.isArray(result.content)) {
    for (const block of result.content) {
      if (isRecord(block) && block.type === "text" && typeof block.text === "string") {
        try {
          return JSON.parse(block.text);
        } catch {
          return block.text;
        }
      }
    }
  }
  return result;
}

export interface QwenNoteClientOptions {
  auth: AuthCoordinator;
  requestFn?: RequestFn;
  sleepFn?: (ms: number, signal?: AbortSignal) => Promise<void>;
  clientVersion?: string;
}

export class QwenNoteClient {
  private readonly auth: AuthCoordinator;
  private readonly requestFn: RequestFn;
  private readonly sleepFn: (ms: number, signal?: AbortSignal) => Promise<void>;
  private readonly clientVersion: string;

  private sessionId: string | null = null;
  private nextRpcId = 1;

  constructor(options: QwenNoteClientOptions) {
    this.auth = options.auth;
    this.requestFn = options.requestFn ?? sendRequestWithAbort;
    this.sleepFn = options.sleepFn ?? sleepWithAbort;
    this.clientVersion = options.clientVersion ?? "1.0.0";
  }

  resetSession(): void {
    this.sessionId = null;
  }

  private async postJsonRpc(
    bodyObj: Record<string, unknown>,
    options: {
      signal?: AbortSignal;
      includeSession: boolean;
      allowEmptySuccess?: boolean;
      retriedAuth?: boolean;
      retriedSession?: boolean;
    },
  ): Promise<HttpResponse> {
    let lastErr: unknown;

    for (let attempt = 0; attempt <= 3; attempt += 1) {
      const token = await this.auth.getValidAccessToken(false, options.signal);
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
        Accept: "application/json, text/event-stream",
      };
      if (options.includeSession && this.sessionId) {
        headers["Mcp-Session-Id"] = this.sessionId;
      }

      let res: HttpResponse;
      try {
        res = await this.requestFn(
          {
            url: QWENNOTE_MCP_URL,
            method: "POST",
            contentType: "application/json",
            headers,
            body: JSON.stringify(bodyObj),
          },
          options.signal,
        );
      } catch (err) {
        if (err instanceof RequestAbortError || options.signal?.aborted) {
          throw err;
        }
        lastErr = err;
        if (attempt < 3) {
          const backoffMs = 1000 * Math.pow(2, attempt);
          await this.sleepFn(backoffMs, options.signal);
          continue;
        }
        throw err;
      }

      const returnedSession = res.headers["mcp-session-id"];
      if (returnedSession && returnedSession.trim().length > 0) {
        this.sessionId = returnedSession.trim();
      }

      if (res.status === 401 && !options.retriedAuth) {
        await this.auth.getValidAccessToken(true, options.signal);
        return this.postJsonRpc(bodyObj, { ...options, retriedAuth: true });
      }

      const isSessionExpired400 =
        res.status === 400 && /session/i.test(res.text);
      if (
        options.includeSession &&
        !options.retriedSession &&
        (res.status === 404 || isSessionExpired400)
      ) {
        this.sessionId = null;
        await this.initializeSession(options.signal);
        return this.postJsonRpc(bodyObj, { ...options, retriedSession: true });
      }

      if (res.status === 429 || (res.status >= 500 && res.status <= 599)) {
        lastErr = new McpClientError(
          `MCP server returned HTTP ${res.status}.`,
          { status: res.status, retryable: true },
        );
        if (attempt < 3) {
          const retryAfter = parseRetryAfterMs(res.headers["retry-after"]);
          const backoffMs = retryAfter ?? 1000 * Math.pow(2, attempt);
          await this.sleepFn(backoffMs, options.signal);
          continue;
        }
        throw lastErr;
      }

      if (options.allowEmptySuccess && (res.status === 200 || res.status === 202 || res.status === 204)) {
        return res;
      }

      if (res.status < 200 || res.status >= 300) {
        throw new McpClientError(
          `MCP request failed with HTTP ${res.status}.`,
          { status: res.status, retryable: false },
        );
      }

      return res;
    }

    throw lastErr instanceof Error
      ? lastErr
      : new McpClientError("MCP request failed after retries.");
  }

  async initializeSession(signal?: AbortSignal): Promise<void> {
    const initId = this.nextRpcId++;
    const initRes = await this.postJsonRpc(
      {
        jsonrpc: "2.0",
        id: initId,
        method: "initialize",
        params: {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: {
            name: "qwennote-sync",
            version: this.clientVersion,
          },
        },
      },
      { signal, includeSession: false },
    );

    const parsedInit = parseJsonRpcFromResponse(initRes, initId);
    if (isRecord(parsedInit) && isRecord(parsedInit.error)) {
      throw new McpClientError("MCP initialize handshake failed.");
    }

    await this.postJsonRpc(
      {
        jsonrpc: "2.0",
        method: "notifications/initialized",
      },
      { signal, includeSession: true, allowEmptySuccess: true },
    );
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<unknown> {
    if (!this.sessionId) {
      await this.initializeSession(signal);
    }

    const rpcId = this.nextRpcId++;
    const res = await this.postJsonRpc(
      {
        jsonrpc: "2.0",
        id: rpcId,
        method: "tools/call",
        params: {
          name,
          arguments: args,
        },
      },
      { signal, includeSession: true },
    );

    const rpcPayload = parseJsonRpcFromResponse(res, rpcId);
    return unwrapMcpToolResult(rpcPayload);
  }

  async listMyMinutes(
    params: {
      createdAfterMs?: number;
      createdBeforeMs?: number;
      pageSize?: number;
      nextToken?: string;
    },
    signal?: AbortSignal,
  ): Promise<MinuteListPage> {
    const args: Record<string, unknown> = {
      pageSize: Math.min(LIST_PAGE_SIZE_MAX, Math.max(1, params.pageSize ?? LIST_PAGE_SIZE_MAX)),
    };
    if (params.createdAfterMs !== undefined) {
      args.createdAfter = Math.floor(params.createdAfterMs);
    }
    if (params.createdBeforeMs !== undefined) {
      args.createdBefore = Math.floor(params.createdBeforeMs);
    }
    if (params.nextToken) {
      args.nextToken = params.nextToken;
    }

    const raw = await this.callTool("list_my_minutes", args, signal);
    if (!isRecord(raw) || !Array.isArray(raw.items)) {
      throw new McpClientError("Invalid list_my_minutes payload.");
    }

    const items: MinuteListItem[] = [];
    for (const entry of raw.items) {
      if (!isRecord(entry) || typeof entry.uuid !== "string" || !entry.uuid) {
        continue;
      }
      items.push({
        uuid: entry.uuid,
        title: typeof entry.title === "string" ? entry.title : "",
        gmtCreateMs: typeof entry.gmtCreate === "number" ? entry.gmtCreate : 0,
        durationMillis:
          typeof entry.durationMillis === "number" ? entry.durationMillis : 0,
        summaryReady:
          entry.summaryExtractStatus === SUMMARY_EXTRACTED_READY_STATUS,
      });
    }

    return {
      items,
      hasMore: raw.hasMore === true,
      nextToken:
        typeof raw.nextToken === "string" && raw.nextToken.length > 0
          ? raw.nextToken
          : null,
    };
  }

  async batchGetShareUrls(
    uuids: string[],
    signal?: AbortSignal,
  ): Promise<Map<string, MinuteDetail>> {
    const result = new Map<string, MinuteDetail>();
    if (uuids.length === 0) {
      return result;
    }

    for (let i = 0; i < uuids.length; i += BATCH_DETAILS_MAX_ITEMS) {
      const chunk = uuids.slice(i, i + BATCH_DETAILS_MAX_ITEMS);
      try {
        const raw = await this.callTool(
          "batch_get_minutes_details",
          { taskUuids: chunk },
          signal,
        );
        if (isRecord(raw) && Array.isArray(raw.items)) {
          for (const item of raw.items) {
            if (!isRecord(item) || typeof item.uuid !== "string") continue;
            result.set(item.uuid, {
              uuid: item.uuid,
              shareUrl:
                typeof item.shareUrl === "string" && item.shareUrl.trim().length > 0
                  ? item.shareUrl.trim()
                  : null,
            });
          }
        }
      } catch (err) {
        if (err instanceof RequestAbortError || signal?.aborted) {
          throw err;
        }
        console.warn("[QwenNote Sync] batch_get_minutes_details degraded (omitting share_url)");
      }
    }

    return result;
  }

  async getAiSummary(uuid: string, signal?: AbortSignal): Promise<MinuteSummary> {
    const raw = await this.callTool(
      "get_minutes_ai_summary",
      { taskUuid: uuid },
      signal,
    );
    if (!isRecord(raw)) {
      throw new McpClientError("Invalid get_minutes_ai_summary payload.");
    }
    const fullSummary =
      typeof raw.fullSummary === "string" ? raw.fullSummary : "";
    const hasSummary = raw.hasSummary === true && fullSummary.trim().length > 0;
    return {
      hasSummary,
      fullSummary: hasSummary ? fullSummary : "",
    };
  }

  async getKeywords(uuid: string, signal?: AbortSignal): Promise<string[]> {
    try {
      const raw = await this.callTool(
        "get_minutes_keywords",
        { taskUuid: uuid },
        signal,
      );
      if (isRecord(raw) && Array.isArray(raw.keywords)) {
        return raw.keywords
          .filter((kw): kw is string => typeof kw === "string")
          .map((kw) => kw.trim())
          .filter((kw) => kw.length > 0);
      }
      return [];
    } catch (err) {
      if (err instanceof RequestAbortError || signal?.aborted) {
        throw err;
      }
      console.warn(`[QwenNote Sync] get_minutes_keywords degraded for ${uuid}`);
      return [];
    }
  }
}

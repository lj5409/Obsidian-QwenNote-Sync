import { describe, expect, it, vi } from "vitest";
import type { RequestUrlParam, RequestUrlResponse } from "obsidian";
import { __setMockRequestUrlHandler } from "./__mocks__/obsidian";
import {
  RequestAbortError,
  RequestTimeoutError,
  sendRequestWithAbort,
} from "../src/net/requestHelper";
import {
  MCP_PROTOCOL_VERSION,
  McpClientError,
  QWENNOTE_MCP_URL,
  QwenNoteClient,
} from "../src/mcp/qwenNoteClient";
import type { AuthCoordinator } from "../src/auth/authCoordinator";
import type { HttpRequest, HttpResponse } from "../src/types";

function createFakeAuth(token = "token-1"): {
  auth: AuthCoordinator;
  getTokenSpy: ReturnType<typeof vi.fn>;
} {
  let version = 1;
  const getTokenSpy = vi.fn((forceRefresh = false) => {
    if (forceRefresh) {
      version += 1;
      return Promise.resolve(`token-${version}`);
    }
    return Promise.resolve(version === 1 ? token : `token-${version}`);
  });
  return {
    auth: { getValidAccessToken: getTokenSpy } as unknown as AuthCoordinator,
    getTokenSpy,
  };
}

describe("sendRequestWithAbort", () => {
  it("maps Content-Type into RequestUrlParam.contentType and normalizes headers", async () => {
    let seenParam: RequestUrlParam | null = null;
    __setMockRequestUrlHandler((param) => {
      seenParam = param;
      return Promise.resolve({
        status: 200,
        headers: { "Mcp-Session-Id": "sess-1", "Content-Type": "application/json" },
        text: '{"ok":true}',
        json: { ok: true },
        arrayBuffer: new ArrayBuffer(0),
      } as RequestUrlResponse);
    });

    const res = await sendRequestWithAbort({
      url: QWENNOTE_MCP_URL,
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: "Bearer x" },
      body: "grant_type=refresh_token",
    });

    expect((seenParam as unknown as RequestUrlParam).contentType).toBe(
      "application/x-www-form-urlencoded",
    );
    expect((seenParam as unknown as RequestUrlParam).throw).toBe(false);
    expect(res.headers["mcp-session-id"]).toBe("sess-1");
  });

  it("rejects immediately when pre-aborted and races AbortSignal and timeout cleanly", async () => {
    const preAborted = new AbortController();
    preAborted.abort();
    await expect(
      sendRequestWithAbort({ url: QWENNOTE_MCP_URL, method: "GET" }, preAborted.signal),
    ).rejects.toThrow(RequestAbortError);

    __setMockRequestUrlHandler(
      () =>
        new Promise((_resolve, reject) => {
          setTimeout(() => reject(new Error("late failure")), 200);
        }),
    );

    const controller = new AbortController();
    const pending = sendRequestWithAbort(
      { url: QWENNOTE_MCP_URL, method: "GET" },
      controller.signal,
      5000,
    );
    controller.abort();
    await expect(pending).rejects.toThrow(RequestAbortError);

    await expect(
      sendRequestWithAbort({ url: QWENNOTE_MCP_URL, method: "GET" }, undefined, 15),
    ).rejects.toThrow(RequestTimeoutError);
  });
});

describe("QwenNoteClient", () => {
  it("performs initialize handshake (2025-03-26) + HTTP 202 empty body and parses JSON and finite SSE tool calls", async () => {
    const { auth } = createFakeAuth();
    const seenMethods: string[] = [];

    const requestFn = (req: HttpRequest): Promise<HttpResponse> => {
      const body = JSON.parse(req.body ?? "{}") as {
        id?: number;
        method: string;
        params?: { protocolVersion?: string; name?: string; arguments?: Record<string, unknown> };
      };
      seenMethods.push(body.method);

      if (body.method === "initialize") {
        expect(body.params?.protocolVersion).toBe(MCP_PROTOCOL_VERSION);
        return Promise.resolve({
          status: 200,
          headers: { "content-type": "application/json", "mcp-session-id": "s-100" },
          text: JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: MCP_PROTOCOL_VERSION } }),
        });
      }
      if (body.method === "notifications/initialized") {
        expect(req.headers?.["Mcp-Session-Id"]).toBe("s-100");
        return Promise.resolve({ status: 202, headers: {}, text: "" });
      }
      if (body.params?.name === "list_my_minutes") {
        // Respond via finite text/event-stream (SSE)
        const payload = {
          total: 2,
          hasMore: true,
          nextToken: "tok-2",
          items: [
            { uuid: "u1", title: "Note 1", gmtCreate: 1797077570000, durationMillis: 60000, summaryExtractStatus: 2 },
            { uuid: "u2", title: "Note 2", gmtCreate: 1796299755000, durationMillis: 30000, summaryExtractStatus: null },
          ],
        };
        const rpcFrame = JSON.stringify({
          jsonrpc: "2.0",
          id: body.id,
          result: { content: [{ type: "text", text: JSON.stringify(payload) }] },
        });
        return Promise.resolve({
          status: 200,
          headers: { "content-type": "text/event-stream" },
          text: `event: message\ndata: ${rpcFrame}\n\n`,
        });
      }
      if (body.params?.name === "get_minutes_ai_summary") {
        return Promise.resolve({
          status: 200,
          headers: { "content-type": "application/json" },
          text: JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              structuredContent: {
                taskUuid: "u1",
                hasSummary: true,
                fullSummary: "# AI Summary\nHello",
              },
            },
          }),
        });
      }
      return Promise.resolve({ status: 400, headers: {}, text: "unexpected" });
    };

    const client = new QwenNoteClient({ auth, requestFn, sleepFn: () => Promise.resolve() });
    const page = await client.listMyMinutes({ createdAfterMs: 1796000000000, pageSize: 50 });
    expect(seenMethods).toEqual(["initialize", "notifications/initialized", "tools/call"]);
    expect(page.hasMore).toBe(true);
    expect(page.nextToken).toBe("tok-2");
    expect(page.items).toEqual([
      { uuid: "u1", title: "Note 1", gmtCreateMs: 1797077570000, durationMillis: 60000, summaryReady: true },
      { uuid: "u2", title: "Note 2", gmtCreateMs: 1796299755000, durationMillis: 30000, summaryReady: false },
    ]);

    const summary = await client.getAiSummary("u1");
    expect(summary).toEqual({ hasSummary: true, fullSummary: "# AI Summary\nHello" });
  });

  it("recovers from 401 refresh, 404 session expiry, and 429 Retry-After backoff", async () => {
    const { auth, getTokenSpy } = createFakeAuth();
    let toolAttempts = 0;
    let initCount = 0;
    const sleepCalls: number[] = [];

    const requestFn = (req: HttpRequest): Promise<HttpResponse> => {
      const body = JSON.parse(req.body ?? "{}") as { id?: number; method: string };
      if (body.method === "initialize") {
        initCount += 1;
        return Promise.resolve({
          status: 200,
          headers: { "content-type": "application/json", "mcp-session-id": `sess-${initCount}` },
          text: JSON.stringify({ jsonrpc: "2.0", id: body.id, result: {} }),
        });
      }
      if (body.method === "notifications/initialized") {
        return Promise.resolve({ status: 204, headers: {}, text: "" });
      }

      toolAttempts += 1;
      if (toolAttempts === 1) {
        return Promise.resolve({ status: 401, headers: {}, text: "unauthorized" });
      }
      if (toolAttempts === 2) {
        return Promise.resolve({ status: 404, headers: {}, text: "session expired" });
      }
      if (toolAttempts === 3) {
        return Promise.resolve({
          status: 429,
          headers: { "retry-after": "2" },
          text: "rate limited",
        });
      }
      return Promise.resolve({
        status: 200,
        headers: { "content-type": "application/json" },
        text: JSON.stringify({
          jsonrpc: "2.0",
          id: body.id,
          result: { structuredContent: { taskUuid: "u1", hasSummary: false, fullSummary: null } },
        }),
      });
    };

    const client = new QwenNoteClient({
      auth,
      requestFn,
      sleepFn: (ms) => {
        sleepCalls.push(ms);
        return Promise.resolve();
      },
    });

    const summary = await client.getAiSummary("u1");
    expect(summary).toEqual({ hasSummary: false, fullSummary: "" });
    expect(getTokenSpy).toHaveBeenCalledWith(true, undefined);
    expect(initCount).toBe(2);
    expect(sleepCalls).toEqual([2000]);
  });

  it("chunks batchGetShareUrls by 50 and degrades gracefully on batch/keywords failure", async () => {
    const { auth } = createFakeAuth();
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const chunkSizes: number[] = [];

    const requestFn = (req: HttpRequest): Promise<HttpResponse> => {
      const body = JSON.parse(req.body ?? "{}") as {
        id?: number;
        method: string;
        params?: { name?: string; arguments?: { taskUuids?: string[] } };
      };
      if (body.method === "initialize") {
        return Promise.resolve({
          status: 200,
          headers: { "content-type": "application/json", "mcp-session-id": "s1" },
          text: JSON.stringify({ jsonrpc: "2.0", id: body.id, result: {} }),
        });
      }
      if (body.method === "notifications/initialized") {
        return Promise.resolve({ status: 202, headers: {}, text: "" });
      }
      if (body.params?.name === "batch_get_minutes_details") {
        const uuids = body.params.arguments?.taskUuids ?? [];
        if (uuids.length === 5) {
          return Promise.resolve({ status: 500, headers: {}, text: "boom" });
        }
        chunkSizes.push(uuids.length);
        return Promise.resolve({
          status: 200,
          headers: { "content-type": "application/json" },
          text: JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              structuredContent: {
                requested: uuids.length,
                items: [{ uuid: uuids[0], shareUrl: "https://shanji.dingtalk.com/app/1" }],
                skipped: [],
              },
            },
          }),
        });
      }
      if (body.params?.name === "get_minutes_keywords") {
        return Promise.resolve({
          status: 200,
          headers: { "content-type": "application/json" },
          text: JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: { isError: true, content: [{ type: "text", text: "generating" }] },
          }),
        });
      }
      return Promise.resolve({ status: 400, headers: {}, text: "bad" });
    };

    const client = new QwenNoteClient({ auth, requestFn, sleepFn: () => Promise.resolve() });
    const uuids = Array.from({ length: 55 }, (_, i) => `u-${i}`);
    const details = await client.batchGetShareUrls(uuids);
    expect(chunkSizes).toEqual([50]);
    expect(details.get("u-0")?.shareUrl).toBe("https://shanji.dingtalk.com/app/1");

    const kws = await client.getKeywords("u-0");
    expect(kws).toEqual([]);
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it("throws McpClientError on JSON-RPC error frame", async () => {
    const { auth } = createFakeAuth();
    const requestFn = (req: HttpRequest): Promise<HttpResponse> => {
      const body = JSON.parse(req.body ?? "{}") as { id?: number; method: string };
      if (body.method === "initialize") {
        return Promise.resolve({
          status: 200,
          headers: { "content-type": "application/json", "mcp-session-id": "s1" },
          text: JSON.stringify({ jsonrpc: "2.0", id: body.id, result: {} }),
        });
      }
      if (body.method === "notifications/initialized") {
        return Promise.resolve({ status: 202, headers: {}, text: "" });
      }
      return Promise.resolve({
        status: 200,
        headers: { "content-type": "application/json" },
        text: JSON.stringify({
          jsonrpc: "2.0",
          id: body.id,
          error: { code: -32602, message: "Invalid params" },
        }),
      });
    };

    const client = new QwenNoteClient({ auth, requestFn, sleepFn: () => Promise.resolve() });
    await expect(client.getAiSummary("bad")).rejects.toThrow(McpClientError);
  });

  it("handles session-expired 400, network retry exhaustion, empty batch, keywords success, invalid JSON/SSE, and resetSession", async () => {
    const { auth } = createFakeAuth();
    let callCount = 0;

    const requestFn = (req: HttpRequest): Promise<HttpResponse> => {
      const body = JSON.parse(req.body ?? "{}") as {
        id?: number;
        method: string;
        params?: { name?: string };
      };
      if (body.method === "initialize") {
        return Promise.resolve({
          status: 200,
          headers: { "content-type": "application/json", "mcp-session-id": "s-new" },
          text: JSON.stringify({ jsonrpc: "2.0", id: body.id, result: {} }),
        });
      }
      if (body.method === "notifications/initialized") {
        return Promise.resolve({ status: 200, headers: {}, text: "" });
      }
      if (body.params?.name === "get_minutes_keywords") {
        callCount += 1;
        if (callCount === 1) {
          return Promise.resolve({
            status: 400,
            headers: {},
            text: "Invalid or expired session id",
          });
        }
        return Promise.resolve({
          status: 200,
          headers: { "content-type": "application/json" },
          text: JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: { structuredContent: { keywords: ["  AI ", "", "Notes"] } },
          }),
        });
      }
      if (body.params?.name === "list_my_minutes") {
        return Promise.resolve({
          status: 200,
          headers: { "content-type": "text/event-stream" },
          text: "data: [DONE]\n\n",
        });
      }
      return Promise.reject(new Error("ECONNRESET"));
    };

    const client = new QwenNoteClient({ auth, requestFn, sleepFn: () => Promise.resolve() });
    expect((await client.batchGetShareUrls([])).size).toBe(0);

    const keywords = await client.getKeywords("u1");
    expect(keywords).toEqual(["AI", "Notes"]);

    await expect(client.listMyMinutes({ createdBeforeMs: 1797077570000 })).rejects.toThrow(
      /no matching JSON-RPC/,
    );

    client.resetSession();
    await expect(client.getAiSummary("u-net-err")).rejects.toThrow(/ECONNRESET/);
  });

  it("handles invalid JSON body and HTTP 400 non-session error without rebuilding session", async () => {
    const { auth } = createFakeAuth();
    let stage = 0;

    const requestFn = (req: HttpRequest): Promise<HttpResponse> => {
      const body = JSON.parse(req.body ?? "{}") as { id?: number; method: string };
      if (body.method === "initialize") {
        return Promise.resolve({
          status: 200,
          headers: { "content-type": "application/json", "mcp-session-id": "s1" },
          text: JSON.stringify({ jsonrpc: "2.0", id: body.id, result: {} }),
        });
      }
      if (body.method === "notifications/initialized") {
        return Promise.resolve({ status: 202, headers: {}, text: "" });
      }
      stage += 1;
      if (stage === 1) {
        return Promise.resolve({ status: 400, headers: {}, text: "bad argument" });
      }
      return Promise.resolve({
        status: 200,
        headers: { "content-type": "application/json" },
        text: "not-json",
      });
    };

    const client = new QwenNoteClient({ auth, requestFn, sleepFn: () => Promise.resolve() });
    await expect(client.getAiSummary("u1")).rejects.toThrow(/HTTP 400/);
    await expect(client.getAiSummary("u1")).rejects.toThrow(/Invalid JSON/);
  });

  it("handles HTTP-date Retry-After, initialize error, malformed tool payloads, and abort during backoff sleep", async () => {
    const { auth } = createFakeAuth();

    // Initialize error
    const initErrClient = new QwenNoteClient({
      auth,
      requestFn: (req) => {
        const body = JSON.parse(req.body ?? "{}") as { id?: number };
        return Promise.resolve({
          status: 200,
          headers: { "content-type": "application/json" },
          text: JSON.stringify({ jsonrpc: "2.0", id: body.id, error: { code: -32000, message: "init fail" } }),
        });
      },
      sleepFn: () => Promise.resolve(),
    });
    await expect(initErrClient.initializeSession()).rejects.toThrow(/handshake failed/);

    // HTTP-date Retry-After + malformed list_my_minutes / get_minutes_ai_summary payloads
    let attempt = 0;
    const futureDate = new Date(Date.now() + 5000).toUTCString();
    const sleepDurations: number[] = [];
    const mixedClient = new QwenNoteClient({
      auth,
      requestFn: (req) => {
        const body = JSON.parse(req.body ?? "{}") as { id?: number; method: string; params?: { name?: string } };
        if (body.method === "initialize") {
          return Promise.resolve({
            status: 200,
            headers: { "content-type": "application/json", "mcp-session-id": "s-m" },
            text: JSON.stringify({ jsonrpc: "2.0", id: body.id, result: {} }),
          });
        }
        if (body.method === "notifications/initialized") {
          return Promise.resolve({ status: 202, headers: {}, text: "" });
        }
        if (body.params?.name === "list_my_minutes") {
          attempt += 1;
          if (attempt === 1) {
            return Promise.resolve({ status: 429, headers: { "retry-after": futureDate }, text: "busy" });
          }
          return Promise.resolve({
            status: 200,
            headers: { "content-type": "application/json" },
            text: JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { structuredContent: { wrong: true } } }),
          });
        }
        return Promise.resolve({
          status: 200,
          headers: { "content-type": "application/json" },
          text: JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { content: [{ type: "text", text: "plain-text" }] } }),
        });
      },
      sleepFn: (ms) => {
        sleepDurations.push(ms);
        return Promise.resolve();
      },
    });

    await expect(mixedClient.listMyMinutes({})).rejects.toThrow(/Invalid list_my_minutes/);
    expect(sleepDurations.length).toBe(1);
    expect(sleepDurations[0]).toBeGreaterThanOrEqual(0);
    await expect(mixedClient.getAiSummary("u1")).rejects.toThrow(/Invalid get_minutes_ai_summary/);

    // Real sleepWithAbort aborted mid-backoff
    const abortCtrl = new AbortController();
    const abortClient = new QwenNoteClient({
      auth,
      requestFn: (req) => {
        const body = JSON.parse(req.body ?? "{}") as { id?: number; method: string };
        if (body.method === "initialize") {
          return Promise.resolve({
            status: 200,
            headers: { "content-type": "application/json", "mcp-session-id": "s-a" },
            text: JSON.stringify({ jsonrpc: "2.0", id: body.id, result: {} }),
          });
        }
        if (body.method === "notifications/initialized") {
          return Promise.resolve({ status: 202, headers: {}, text: "" });
        }
        setTimeout(() => abortCtrl.abort(), 10);
        return Promise.resolve({ status: 429, headers: { "retry-after": "5" }, text: "wait" });
      },
    });
    await expect(abortClient.getKeywords("u1", abortCtrl.signal)).rejects.toThrow(RequestAbortError);
  });

  it("handles optional field defaults in listMyMinutes, batchGetShareUrls, and getKeywords", async () => {
    const { auth } = createFakeAuth();
    const requestFn = (req: HttpRequest): Promise<HttpResponse> => {
      const body = JSON.parse(req.body ?? "{}") as {
        id?: number;
        method: string;
        params?: { name?: string };
      };
      if (body.method === "initialize") {
        return Promise.resolve({
          status: 200,
          headers: { "content-type": "application/json", "mcp-session-id": "s-opt" },
          text: JSON.stringify({ jsonrpc: "2.0", id: body.id, result: {} }),
        });
      }
      if (body.method === "notifications/initialized") {
        return Promise.resolve({ status: 202, headers: {}, text: "" });
      }
      if (body.params?.name === "list_my_minutes") {
        return Promise.resolve({
          status: 200,
          headers: { "content-type": "application/json" },
          text: JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              structuredContent: {
                hasMore: false,
                nextToken: "",
                items: [{ uuid: "" }, { uuid: "u-min" }],
              },
            },
          }),
        });
      }
      if (body.params?.name === "batch_get_minutes_details") {
        return Promise.resolve({
          status: 200,
          headers: { "content-type": "application/json" },
          text: JSON.stringify({
            jsonrpc: "2.0",
            id: body.id,
            result: {
              structuredContent: {
                items: [{ uuid: "u-min", shareUrl: "   " }, { bad: true }],
              },
            },
          }),
        });
      }
      return Promise.resolve({
        status: 200,
        headers: { "content-type": "application/json" },
        text: JSON.stringify({
          jsonrpc: "2.0",
          id: body.id,
          result: { structuredContent: { keywords: null } },
        }),
      });
    };

    const client = new QwenNoteClient({ auth, requestFn, sleepFn: () => Promise.resolve() });
    const page = await client.listMyMinutes({ nextToken: "tok-1" });
    expect(page.items).toEqual([
      { uuid: "u-min", title: "", gmtCreateMs: 0, durationMillis: 0, summaryReady: false },
    ]);
    expect(page.nextToken).toBeNull();

    const details = await client.batchGetShareUrls(["u-min"]);
    expect(details.get("u-min")?.shareUrl).toBeNull();

    expect(await client.getKeywords("u-min")).toEqual([]);
  });
});

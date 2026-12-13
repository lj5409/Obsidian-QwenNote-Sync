import { requestUrl, type RequestUrlParam } from "obsidian";
import type { HttpRequest, HttpResponse } from "../types";

export class RequestAbortError extends Error {
  constructor(message = "Request aborted") {
    super(message);
    this.name = "AbortError";
  }
}

export class RequestTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Request timed out after ${timeoutMs}ms`);
    this.name = "RequestTimeoutError";
  }
}

function normalizeHeaders(
  headers: Record<string, string> | undefined,
): Record<string, string> {
  const result: Record<string, string> = {};
  if (!headers) return result;
  for (const [k, v] of Object.entries(headers)) {
    result[k.toLowerCase()] = v;
  }
  return result;
}

export async function sendRequestWithAbort(
  req: HttpRequest,
  signal?: AbortSignal,
  timeoutMs = 30_000,
): Promise<HttpResponse> {
  if (signal?.aborted) {
    throw new RequestAbortError();
  }

  const headers: Record<string, string> = {};
  let contentType = req.contentType;
  if (req.headers) {
    for (const [k, v] of Object.entries(req.headers)) {
      if (k.toLowerCase() === "content-type") {
        contentType = contentType ?? v;
      } else {
        headers[k] = v;
      }
    }
  }

  const param: RequestUrlParam = {
    url: req.url,
    method: req.method,
    headers,
    throw: false,
  };
  if (contentType) {
    param.contentType = contentType;
  }
  if (req.body !== undefined) {
    param.body = req.body;
  }

  const requestPromise = requestUrl(param);
  // Prevent unhandled rejection if abort/timeout wins the race.
  requestPromise.catch(() => undefined);

  let timerId: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;

  const racePromises: Promise<HttpResponse>[] = [
    requestPromise.then((res) => ({
      status: res.status,
      headers: normalizeHeaders(res.headers),
      text: res.text,
    })),
  ];

  if (timeoutMs > 0) {
    racePromises.push(
      new Promise<HttpResponse>((_resolve, reject) => {
        timerId = setTimeout(() => {
          reject(new RequestTimeoutError(timeoutMs));
        }, timeoutMs);
      }),
    );
  }

  if (signal) {
    racePromises.push(
      new Promise<HttpResponse>((_resolve, reject) => {
        onAbort = () => {
          reject(new RequestAbortError());
        };
        signal.addEventListener("abort", onAbort, { once: true });
      }),
    );
  }

  try {
    const response = await Promise.race(racePromises);
    if (signal?.aborted) {
      throw new RequestAbortError();
    }
    return response;
  } finally {
    if (timerId !== undefined) {
      clearTimeout(timerId);
    }
    if (signal && onAbort) {
      signal.removeEventListener("abort", onAbort);
    }
  }
}

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { App } from "obsidian";
import {
  MockApp,
  Notice,
  Setting,
  __resetMockLanguage,
  __resetMockPlatform,
  __setMockAndroidPlatform,
  __setMockLanguage,
  type MockDomElement,
} from "./__mocks__/obsidian";
import type { ManualLoginSession } from "../src/auth/authCoordinator";
import { MobileLoginModal } from "../src/ui/mobileLoginModal";

interface MockModalState {
  title: string;
  isOpen: boolean;
}

function modalState(modal: MobileLoginModal): MockModalState {
  return modal as unknown as MockModalState;
}

function findButton(label: string) {
  for (const setting of Setting.instances) {
    const found = setting.buttons.find((b) => b.text === label);
    if (found) return found;
  }
  throw new Error(`Button "${label}" not found`);
}

describe("MobileLoginModal", () => {
  const originalClipboard = (
    globalThis.navigator as { clipboard?: unknown } | undefined
  )?.clipboard;

  beforeEach(() => {
    __setMockAndroidPlatform();
    Setting.instances = [];
    Notice.instances = [];
  });

  afterEach(() => {
    __resetMockPlatform();
    __resetMockLanguage();
    if (typeof navigator !== "undefined") {
      Object.defineProperty(navigator, "clipboard", {
        value: originalClipboard,
        configurable: true,
        writable: true,
      });
    }
  });

  it("opens sign-in page, copies link, pastes from clipboard, shows recoverable errors, and completes login", async () => {
    const app = new MockApp();
    let finished = false;
    const completeSpy = vi
      .fn<(input: string, signal?: AbortSignal) => Promise<void>>()
      .mockRejectedValueOnce(new Error("Paste the full address from your browser first."))
      .mockImplementationOnce(() => {
        finished = true;
        return Promise.resolve();
      });
    const cancelSpy = vi.fn();
    const session: ManualLoginSession = {
      authorizationUrl: "https://minutes.qwennote.cn/authorize?state=s1",
      redirectUri: "http://127.0.0.1:51234/callback",
      complete: completeSpy,
      cancel: cancelSpy,
      isFinished: () => finished,
    };

    const openedUrls: string[] = [];
    const onFinished = vi.fn();
    const modal = new MobileLoginModal(
      app as unknown as App,
      session,
      (url) => {
        openedUrls.push(url);
        return Promise.resolve();
      },
      onFinished,
    );

    const writeText = vi.fn().mockResolvedValue(undefined);
    const readText = vi
      .fn()
      .mockResolvedValue("http://127.0.0.1:51234/callback?code=ok&state=s1");
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText, readText },
      configurable: true,
      writable: true,
    });

    modal.open();
    expect(modalState(modal).title).toBe("Connect QwenNote account");

    // 1. Open sign-in page
    findButton("Open sign-in page").click();
    await vi.waitFor(() => expect(openedUrls).toEqual([session.authorizationUrl]));

    // 2. Copy link
    findButton("Copy link").click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(session.authorizationUrl));

    // 3. Submit empty -> recoverable inline error, modal stays open
    const connectBtn = findButton("Connect");
    await modal.submit();
    const contentEl = modal.contentEl as unknown as MockDomElement;
    const errorEl = contentEl.querySelector(".qwennote-sync-login-error");
    expect(errorEl?.hidden).toBe(false);
    expect(errorEl?.text).toContain("Paste the full address");
    expect(modalState(modal).isOpen).toBe(true);
    expect(connectBtn.disabled).toBe(false);
    expect(connectBtn.text).toBe("Connect");

    // 4. Paste from clipboard clears error and populates textarea
    findButton("Paste").click();
    await vi.waitFor(() => expect(readText).toHaveBeenCalled());
    const textarea = contentEl.querySelector("textarea");
    expect(textarea?.value).toBe("http://127.0.0.1:51234/callback?code=ok&state=s1");
    expect(errorEl?.hidden).toBe(true);

    // 5. Submit valid callback completes and closes modal without cancelling session
    await modal.submit();
    expect(completeSpy).toHaveBeenCalledTimes(2);
    expect(completeSpy.mock.calls[1]?.[0]).toBe(
      "http://127.0.0.1:51234/callback?code=ok&state=s1",
    );
    expect(completeSpy.mock.calls[1]?.[1]).toBeInstanceOf(AbortSignal);
    expect(modalState(modal).isOpen).toBe(false);
    expect(cancelSpy).not.toHaveBeenCalled();
    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(onFinished).toHaveBeenCalledWith(true);
    expect(Notice.instances.some((n) => /connected/i.test(n.message))).toBe(true);
  });

  it("closes and reports failure when a fatal exchange error finishes the session", async () => {
    const app = new MockApp();
    let finished = false;
    const session: ManualLoginSession = {
      authorizationUrl: "https://minutes.qwennote.cn/authorize?state=s2",
      redirectUri: "http://127.0.0.1:51235/callback",
      complete: () => {
        finished = true;
        return Promise.reject(new Error("OAuth token exchange failed with HTTP 400."));
      },
      cancel: vi.fn(),
      isFinished: () => finished,
    };

    const onFinished = vi.fn();
    const modal = new MobileLoginModal(
      app as unknown as App,
      session,
      () => Promise.resolve(),
      onFinished,
    );
    modal.open();

    const contentEl = modal.contentEl as unknown as MockDomElement;
    const textarea = contentEl.querySelector("textarea")!;
    textarea.value = "http://127.0.0.1:51235/callback?code=expired&state=s2";
    textarea.dispatchEvent("input");

    await modal.submit();
    expect(modalState(modal).isOpen).toBe(false);
    expect(onFinished).toHaveBeenCalledWith(false);
    expect(Notice.instances.some((n) => /sign-in failed/i.test(n.message))).toBe(true);
  });

  it("aborts in-flight submit, cancels session on Cancel, and shows fallbacks when browser or clipboard fail", async () => {
    const app = new MockApp();
    let observedSignal: AbortSignal | undefined;
    let rejectInFlight!: (err: Error) => void;
    const cancelSpy = vi.fn();

    const session: ManualLoginSession = {
      authorizationUrl: "https://minutes.qwennote.cn/authorize?state=s3",
      redirectUri: "http://127.0.0.1:51236/callback",
      complete: (_input, signal) => {
        observedSignal = signal;
        return new Promise<void>((_resolve, reject) => {
          rejectInFlight = reject;
        });
      },
      cancel: cancelSpy,
      isFinished: () => false,
    };

    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: () => Promise.reject(new Error("denied")),
        readText: () => Promise.reject(new Error("denied")),
      },
      configurable: true,
      writable: true,
    });

    const onFinished = vi.fn();
    const modal = new MobileLoginModal(
      app as unknown as App,
      session,
      () => Promise.reject(new Error("intent failed")),
      onFinished,
    );
    modal.open();
    const contentEl = modal.contentEl as unknown as MockDomElement;
    const errorEl = contentEl.querySelector(".qwennote-sync-login-error");

    findButton("Open sign-in page").click();
    await vi.waitFor(() => expect(errorEl?.text).toContain("Could not open the browser"));

    findButton("Copy link").click();
    await vi.waitFor(() => expect(errorEl?.text).toContain("Clipboard is unavailable"));

    findButton("Paste").click();
    await vi.waitFor(() => expect(errorEl?.text).toContain("Long-press the box"));

    // Start submit, verify button disables and updates text, then cancel mid-flight
    const submitPromise = modal.submit();
    const connectBtn = findButton("Connecting...");
    expect(connectBtn.disabled).toBe(true);

    findButton("Cancel").click();
    expect(observedSignal?.aborted).toBe(true);
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(onFinished).toHaveBeenCalledWith(false);

    rejectInFlight(new Error("aborted"));
    await submitPromise;
    // onFinished is never called twice even after late rejection
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it("renders Chinese UI strings and notices when Obsidian locale is zh", async () => {
    __setMockLanguage("zh");
    const app = new MockApp();
    let finished = false;
    const session: ManualLoginSession = {
      authorizationUrl: "https://minutes.qwennote.cn/authorize?state=zh1",
      redirectUri: "http://127.0.0.1:51239/callback",
      complete: () => {
        finished = true;
        return Promise.resolve();
      },
      cancel: vi.fn(),
      isFinished: () => finished,
    };

    const onFinished = vi.fn();
    const modal = new MobileLoginModal(
      app as unknown as App,
      session,
      () => Promise.resolve(),
      onFinished,
    );
    modal.open();

    expect(modalState(modal).title).toBe("连接通义听悟账号");
    expect(findButton("打开登录页").cta).toBe(true);
    expect(findButton("复制链接").text).toBe("复制链接");
    expect(findButton("粘贴").text).toBe("粘贴");
    expect(findButton("取消").text).toBe("取消");
    expect(findButton("连接").cta).toBe(true);

    await modal.submit();
    expect(Notice.instances.some((n) => n.message === "已连接通义听悟账号。")).toBe(true);
    expect(onFinished).toHaveBeenCalledWith(true);
  });
});

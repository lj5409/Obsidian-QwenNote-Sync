import { afterEach, describe, expect, it } from "vitest";
import {
  __resetMockLanguage,
  __setMockLanguage,
  __setMockMomentLocale,
} from "./__mocks__/obsidian";
import {
  MESSAGES,
  detectLocale,
  normalizeLocale,
  t,
  type MessageKey,
} from "../src/i18n";

function extractPlaceholders(template: string): string[] {
  return Array.from(template.matchAll(/\{([a-zA-Z0-9_]+)\}/g), (m) => m[1] ?? "").sort();
}

describe("i18n locale detection and translation dictionary", () => {
  afterEach(() => {
    __resetMockLanguage();
  });

  it("normalizes Chinese variants to zh and all other non-empty locales to en", () => {
    for (const zhLocale of ["zh", "zh-CN", "zh-Hans", "zh-TW", "zh-Hant", "ZH_cn", " zh-HK "]) {
      expect(normalizeLocale(zhLocale)).toBe("zh");
    }
    for (const enLocale of ["en", "en-US", "en-GB", "ja", "fr", "de", "ko"]) {
      expect(normalizeLocale(enLocale)).toBe("en");
    }
    expect(normalizeLocale("")).toBeNull();
    expect(normalizeLocale("   ")).toBeNull();
    expect(normalizeLocale(null)).toBeNull();
    expect(normalizeLocale(undefined)).toBeNull();
  });

  it("follows strict precedence: getLanguage -> moment.locale -> localStorage -> navigator -> en", () => {
    // 1. Obsidian getLanguage wins even when downstream sources disagree
    expect(
      detectLocale({
        getObsidianLanguage: () => "en",
        getMomentLocale: () => "zh-cn",
        getStoredLanguage: () => "zh",
        getNavigatorLanguage: () => "zh-CN",
      }),
    ).toBe("en");
    expect(
      detectLocale({
        getObsidianLanguage: () => "zh-TW",
        getMomentLocale: () => "en",
        getStoredLanguage: () => "en",
        getNavigatorLanguage: () => "en-US",
      }),
    ).toBe("zh");

    // 2. Falls back to moment.locale when getLanguage throws or returns empty
    expect(
      detectLocale({
        getObsidianLanguage: () => {
          throw new Error("unavailable");
        },
        getMomentLocale: () => "zh-cn",
        getStoredLanguage: () => "en",
        getNavigatorLanguage: () => "en-US",
      }),
    ).toBe("zh");

    // 3. Falls back to stored language when getLanguage and moment are empty
    expect(
      detectLocale({
        getObsidianLanguage: () => "",
        getMomentLocale: () => "",
        getStoredLanguage: () => "zh-Hans",
        getNavigatorLanguage: () => "en-US",
      }),
    ).toBe("zh");

    // 4. Falls back to navigator.language when first three are unavailable
    expect(
      detectLocale({
        getObsidianLanguage: () => null,
        getMomentLocale: () => undefined,
        getStoredLanguage: () => null,
        getNavigatorLanguage: () => "zh-CN",
      }),
    ).toBe("zh");

    // 5. Defaults to en when all sources are empty or throw
    expect(
      detectLocale({
        getObsidianLanguage: () => "",
        getMomentLocale: () => {
          throw new Error("no moment");
        },
        getStoredLanguage: () => null,
        getNavigatorLanguage: () => "",
      }),
    ).toBe("en");
  });

  it("integrates with default Obsidian getLanguage, moment, localStorage, and navigator sources", () => {
    __setMockLanguage("zh-CN");
    expect(detectLocale()).toBe("zh");
    expect(t("settings.account.connect")).toBe("连接账号");

    __setMockLanguage("en");
    expect(detectLocale()).toBe("en");
    expect(t("settings.account.connect")).toBe("Connect account");

    // Fall through getLanguage -> moment.locale()
    __setMockLanguage("");
    __setMockMomentLocale("zh-tw");
    expect(detectLocale()).toBe("zh");

    // Fall through getLanguage & moment -> window.localStorage & navigator.language
    __setMockMomentLocale("");
    const win = window as unknown as {
      localStorage?: { getItem: (k: string) => string | null };
    };
    const origStorage = win.localStorage;
    const origNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    try {
      win.localStorage = {
        getItem: (k: string) => (k === "language" ? "zh" : null),
      };
      expect(detectLocale()).toBe("zh");

      win.localStorage = { getItem: () => null };
      Object.defineProperty(globalThis, "navigator", {
        value: { language: "zh-CN" },
        configurable: true,
        writable: true,
      });
      expect(detectLocale()).toBe("zh");

      Object.defineProperty(globalThis, "navigator", {
        value: { language: "fr-FR" },
        configurable: true,
        writable: true,
      });
      expect(detectLocale()).toBe("en");
    } finally {
      win.localStorage = origStorage;
      if (origNavigator) {
        Object.defineProperty(globalThis, "navigator", origNavigator);
      }
    }
  });

  it("maintains full key parity, non-empty strings, and matching placeholders between en and zh", () => {
    const enKeys = Object.keys(MESSAGES.en).sort() as MessageKey[];
    const zhKeys = Object.keys(MESSAGES.zh).sort() as MessageKey[];
    expect(zhKeys).toEqual(enKeys);
    expect(enKeys.length).toBeGreaterThan(50);

    for (const key of enKeys) {
      const enVal = MESSAGES.en[key];
      const zhVal = MESSAGES.zh[key];
      expect(enVal.trim().length, `empty en value for ${key}`).toBeGreaterThan(0);
      expect(zhVal.trim().length, `empty zh value for ${key}`).toBeGreaterThan(0);
      expect(
        extractPlaceholders(zhVal),
        `placeholder mismatch for ${key}`,
      ).toEqual(extractPlaceholders(enVal));
    }
  });

  it("interpolates template parameters and preserves unknown placeholders", () => {
    expect(
      t(
        "notice.syncFinished",
        { created: 3, skipped: 1, ignored: 4, failed: 0 },
        "en",
      ),
    ).toBe(
      "QwenNote sync finished: 3 created, 1 skipped (summary pending), 4 already synced, 0 failed.",
    );
    expect(
      t(
        "notice.syncFinished",
        { created: 3, skipped: 1, ignored: 4, failed: 0 },
        "zh",
      ),
    ).toBe(
      "通义听悟同步完成：新增 3 篇，跳过 1 篇（摘要未就绪），忽略 4 篇已同步，失败 0 篇。",
    );
    expect(t("notice.signInFailed", {}, "en")).toBe(
      "QwenNote sign-in failed: {message}",
    );
  });
});

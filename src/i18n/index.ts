import { getLanguage, moment } from "obsidian";
import { EN_MESSAGES, type MessageKey } from "./en";
import { ZH_MESSAGES } from "./zh";

export type SupportedLocale = "en" | "zh";
export type { MessageKey };

export const MESSAGES: Record<SupportedLocale, Record<MessageKey, string>> = {
  en: EN_MESSAGES,
  zh: ZH_MESSAGES,
};

const LANGUAGE_STORAGE_KEY = "language";

export interface LocaleSources {
  getObsidianLanguage?: () => string | null | undefined;
  getMomentLocale?: () => string | null | undefined;
  getStoredLanguage?: () => string | null | undefined;
  getNavigatorLanguage?: () => string | null | undefined;
}

export function normalizeLocale(
  raw: string | null | undefined,
): SupportedLocale | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  return trimmed.startsWith("zh") ? "zh" : "en";
}

function readObsidianLanguage(): string | null {
  try {
    if (typeof getLanguage === "function") {
      return getLanguage();
    }
  } catch {
    // Fall through to next locale source
  }
  return null;
}

function readMomentLocale(): string | null {
  try {
    if (moment && typeof moment.locale === "function") {
      return moment.locale();
    }
  } catch {
    // Fall through to next locale source
  }
  return null;
}

function readStoredLanguage(): string | null {
  try {
    const storage = (
      window as unknown as {
        localStorage?: { getItem?: (key: string) => string | null };
      }
    ).localStorage;
    if (storage && typeof storage.getItem === "function") {
      return storage.getItem(LANGUAGE_STORAGE_KEY);
    }
  } catch {
    // Fall through to next locale source
  }
  return null;
}

function readNavigatorLanguage(): string | null {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.language === "string") {
      return navigator.language;
    }
  } catch {
    // Fall through to default English
  }
  return null;
}

/**
 * Resolves the active UI locale using Obsidian's configured language first,
 * then falling back to moment.locale(), stored language preference, and
 * navigator.language. Any locale starting with `zh` maps to Simplified Chinese;
 * all other locales default to English.
 */
export function detectLocale(sources?: LocaleSources): SupportedLocale {
  const candidates: Array<() => string | null | undefined> = [
    sources?.getObsidianLanguage ?? readObsidianLanguage,
    sources?.getMomentLocale ?? readMomentLocale,
    sources?.getStoredLanguage ?? readStoredLanguage,
    sources?.getNavigatorLanguage ?? readNavigatorLanguage,
  ];

  for (const read of candidates) {
    let raw: string | null | undefined;
    try {
      raw = read();
    } catch {
      continue;
    }
    const normalized = normalizeLocale(raw);
    if (normalized !== null) {
      return normalized;
    }
  }

  return "en";
}

export function t(
  key: MessageKey,
  params?: Record<string, string | number>,
  locale?: SupportedLocale,
): string {
  const activeLocale = locale ?? detectLocale();
  const template = MESSAGES[activeLocale][key];
  if (!params) {
    return template;
  }
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, token: string) => {
    const val = params[token];
    return val === undefined ? match : String(val);
  });
}

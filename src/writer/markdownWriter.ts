import {
  FileSystemAdapter,
  TFile,
  TFolder,
  normalizePath,
  stringifyYaml,
  type App,
} from "obsidian";
import { sanitizeStaticTag } from "../storage/settingsAndLedgerStore";
import type { FrontmatterData } from "../types";

const DEFAULT_UNTITLED = "Untitled note";
const MAX_TITLE_CHARS = 80;
const MIN_TITLE_BUDGET_CHARS = 24;
const WINDOWS_SAFE_PATH_LIMIT = 240;
// Reserves "YYYY-MM-DD " (11) + " - " (3) + 8-char uuid (8) + ".md" (3) = 25
const FILENAME_OVERHEAD_CHARS = 25;
const WINDOWS_RESERVED_NAME_RE = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i;

export function formatLocalDateTime(ms: number): string {
  const date = new Date(ms);
  const pad = (n: number): string => String(n).padStart(2, "0");

  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  );
}

export function formatLocalDatePrefix(ms: number): string {
  const date = new Date(ms);
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function stripTrailingDotsAndSpaces(value: string): string {
  return value.replace(/[.\s]+$/g, "").trim();
}

export function sanitizeTitleSegment(rawTitle: string): string {
  let cleaned = "";
  for (const ch of rawTitle) {
    const code = ch.charCodeAt(0);
    if (
      code <= 0x1f ||
      code === 0x7f ||
      '<>:"/\\|?*#^[]'.includes(ch)
    ) {
      cleaned += " ";
    } else {
      cleaned += ch;
    }
  }
  cleaned = stripTrailingDotsAndSpaces(cleaned.replace(/\s+/g, " "));
  if (!cleaned) {
    return DEFAULT_UNTITLED;
  }
  if (WINDOWS_RESERVED_NAME_RE.test(cleaned)) {
    cleaned = `_${cleaned}`;
  }
  return cleaned;
}

export function buildSafeFileName(
  title: string,
  gmtCreateMs: number,
  uuid: string,
  existingLowerNames: ReadonlySet<string>,
  pathBudgetChars = 180,
): string {
  const maxTitleChars = Math.min(
    MAX_TITLE_CHARS,
    pathBudgetChars - FILENAME_OVERHEAD_CHARS,
  );
  if (maxTitleChars < MIN_TITLE_BUDGET_CHARS) {
    throw new Error(
      `Target path is too long for Windows MAX_PATH safety (remaining title budget: ${maxTitleChars} chars). Please choose a shorter target folder.`,
    );
  }

  const sanitized = sanitizeTitleSegment(title);
  const truncatedRaw = Array.from(sanitized).slice(0, maxTitleChars).join("");
  const truncated = stripTrailingDotsAndSpaces(truncatedRaw) || DEFAULT_UNTITLED;
  const datePrefix = formatLocalDatePrefix(gmtCreateMs);

  const primary = `${datePrefix} ${truncated}.md`;
  if (!existingLowerNames.has(primary.toLowerCase())) {
    return primary;
  }

  const shortUuid = uuid.replace(/[^a-zA-Z0-9]/g, "").slice(0, 8) || "dup";
  const withUuid = `${datePrefix} ${truncated} - ${shortUuid}.md`;
  if (!existingLowerNames.has(withUuid.toLowerCase())) {
    return withUuid;
  }

  let seq = 2;
  while (seq < 10_000) {
    const candidate = `${datePrefix} ${truncated} - ${shortUuid}-${seq}.md`;
    if (!existingLowerNames.has(candidate.toLowerCase())) {
      return candidate;
    }
    seq += 1;
  }
  throw new Error(`Unable to resolve unique filename for UUID ${uuid}.`);
}

export interface RenderMarkdownInput {
  uuid: string;
  title: string;
  gmtCreateMs: number;
  durationMillis: number;
  keywords: string[];
  staticTags: string[];
  shareUrl: string | null;
  fullSummary: string;
  nowMs?: number;
}

export function renderNoteMarkdown(input: RenderMarkdownInput): string {
  const cleanTitle = input.title.trim() || DEFAULT_UNTITLED;
  const cleanTags = input.staticTags
    .map(sanitizeStaticTag)
    .filter((tag) => tag.length > 0);

  const frontmatter: FrontmatterData = {
    qwennote_uuid: input.uuid,
    title: cleanTitle,
    created: formatLocalDateTime(input.gmtCreateMs),
    duration_seconds: Math.max(0, Math.round(input.durationMillis / 1000)),
    keywords: input.keywords,
    source: "qwennote",
    synced_at: formatLocalDateTime(input.nowMs ?? Date.now()),
  };

  if (cleanTags.length > 0) {
    frontmatter.tags = cleanTags;
  }
  if (input.shareUrl && input.shareUrl.trim().length > 0) {
    frontmatter.share_url = input.shareUrl.trim();
  }

  const yamlBlock = stringifyYaml(frontmatter).replace(/\s+$/, "");
  const body = input.fullSummary.replace(/^\r?\n+/, "").replace(/\s+$/, "");

  return `---\n${yamlBlock}\n---\n\n${body}\n`;
}

export interface WriteNoteInput extends RenderMarkdownInput {
  targetFolder: string;
  existingLowerNames: Set<string>;
}

export class MarkdownWriter {
  private readonly app: App;

  constructor(app: App) {
    this.app = app;
  }

  computePathBudget(targetFolder: string): number {
    const adapter = this.app.vault.adapter;
    // FileSystemAdapter only exists on desktop; on Obsidian mobile the export
    // may be undefined, so guard before using it with instanceof.
    const basePath =
      typeof FileSystemAdapter === "function" && adapter instanceof FileSystemAdapter
        ? adapter.getBasePath()
        : "";
    const trimmed = targetFolder.trim();
    const normFolder =
      trimmed === "" || trimmed === "/" ? "" : normalizePath(trimmed);
    const folderOverhead = normFolder ? normFolder.length + 1 : 0;
    const baseOverhead = basePath ? basePath.length + 1 : 0;
    return WINDOWS_SAFE_PATH_LIMIT - baseOverhead - folderOverhead;
  }

  async ensureFolder(targetFolder: string): Promise<string> {
    const trimmed = targetFolder.trim();
    if (trimmed === "" || trimmed === "/") {
      return "";
    }
    const normFolder = normalizePath(trimmed);
    if (normFolder === "/") {
      return "";
    }

    const segments = normFolder.split("/");
    let current = "";
    for (const seg of segments) {
      current = current ? `${current}/${seg}` : seg;
      const existing = this.app.vault.getAbstractFileByPath(current);
      if (existing instanceof TFolder) {
        continue;
      }
      if (existing instanceof TFile) {
        throw new Error(
          `Cannot create target folder "${normFolder}": file already exists at "${current}".`,
        );
      }
      try {
        await this.app.vault.createFolder(current);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!/already exists/i.test(msg)) {
          throw err;
        }
      }
    }
    return normFolder;
  }

  async writeNote(input: WriteNoteInput): Promise<string> {
    const normFolder = await this.ensureFolder(input.targetFolder);
    const budget = this.computePathBudget(normFolder);
    const markdown = renderNoteMarkdown(input);

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const fileName = buildSafeFileName(
        input.title,
        input.gmtCreateMs,
        input.uuid,
        input.existingLowerNames,
        budget,
      );
      const fullPath = normFolder
        ? normalizePath(`${normFolder}/${fileName}`)
        : normalizePath(fileName);

      try {
        await this.app.vault.create(fullPath, markdown);
        input.existingLowerNames.add(fileName.toLowerCase());
        return fileName;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/already exists/i.test(msg) && attempt < 3) {
          input.existingLowerNames.add(fileName.toLowerCase());
          continue;
        }
        throw err;
      }
    }

    throw new Error(`Failed to create unique note file for UUID ${input.uuid}.`);
  }
}

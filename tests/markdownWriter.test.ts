import { describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import type { App } from "obsidian";
import { MockApp } from "./__mocks__/obsidian";
import {
  MarkdownWriter,
  buildSafeFileName,
  formatLocalDateTime,
  renderNoteMarkdown,
  sanitizeTitleSegment,
} from "../src/writer/markdownWriter";

const SAMPLE_MS = new Date(2026, 11, 13, 14, 30, 0).getTime();

describe("filename sanitizer and collision disambiguation", () => {
  it("handles empty title fallback and strips Windows and Obsidian illegal chars", () => {
    expect(sanitizeTitleSegment("   ")).toBe("Untitled note");
    expect(sanitizeTitleSegment('A:B/C\\D?E*F"G<H>I|J#K^L[M]N\x00\x1f\x7f...')).toBe(
      "A B C D E F G H I J K L M N",
    );
  });

  it("prefixes Windows reserved device names on the title segment before date prefix", () => {
    expect(sanitizeTitleSegment("CON")).toBe("_CON");
    expect(sanitizeTitleSegment("nul.txt")).toBe("_nul.txt");
    expect(sanitizeTitleSegment("com1")).toBe("_com1");

    const fileName = buildSafeFileName("CON", SAMPLE_MS, "abcdef123456", new Set());
    expect(fileName).toBe("2026-12-13 _CON.md");
  });

  it("re-trims trailing dots and spaces after truncation and fails fast on tiny path budget", () => {
    const rawTitle = `${"a".repeat(30)}   ...${"b".repeat(50)}`;
    // pathBudgetChars = 25 (overhead) + 33 (maxTitleChars) = 58
    const fileName = buildSafeFileName(rawTitle, SAMPLE_MS, "12345678abcd", new Set(), 58);
    expect(fileName).toBe(`2026-12-13 ${"a".repeat(30)}.md`);

    expect(() =>
      buildSafeFileName("Valid Title", SAMPLE_MS, "12345678", new Set(), 40),
    ).toThrow(/MAX_PATH/);
  });

  it("resolves case-insensitive filename collisions deterministically with short UUID and sequence", () => {
    const existing = new Set<string>([
      "2026-12-13 weekly sync.md",
      "2026-12-13 weekly sync - abcd1234.md",
    ]);
    const name = buildSafeFileName(
      "Weekly Sync",
      SAMPLE_MS,
      "abcd1234-ef56",
      existing,
    );
    expect(name).toBe("2026-12-13 Weekly Sync - abcd1234-2.md");
  });
});

describe("renderNoteMarkdown and MarkdownWriter", () => {
  it("renders frozen v1 YAML frontmatter with standard local datetime, safe YAML escaping, and --- body separation", () => {
    const md = renderNoteMarkdown({
      uuid: "u-001",
      title: 'Q4: "Planning" #1\nLine2',
      gmtCreateMs: SAMPLE_MS,
      durationMillis: 1377400,
      keywords: ["AI: Model", "#LLM", "yes"],
      staticTags: ["#qwennote", "voice note"],
      shareUrl: "https://shanji.dingtalk.com/app/transcribes/u-001",
      fullSummary: "---\n# Heading\nBody text",
      nowMs: SAMPLE_MS + 60_000,
    });

    expect(formatLocalDateTime(SAMPLE_MS)).toBe("2026-12-13 14:30:00");
    expect(md).toContain("---\n\n---\n# Heading\nBody text\n");

    const match = md.match(/^---\n([\s\S]*?)\n---\n\n([\s\S]*)$/);
    expect(match).not.toBeNull();
    const parsed = parse(match?.[1] ?? "") as Record<string, unknown>;
    expect(parsed.qwennote_uuid).toBe("u-001");
    expect(parsed.title).toBe('Q4: "Planning" #1\nLine2');
    expect(parsed.duration_seconds).toBe(1377);
    expect(parsed.keywords).toEqual(["AI: Model", "#LLM", "yes"]);
    expect(parsed.tags).toEqual(["qwennote", "voice-note"]);
    expect(parsed.share_url).toBe(
      "https://shanji.dingtalk.com/app/transcribes/u-001",
    );
    expect(parsed.source).toBe("qwennote");
    expect(parsed.created).toBe("2026-12-13 14:30:00");
    expect(parsed.synced_at).toBe("2026-12-13 14:31:00");
  });

  it("omits optional share_url and tags when empty", () => {
    const md = renderNoteMarkdown({
      uuid: "u-002",
      title: "",
      gmtCreateMs: SAMPLE_MS,
      durationMillis: 0,
      keywords: [],
      staticTags: [],
      shareUrl: null,
      fullSummary: "Plain summary",
    });

    const match = md.match(/^---\n([\s\S]*?)\n---\n\n/);
    const parsed = parse(match?.[1] ?? "") as Record<string, unknown>;
    expect(parsed.title).toBe("Untitled note");
    expect("share_url" in parsed).toBe(false);
    expect("tags" in parsed).toBe(false);
    expect(parsed.keywords).toEqual([]);
  });

  it("creates nested folders segment-by-segment, writes to root when empty, and retries on already-exists race", async () => {
    const app = new MockApp({ basePath: "C:\\Vault" });
    const writer = new MarkdownWriter(app as unknown as App);
    const existing = new Set<string>();

    const created1 = await writer.writeNote({
      targetFolder: "Inbox/QwenNote/2026",
      existingLowerNames: existing,
      uuid: "uuid-1111aaaa",
      title: "Product Review",
      gmtCreateMs: SAMPLE_MS,
      durationMillis: 60_000,
      keywords: ["Roadmap"],
      staticTags: ["qwennote"],
      shareUrl: null,
      fullSummary: "Summary 1",
    });
    expect(created1).toBe("2026-12-13 Product Review.md");
    expect(app.vault.__getContent("Inbox/QwenNote/2026/2026-12-13 Product Review.md")).toContain(
      "Summary 1",
    );

    // Simulate race: remove from existingLowerNames so first vault.create hits "File already exists"
    const staleExisting = new Set<string>();
    const created2 = await writer.writeNote({
      targetFolder: "Inbox/QwenNote/2026",
      existingLowerNames: staleExisting,
      uuid: "uuid-2222bbbb",
      title: "Product Review",
      gmtCreateMs: SAMPLE_MS,
      durationMillis: 60_000,
      keywords: [],
      staticTags: ["qwennote"],
      shareUrl: null,
      fullSummary: "Summary 2",
    });
    expect(created2).toBe("2026-12-13 Product Review - uuid2222.md");

    // Writing to vault root ("")
    const rootExisting = new Set<string>();
    const createdRoot = await writer.writeNote({
      targetFolder: "",
      existingLowerNames: rootExisting,
      uuid: "uuid-3333cccc",
      title: "Root Note",
      gmtCreateMs: SAMPLE_MS,
      durationMillis: 10_000,
      keywords: [],
      staticTags: [],
      shareUrl: null,
      fullSummary: "Root summary",
    });
    expect(createdRoot).toBe("2026-12-13 Root Note.md");

    // File obstructing folder path should throw
    await app.vault.create("Blocked", "file content");
    await expect(writer.ensureFolder("Blocked/Sub")).rejects.toThrow(
      /file already exists/i,
    );

    // Concurrent folder creation race ("already exists") is ignored safely
    const origCreateFolder = app.vault.createFolder.bind(app.vault);
    vi.spyOn(app.vault, "createFolder").mockImplementationOnce(async (p) => {
      await origCreateFolder(p);
      throw new Error("Folder already exists.");
    });
    await expect(writer.ensureFolder("RaceFolder")).resolves.toBe("RaceFolder");
    await expect(writer.ensureFolder("/")).resolves.toBe("");

    vi.spyOn(app.vault, "createFolder").mockRejectedValueOnce(new Error("EPERM"));
    await expect(writer.ensureFolder("PermDenied")).rejects.toThrow(/EPERM/);
  });

  it("computes path budget cleanly on Obsidian mobile where adapter is not FileSystemAdapter", () => {
    const mobileApp = {
      vault: {
        adapter: {
          getName: () => "capacitor",
        },
      },
    } as unknown as App;
    const writer = new MarkdownWriter(mobileApp);
    // 240 - 0 (no basePath on mobile) - ("QwenNote".length + 1) = 231
    expect(writer.computePathBudget("QwenNote")).toBe(231);
    expect(writer.computePathBudget("")).toBe(240);
  });
});

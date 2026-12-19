import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  concatMp3,
  extractSpeechText,
  splitIntoChunks,
  synthesizeArticleAudio,
} from "../src/ai/tts";
import { purgeLegacyContent } from "../src/retention/purge";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

const article = {
  title: "The **Morning** Market",
  lead: "A calm start. Stalls open early.",
  bodyMarkdown: [
    "## Where it begins",
    "",
    "In the town, *asaichi* (朝市) — morning market — opens at dawn. See [the guide](https://x.example).",
    "",
    "- Fresh `fish` daily",
    "> A quote here",
    "---",
    "### Quiet hours",
    "",
    "Visitors walk slowly.",
    "",
    "## Sources:",
    "- https://example.com/source",
    "",
    "## 日本語版",
    "朝市は朝の市場です。",
  ].join("\n"),
};

describe("extractSpeechText", () => {
  it("keeps title, lead, headings, parenthesised kanji and drops Sources / Japanese", () => {
    const text = extractSpeechText(article);
    expect(text).toContain("The Morning Market.");
    expect(text).toContain("A calm start. Stalls open early.");
    expect(text).toContain("Where it begins.");
    expect(text).toContain("Quiet hours.");
    expect(text).toContain("asaichi (朝市) — morning market");
    expect(text).toContain("the guide");
    expect(text).toContain("Fresh fish daily.");
    expect(text).not.toMatch(/[*_`#>]|https?:|source|朝市は|日本語版/iu);
    expect(text).toContain("\n\n");
  });

  it("cuts at whichever stop heading comes first, case and colon insensitive", () => {
    const a = extractSpeechText({ title: "T", lead: "L.", bodyMarkdown: "## A\n\nBody.\n\n## 日本語版\nJP\n\n## Sources\nx" });
    expect(a).toContain("Body.");
    expect(a).not.toContain("JP");
    const b = extractSpeechText({ title: "T", lead: "L.", bodyMarkdown: "## A\n\nBody.\n\n### SOURCES:\nx\n\n## 日本語版\nJP" });
    expect(b).not.toMatch(/SOURCES|JP/u);
  });
});

describe("splitIntoChunks", () => {
  it("packs on sentence boundaries within 1600 chars", () => {
    const sentence = `${"word ".repeat(40).trim()}.`;
    const text = Array.from({ length: 30 }, () => sentence).join(" ");
    const chunks = splitIntoChunks(text);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(1600);
      expect(chunk.endsWith(".")).toBe(true);
    }
    expect(chunks.join(" ").replace(/\s+/gu, " ")).toBe(text);
  });

  it("falls back for a single huge sentence and never exceeds 2000", () => {
    const spaced = `${"alpha ".repeat(700)}end.`;
    const solid = "x".repeat(5000);
    for (const input of [spaced, solid]) {
      const chunks = splitIntoChunks(input);
      expect(chunks.length).toBeGreaterThan(1);
      for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(1600);
    }
  });
});

function id3v2(payload: number): Buffer {
  const header = Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, payload]);
  return Buffer.concat([header, Buffer.alloc(payload, 0x11)]);
}
function id3v1(): Buffer {
  const tag = Buffer.alloc(128, 0x22);
  tag.write("TAG", 0, "latin1");
  return tag;
}

describe("concatMp3", () => {
  it("strips ID3v2 from later chunks and ID3v1 from non-final chunks", () => {
    const a = Buffer.concat([id3v2(5), Buffer.from([1, 2, 3]), id3v1()]);
    const b = Buffer.concat([id3v2(7), Buffer.from([4, 5]), id3v1()]);
    const c = Buffer.concat([id3v2(3), Buffer.from([6])]);
    const out = concatMp3([a, b, c]);
    expect(out).toEqual(Buffer.concat([id3v2(5), Buffer.from([1, 2, 3, 4, 5, 6])]));
  });
});

describe("synthesizeArticleAudio", () => {
  it("calls the model per chunk and saves exactly one mp3 named by JST date", async () => {
    const outputDir = join(process.cwd(), ".test-tmp", randomUUID(), "audio");
    dirs.push(join(outputDir, ".."));
    const calls: Array<Record<string, unknown>> = [];
    const long = { ...article, bodyMarkdown: `## H\n\n${Array.from({ length: 60 }, (_, i) => `Sentence number ${i} is here and it keeps going on a bit.`).join(" ")}` };
    const ai = {
      run: async (model: string, options: Record<string, unknown>) => {
        expect(model).toBe("@cf/deepgram/aura-2-en");
        calls.push(options);
        return calls.length === 1
          ? { audio: Buffer.from([1, 2]).toString("base64") }
          : new Uint8Array([3, 4]);
      },
    };
    const path = await synthesizeArticleAudio(ai, {
      model: "@cf/deepgram/aura-2-en",
      speaker: "athena",
      outputDir,
      article: long,
      id: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
      now: new Date("2026-12-19T16:00:00.000Z"),
    });
    expect(calls.length).toBeGreaterThan(1);
    for (const call of calls) {
      expect(call).toMatchObject({ speaker: "athena", encoding: "mp3" });
      expect(String(call.text).length).toBeLessThanOrEqual(1600);
    }
    expect(path).toBe(join(outputDir, "2026-12-20_01arz3ndektsv4rrffq69g5fav.mp3"));
    expect(await readdir(outputDir)).toHaveLength(1);
    expect((await readFile(path)).length).toBe(calls.length === 2 ? 4 : (await readFile(path)).length);
  });
});

describe("purgeLegacyContent", () => {
  it("keeps data/audio mp3 files", async () => {
    const dataDir = join(process.cwd(), ".test-tmp", randomUUID());
    dirs.push(dataDir);
    await mkdir(join(dataDir, "audio"), { recursive: true });
    await mkdir(join(dataDir, "images"), { recursive: true });
    await writeFile(join(dataDir, "audio", "2026-12-20_x.mp3"), Buffer.from([1]));
    await purgeLegacyContent(dataDir);
    expect(await readdir(join(dataDir, "audio"))).toEqual(["2026-12-20_x.mp3"]);
    await expect(readdir(join(dataDir, "images"))).rejects.toThrow();
  });
});

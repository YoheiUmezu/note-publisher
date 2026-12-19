import { randomUUID } from "node:crypto";
import { access, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ContentBrief } from "../../worker/src/generator/content-brief";
import { buildEyecatchPrompt } from "../../worker/src/generator/prompt";
import type { AppConfig } from "../src/config";
import { parseContentBrief } from "../src/draft/brief";
import { createDraft } from "../src/draft/create";
import { runDraft } from "../src/draft/run";
import { hashBriefIdentity } from "../src/retention/ledger";
import { jpegBytes, validPayload } from "./fixtures";

const directories: string[] = [];
const secretBody = "SECRET_ARTICLE_BODY_SHOULD_NOT_PERSIST";

const brief: ContentBrief = {
  category: "04",
  theme: "Household bathing after work",
  angle: "Shared heat as quiet recovery",
  facts: [
    { claim: "Households often bathe in the evening after work.", sourceUrl: "https://example.com/a" },
    { claim: "The tub is reheated rather than emptied between baths.", sourceUrl: "https://example.com/b" },
    { claim: "A soak of about ten minutes is a common survey description.", sourceUrl: "https://example.com/c" },
  ],
  observations: ["The heat that remains is a kind of courtesy."],
  term: { romaji: "ofuro", kanji: "お風呂", gloss: "a deep household bath" },
  sceneKey: "steam above a wooden tub at dusk",
};

function config(dataDir: string, dryRun = false): AppConfig {
  return {
    host: "127.0.0.1",
    port: 8788,
    webhookSharedSecret: "a".repeat(64),
    notifyWebhookUrl: "",
    dataDir,
    headless: true,
    dryRun,
    autoRelogin: false,
    noteEmail: "",
    notePassword: "",
    sessionReauthCooldownMinutes: 360,
    noteDraftOnly: true,
    enablePublishConfirm: "",
    cloudflareAccountId: "account",
    cloudflareApiToken: "token",
    llmModel: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    imageModel: "@cf/black-forest-labs/flux-1-schnell",
    ttsModel: "@cf/deepgram/aura-2-en",
    ttsSpeaker: "athena",
    audioOutputDir: join(dataDir, "audio"),
  };
}

async function treeText(directory: string): Promise<string> {
  const names = await readdir(directory).catch(() => []);
  const chunks: string[] = [];
  for (const name of names) {
    const path = join(directory, name);
    const nested = await readdir(path).catch(() => null);
    if (nested) chunks.push(await treeText(path));
    else chunks.push(await readFile(path, "utf8").catch(() => ""));
  }
  return chunks.join("\n");
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe("local draft", () => {
  it("rejects a news topic and a brief with fewer than three sourced facts", () => {
    expect(() => parseContentBrief({ title: "Ofuro", url: "https://example.com/ofuro" })).toThrow();
    expect(() => parseContentBrief({ ...brief, facts: brief.facts.slice(0, 2) })).toThrow();
  });

  it("leaves no article body or image after a successful draft", async () => {
    const dataDir = join(process.cwd(), ".test-tmp", randomUUID());
    const tempDir = join(process.cwd(), ".test-tmp", randomUUID());
    directories.push(dataDir, tempDir);
    await mkdir(dataDir, { recursive: true });
    await mkdir(join(dataDir, "articles", "queue"), { recursive: true });
    await mkdir(join(dataDir, "images"), { recursive: true });
    await writeFile(join(dataDir, "articles", "queue", "old.json"), JSON.stringify({
      article: { bodyMarkdown: secretBody },
      meta: { topicUrl: "https://example.com/old" },
      draftUrl: "https://editor.note.com/notes/nold/edit/",
      postedAt: "2026-12-01T00:00:00.000Z",
    }));
    await writeFile(join(dataDir, "images", "old.jpg"), jpegBytes);
    await mkdir(tempDir, { recursive: true });
    const calls = { article: 0, image: 0, post: 0 };
    const imagePrompt = buildEyecatchPrompt(brief.sceneKey);
    const result = await createDraft(config(dataDir), brief, { run: async () => ({}) }, () => new Date("2026-12-17T00:00:00.000Z"), {
      tempDir,
      generateFromBrief: async (_ai, model, input, articleId) => {
        calls.article += 1;
        expect(model).toBe("@cf/meta/llama-3.3-70b-instruct-fp8-fast");
        expect(input).toEqual(brief);
        return {
          article: {
            version: "1",
            id: articleId,
            generatedAt: "2026-12-17T00:00:00.000Z",
            article: { ...validPayload.article, bodyMarkdown: secretBody, lead: secretBody },
            imagePrompt,
            meta: validPayload.meta,
          },
          noteBodyMarkdown: secretBody,
          metrics: {
            inputTokens: 1,
            outputTokens: 1,
            source: "measured",
            llmAttempts: 11,
            regenerationCount: 0,
            regenerationReasons: [],
            compression: { beforeChars: 1, afterChars: 1, beforeTokensEstimated: 1, afterTokensEstimated: 1 },
          },
        };
      },
      generateEyecatch: async (_ai, model, prompt) => {
        calls.image += 1;
        expect(model).toBe("@cf/black-forest-labs/flux-1-schnell");
        expect(prompt).toBe(imagePrompt);
        expect(prompt).not.toContain(brief.theme);
        expect(prompt).not.toContain(brief.facts[0]?.claim);
        return { image: { bytes: jpegBytes, width: 1024, height: 576 }, attempts: 1 };
      },
      post: async (_appConfig, prepared) => {
        calls.post += 1;
        expect(prepared.article.bodyMarkdown).toBe(secretBody);
        expect(await readFile(prepared.imagePath)).toEqual(Buffer.from(jpegBytes));
        return { exitCode: 0, draftUrl: "https://editor.note.com/notes/nofuro/edit/", errorText: null };
      },
    });

    expect(calls).toEqual({ article: 1, image: 1, post: 1 });
    expect(result).toMatchObject({
      draftUrl: "https://editor.note.com/notes/nofuro/edit/",
      status: "draft_saved",
      exitCode: 0,
      imageAttempts: 1,
    });
    expect(result).not.toHaveProperty("lead");
    expect(await readdir(tempDir)).toEqual([]);
    await expect(access(join(dataDir, "articles"))).rejects.toThrow();
    await expect(access(join(dataDir, "images"))).rejects.toThrow();
    const stored = await treeText(dataDir);
    expect(stored).not.toContain(secretBody);
    expect(stored).not.toContain(brief.theme);
    expect(stored).not.toContain(brief.facts[0]?.claim);
    expect(stored).toContain(hashBriefIdentity(brief.facts.map((fact) => fact.sourceUrl)));
    expect(stored).toContain("https://editor.note.com/notes/nofuro/edit/");
    expect(stored).not.toContain("https://example.com/a");
  });

  it("leaves no article body or image when posting fails", async () => {
    const dataDir = join(process.cwd(), ".test-tmp", randomUUID());
    const tempDir = join(process.cwd(), ".test-tmp", randomUUID());
    directories.push(dataDir, tempDir);
    await mkdir(dataDir, { recursive: true });
    await mkdir(tempDir, { recursive: true });
    const result = await createDraft(config(dataDir), brief, { run: async () => ({}) }, () => new Date("2026-12-17T00:00:00.000Z"), {
      tempDir,
      generateFromBrief: async (_ai, _model, _brief, articleId, generatedAt) => ({
        article: {
          version: "1",
          id: articleId,
          generatedAt,
          article: { ...validPayload.article, bodyMarkdown: secretBody },
          imagePrompt: buildEyecatchPrompt(brief.sceneKey),
          meta: { ...validPayload.meta, topicUrl: "https://example.com/ofuro" },
        },
        noteBodyMarkdown: secretBody,
        metrics: {
          inputTokens: 1,
          outputTokens: 1,
          source: "measured",
          llmAttempts: 1,
          regenerationCount: 0,
          regenerationReasons: [],
          compression: { beforeChars: 1, afterChars: 1, beforeTokensEstimated: 1, afterTokensEstimated: 1 },
        },
      }),
      generateEyecatch: async () => ({ image: { bytes: jpegBytes, width: 1024, height: 576 }, attempts: 1 }),
      post: async (_config, prepared) => {
        expect(await readFile(prepared.imagePath)).toEqual(Buffer.from(jpegBytes));
        return { exitCode: 1, draftUrl: null, errorText: "selector missing" };
      },
    });
    expect(result.status).toBe("post_failed");
    expect(await readdir(tempDir)).toEqual([]);
    await expect(access(join(dataDir, "images"))).rejects.toThrow();
    const stored = await treeText(dataDir);
    expect(stored).not.toContain(secretBody);
    expect(stored).not.toContain(brief.theme);
    expect(stored).toContain("post_failed");
    expect(stored).not.toContain("https://example.com/a");
  });

  for (const failing of [false, true]) {
    it(`${failing ? "still saves the draft when TTS fails" : "reports the saved audio path"}`, async () => {
      const dataDir = join(process.cwd(), ".test-tmp", randomUUID());
      const tempDir = join(process.cwd(), ".test-tmp", randomUUID());
      directories.push(dataDir, tempDir);
      await mkdir(tempDir, { recursive: true });
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const post = vi.fn(async () => ({ exitCode: 0, draftUrl: "https://editor.note.com/notes/naudio/edit/", errorText: null }));
      const result = await createDraft(config(dataDir), brief, { run: async () => ({}) }, () => new Date("2026-12-17T00:00:00.000Z"), {
        tempDir,
        generateFromBrief: async (_ai, _model, _brief, articleId, generatedAt) => ({
          article: {
            version: "1",
            id: articleId,
            generatedAt,
            article: validPayload.article,
            imagePrompt: buildEyecatchPrompt(brief.sceneKey),
            meta: validPayload.meta,
          },
          noteBodyMarkdown: "body",
          metrics: {
            inputTokens: 1, outputTokens: 1, source: "measured", llmAttempts: 1, regenerationCount: 0, regenerationReasons: [],
            compression: { beforeChars: 1, afterChars: 1, beforeTokensEstimated: 1, afterTokensEstimated: 1 },
          },
        }),
        generateEyecatch: async () => ({ image: { bytes: jpegBytes, width: 1024, height: 576 }, attempts: 1 }),
        synthesizeAudio: async (_ai, options) => {
          if (failing) throw new Error("Bearer secret-token tts exploded");
          expect(options.speaker).toBe("athena");
          const path = join(options.outputDir, "2026-12-17_test.mp3");
          await mkdir(options.outputDir, { recursive: true });
          await writeFile(path, Buffer.from([1]));
          return path;
        },
        post,
      });
      expect(post).toHaveBeenCalledTimes(1);
      expect(result.status).toBe("draft_saved");
      expect(result.exitCode).toBe(0);
      if (failing) {
        expect(result.audioPath).toBeNull();
        expect(warn).toHaveBeenCalled();
        expect(warn.mock.calls.join("\n")).not.toContain("secret-token");
      } else {
        expect(result.audioPath).toBe(join(dataDir, "audio", "2026-12-17_test.mp3"));
        expect(await readdir(join(dataDir, "audio"))).toEqual(["2026-12-17_test.mp3"]);
      }
      warn.mockRestore();
    });
  }

  it("does not generate again when the ledger already has a saved draft", async () => {
    const dataDir = join(process.cwd(), ".test-tmp", randomUUID());
    directories.push(dataDir);
    await mkdir(dataDir, { recursive: true });
    await writeFile(join(dataDir, "ledger.jsonl"), `${JSON.stringify({
      urlHash: hashBriefIdentity(brief.facts.map((fact) => fact.sourceUrl)),
      draftUrl: "https://editor.note.com/notes/nkeep/edit/",
      at: "2026-12-10T00:00:00.000Z",
      status: "draft_saved",
    })}\n`);
    const generateFromBrief = vi.fn();
    const result = await createDraft(config(dataDir), brief, { run: async () => ({}) }, () => new Date("2026-12-17T00:00:00.000Z"), {
      tempDir: dataDir,
      generateFromBrief,
      generateEyecatch: vi.fn(),
      post: vi.fn(),
    });
    expect(result.status).toBe("duplicate");
    expect(result.draftUrl).toBe("https://editor.note.com/notes/nkeep/edit/");
    expect(generateFromBrief).not.toHaveBeenCalled();
  });
});

describe("draft command", () => {
  it("deletes the brief file and does not print its theme or claims", async () => {
    const dataDir = join(process.cwd(), ".test-tmp", randomUUID());
    directories.push(dataDir);
    await mkdir(dataDir, { recursive: true });
    const briefPath = join(dataDir, "brief.json");
    await writeFile(briefPath, JSON.stringify(brief));
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const code = await runDraft(briefPath, {
      loadConfig: () => config(dataDir),
      createWorkersAi: () => ({ run: async () => ({}) }),
      createDraft: async () => ({
        id: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
        title: "Evening bath",
        draftUrl: "https://editor.note.com/notes/nofuro/edit/",
        exitCode: 0,
        status: "draft_saved",
        imageAttempts: 1,
      }),
    });
    expect(code).toBe(0);
    await expect(access(briefPath)).rejects.toThrow();
    expect(log.mock.calls.join("\n")).not.toContain(brief.theme);
    expect(log.mock.calls.join("\n")).not.toContain(brief.facts[0]?.claim);
    log.mockRestore();
  });
});

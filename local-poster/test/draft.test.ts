import { randomUUID } from "node:crypto";
import { access, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "../src/config";
import { createDraft } from "../src/draft/create";
import { runDraft } from "../src/draft/run";
import { parseTopic } from "../src/draft/topic";
import { hashTopicUrl } from "../src/retention/ledger";
import { jpegBytes, validPayload } from "./fixtures";

const directories: string[] = [];
const secretBody = "SECRET_ARTICLE_BODY_SHOULD_NOT_PERSIST";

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
  it("rejects a topic file without a description", () => {
    expect(() => parseTopic({ title: "Ofuro", url: "https://example.com/ofuro" })).toThrow();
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
    const topic = {
      title: validPayload.meta.topicTitle,
      url: validPayload.meta.topicUrl,
      source: validPayload.meta.source,
      publishedAt: "2026-12-16T05:00:00.000Z",
      description: secretBody,
    };
    const result = await createDraft(config(dataDir), topic, { run: async () => ({}) }, () => new Date("2026-12-17T00:00:00.000Z"), {
      tempDir,
      generateArticle: async (_ai, model, _topic, articleId) => {
        calls.article += 1;
        expect(model).toBe("@cf/meta/llama-3.3-70b-instruct-fp8-fast");
        return {
          article: {
            version: "1",
            id: articleId,
            generatedAt: "2026-12-17T00:00:00.000Z",
            article: { ...validPayload.article, bodyMarkdown: secretBody, lead: secretBody },
            imagePrompt: "fixed editorial still life",
            meta: validPayload.meta,
          },
          metrics: {
            inputTokens: 1,
            outputTokens: 1,
            source: "measured",
            llmAttempts: 6,
            regenerationCount: 0,
            regenerationReasons: [],
            compression: { beforeChars: 1, afterChars: 1, beforeTokensEstimated: 1, afterTokensEstimated: 1 },
          },
        };
      },
      generateEyecatch: async (_ai, model, prompt) => {
        calls.image += 1;
        expect(model).toBe("@cf/black-forest-labs/flux-1-schnell");
        expect(prompt).toBe("fixed editorial still life");
        return { image: { bytes: jpegBytes, width: 1024, height: 576 }, attempts: 1 };
      },
      post: async (_appConfig, prepared) => {
        calls.post += 1;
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
    expect(stored).toContain(hashTopicUrl(topic.url));
    expect(stored).toContain("https://editor.note.com/notes/nofuro/edit/");
    expect(stored).not.toContain(topic.url);
  });

  it("leaves no article body or image when posting fails", async () => {
    const dataDir = join(process.cwd(), ".test-tmp", randomUUID());
    const tempDir = join(process.cwd(), ".test-tmp", randomUUID());
    directories.push(dataDir, tempDir);
    await mkdir(dataDir, { recursive: true });
    await mkdir(tempDir, { recursive: true });
    const result = await createDraft(config(dataDir), {
      title: "Evening bath",
      url: "https://example.com/ofuro",
      source: "editorial-research",
      publishedAt: "2026-12-16T05:00:00.000Z",
      description: secretBody,
    }, { run: async () => ({}) }, () => new Date("2026-12-17T00:00:00.000Z"), {
      tempDir,
      generateArticle: async (_ai, _model, _topic, articleId, generatedAt) => ({
        article: {
          version: "1",
          id: articleId,
          generatedAt,
          article: { ...validPayload.article, bodyMarkdown: secretBody },
          imagePrompt: "fixed editorial still life",
          meta: { ...validPayload.meta, topicUrl: "https://example.com/ofuro" },
        },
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
    expect(stored).toContain("post_failed");
    expect(stored).not.toContain("https://example.com/ofuro");
  });

  it("does not generate again when the ledger already has a saved draft", async () => {
    const dataDir = join(process.cwd(), ".test-tmp", randomUUID());
    directories.push(dataDir);
    await mkdir(dataDir, { recursive: true });
    const topicUrl = "https://example.com/ofuro";
    await writeFile(join(dataDir, "ledger.jsonl"), `${JSON.stringify({
      urlHash: hashTopicUrl(topicUrl),
      draftUrl: "https://editor.note.com/notes/nkeep/edit/",
      at: "2026-12-10T00:00:00.000Z",
      status: "draft_saved",
    })}\n`);
    const generateArticle = vi.fn();
    const result = await createDraft(config(dataDir), {
      title: "Evening bath",
      url: topicUrl,
      source: "editorial-research",
      publishedAt: "2026-12-16T05:00:00.000Z",
      description: secretBody,
    }, { run: async () => ({}) }, () => new Date("2026-12-17T00:00:00.000Z"), {
      tempDir: dataDir,
      generateArticle,
      generateEyecatch: vi.fn(),
      post: vi.fn(),
    });
    expect(result.status).toBe("duplicate");
    expect(result.draftUrl).toBe("https://editor.note.com/notes/nkeep/edit/");
    expect(generateArticle).not.toHaveBeenCalled();
  });
});

describe("draft command", () => {
  it("deletes the topic file and does not print its description", async () => {
    const dataDir = join(process.cwd(), ".test-tmp", randomUUID());
    directories.push(dataDir);
    await mkdir(dataDir, { recursive: true });
    const topicPath = join(dataDir, "topic.json");
    await writeFile(topicPath, JSON.stringify({
      title: "Evening bath",
      url: "https://example.com/ofuro",
      source: "editorial-research",
      publishedAt: "2026-12-16T05:00:00.000Z",
      description: secretBody,
    }));
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const code = await runDraft(topicPath, {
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
    await expect(access(topicPath)).rejects.toThrow();
    expect(log.mock.calls.join("\n")).not.toContain(secretBody);
    log.mockRestore();
  });
});

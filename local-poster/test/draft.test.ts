import { access, mkdir, readdir, readFile, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AppConfig } from "../src/config";
import { createDraft } from "../src/draft/create";
import { parseTopic } from "../src/draft/topic";
import { markPosted, peekNextArticle } from "../src/queue/store";
import { jpegBytes, validPayload } from "./fixtures";

const directories: string[] = [];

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

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe("local draft", () => {
  it("rejects a topic file without a description", () => {
    expect(() => parseTopic({ title: "Ofuro", url: "https://example.com/ofuro" })).toThrow();
  });

  it("generates with the editorial model and FLUX, then drops the local article after posting", async () => {
    const dataDir = join(process.cwd(), ".test-tmp", randomUUID());
    directories.push(dataDir);
    await mkdir(dataDir, { recursive: true });
    const prompts: unknown[] = [];
    const result = await createDraft(config(dataDir), {
      title: validPayload.meta.topicTitle,
      url: validPayload.meta.topicUrl,
      source: validPayload.meta.source,
      publishedAt: "2026-12-16T05:00:00.000Z",
      description: "Evening bathing keeps one shared soak after the body is already washed.",
    }, { run: async () => ({}) }, () => new Date("2026-12-17T00:00:00.000Z"), {
      generateArticle: async (_ai, model, _topic, id) => {
        prompts.push(model);
        return {
          article: {
            version: "1",
            id,
            generatedAt: "2026-12-17T00:00:00.000Z",
            article: validPayload.article,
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
        prompts.push({ model, prompt, steps: 4 });
        return { image: { bytes: jpegBytes, width: 1024, height: 576 }, attempts: 1 };
      },
      post: async (appConfig) => {
        const queued = await peekNextArticle(appConfig.dataDir);
        if (!queued) return 1;
        await markPosted(appConfig.dataDir, queued.entry, queued.path, "https://editor.note.com/notes/nofuro/edit/");
        return 0;
      },
    });

    expect(prompts).toEqual([
      "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      { model: "@cf/black-forest-labs/flux-1-schnell", prompt: "fixed editorial still life", steps: 4 },
    ]);
    expect(result).toMatchObject({
      title: validPayload.article.title,
      draftUrl: "https://editor.note.com/notes/nofuro/edit/",
      status: "draft_saved",
      exitCode: 0,
      imageAttempts: 1,
    });
    expect(await readdir(join(dataDir, "articles", "queue"))).toEqual([]);
    const [month] = await readdir(join(dataDir, "articles", "posted"));
    const posted = await readdir(join(dataDir, "articles", "posted", month ?? ""));
    const receipt = JSON.parse(await readFile(join(dataDir, "articles", "posted", "2026-12", posted[0] ?? ""), "utf8"));
    expect(receipt.draftUrl).toBe("https://editor.note.com/notes/nofuro/edit/");
    expect(receipt.article).toBeUndefined();
    await expect(access(join(dataDir, "images", `${result.id}.jpg`))).rejects.toThrow();
  });

  it("writes nothing in dry-run mode", async () => {
    const dataDir = join(process.cwd(), ".test-tmp", randomUUID());
    directories.push(dataDir);
    await mkdir(dataDir, { recursive: true });
    const result = await createDraft(config(dataDir, true), {
      title: "Evening bath",
      url: "https://example.com/ofuro",
      source: "editorial-research",
      publishedAt: "2026-12-16T05:00:00.000Z",
      description: "A shared evening soak.",
    }, { run: async () => ({}) }, () => new Date("2026-12-17T00:00:00.000Z"), {
      generateArticle: async (_ai, _model, _topic, id, generatedAt) => ({
        article: {
          version: "1",
          id,
          generatedAt,
          article: validPayload.article,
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
      post: async () => {
        throw new Error("dry-run must not post");
      },
    });
    expect(result.status).toBe("dry_run");
    expect(await readdir(dataDir)).toEqual([]);
  });
});

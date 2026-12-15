import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/config";
import { runPipeline } from "../src/pipeline/orchestrator";
import type { PipelineDependencies } from "../src/pipeline/orchestrator";
import type { ArticleGenerationMetrics, RunMetrics } from "../src/types";
import { imageAsset, topic, validArticle } from "./fixtures";

vi.mock("../src/generator/image", () => ({ generateImage: vi.fn() }));

function memoryKv() {
  const values = new Map<string, string>();
  return {
    values,
    binding: {
      get: vi.fn(async (key: string, type?: string) => {
        const value = values.get(key) ?? null;
        return type === "json" && value ? JSON.parse(value) : value;
      }),
      put: vi.fn(async (key: string, value: string) => { values.set(key, value); }),
      delete: vi.fn(async (key: string) => { values.delete(key); }),
    } as unknown as KVNamespace,
  };
}

function environment(dryRun = false) {
  const kv = memoryKv();
  const env = {
    AI: { run: vi.fn() },
    KV: kv.binding,
    R2: { put: vi.fn(), head: vi.fn() } as unknown as R2Bucket,
    ENVIRONMENT: "test",
    LLM_MODEL: "model",
    IMAGE_MODEL: "image-model",
    NEWS_SOURCES_JSON: JSON.stringify([{ name: "test", url: "https://example.com/feed" }]),
    LOCAL_WEBHOOK_URL: "https://hook.example.com/api/v1/articles",
    LOCAL_WEBHOOK_SECRET: "a".repeat(64),
    R2_ACCOUNT_ID: "account",
    R2_ACCESS_KEY_ID: "access",
    R2_SECRET_ACCESS_KEY: "secret",
    R2_BUCKET_NAME: "bucket",
    DRY_RUN: dryRun ? "true" : "false",
  } as Env;
  return { env, kv };
}

const articleMetrics: ArticleGenerationMetrics = {
  inputTokens: 500,
  outputTokens: 1200,
  source: "estimated",
  llmAttempts: 2,
  regenerationCount: 1,
  regenerationReasons: ["structure: missing article"],
  compression: { beforeChars: 2000, afterChars: 800, beforeTokensEstimated: 500, afterTokensEstimated: 200 },
};

function dependencies() {
  return {
    crawlSources: vi.fn(async () => ({ topics: [topic], errors: [] })),
    generateArticle: vi.fn(async () => ({ article: validArticle, metrics: articleMetrics })),
    generateImage: vi.fn(async () => ({
      image: { bytes: new Uint8Array([1, 2, 3]), width: 1024, height: 576 },
      attempts: 1,
    })),
    uploadImage: vi.fn(async () => imageAsset),
    deliverArticle: vi.fn(async () => {}),
  } as unknown as PipelineDependencies;
}

describe("pipeline token records and dry run", () => {
  it("records unique metrics without consuming topics or causing delivery side effects", async () => {
    const { env, kv } = environment(true);
    const deps = dependencies();
    const state = await runPipeline(env, () => new Date("2026-12-15T00:00:00.000Z"), deps);
    expect(state.status).toBe("dry_run");
    expect(deps.uploadImage).not.toHaveBeenCalled();
    expect(deps.deliverArticle).not.toHaveBeenCalled();
    expect([...kv.values.keys()].filter((key) => key.startsWith("seen:url:"))).toEqual([]);
    const metricsKey = `run:metrics:${state.runId}`;
    const metrics = JSON.parse(kv.values.get(metricsKey) ?? "{}") as RunMetrics;
    expect(metrics).toMatchObject({
      runId: state.runId,
      status: "dry_run",
      inputTokens: 500,
      outputTokens: 1200,
      tokenUsageSource: "estimated",
      regenerationCount: 1,
      imageAttempts: 1,
    });
    expect(kv.values.get(metricsKey)).not.toContain(validArticle.article.bodyMarkdown);
    expect(kv.values.get(metricsKey)).not.toContain(imageAsset.url);
  });

  it("does not invoke AI or FLUX when no new topic exists", async () => {
    const { env } = environment(true);
    const deps = dependencies();
    vi.mocked(deps.crawlSources).mockResolvedValue({ topics: [], errors: [] });
    const state = await runPipeline(env, () => new Date("2026-12-15T00:00:00.000Z"), deps);
    expect(state.status).toBe("no_topic");
    expect(deps.generateArticle).not.toHaveBeenCalled();
    expect(deps.generateImage).not.toHaveBeenCalled();
  });

  it("calls generators once even when delivery retries internally", async () => {
    const { env } = environment(false);
    const deps = dependencies();
    vi.mocked(deps.deliverArticle).mockImplementation(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    const state = await runPipeline(env, () => new Date("2026-12-15T00:00:00.000Z"), deps);
    expect(state.status).toBe("posted");
    expect(deps.generateArticle).toHaveBeenCalledTimes(1);
    expect(deps.generateImage).toHaveBeenCalledTimes(1);
    expect(deps.deliverArticle).toHaveBeenCalledTimes(1);
  });
});

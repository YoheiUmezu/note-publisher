import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/config";
import {
  DEFAULT_LEAD_MAX_TOKENS,
  DEFAULT_SECTION_MAX_TOKENS,
  DEFAULT_TEMPERATURE,
  generateArticle,
} from "../src/generator/article";
import { compressTopic } from "../src/generator/material";
import { runPipeline } from "../src/pipeline/orchestrator";
import type { PipelineDependencies } from "../src/pipeline/orchestrator";
import type { RunMetrics, RunState, Topic } from "../src/types";
import { topic, validLead, validSectionBodies } from "./fixtures";

vi.mock("../src/generator/image", () => ({ generateImage: vi.fn() }));

const validationTopic: Topic = {
  ...topic,
  description: `A regional railway announced a seasonal pass for international visitors. ${"The announcement includes planning background for regional travel. ".repeat(80)} Tickets cost ¥5,800 from 2027-01-16 and each visit lasts 90 minutes.`,
};

function mockAi() {
  const sections = [...validSectionBodies];
  let leadAttempts = 0;
  return vi.fn(async (_model: string, request: { messages: Array<{ content: string }>; max_tokens?: number }) => {
    const system = request.messages[0]?.content ?? "";
    if (system.includes("article lead") || system.includes("corrected lead")) {
      leadAttempts += 1;
      if (leadAttempts === 1) {
        return { response: "{}", usage: { prompt_tokens: 40, completion_tokens: 10 } };
      }
      return { response: validLead, usage: { prompt_tokens: 50, completion_tokens: 70 } };
    }
    if (system.includes("editorial titles")) {
      return {
        response: "Quiet regional rail planning through a measured editorial lens today",
        usage: { prompt_tokens: 20, completion_tokens: 30 },
      };
    }
    return {
      response: sections.shift() ?? validSectionBodies[0]!,
      usage: { prompt_tokens: 80, completion_tokens: 180 },
    };
  });
}

function validationEnvironment() {
  const values = new Map<string, string>();
  const transitions: RunState[] = [];
  const kv = {
    get: vi.fn(async (key: string, type?: string) => {
      const value = values.get(key) ?? null;
      return type === "json" && value ? JSON.parse(value) : value;
    }),
    put: vi.fn(async (key: string, value: string) => {
      values.set(key, value);
      if (key === "run:state") transitions.push(JSON.parse(value) as RunState);
    }),
    delete: vi.fn(),
  } as unknown as KVNamespace;
  const ai = { run: mockAi() };
  const env = {
    AI: ai,
    KV: kv,
    R2: { put: vi.fn(), head: vi.fn() } as unknown as R2Bucket,
    ENVIRONMENT: "validation",
    LLM_MODEL: "model",
    IMAGE_MODEL: "image-model",
    NEWS_SOURCES_JSON: JSON.stringify([{ name: "validation", url: "https://example.com/feed" }]),
    LOCAL_WEBHOOK_URL: "https://hook.invalid/api/v1/articles",
    LOCAL_WEBHOOK_SECRET: "validation-only",
    R2_ACCOUNT_ID: "validation",
    R2_ACCESS_KEY_ID: "validation",
    R2_SECRET_ACCESS_KEY: "validation",
    R2_BUCKET_NAME: "validation",
    DRY_RUN: "true",
    LLM_TEMPERATURE: "0.35",
    LLM_LEAD_MAX_TOKENS: "150",
    LLM_SECTION_MAX_TOKENS: "450",
    LLM_TITLE_MAX_TOKENS: "80",
  } as Env;
  return { env, values, transitions, ai };
}

describe("sanitized dry-run validation", () => {
  it("reports article, token, repair, compression, and state details without side effects", async () => {
    const { env, values, transitions, ai } = validationEnvironment();
    const uploadImage = vi.fn();
    const deliverArticle = vi.fn();
    const dependencies = {
      crawlSources: vi.fn(async () => ({ topics: [validationTopic], errors: [] })),
      generateArticle,
      generateImage: vi.fn(async () => ({
        image: { bytes: new Uint8Array([1, 2, 3]), width: 1024, height: 576 },
        attempts: 1,
      })),
      uploadImage,
      deliverArticle,
    } as unknown as PipelineDependencies;
    const state = await runPipeline(env, () => new Date("2026-12-15T00:00:00.000Z"), dependencies);
    const metrics = JSON.parse(values.get(`run:metrics:${state.runId}`) ?? "{}") as RunMetrics;
    const compression = compressTopic(validationTopic);
    const report = {
      article: { title: metrics.articleTitle, status: state.status },
      tokens: {
        input: metrics.inputTokens,
        output: metrics.outputTokens,
        source: metrics.tokenUsageSource,
        leadMaxTokens: DEFAULT_LEAD_MAX_TOKENS,
        sectionMaxTokens: DEFAULT_SECTION_MAX_TOKENS,
        temperature: DEFAULT_TEMPERATURE,
      },
      regeneration: { count: metrics.regenerationCount, reasons: metrics.regenerationReasons },
      compression: {
        ...metrics.compression,
        sampleBefore: compression.sample.before,
        sampleAfter: compression.sample.after,
        retainedNumbers: compression.material.importantNumbers,
      },
      transitions: transitions.map((item) => item.status),
      sideEffects: { webhook: false, queue: false, seenUrl: false, r2Upload: false },
    };
    console.log(JSON.stringify(report, null, 2));
    expect(state.status).toBe("dry_run");
    expect(metrics.inputTokens).toBeGreaterThan(0);
    expect(metrics.outputTokens).toBeGreaterThan(0);
    expect(metrics.tokenUsageSource).toBe("measured");
    expect(metrics.regenerationCount).toBe(1);
    expect(metrics.regenerationReasons[0]).toContain("lead:");
    expect(transitions.at(-1)?.status).toBe("dry_run");
    expect(uploadImage).not.toHaveBeenCalled();
    expect(deliverArticle).not.toHaveBeenCalled();
    expect([...values.keys()].filter((key) => key.startsWith("seen:url:"))).toEqual([]);
    // lead fail + lead ok + 4 sections + title = 7
    expect(ai.run).toHaveBeenCalledTimes(7);
    expect(ai.run.mock.calls[0]?.[1]).toMatchObject({ max_tokens: DEFAULT_LEAD_MAX_TOKENS, temperature: DEFAULT_TEMPERATURE });
    expect(ai.run.mock.calls.some((call) => call[1]?.max_tokens === DEFAULT_SECTION_MAX_TOKENS)).toBe(true);
  });
});

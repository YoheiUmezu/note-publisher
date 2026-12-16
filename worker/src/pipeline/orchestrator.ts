import { ulid } from "ulid";
import { parseNewsSources } from "../config";
import type { Env } from "../config";
import { uploadImage } from "../delivery/r2";
import { deliverArticle } from "../delivery/webhook";
import {
  DEFAULT_LEAD_MAX_TOKENS,
  DEFAULT_SECTION_MAX_TOKENS,
  DEFAULT_TEMPERATURE,
  DEFAULT_TITLE_MAX_TOKENS,
  generateArticle,
} from "../generator/article";
import type { GenerationOptions } from "../generator/article";
import { generateImage } from "../generator/image";
import { filterEditorialTopics } from "../generator/editorial-constraints";
import { crawlSources } from "./crawler";
import { filterUnseen, markSeen } from "./dedup";
import { notify } from "./notify";
import { pickLatest } from "./scorer";
import type { RunMetrics, RunState, TokenUsageSource } from "../types";

export interface PipelineDependencies {
  crawlSources: typeof crawlSources;
  generateArticle: typeof generateArticle;
  generateImage: typeof generateImage;
  uploadImage: typeof uploadImage;
  deliverArticle: typeof deliverArticle;
}

const defaultDependencies: PipelineDependencies = {
  crawlSources,
  generateArticle,
  generateImage,
  uploadImage,
  deliverArticle,
};

function initialMetrics(state: RunState): RunMetrics {
  return {
    runId: state.runId,
    startedAt: state.startedAt,
    articleId: null,
    articleTitle: null,
    status: state.status,
    dryRun: state.dryRun,
    inputTokens: 0,
    outputTokens: 0,
    tokenUsageSource: "estimated",
    llmAttempts: 0,
    regenerationCount: 0,
    regenerationReasons: [],
    imageAttempts: 0,
    compression: null,
  };
}

function parseBoundedNumber(
  value: string | undefined,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= minimum && parsed <= maximum ? parsed : fallback;
}

function generationOptions(env: Env): GenerationOptions {
  const sectionFromLegacy = env.LLM_MAX_TOKENS !== undefined
    ? parseBoundedNumber(env.LLM_MAX_TOKENS, DEFAULT_SECTION_MAX_TOKENS, 200, 4000)
    : undefined;
  return {
    temperature: parseBoundedNumber(env.LLM_TEMPERATURE, DEFAULT_TEMPERATURE, 0.3, 0.4),
    leadMaxTokens: parseBoundedNumber(env.LLM_LEAD_MAX_TOKENS, DEFAULT_LEAD_MAX_TOKENS, 80, 300),
    sectionMaxTokens: parseBoundedNumber(
      env.LLM_SECTION_MAX_TOKENS,
      sectionFromLegacy ?? DEFAULT_SECTION_MAX_TOKENS,
      200,
      800,
    ),
    titleMaxTokens: parseBoundedNumber(env.LLM_TITLE_MAX_TOKENS, DEFAULT_TITLE_MAX_TOKENS, 40, 120),
  };
}

export async function runPipeline(
  env: Env,
  now = () => new Date(),
  dependencies: PipelineDependencies = defaultDependencies,
): Promise<RunState> {
  const startedAt = now().toISOString();
  const dryRun = env.DRY_RUN === "true";
  const previous = await env.KV.get<RunState>("run:state", "json");
  if (previous?.status === "running") {
    await notify(env, {
      code: "STALE_RUNNING",
      level: "warn",
      articleId: previous.articleId ?? undefined,
      reason: `Previous run started at ${previous.startedAt} is still marked running.`,
      nextAction: "Inspect the previous run with wrangler tail; this run will continue.",
    });
  }

  let state: RunState = {
    runId: ulid(),
    status: "running",
    startedAt,
    articleId: null,
    error: null,
    dryRun,
  };
  let metrics = initialMetrics(state);
  const saveState = async () => {
    await env.KV.put("run:state", JSON.stringify(state));
    await env.KV.put(`run:metrics:${state.runId}`, JSON.stringify(metrics));
  };
  await saveState();

  try {
    const sources = parseNewsSources(env.NEWS_SOURCES_JSON);
    const { topics, errors } = await dependencies.crawlSources(sources);
    if (errors.length > 0) console.warn("Some news sources failed", errors);
    if (topics.length === 0 && errors.length === sources.length) {
      throw new Error(`All news sources failed: ${errors.join("; ")}`);
    }
    const topic = pickLatest(filterEditorialTopics(await filterUnseen(env.KV, topics)));
    if (!topic) {
      state = { ...state, status: "no_topic" };
      metrics = { ...metrics, status: state.status };
      await saveState();
      return state;
    }

    const articleId = ulid();
    state = { ...state, articleId };
    metrics = { ...metrics, articleId };
    await saveState();
    const generated = await dependencies.generateArticle(
      env.AI,
      env.LLM_MODEL,
      topic,
      articleId,
      startedAt,
      generationOptions(env),
    );
    const article = generated.article;
    const source: TokenUsageSource = generated.metrics.source;
    metrics = {
      ...metrics,
      articleTitle: article.article.title,
      inputTokens: generated.metrics.inputTokens,
      outputTokens: generated.metrics.outputTokens,
      tokenUsageSource: source,
      llmAttempts: generated.metrics.llmAttempts,
      regenerationCount: generated.metrics.regenerationCount,
      regenerationReasons: generated.metrics.regenerationReasons,
      compression: generated.metrics.compression,
    };
    await saveState();

    const width = Number(env.IMAGE_WIDTH ?? 1024);
    const height = Number(env.IMAGE_HEIGHT ?? 576);
    const generatedImage = await dependencies.generateImage(env.AI, env.IMAGE_MODEL, article.imagePrompt, width, height);
    metrics = { ...metrics, imageAttempts: generatedImage.attempts };
    await saveState();

    if (dryRun) {
      state = { ...state, status: "dry_run", error: null };
      metrics = { ...metrics, status: state.status };
      await saveState();
      return state;
    }

    const image = await dependencies.uploadImage(env, articleId, startedAt, generatedImage.image);
    await dependencies.deliverArticle(env, article, image);
    await markSeen(env.KV, topic, startedAt);
    state = { ...state, status: "posted", error: null };
    metrics = { ...metrics, status: state.status };
    await saveState();
    return state;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    state = { ...state, status: "failed", error: reason };
    metrics = { ...metrics, status: state.status };
    await saveState();
    await notify(env, {
      code: "WORKER_RUN_FAILED",
      level: "critical",
      articleId: state.articleId ?? undefined,
      reason,
      nextAction: "Inspect run:state and trace the failure with wrangler tail.",
    });
    return state;
  }
}

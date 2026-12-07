import { ulid } from "ulid";
import { parseNewsSources } from "../config";
import type { Env } from "../config";
import { uploadImage } from "../delivery/r2";
import { deliverArticle } from "../delivery/webhook";
import { generateArticle } from "../generator/article";
import { generateImage } from "../generator/image";
import { crawlSources } from "./crawler";
import { filterUnseen, markSeen } from "./dedup";
import { notify } from "./notify";
import { pickLatest } from "./scorer";
import type { RunState } from "../types";

export async function runPipeline(env: Env, now = () => new Date()): Promise<RunState> {
  const startedAt = now().toISOString();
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

  let state: RunState = { status: "running", startedAt, articleId: null, error: null };
  await env.KV.put("run:state", JSON.stringify(state));

  try {
    const sources = parseNewsSources(env.NEWS_SOURCES_JSON);
    const { topics, errors } = await crawlSources(sources);
    if (errors.length > 0) console.warn("Some news sources failed", errors);
    if (topics.length === 0 && errors.length === sources.length) {
      throw new Error(`All news sources failed: ${errors.join("; ")}`);
    }
    const topic = pickLatest(await filterUnseen(env.KV, topics));
    if (!topic) {
      state = { ...state, status: "no_topic" };
      await env.KV.put("run:state", JSON.stringify(state));
      return state;
    }

    const articleId = ulid();
    state = { ...state, articleId };
    await env.KV.put("run:state", JSON.stringify(state));
    const article = await generateArticle(env.AI, env.LLM_MODEL, topic, articleId, startedAt);
    const width = Number(env.IMAGE_WIDTH ?? 1024);
    const height = Number(env.IMAGE_HEIGHT ?? 576);
    const generatedImage = await generateImage(env.AI, env.IMAGE_MODEL, article.imagePrompt, width, height);
    const image = await uploadImage(env, articleId, startedAt, generatedImage);
    await deliverArticle(env, article, image);
    await markSeen(env.KV, topic, startedAt);
    state = { ...state, status: "posted", error: null };
    await env.KV.put("run:state", JSON.stringify(state));
    return state;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    state = { ...state, status: "failed", error: reason };
    await env.KV.put("run:state", JSON.stringify(state));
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

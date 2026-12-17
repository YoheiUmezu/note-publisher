import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { ulid } from "ulid";
import { generateArticle } from "../../../worker/src/generator/article";
import type { AiRunner, Topic } from "../../../worker/src/types";
import { generateFluxEyecatch } from "../ai/eyecatch";
import type { AppConfig } from "../config";
import { runPost } from "../poster/post";
import { enqueueArticle, queueFilename, saveDownloadedImage } from "../queue/store";

export interface DraftResult {
  id: string;
  title: string;
  lead: string;
  draftUrl: string | null;
  exitCode: number;
  status: "dry_run" | "draft_saved" | "post_failed";
  imageAttempts: number;
}

interface DraftDependencies {
  generateArticle: typeof generateArticle;
  generateEyecatch: typeof generateFluxEyecatch;
  post: (config: AppConfig) => Promise<number>;
}

const defaultDependencies: DraftDependencies = {
  generateArticle,
  generateEyecatch: generateFluxEyecatch,
  post: runPost,
};

async function readDraftUrl(dataDir: string, id: string, topicUrl: string): Promise<string | null> {
  const filename = queueFilename(id, topicUrl);
  const postedDir = join(dataDir, "articles", "posted");
  const months = await readdir(postedDir).catch(() => []);
  for (const month of months) {
    try {
      const receipt = JSON.parse(await readFile(join(postedDir, month, filename), "utf8")) as { draftUrl?: string };
      if (receipt.draftUrl) return receipt.draftUrl;
    } catch {
      // A month directory may not contain this receipt.
    }
  }
  return null;
}

export async function createDraft(
  config: AppConfig,
  topic: Topic,
  ai: AiRunner,
  now = () => new Date(),
  dependencies: DraftDependencies = defaultDependencies,
): Promise<DraftResult> {
  const generatedAt = now().toISOString();
  const id = ulid();
  const generated = await dependencies.generateArticle(
    ai,
    config.llmModel,
    topic,
    id,
    generatedAt,
    { temperature: 0.35, leadMaxTokens: 150, sectionMaxTokens: 450, titleMaxTokens: 80 },
  );
  const eyecatch = await dependencies.generateEyecatch(ai, config.imageModel, generated.article.imagePrompt);
  const article = generated.article.article;
  if (config.dryRun) {
    return {
      id,
      title: article.title,
      lead: article.lead,
      draftUrl: null,
      exitCode: 0,
      status: "dry_run",
      imageAttempts: eyecatch.attempts,
    };
  }

  await saveDownloadedImage(config.dataDir, id, eyecatch.image.bytes);
  await enqueueArticle(config.dataDir, id, {
    version: "1",
    article,
    image: {
      r2Key: `local/${id}.jpg`,
      url: "https://example.invalid/local-flux-eyecatch.jpg",
      width: eyecatch.image.width,
      height: eyecatch.image.height,
      bytes: eyecatch.image.bytes.byteLength,
    },
    meta: generated.article.meta,
  }, generatedAt);

  const exitCode = await dependencies.post(config);
  const draftUrl = exitCode === 0 ? await readDraftUrl(config.dataDir, id, topic.url) : null;
  return {
    id,
    title: article.title,
    lead: article.lead,
    draftUrl,
    exitCode,
    status: exitCode === 0 ? "draft_saved" : "post_failed",
    imageAttempts: eyecatch.attempts,
  };
}

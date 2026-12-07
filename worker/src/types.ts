import type { z } from "zod";
import type { generatedArticleSchema } from "./generator/schema";

export interface AiRunner {
  run(model: string, options: Record<string, unknown>): Promise<unknown>;
}

export interface Topic {
  title: string;
  url: string;
  source: string;
  publishedAt: string;
  description: string;
}

export interface NewsSource {
  name: string;
  url: string;
}

export type GeneratedArticle = z.infer<typeof generatedArticleSchema>;

export interface ImageAsset {
  r2Key: string;
  url: string;
  width: number;
  height: number;
  bytes: number;
}

export interface ArticleDeliveryPayload {
  version: "1";
  article: GeneratedArticle["article"];
  image: ImageAsset;
  meta: GeneratedArticle["meta"];
}

export type RunStatus = "running" | "posted" | "no_topic" | "failed";

export interface RunState {
  status: RunStatus;
  startedAt: string;
  articleId: string | null;
  error: string | null;
}

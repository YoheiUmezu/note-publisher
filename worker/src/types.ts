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

export interface CompressedTopicMaterial {
  title: string;
  url: string;
  source: string;
  publishedAt: string;
  summary: string;
  importantNumbers: string[];
}

export interface CompressionMetrics {
  beforeChars: number;
  afterChars: number;
  beforeTokensEstimated: number;
  afterTokensEstimated: number;
}

export interface CompressionSample {
  before: string;
  after: string;
}

export interface CompressedTopic {
  material: CompressedTopicMaterial;
  metrics: CompressionMetrics;
  sample: CompressionSample;
}

export type TokenUsageSource = "measured" | "estimated" | "mixed";

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  source: TokenUsageSource;
}

export interface ArticleGenerationMetrics extends TokenUsage {
  llmAttempts: number;
  regenerationCount: number;
  regenerationReasons: string[];
  compression: CompressionMetrics;
}

export interface ArticleGenerationResult {
  article: GeneratedArticle;
  metrics: ArticleGenerationMetrics;
}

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

export type RunStatus = "running" | "posted" | "no_topic" | "failed" | "dry_run";

export interface RunState {
  runId: string;
  status: RunStatus;
  startedAt: string;
  articleId: string | null;
  error: string | null;
  dryRun: boolean;
}

export interface RunMetrics {
  runId: string;
  startedAt: string;
  articleId: string | null;
  articleTitle: string | null;
  status: RunStatus;
  dryRun: boolean;
  inputTokens: number;
  outputTokens: number;
  tokenUsageSource: TokenUsageSource;
  llmAttempts: number;
  regenerationCount: number;
  regenerationReasons: string[];
  imageAttempts: number;
  compression: CompressionMetrics | null;
}

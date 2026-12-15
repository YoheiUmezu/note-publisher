import { z } from "zod";
import { aiArticleSchema, articleJsonSchema, generatedArticleSchema } from "./schema";
import type { AiArticle } from "./schema";
import { compressTopic, estimateTokens } from "./material";
import { buildUserPrompt, EYECATCH_IMAGE_PROMPT, OUTPUT_REQUIREMENTS, REPAIR_SYSTEM_PROMPT, SYSTEM_PROMPT } from "./prompt";
import type {
  AiRunner,
  ArticleGenerationResult,
  CompressedTopic,
  GeneratedArticle,
  TokenUsageSource,
  Topic,
} from "../types";

export const DEFAULT_MAX_TOKENS = 3200;
export const MAX_LLM_RETRIES = 2;

interface Message {
  role: "system" | "user";
  content: string;
}

type RepairKind = "structure" | "content";

export function extractJson(raw: string): unknown {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)\s*```/iu);
  const candidate = fenced?.[1]?.trim() ?? raw.trim();
  try {
    return JSON.parse(candidate);
  } catch (error) {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(candidate.slice(start, end + 1));
    throw error;
  }
}

function responseText(response: unknown): string {
  if (typeof response === "string") return response;
  if (typeof response === "object" && response !== null && "response" in response) {
    const value = response.response;
    return typeof value === "string" ? value : JSON.stringify(value);
  }
  return JSON.stringify(response) ?? "";
}

function numberField(value: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const candidate = value[key];
    if (typeof candidate === "number" && Number.isFinite(candidate) && candidate >= 0) return candidate;
  }
  return null;
}

function measuredUsage(response: unknown): { inputTokens: number; outputTokens: number } | null {
  if (typeof response !== "object" || response === null || !("usage" in response)) return null;
  const usage = response.usage;
  if (typeof usage !== "object" || usage === null) return null;
  const record = usage as Record<string, unknown>;
  const inputTokens = numberField(record, ["prompt_tokens", "input_tokens"]);
  const outputTokens = numberField(record, ["completion_tokens", "output_tokens"]);
  return inputTokens !== null && outputTokens !== null ? { inputTokens, outputTokens } : null;
}

function shortValidationError(error: unknown): string {
  if (error instanceof z.ZodError) {
    return error.issues.slice(0, 6).map((issue) =>
      `${issue.path.join(".") || "root"} ${issue.code}: ${issue.message}`,
    ).join("; ").slice(0, 1000);
  }
  return (error instanceof Error ? error.message : String(error)).slice(0, 1000);
}

function repairKind(error: unknown): RepairKind {
  if (error instanceof z.ZodError) {
    return error.issues.some((issue) =>
      issue.path.includes("bodyMarkdown") || issue.path.includes("lead") || issue.code === "custom",
    ) ? "content" : "structure";
  }
  return "structure";
}

function repairMessages(
  kind: RepairKind,
  raw: string,
  reason: string,
  compressed: CompressedTopic,
): Message[] {
  const allowed = {
    urls: [compressed.material.url],
    titles: [compressed.material.title],
    importantNumbers: compressed.material.importantNumbers,
  };
  return [
    { role: "system", content: REPAIR_SYSTEM_PROMPT },
    {
      role: "user",
      content: JSON.stringify({
        instruction: kind === "structure"
          ? "Repair this JSON. Use only the allowed values; do not add facts, URLs, titles, or numbers."
          : "Recompose a complete article JSON from the compressed material. Do not patch length by repeating text. Use only the allowed values and supplied material.",
        ...(kind === "structure" ? {
          invalidOutput: raw.slice(0, 16_000),
          invalidOutputTruncated: raw.length > 16_000,
        } : {}),
        validationError: reason,
        requirements: OUTPUT_REQUIREMENTS,
        allowed,
        ...(kind === "content" ? { compressedMaterial: compressed.material } : {}),
      }),
    },
  ];
}

function sourceTitle(value: string): string {
  return value.replaceAll("[", "\\[").replaceAll("]", "\\]");
}

export function completeArticle(aiArticle: AiArticle, topic: Topic, id: string, generatedAt: string): GeneratedArticle {
  const source = { title: topic.title, url: topic.url };
  const bodyMarkdown = `${aiArticle.article.bodyMarkdown.trim()}\n\n## Sources:\n\n- [${sourceTitle(topic.title)}](<${topic.url}>)`;
  return generatedArticleSchema.parse({
    version: "1",
    id,
    generatedAt,
    article: {
      ...aiArticle.article,
      bodyMarkdown,
      sources: [source],
    },
    imagePrompt: EYECATCH_IMAGE_PROMPT,
    meta: { topicUrl: topic.url, topicTitle: topic.title, source: topic.source },
  });
}

function normalizeLeadFormatting(value: unknown): unknown {
  if (typeof value !== "object" || value === null || !("article" in value)) return value;
  const article = value.article;
  if (typeof article !== "object" || article === null || !("lead" in article) || typeof article.lead !== "string") return value;
  const lead = article.lead.trim()
    .replace(/^\*\*(Bottom line:|TL;DR:)\*\*\s*/u, "$1 ")
    .replace(/^(Bottom line|TL;DR)\s*[—–-]\s*/u, "$1: ")
    .replace(/^(Bottom line|TL;DR)\s*:\s*/u, "$1: ");
  return { ...value, article: { ...article, lead } };
}

function requestOptions(messages: Message[], maxTokens: number) {
  return {
    messages,
    max_tokens: maxTokens,
    temperature: 0.1,
    response_format: { type: "json_schema", json_schema: articleJsonSchema },
  };
}

function estimatedInputTokens(messages: Message[]): number {
  return estimateTokens(JSON.stringify(messages)) + estimateTokens(JSON.stringify(articleJsonSchema));
}

export async function generateArticle(
  ai: AiRunner,
  model: string,
  topic: Topic,
  id: string,
  generatedAt: string,
  maxTokens = DEFAULT_MAX_TOKENS,
): Promise<ArticleGenerationResult> {
  const compressed = compressTopic(topic);
  let messages: Message[] = [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: buildUserPrompt(compressed.material, generatedAt) },
  ];
  let inputTokens = 0;
  let outputTokens = 0;
  let measuredCalls = 0;
  const regenerationReasons: string[] = [];
  let lastError = "";

  for (let attempt = 0; attempt <= MAX_LLM_RETRIES; attempt += 1) {
    const options = requestOptions(messages, maxTokens);
    const response = await ai.run(model, options);
    const raw = responseText(response);
    const usage = measuredUsage(response);
    inputTokens += usage?.inputTokens ?? estimatedInputTokens(messages);
    outputTokens += usage?.outputTokens ?? estimateTokens(raw);
    if (usage) measuredCalls += 1;

    try {
      const parsed = aiArticleSchema.parse(normalizeLeadFormatting(extractJson(raw)));
      const article = completeArticle(parsed, topic, id, generatedAt);
      const source: TokenUsageSource = measuredCalls === 0
        ? "estimated"
        : measuredCalls === attempt + 1 ? "measured" : "mixed";
      return {
        article,
        metrics: {
          inputTokens,
          outputTokens,
          source,
          llmAttempts: attempt + 1,
          regenerationCount: attempt,
          regenerationReasons,
          compression: compressed.metrics,
        },
      };
    } catch (error) {
      const reason = shortValidationError(error);
      const kind = repairKind(error);
      lastError = `${kind}: ${reason}`;
      if (attempt < MAX_LLM_RETRIES) {
        regenerationReasons.push(lastError.slice(0, 500));
        messages = repairMessages(kind, raw, reason, compressed);
      }
    }
  }

  throw new Error(`Article generation failed after ${MAX_LLM_RETRIES + 1} attempts: ${lastError}`);
}

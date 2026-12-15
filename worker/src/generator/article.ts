import { z } from "zod";
import { countWords, generatedArticleSchema, markdownArticleSchema } from "./schema";
import type { MarkdownArticle } from "./schema";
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

function responseText(response: unknown): string {
  if (typeof response === "string") return response;
  if (typeof response === "object" && response !== null && "response" in response) {
    const value = response.response;
    return typeof value === "string" ? value : String(value ?? "");
  }
  return "";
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
  if (!(error instanceof z.ZodError)) return "structure";
  const missingContent = error.issues.some((issue) =>
    ["bodyMarkdown", "lead"].some((field) => issue.path.includes(field)) &&
    ["too_small", "invalid_type"].includes(issue.code),
  );
  if (missingContent) return "structure";
  return error.issues.some((issue) =>
    issue.path.includes("bodyMarkdown") || issue.path.includes("lead") || issue.code === "custom",
  ) ? "content" : "structure";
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
          ? "Repair this Markdown article. Use only the allowed values; do not add facts, URLs, titles, or numbers."
          : "Recompose a complete Markdown article from the compressed material. Do not patch length by repeating text. Use only the allowed values and supplied material.",
        ...(kind === "structure" ? {
          invalidMarkdown: raw.slice(0, 16_000),
          invalidMarkdownTruncated: raw.length > 16_000,
        } : {}),
        validationError: reason,
        requirements: OUTPUT_REQUIREMENTS,
        allowed,
        ...(kind === "content" ? { compressedMaterial: compressed.material } : {}),
      }),
    },
  ];
}

function normalizeLead(value: string): string {
  return value.trim()
    .replace(/^\*\*(Bottom line:|TL;DR:)\*\*\s*/u, "$1 ")
    .replace(/^(Bottom line|TL;DR)\s*[—–-]\s*/u, "$1: ")
    .replace(/^(Bottom line|TL;DR)\s*:\s*/u, "$1: ");
}

export function extractMarkdownArticle(raw: string): MarkdownArticle {
  const fenced = raw.trim().match(/^```(?:markdown|md)?\s*([\s\S]*?)\s*```$/iu);
  const candidate = (fenced?.[1] ?? raw).trim();
  const blocks = candidate.split(/\n\s*\n/u).map((block) => block.trim()).filter(Boolean);
  if (blocks[0]?.startsWith("# ")) blocks.shift();
  const sourcesIndex = blocks.findIndex((block) => /^#{1,3}\s*Sources:/u.test(block));
  if (sourcesIndex >= 0) blocks.splice(sourcesIndex);
  const lead = normalizeLead(blocks.shift() ?? "");
  return { lead, bodyMarkdown: blocks.join("\n\n").trim() };
}

function truncateTitle(value: string): string {
  if (value.length <= 100) return value;
  const candidate = value.slice(0, 99);
  const wordBoundary = candidate.lastIndexOf(" ");
  return `${candidate.slice(0, wordBoundary >= 60 ? wordBoundary : 99).trimEnd()}…`;
}

export function buildEditorialTitle(topicTitle: string): string {
  const clean = topicTitle.replace(/\s+/gu, " ").trim();
  if (clean.length >= 60) return truncateTitle(clean);
  const branded = `${clean} | JAPAN, THROUGH HER`;
  if (branded.length >= 60) return truncateTitle(branded);
  return truncateTitle(`${clean} — A quiet editorial perspective on beauty and everyday life`);
}

export function buildHashtags(topic: Topic): string[] {
  const text = `${topic.title} ${topic.description}`.toLowerCase();
  if (/skin|beauty|cream|ceramide|cosmetic|fragrance|body/u.test(text)) {
    return ["beauty", "skincare", "slowbeauty", "japan"];
  }
  if (/style|fashion|dress|design|colour|color|aesthetic/u.test(text)) {
    return ["style", "aesthetics", "japan", "quietluxury"];
  }
  if (/culture|tradition|festival|gift|custom/u.test(text)) {
    return ["culture", "traditions", "japan", "everydayjapan"];
  }
  return ["japan", "everydayjapan", "slowliving", "culture"];
}

function sourceTitle(value: string): string {
  return value.replaceAll("[", "\\[").replaceAll("]", "\\]");
}

export function completeArticle(markdown: MarkdownArticle, topic: Topic, id: string, generatedAt: string): GeneratedArticle {
  const source = { title: topic.title, url: topic.url };
  const bodyMarkdown = `${markdown.bodyMarkdown.trim()}\n\n## Sources:\n\n- [${sourceTitle(topic.title)}](<${topic.url}>)`;
  return generatedArticleSchema.parse({
    version: "1",
    id,
    generatedAt,
    article: {
      title: buildEditorialTitle(topic.title),
      lead: markdown.lead,
      bodyMarkdown,
      hashtags: buildHashtags(topic),
      estimatedReadMinutes: Math.max(1, Math.min(30, Math.round(countWords(bodyMarkdown) / 200))),
      sources: [source],
    },
    imagePrompt: EYECATCH_IMAGE_PROMPT,
    meta: { topicUrl: topic.url, topicTitle: topic.title, source: topic.source },
  });
}

function requestOptions(messages: Message[], maxTokens: number) {
  return {
    messages,
    max_tokens: maxTokens,
    temperature: 0.1,
  };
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
    inputTokens += usage?.inputTokens ?? estimateTokens(JSON.stringify(messages));
    outputTokens += usage?.outputTokens ?? estimateTokens(raw);
    if (usage) measuredCalls += 1;

    try {
      const markdown = markdownArticleSchema.parse(extractMarkdownArticle(raw));
      const article = completeArticle(markdown, topic, id, generatedAt);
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

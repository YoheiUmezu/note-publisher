import { z } from "zod";
import { buildEditorialBrief } from "./brief";
import type { EditorialBrief, SectionBrief } from "./brief";
import { hedgeCount, isEditorialEligibleTopic } from "./editorial-constraints";
import { compressTopic, estimateTokens } from "./material";
import {
  buildLeadUserPrompt,
  buildSectionUserPrompt,
  buildTitleUserPrompt,
  EYECATCH_IMAGE_PROMPT,
  LEAD_REPAIR_SYSTEM_PROMPT,
  LEAD_SYSTEM_PROMPT,
  OUTPUT_REQUIREMENTS,
  SECTION_REPAIR_SYSTEM_PROMPT,
  SYSTEM_PROMPT,
  TITLE_SYSTEM_PROMPT,
} from "./prompt";
import {
  countWords,
  extractHeadings,
  generatedArticleSchema,
  leadSchema,
  markdownArticleSchema,
  sectionBodySchema,
  titleSchema,
} from "./schema";
import type { MarkdownArticle } from "./schema";
import type {
  AiRunner,
  ArticleGenerationResult,
  GeneratedArticle,
  TokenUsageSource,
  Topic,
} from "../types";

export const DEFAULT_TEMPERATURE = 0.35;
export const DEFAULT_LEAD_MAX_TOKENS = 150;
export const DEFAULT_SECTION_MAX_TOKENS = 450;
export const DEFAULT_TITLE_MAX_TOKENS = 80;
/** @deprecated Prefer section/lead token defaults. Kept as an upper-bound alias for config parsers. */
export const DEFAULT_MAX_TOKENS = DEFAULT_SECTION_MAX_TOKENS;
export const MAX_LLM_RETRIES = 2;

export interface GenerationOptions {
  temperature?: number;
  leadMaxTokens?: number;
  sectionMaxTokens?: number;
  titleMaxTokens?: number;
}

export interface Message {
  role: "system" | "user";
  content: string;
}

export interface UsageAccumulator {
  inputTokens: number;
  outputTokens: number;
  measuredCalls: number;
  llmAttempts: number;
  regenerationCount: number;
  regenerationReasons: string[];
}

function clampTemperature(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return DEFAULT_TEMPERATURE;
  return Math.min(0.4, Math.max(0.3, value));
}

export function workersAiResponseText(response: unknown): string {
  if (typeof response === "string") return response;
  if (typeof response !== "object" || response === null) return "";
  const record = response as Record<string, unknown>;
  const choices = record.choices;
  if (Array.isArray(choices)) {
    const first = choices[0];
    if (typeof first === "object" && first !== null) {
      const message = (first as Record<string, unknown>).message;
      if (typeof message === "object" && message !== null) {
        const content = (message as Record<string, unknown>).content;
        if (typeof content === "string" && content.trim()) return content;
      }
    }
  }
  return typeof record.response === "string" ? record.response : "";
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

export function normalizeLead(value: string): string {
  return value.trim()
    .replace(/^```(?:markdown|md)?\s*/iu, "")
    .replace(/\s*```$/u, "")
    .replace(/^\*\*(Bottom line:|TL;DR:)\*\*\s*/iu, "")
    .replace(/^(?:Bottom line|TL;DR)\s*[—–:-]\s*/iu, "")
    .replace(/\s+/gu, " ")
    .trim();
}

export function normalizeSection(value: string): string {
  const fenced = value.trim().match(/^```(?:markdown|md)?\s*([\s\S]*?)\s*```$/iu);
  let candidate = (fenced?.[1] ?? value).trim();
  candidate = candidate.replace(/^##(?!#)\s+.+\n+/u, "").trim();
  return candidate;
}

export function normalizeTitle(value: string): string {
  return value.trim()
    .replace(/^["'`]+|["'`]+$/gu, "")
    .replace(/\s+/gu, " ")
    .replace(/[.!?。！？]+$/u, "")
    .trim();
}

/** Legacy helper for tests and repair inspection: extract lead + body from a full Markdown draft. */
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
  const clean = topicTitle.replace(/\s+/gu, " ").trim().replace(/[!！]/gu, "");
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

export function assembleBodyMarkdown(headings: string[], sections: string[]): string {
  return headings.map((heading, index) => `## ${heading}\n\n${sections[index]?.trim() ?? ""}`).join("\n\n");
}

export function appendCodeMemos(
  bodyMarkdown: string,
  productMemo: string[],
  editorialMemo: string[],
): string {
  const parts = [bodyMarkdown.trim()];
  if (productMemo.length > 0) {
    parts.push(`## Product memo\n\n${productMemo.map((line) => `- ${line}`).join("\n")}`);
  }
  if (editorialMemo.length > 0) {
    parts.push(`## Editorial memo\n\n${editorialMemo.map((line) => `- ${line}`).join("\n")}`);
  }
  return parts.join("\n\n");
}

export function completeArticle(
  markdown: MarkdownArticle,
  topic: Topic,
  id: string,
  generatedAt: string,
  title = buildEditorialTitle(topic.title),
  memos: { productMemo?: string[]; editorialMemo?: string[] } = {},
): GeneratedArticle {
  const source = { title: topic.title, url: topic.url };
  const withMemos = appendCodeMemos(
    markdown.bodyMarkdown,
    memos.productMemo ?? [],
    memos.editorialMemo ?? [],
  );
  const bodyMarkdown = `${withMemos}\n\n## Sources:\n\n- [${sourceTitle(topic.title)}](<${topic.url}>)`;
  return generatedArticleSchema.parse({
    version: "1",
    id,
    generatedAt,
    article: {
      title: titleSchema.parse(title),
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

function requestOptions(messages: Message[], maxTokens: number, temperature: number) {
  return {
    messages,
    max_tokens: maxTokens,
    temperature,
  };
}

async function runModel(
  ai: AiRunner,
  model: string,
  messages: Message[],
  maxTokens: number,
  temperature: number,
  usage: UsageAccumulator,
): Promise<string> {
  const options = requestOptions(messages, maxTokens, temperature);
  const response = await ai.run(model, options);
  const raw = workersAiResponseText(response);
  const measured = measuredUsage(response);
  usage.inputTokens += measured?.inputTokens ?? estimateTokens(JSON.stringify(messages));
  usage.outputTokens += measured?.outputTokens ?? estimateTokens(raw);
  usage.llmAttempts += 1;
  if (measured) usage.measuredCalls += 1;
  return raw;
}

export async function generateWithRetries<T>(
  ai: AiRunner,
  model: string,
  usage: UsageAccumulator,
  maxTokens: number,
  temperature: number,
  buildInitial: () => Message[],
  buildRepair: (raw: string, reason: string) => Message[],
  parse: (raw: string) => T,
  label: string,
): Promise<T> {
  let messages = buildInitial();
  let lastError = "";
  for (let attempt = 0; attempt <= MAX_LLM_RETRIES; attempt += 1) {
    const raw = await runModel(ai, model, messages, maxTokens, temperature, usage);
    try {
      return parse(raw);
    } catch (error) {
      const reason = shortValidationError(error);
      lastError = `${label}: ${reason}`;
      if (attempt < MAX_LLM_RETRIES) {
        usage.regenerationCount += 1;
        usage.regenerationReasons.push(lastError.slice(0, 500));
        messages = buildRepair(raw, reason);
      }
    }
  }
  throw new Error(`Article generation failed after ${MAX_LLM_RETRIES + 1} attempts: ${lastError}`);
}

function allowedFromBrief(brief: EditorialBrief, section?: SectionBrief) {
  return {
    urls: [] as string[],
    titles: [] as string[],
    importantNumbers: section
      ? section.numbers
      : [...brief.leadNumbers, ...brief.sections.flatMap((item) => item.numbers)],
    facts: section ? section.facts : brief.leadFacts,
  };
}

export async function generateArticle(
  ai: AiRunner,
  model: string,
  topic: Topic,
  id: string,
  generatedAt: string,
  maxTokensOrOptions: number | GenerationOptions = {},
): Promise<ArticleGenerationResult> {
  const options: GenerationOptions = typeof maxTokensOrOptions === "number"
    ? { sectionMaxTokens: maxTokensOrOptions }
    : maxTokensOrOptions;
  const temperature = clampTemperature(options.temperature);
  const leadMaxTokens = options.leadMaxTokens ?? DEFAULT_LEAD_MAX_TOKENS;
  const sectionMaxTokens = options.sectionMaxTokens ?? DEFAULT_SECTION_MAX_TOKENS;
  const titleMaxTokens = options.titleMaxTokens ?? DEFAULT_TITLE_MAX_TOKENS;

  if (!isEditorialEligibleTopic(topic)) {
    throw new Error(
      "Topic rejected: standalone product announcements need multiple habit or culture facts",
    );
  }

  const compressed = compressTopic(topic);
  const brief = buildEditorialBrief(compressed.material, topic, generatedAt);
  const collectionDate = generatedAt.slice(0, 10);
  const usage: UsageAccumulator = {
    inputTokens: 0,
    outputTokens: 0,
    measuredCalls: 0,
    llmAttempts: 0,
    regenerationCount: 0,
    regenerationReasons: [],
  };

  const lead = await generateWithRetries(
    ai,
    model,
    usage,
    leadMaxTokens,
    temperature,
    () => [
      { role: "system", content: LEAD_SYSTEM_PROMPT },
      {
        role: "user",
        content: buildLeadUserPrompt({
          collectionDate,
          category: brief.category,
          material: compressed.material,
          facts: brief.leadFacts,
          numbers: brief.leadNumbers,
        }),
      },
    ],
    (raw, reason) => [
      { role: "system", content: LEAD_REPAIR_SYSTEM_PROMPT },
      {
        role: "user",
        content: JSON.stringify({
          instruction: "Repair this lead only. Open from a habit or scene.",
          invalidLead: normalizeLead(raw).slice(0, 2_000),
          validationError: reason,
          requirements: OUTPUT_REQUIREMENTS.lead,
          allowed: allowedFromBrief(brief),
        }),
      },
    ],
    (raw) => leadSchema.parse(normalizeLead(raw)),
    "lead",
  );

  const sections: string[] = [];
  let hedgesUsed = hedgeCount(lead);
  for (const section of brief.sections) {
    const hedgeBudgetRemaining = Math.max(0, 1 - hedgesUsed);
    const body = await generateWithRetries(
      ai,
      model,
      usage,
      sectionMaxTokens,
      temperature,
      () => [
        { role: "system", content: SYSTEM_PROMPT },
        {
          role: "user",
          content: buildSectionUserPrompt({
            collectionDate,
            category: brief.category,
            role: section.role,
            heading: section.heading,
            brief: section,
            glossaryTerms: section.glossaryTerms,
            hedgeBudgetRemaining,
          }),
        },
      ],
      (raw, reason) => [
        { role: "system", content: SECTION_REPAIR_SYSTEM_PROMPT },
        {
          role: "user",
          content: JSON.stringify({
            instruction: `Repair only the paragraphs for section role "${section.role}".`,
            invalidSection: normalizeSection(raw).slice(0, 6_000),
            validationError: reason,
            requirements: OUTPUT_REQUIREMENTS.section,
            hedges: OUTPUT_REQUIREMENTS.hedges,
            hedgeBudgetRemaining,
            allowed: allowedFromBrief(brief, section),
            seaAngle: section.seaAngle,
          }),
        },
      ],
      (raw) => {
        const parsed = sectionBodySchema.parse(normalizeSection(raw));
        if (hedgeCount(parsed) > hedgeBudgetRemaining) {
          throw new Error("section exceeds remaining hedge budget");
        }
        return parsed;
      },
      `section:${section.role}`,
    );
    hedgesUsed += hedgeCount(body);
    sections.push(body);
  }

  const bodyMarkdown = assembleBodyMarkdown(brief.headings, sections);
  const markdown = markdownArticleSchema.parse({ lead, bodyMarkdown });
  if (extractHeadings(markdown.bodyMarkdown).join("\n") !== brief.headings.join("\n")) {
    throw new Error("Assembled headings drifted from the code templates");
  }

  let title = buildEditorialTitle(topic.title);
  try {
    title = await generateWithRetries(
      ai,
      model,
      usage,
      titleMaxTokens,
      temperature,
      () => [
        { role: "system", content: TITLE_SYSTEM_PROMPT },
        {
          role: "user",
          content: buildTitleUserPrompt({
            category: brief.category,
            topicTitle: topic.title,
            lead,
          }),
        },
      ],
      (raw, reason) => [
        { role: "system", content: TITLE_SYSTEM_PROMPT },
        {
          role: "user",
          content: JSON.stringify({
            instruction: "Repair this title only.",
            invalidTitle: normalizeTitle(raw),
            validationError: reason,
            topicTitle: topic.title,
            lead,
          }),
        },
      ],
      (raw) => titleSchema.parse(normalizeTitle(raw)),
      "title",
    );
  } catch {
    title = buildEditorialTitle(topic.title);
  }

  const article = completeArticle(markdown, topic, id, generatedAt, title, {
    productMemo: brief.productMemo,
    editorialMemo: brief.editorialMemo,
  });
  const source: TokenUsageSource = usage.measuredCalls === 0
    ? "estimated"
    : usage.measuredCalls === usage.llmAttempts ? "measured" : "mixed";

  return {
    article,
    metrics: {
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      source,
      llmAttempts: usage.llmAttempts,
      regenerationCount: usage.regenerationCount,
      regenerationReasons: usage.regenerationReasons,
      compression: compressed.metrics,
    },
  };
}

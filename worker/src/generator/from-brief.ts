import {
  assembleBodyMarkdown,
  appendCodeMemos,
  buildEditorialTitle,
  generateWithRetries,
  normalizeLead,
  normalizeSection,
  normalizeTitle,
} from "./article";
import type { UsageAccumulator } from "./article";
import {
  editorialBriefFromContent,
  hashtagsForCategory,
  JAPANESE_SECTION_HEADINGS,
  sourceLinks,
} from "./content-brief";
import type { ContentBrief } from "./content-brief";
import { hedgeCount, stripSoftHedges } from "./editorial-constraints";
import { estimateTokens } from "./material";
import {
  buildEyecatchPrompt,
  buildSectionUserPrompt,
  buildTitleUserPrompt,
  JAPANESE_LEAD_SYSTEM_PROMPT,
  JAPANESE_SYSTEM_PROMPT,
  LEAD_REPAIR_SYSTEM_PROMPT,
  LEAD_SYSTEM_PROMPT,
  OUTPUT_REQUIREMENTS,
  SECTION_REPAIR_SYSTEM_PROMPT,
  SYSTEM_PROMPT,
  TITLE_SYSTEM_PROMPT,
} from "./prompt";
import {
  countWords,
  generatedArticleSchema,
  leadSchema,
  sectionBodySchema,
  titleSchema,
} from "./schema";
import type { AiRunner, GeneratedArticle, TokenUsageSource } from "../types";

const JAPANESE_TOURIST_PATTERN = /富士山|鳥居|桜/u;
const JAPANESE_GENERALIZATION_PATTERN = /日本人女性は(?:皆|みんな|必ず|常に)|日本の女性は(?:皆|みんな)|すべての日本人女性/u;
const JAPANESE_ANECDOTE_PATTERN = /私は(?:子供のころ|子どものころ|昔)|私が覚えている|私の祖母|私が経験/u;
const COPIED_ENGLISH_PATTERN = /(?:\b[A-Za-z]+\b\s+){8,}/u;

function emptyUsage(): UsageAccumulator {
  return {
    inputTokens: 0,
    outputTokens: 0,
    measuredCalls: 0,
    llmAttempts: 0,
    regenerationCount: 0,
    regenerationReasons: [],
  };
}

function direction(brief: ContentBrief): { theme: string; angle: string } {
  return { theme: brief.theme, angle: brief.angle };
}

function assertImagePromptIsVisual(brief: ContentBrief, imagePrompt: string): void {
  const blocked = [
    brief.theme,
    brief.angle,
    ...brief.facts.map((fact) => fact.claim),
    ...brief.observations,
    brief.term.gloss,
  ];
  if (blocked.some((text) => text.length >= 8 && imagePrompt.includes(text))) {
    throw new Error("Image prompt must stay on the visual template and sceneKey");
  }
}

function japaneseSentences(value: string): string[] {
  return value.split("。").map((sentence) => sentence.trim()).filter(Boolean);
}

function arrangeJapaneseSection(text: string): string {
  const paragraphs = text.split(/\n\s*\n/u).map((paragraph) => paragraph.trim()).filter(Boolean);
  if (paragraphs.length === 2) return paragraphs.join("\n\n");
  const sentences = japaneseSentences(text);
  if (sentences.length < 8 || sentences.length > 14) return text;
  const midpoint = Math.ceil(sentences.length / 2);
  const pack = (items: string[]) => items.map((sentence) => `${sentence}。`).join("");
  return `${pack(sentences.slice(0, midpoint))}\n\n${pack(sentences.slice(midpoint))}`;
}

export function assertJapaneseProse(value: string, kind: "lead" | "section"): string {
  const text = kind === "lead" ? normalizeLead(value) : normalizeSection(value);
  if (/[!！]/u.test(text) || /[\u{1F300}-\u{1FAFF}]/u.test(text)) {
    throw new Error("japanese prose must avoid hype and emoji");
  }
  if (JAPANESE_TOURIST_PATTERN.test(text)) throw new Error("japanese prose must avoid tourist motifs");
  if (JAPANESE_GENERALIZATION_PATTERN.test(text)) throw new Error("japanese prose must not generalise");
  if (JAPANESE_ANECDOTE_PATTERN.test(text)) throw new Error("japanese prose must not invent an anecdote");
  if (COPIED_ENGLISH_PATTERN.test(text)) throw new Error("japanese prose must not copy English sentences");
  if (!/[\u3040-\u309F]/u.test(text)) throw new Error("japanese prose must be written in Japanese");
  if (kind === "lead") {
    const count = japaneseSentences(text).length;
    if (count < 2 || count > 3) throw new Error("japanese lead must contain 2-3 sentences");
    return text;
  }
  if (/^#/mu.test(text)) throw new Error("japanese section must not include a heading");
  const arranged = arrangeJapaneseSection(text);
  const paragraphs = arranged.split(/\n\s*\n/u).map((paragraph) => paragraph.trim()).filter(Boolean);
  if (paragraphs.length !== 2) throw new Error("japanese section must contain exactly 2 paragraphs");
  if (paragraphs.some((paragraph) => {
    const count = japaneseSentences(paragraph).length;
    return count < 4 || count > 7;
  })) {
    throw new Error("each japanese paragraph should have about 5-6 sentences");
  }
  return arranged;
}

export interface BriefGenerationResult {
  article: GeneratedArticle;
  noteBodyMarkdown: string;
  metrics: {
    inputTokens: number;
    outputTokens: number;
    source: TokenUsageSource;
    llmAttempts: number;
    regenerationCount: number;
    regenerationReasons: string[];
    compression: {
      beforeChars: number;
      afterChars: number;
      beforeTokensEstimated: number;
      afterTokensEstimated: number;
    };
  };
}

export async function generateArticleFromBrief(
  ai: AiRunner,
  model: string,
  brief: ContentBrief,
  id: string,
  generatedAt: string,
): Promise<BriefGenerationResult> {
  const imagePrompt = buildEyecatchPrompt(brief.sceneKey);
  assertImagePromptIsVisual(brief, imagePrompt);

  const editorial = editorialBriefFromContent(brief);
  const collectionDate = generatedAt.slice(0, 10);
  const usage = emptyUsage();
  const temperature = 0.35;
  const payload = JSON.stringify(brief);
  const compression = {
    beforeChars: payload.length,
    afterChars: payload.length,
    beforeTokensEstimated: estimateTokens(payload),
    afterTokensEstimated: estimateTokens(payload),
  };

  const lead = await generateWithRetries(
    ai,
    model,
    usage,
    150,
    temperature,
    () => [
      { role: "system", content: LEAD_SYSTEM_PROMPT },
      {
        role: "user",
        content: JSON.stringify({
          instruction: "Write only the lead. Open from a habit or scene. Direction is not a fact.",
          requirements: OUTPUT_REQUIREMENTS.lead,
          collectionDate,
          category: editorial.category,
          direction: direction(brief),
          facts: editorial.leadFacts,
          observations: [],
          allowedNumbers: editorial.leadNumbers,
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
          allowed: { facts: editorial.leadFacts, importantNumbers: editorial.leadNumbers },
        }),
      },
    ],
    (raw) => leadSchema.parse(normalizeLead(raw)),
    "lead",
  );

  const sections: string[] = [];
  let hedgesUsed = hedgeCount(lead);
  for (const section of editorial.sections) {
    const hedgeBudgetRemaining = Math.max(0, 1 - hedgesUsed);
    const body = await generateWithRetries(
      ai,
      model,
      usage,
      800,
      temperature,
      () => [
        { role: "system", content: SYSTEM_PROMPT },
        {
          role: "user",
          content: JSON.stringify({
            ...JSON.parse(buildSectionUserPrompt({
              collectionDate,
              category: editorial.category,
              role: section.role,
              heading: section.heading,
              brief: section,
              glossaryTerms: section.glossaryTerms,
              hedgeBudgetRemaining,
            })) as Record<string, unknown>,
            direction: direction(brief),
            factBoundary: "observations are not facts and must not be written as facts",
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
            hedgeBudgetRemaining,
            allowed: { facts: section.facts, importantNumbers: section.numbers },
            seaAngle: section.seaAngle,
          }),
        },
      ],
      (raw) => {
        let parsed = sectionBodySchema.parse(normalizeSection(raw));
        if (hedgeCount(parsed) > hedgeBudgetRemaining) {
          parsed = sectionBodySchema.parse(stripSoftHedges(parsed));
        }
        if (hedgeCount(parsed) > hedgeBudgetRemaining) throw new Error("section exceeds remaining hedge budget");
        return parsed;
      },
      `section:${section.role}`,
    );
    hedgesUsed += hedgeCount(body);
    sections.push(body);
  }

  const englishBody = assembleBodyMarkdown(editorial.headings, sections);
  if (hedgeCount(`${lead}\n${englishBody}`) > 1) throw new Error("article may include at most one soft hedge");

  let title = buildEditorialTitle(brief.theme);
  try {
    title = await generateWithRetries(
      ai,
      model,
      usage,
      80,
      temperature,
      () => [
        { role: "system", content: TITLE_SYSTEM_PROMPT },
        {
          role: "user",
          content: buildTitleUserPrompt({
            category: editorial.category,
            topicTitle: brief.theme,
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
            topicTitle: brief.theme,
            lead,
          }),
        },
      ],
      (raw) => titleSchema.parse(normalizeTitle(raw)),
      "title",
    );
  } catch {
    title = titleSchema.parse(buildEditorialTitle(brief.theme));
  }

  const links = sourceLinks(brief);
  const sourcedBody = `${appendCodeMemos(englishBody, editorial.productMemo, editorial.editorialMemo)}\n\n## Sources:\n\n${links.map((link) => `- [${link.title}](<${link.url}>)`).join("\n")}`;
  const article = generatedArticleSchema.parse({
    version: "1",
    id,
    generatedAt,
    article: {
      title,
      lead,
      bodyMarkdown: sourcedBody,
      hashtags: hashtagsForCategory(brief.category),
      estimatedReadMinutes: Math.max(1, Math.min(30, Math.round(countWords(englishBody) / 200))),
      sources: links.map((link) => ({ title: link.title, url: link.url })),
    },
    imagePrompt,
    meta: {
      topicUrl: links[0]?.url ?? brief.facts[0]!.sourceUrl,
      topicTitle: brief.theme,
      source: `brief:${brief.category}`,
    },
  });

  const japaneseLead = await generateWithRetries(
    ai,
    model,
    usage,
    200,
    temperature,
    () => [
      { role: "system", content: JAPANESE_LEAD_SYSTEM_PROMPT },
      {
        role: "user",
        content: JSON.stringify({
          instruction: "同じ事実からリードを書き直す。英語の逐語訳はしない。",
          englishLead: lead,
          direction: direction(brief),
          facts: editorial.leadFacts,
          observations: [],
        }),
      },
    ],
    (raw, reason) => [
      { role: "system", content: JAPANESE_LEAD_SYSTEM_PROMPT },
      {
        role: "user",
        content: JSON.stringify({
          instruction: "リードだけを自然な日本語に編集し直す。逐語訳はしない。",
          invalidLead: normalizeLead(raw).slice(0, 2_000),
          validationError: reason,
          facts: editorial.leadFacts,
        }),
      },
    ],
    (raw) => assertJapaneseProse(raw, "lead"),
    "japanese-lead",
  );

  const japaneseSections: string[] = [];
  for (const [index, section] of editorial.sections.entries()) {
    const englishSection = sections[index] ?? "";
    const body = await generateWithRetries(
      ai,
      model,
      usage,
      700,
      temperature,
      () => [
        { role: "system", content: JAPANESE_SYSTEM_PROMPT },
        {
          role: "user",
          content: JSON.stringify({
            instruction: "このセクションを自然な日本語に編集し直す。逐語訳はしない。見出しは付けない。段落はちょうど2つ。各段落は「。」で終わる文を5〜6個にする。",
            englishSection,
            facts: section.facts,
            observations: section.observations,
            seaAngle: section.seaAngle,
            glossary: section.glossaryTerms,
          }),
        },
      ],
      (raw, reason) => [
        { role: "system", content: JAPANESE_SYSTEM_PROMPT },
        {
          role: "user",
          content: JSON.stringify({
            instruction: "このセクションだけを自然な日本語に編集し直す。逐語訳はしない。段落はちょうど2つ。各段落は「。」で終わる文を5〜6個にする。",
            invalidSection: normalizeSection(raw).slice(0, 6_000),
            validationError: reason,
            facts: section.facts,
            observations: section.observations,
          }),
        },
      ],
      (raw) => assertJapaneseProse(raw, "section"),
      `japanese:${section.role}`,
    );
    japaneseSections.push(body);
  }

  const japaneseBody = assembleBodyMarkdown([...JAPANESE_SECTION_HEADINGS], japaneseSections);
  const noteBodyMarkdown = `${article.article.bodyMarkdown}\n\n## 日本語版\n\n${japaneseLead}\n\n${japaneseBody}`;
  const source: TokenUsageSource = usage.measuredCalls === 0
    ? "estimated"
    : usage.measuredCalls === usage.llmAttempts ? "measured" : "mixed";

  return {
    article,
    noteBodyMarkdown,
    metrics: {
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      source,
      llmAttempts: usage.llmAttempts,
      regenerationCount: usage.regenerationCount,
      regenerationReasons: usage.regenerationReasons,
      compression,
    },
  };
}

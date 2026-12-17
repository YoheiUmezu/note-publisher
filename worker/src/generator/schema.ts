import { z } from "zod";
import {
  hasBannedMetaVocabulary,
  hasCommercialDetails,
  hasFictionalAnecdote,
  hasGeneralization,
  hasHypeWording,
  hedgeCount,
} from "./editorial-constraints";

export const ULID_PATTERN = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

export function countWords(markdown: string): number {
  return markdown.trim().split(/\s+/u).filter(Boolean).length;
}

function wordsBetween(minimum: number, maximum: number) {
  return (value: string) => {
    const words = countWords(value);
    return words >= minimum && words <= maximum;
  };
}

export function extractHeadings(value: string): string[] {
  return [...value.matchAll(/^##(?!#)\s+(.+)$/gmu)].map((match) => match[1]?.trim() ?? "");
}

function nonHeadingParagraphs(value: string): string[] {
  return value.split(/\n\s*\n/u).map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph && !paragraph.startsWith("#"));
}

function hasExactlyFourHeadings(value: string): boolean {
  const headings = extractHeadings(value);
  return headings.length === 4 && headings.every((heading) => {
    const words = countWords(heading);
    return words >= 3 && words <= 8 && heading.length <= 100;
  });
}

function hasFourSectionsTwoParagraphs(value: string): boolean {
  const sections = value.split(/^##(?!#)\s+.+$/mu).map((part) => part.trim()).filter(Boolean);
  if (sections.length !== 4) return false;
  return sections.every((section) => {
    const paragraphs = nonHeadingParagraphs(section);
    return paragraphs.length === 2
      && paragraphs.every((paragraph) => {
        const sentences = paragraph.match(/[^.!?]+[.!?]?/gu)?.map((item) => item.trim()).filter(Boolean) ?? [];
        return sentences.length >= 4 && sentences.length <= 7 && countWords(paragraph) <= 180;
      });
  });
}

function hasNoRepeatedShingles(value: string): boolean {
  const words = value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const counts = new Map<string, number>();
  for (let index = 0; index <= words.length - 4; index += 1) {
    const shingle = words.slice(index, index + 4).join(" ");
    const count = (counts.get(shingle) ?? 0) + 1;
    if (count > 3) return false;
    counts.set(shingle, count);
  }
  return true;
}

const GLOSSARY_PATTERN = /([A-Za-z][A-Za-z0-9-]*)\s*\(([\u3400-\u9FFF々〆ヵヶー]+)\)\s*[—–\-−]\s*([^\n.]+)/gu;

/** Validate first-mention glossary form and reject repeated kanji definitions. */
export function hasValidGlossaryUsage(value: string): boolean {
  const definitions = [...value.matchAll(GLOSSARY_PATTERN)];
  const seenKanji = new Set<string>();
  const seenRomaji = new Set<string>();
  for (const match of definitions) {
    const romaji = (match[1] ?? "").toLowerCase();
    const kanji = match[2] ?? "";
    const gloss = (match[3] ?? "").trim();
    if (!romaji || !kanji || gloss.length < 2) return false;
    if (seenKanji.has(kanji) || seenRomaji.has(romaji)) return false;
    seenKanji.add(kanji);
    seenRomaji.add(romaji);
  }
  // Any leftover "romaji (kanji)" without an em/en dash gloss is malformed.
  const bare = [...value.matchAll(/[A-Za-z][A-Za-z0-9-]*\s*\([\u3400-\u9FFF々〆ヵヶー]+\)(?!\s*[—–\-−])/gu)];
  return bare.length === 0;
}

function hasNoHypeOrTouristMotifs(value: string): boolean {
  if (/[!！]/u.test(value)) return false;
  if (/[\u{1F300}-\u{1FAFF}]/u.test(value)) return false;
  if (hasHypeWording(value)) return false;
  return !/\bMount Fuji\b|\bcherry blossoms?\b|\btorii\b/iu.test(value);
}

function hasNoGeneralization(value: string): boolean {
  return !hasGeneralization(value);
}

function hasNoFictionalAnecdote(value: string): boolean {
  return !hasFictionalAnecdote(value);
}

function hasNoBannedMetaVocabulary(value: string): boolean {
  return !hasBannedMetaVocabulary(value);
}

function hasNoCommercialDetails(value: string): boolean {
  return !hasCommercialDetails(value);
}

function hasAtMostOneHedge(value: string): boolean {
  return hedgeCount(value) <= 1;
}

function leadAvoidsSummaryPrefix(value: string): boolean {
  return !/^(?:Bottom line:|TL;DR:)/iu.test(value.trim());
}

const bodyBaseSchema = z.string().min(1)
  .refine((value) => /^##\s+\S+/mu.test(value), "bodyMarkdown must contain H2 headings");

export const leadSchema = z.string().min(1)
  .refine(leadAvoidsSummaryPrefix, "lead must not start with Bottom line: or TL;DR:")
  .refine((value) => !/[*_`#]/u.test(value), "lead must be plain text without Markdown decoration")
  .refine((value) => {
    const sentences = value.match(/[^.!?]+[.!?]/gu);
    return (sentences?.length ?? 0) >= 2 && (sentences?.length ?? 0) <= 3;
  }, "lead must contain 2-3 sentences")
  .refine(hasNoHypeOrTouristMotifs, "lead must avoid hype, emoji, and tourist motifs")
  .refine(hasNoGeneralization, "lead must not generalise about Japanese women")
  .refine(hasNoFictionalAnecdote, "lead must not invent a personal anecdote")
  .refine(hasNoBannedMetaVocabulary, "lead must avoid banned meta vocabulary")
  .refine(hasNoCommercialDetails, "lead must not include price, volume, channels, or company details")
  .refine(hasAtMostOneHedge, "lead may include at most one soft hedge");

export const sectionBodySchema = z.string().min(1)
  .refine((value) => !/^#/mu.test(value.trim()), "section must not include a heading")
  .refine((value) => !/```/u.test(value), "section must not include a code fence")
  .refine((value) => !/https?:\/\//iu.test(value), "section must not contain URLs")
  .refine((value) => {
    const paragraphs = nonHeadingParagraphs(value);
    return paragraphs.length === 2;
  }, "section must contain exactly 2 paragraphs")
  .refine((value) => {
    const paragraphs = nonHeadingParagraphs(value);
    return paragraphs.every((paragraph) => {
      const sentences = paragraph.match(/[^.!?]+[.!?]?/gu)?.map((item) => item.trim()).filter(Boolean) ?? [];
      return sentences.length >= 4 && sentences.length <= 7;
    });
  }, "each section paragraph should have about 5-6 sentences")
  .refine(hasNoHypeOrTouristMotifs, "section must avoid hype, emoji, and tourist motifs")
  .refine(hasNoGeneralization, "section must not generalise about Japanese women")
  .refine(hasNoFictionalAnecdote, "section must not invent a personal anecdote")
  .refine(hasNoBannedMetaVocabulary, "section must avoid banned meta vocabulary")
  .refine(hasNoCommercialDetails, "section must not include price, volume, channels, or company details")
  .refine(hasValidGlossaryUsage, "glossary terms must use romaji (漢字) — gloss once");

const markdownBodySchema = bodyBaseSchema
  .refine((value) => !/https?:\/\//iu.test(value), "bodyMarkdown must not contain generated URLs")
  .refine(hasExactlyFourHeadings, "bodyMarkdown must use exactly 4 H2 headings of 3-8 words")
  .refine(hasFourSectionsTwoParagraphs, "bodyMarkdown must use 4 sections with exactly 2 paragraphs each")
  .refine(hasNoRepeatedShingles, "bodyMarkdown must not repeat phrases or paragraphs")
  .refine(hasNoHypeOrTouristMotifs, "bodyMarkdown must avoid hype, emoji, and tourist motifs")
  .refine(hasNoGeneralization, "bodyMarkdown must not generalise about Japanese women")
  .refine(hasNoFictionalAnecdote, "bodyMarkdown must not invent a personal anecdote")
  .refine(hasNoBannedMetaVocabulary, "bodyMarkdown must avoid banned meta vocabulary")
  .refine(hasNoCommercialDetails, "bodyMarkdown must not include price, volume, channels, or company details")
  .refine(hasValidGlossaryUsage, "glossary terms must use romaji (漢字) — gloss once")
  .refine(wordsBetween(500, 1300), "bodyMarkdown must contain 500 to 1300 words before Sources");

export const markdownArticleSchema = z.object({
  lead: leadSchema,
  bodyMarkdown: markdownBodySchema,
}).refine((value) => hedgeCount(`${value.lead}\n${value.bodyMarkdown}`) <= 1, {
  message: "article may include at most one soft hedge across lead and body",
  path: ["lead"],
});

export type MarkdownArticle = z.infer<typeof markdownArticleSchema>;

export const titleSchema = z.string().min(60).max(100)
  .refine((value) => !/[!！]|\p{Extended_Pictographic}/u.test(value), "title must avoid hype and emoji")
  .refine((value) => !hasHypeWording(value), "title must avoid hype")
  .refine(hasNoGeneralization, "title must not generalise about Japanese women")
  .refine(hasNoFictionalAnecdote, "title must not invent a personal anecdote")
  .refine((value) => !/\bMount Fuji\b|\bcherry blossoms?\b|\btorii\b/iu.test(value), "title must avoid tourist motifs");

export const generatedArticleSchema = z.object({
  version: z.literal("1"),
  imagePrompt: z.string().min(1),
  id: z.string().regex(ULID_PATTERN),
  generatedAt: z.iso.datetime(),
  article: z.object({
    title: titleSchema,
    lead: leadSchema,
    bodyMarkdown: bodyBaseSchema
      .refine((value) => /^#{0,3}\s*Sources:\s*$/mu.test(value), "bodyMarkdown must contain a Sources section")
      .refine(wordsBetween(500, 1400), "bodyMarkdown must contain 500 to 1400 words"),
    hashtags: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]*$/u)).min(3).max(5),
    estimatedReadMinutes: z.number().int().min(1).max(30),
    sources: z.array(z.object({
      title: z.string().min(1),
      url: z.url().refine((value) => value.startsWith("https://")),
    })).min(1),
  }),
  meta: z.object({
    topicUrl: z.url(),
    topicTitle: z.string().min(1),
    source: z.string().min(1),
  }),
});

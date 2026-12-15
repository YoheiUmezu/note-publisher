import { z } from "zod";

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

function hasRefinedHeadings(value: string): boolean {
  const headings = [...value.matchAll(/^##(?!#)\s+(.+)$/gmu)].map((match) => match[1]?.trim() ?? "");
  return headings.length >= 3 && headings.length <= 8 && headings.every((heading) =>
    heading.length <= 100 && countWords(heading) <= 12,
  );
}

function hasSpaciousParagraphs(value: string): boolean {
  const paragraphs = value.split(/\n\s*\n/u).map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph && !paragraph.startsWith("#"));
  return paragraphs.length >= 6 && paragraphs.every((paragraph) => countWords(paragraph) <= 180);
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

const bodyBaseSchema = z.string().min(1)
  .refine((value) => /^##\s+\S+/mu.test(value), "bodyMarkdown must contain H2 headings");

const leadSchema = z.string().min(1).regex(/^(?:Bottom line:|TL;DR:)/u);
const markdownBodySchema = bodyBaseSchema
  .refine((value) => !/https?:\/\//iu.test(value), "bodyMarkdown must not contain generated URLs")
  .refine(hasRefinedHeadings, "bodyMarkdown must use 3-8 refined H2 headings of at most 12 words each")
  .refine(hasSpaciousParagraphs, "bodyMarkdown must use at least 6 short non-heading paragraphs")
  .refine(hasNoRepeatedShingles, "bodyMarkdown must not repeat phrases or paragraphs")
  .refine(wordsBetween(800, 1400), "bodyMarkdown must contain 800 to 1400 words before Sources");

export const markdownArticleSchema = z.object({
  lead: leadSchema,
  bodyMarkdown: markdownBodySchema,
});

export type MarkdownArticle = z.infer<typeof markdownArticleSchema>;

export const generatedArticleSchema = z.object({
  version: z.literal("1"),
  imagePrompt: z.string().min(1),
  id: z.string().regex(ULID_PATTERN),
  generatedAt: z.iso.datetime(),
  article: z.object({
    title: z.string().min(60).max(100),
    lead: leadSchema,
    bodyMarkdown: bodyBaseSchema
      .refine((value) => /^#{0,3}\s*Sources:\s*$/mu.test(value), "bodyMarkdown must contain a Sources section")
      .refine(wordsBetween(800, 1500), "bodyMarkdown must contain 800 to 1500 words"),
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

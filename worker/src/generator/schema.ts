import { z } from "zod";

export const ULID_PATTERN = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

export function countWords(markdown: string): number {
  return markdown.trim().split(/\s+/u).filter(Boolean).length;
}

export const generatedArticleSchema = z.object({
  version: z.literal("1"),
  id: z.string().regex(ULID_PATTERN),
  generatedAt: z.iso.datetime(),
  article: z.object({
    title: z.string().min(60).max(100),
    lead: z.string().min(1).regex(/^(?:Bottom line:|TL;DR:)/u),
    bodyMarkdown: z
      .string()
      .min(1)
      .refine((value) => /^##\s+\S+/mu.test(value), "bodyMarkdown must contain H2 headings")
      .refine((value) => /^#{0,3}\s*Sources:\s*$/mu.test(value), "bodyMarkdown must contain a Sources section")
      .refine((value) => {
        const words = countWords(value);
        return words >= 800 && words <= 1500;
      }, "bodyMarkdown must contain 800 to 1500 words"),
    hashtags: z
      .array(z.string().regex(/^[a-z0-9][a-z0-9-]*$/u))
      .min(3)
      .max(5),
    sources: z
      .array(
        z.object({
          title: z.string().min(1),
          url: z.url().refine((value) => value.startsWith("https://")),
        }),
      )
      .min(1),
    estimatedReadMinutes: z.number().int().min(1).max(30),
  }),
  imagePrompt: z.string().min(1),
  meta: z.object({
    topicUrl: z.url(),
    topicTitle: z.string().min(1),
    source: z.string().min(1),
  }),
});

export const articleJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["version", "id", "generatedAt", "article", "imagePrompt", "meta"],
  properties: {
    version: { const: "1" },
    id: { type: "string", pattern: ULID_PATTERN.source },
    generatedAt: { type: "string", format: "date-time" },
    article: {
      type: "object",
      additionalProperties: false,
      required: ["title", "lead", "bodyMarkdown", "hashtags", "sources", "estimatedReadMinutes"],
      properties: {
        title: { type: "string", minLength: 60, maxLength: 100 },
        lead: { type: "string", minLength: 1 },
        bodyMarkdown: { type: "string", minLength: 1 },
        hashtags: {
          type: "array",
          minItems: 3,
          maxItems: 5,
          items: { type: "string", pattern: "^[a-z0-9][a-z0-9-]*$" },
        },
        sources: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            additionalProperties: false,
            required: ["title", "url"],
            properties: {
              title: { type: "string", minLength: 1 },
              url: { type: "string", format: "uri", pattern: "^https://" },
            },
          },
        },
        estimatedReadMinutes: { type: "integer", minimum: 1, maximum: 30 },
      },
    },
    imagePrompt: { type: "string", minLength: 1 },
    meta: {
      type: "object",
      additionalProperties: false,
      required: ["topicUrl", "topicTitle", "source"],
      properties: {
        topicUrl: { type: "string", format: "uri" },
        topicTitle: { type: "string", minLength: 1 },
        source: { type: "string", minLength: 1 },
      },
    },
  },
} as const;

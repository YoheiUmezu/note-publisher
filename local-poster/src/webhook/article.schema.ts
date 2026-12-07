import { z } from "zod";

export const articleWebhookSchema = z.object({
  version: z.literal("1"),
  article: z.object({
    title: z.string().min(1),
    lead: z.string().min(1),
    bodyMarkdown: z.string().min(1),
    hashtags: z.array(z.string().min(1)).min(1),
    sources: z.array(z.object({
      title: z.string().min(1),
      url: z.url(),
    })).min(1),
    estimatedReadMinutes: z.number().int().positive(),
  }),
  image: z.object({
    r2Key: z.string().min(1),
    url: z.url(),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    bytes: z.number().int().positive().max(1_000_000),
  }),
  meta: z.object({
    topicUrl: z.url(),
    topicTitle: z.string().min(1),
    source: z.string().min(1),
  }),
});

export type ArticleWebhook = z.infer<typeof articleWebhookSchema>;

import { z } from "zod";
import type { Topic } from "../../../worker/src/types";

export const topicSchema = z.object({
  title: z.string().min(1),
  url: z.url(),
  source: z.string().min(1),
  publishedAt: z.iso.datetime(),
  description: z.string().min(1),
});

export function parseTopic(value: unknown): Topic {
  return topicSchema.parse(value);
}

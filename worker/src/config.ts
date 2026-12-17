import { z } from "zod";
import type { AiRunner, NewsSource } from "./types";

export interface Env {
  AI: AiRunner;
  KV: KVNamespace;
  R2: R2Bucket;
  ENVIRONMENT: string;
  LLM_MODEL: string;
  IMAGE_MODEL: string;
  IMAGE_WIDTH?: string;
  IMAGE_HEIGHT?: string;
  /** @deprecated Prefer LLM_SECTION_MAX_TOKENS. Accepted as a section-token override for compatibility. */
  LLM_MAX_TOKENS?: string;
  LLM_TEMPERATURE?: string;
  LLM_LEAD_MAX_TOKENS?: string;
  LLM_SECTION_MAX_TOKENS?: string;
  LLM_TITLE_MAX_TOKENS?: string;
  DRY_RUN?: string;
  REDELIVERY_SECRET?: string;
  MANUAL_RUN_SECRET?: string;
  IMAGE_SIGNING_SECRET?: string;
  PUBLIC_BASE_URL?: string;
  NEWS_SOURCES_JSON: string;
  LOCAL_WEBHOOK_URL: string;
  LOCAL_WEBHOOK_SECRET: string;
  NOTIFY_WEBHOOK_URL?: string;
  R2_ACCOUNT_ID: string;
  R2_ACCESS_KEY_ID: string;
  R2_SECRET_ACCESS_KEY: string;
  R2_BUCKET_NAME: string;
}

const newsSourcesSchema = z
  .array(
    z.object({
      name: z.string().min(1),
      url: z.url().refine((value) => value.startsWith("https://")),
    }),
  )
  .min(1);

export function parseNewsSources(value: string): NewsSource[] {
  return newsSourcesSchema.parse(JSON.parse(value));
}

import { join, resolve } from "node:path";
import { z } from "zod";

const configSchema = z.object({
  HOST: z.string().min(1).default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65535).default(8788),
  WEBHOOK_SHARED_SECRET: z.string().regex(/^[0-9a-fA-F]{64,}$/u),
  NOTIFY_WEBHOOK_URL: z.string().default(""),
  DATA_DIR: z.string().min(1).default("./data"),
  HEADLESS: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  DRY_RUN: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  NOTE_AUTO_RELOGIN: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  NOTE_EMAIL: z.string().default(""),
  NOTE_PASSWORD: z.string().default(""),
  SESSION_REAUTH_COOLDOWN_MINUTES: z.coerce.number().int().min(0).max(1440).default(360),
  NOTE_DRAFT_ONLY: z.enum(["true", "false"]).default("true").transform((value) => value === "true"),
  ENABLE_PUBLISH_CONFIRM: z.string().default(""),
  CLOUDFLARE_ACCOUNT_ID: z.string().default(""),
  CLOUDFLARE_API_TOKEN: z.string().default(""),
  LLM_MODEL: z.string().min(1).default("@cf/meta/llama-3.3-70b-instruct-fp8-fast"),
  IMAGE_MODEL: z.string().min(1).default("@cf/black-forest-labs/flux-1-schnell"),
  TTS_MODEL: z.string().min(1).default("@cf/deepgram/aura-2-en"),
  TTS_SPEAKER: z.string().min(1).default("athena"),
  AUDIO_OUTPUT_DIR: z.string().default(""),
});

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const parsed = configSchema.parse(env);
  const dataDir = resolve(parsed.DATA_DIR);
  const audioDir = parsed.AUDIO_OUTPUT_DIR.trim();
  return {
    host: parsed.HOST,
    port: parsed.PORT,
    webhookSharedSecret: parsed.WEBHOOK_SHARED_SECRET,
    notifyWebhookUrl: parsed.NOTIFY_WEBHOOK_URL,
    dataDir,
    headless: parsed.HEADLESS,
    dryRun: parsed.DRY_RUN,
    autoRelogin: parsed.NOTE_AUTO_RELOGIN,
    noteEmail: parsed.NOTE_EMAIL,
    notePassword: parsed.NOTE_PASSWORD,
    sessionReauthCooldownMinutes: parsed.SESSION_REAUTH_COOLDOWN_MINUTES,
    noteDraftOnly: parsed.NOTE_DRAFT_ONLY,
    enablePublishConfirm: parsed.ENABLE_PUBLISH_CONFIRM,
    cloudflareAccountId: parsed.CLOUDFLARE_ACCOUNT_ID,
    cloudflareApiToken: parsed.CLOUDFLARE_API_TOKEN,
    llmModel: parsed.LLM_MODEL,
    imageModel: parsed.IMAGE_MODEL,
    ttsModel: parsed.TTS_MODEL,
    ttsSpeaker: parsed.TTS_SPEAKER,
    audioOutputDir: audioDir ? resolve(audioDir) : join(dataDir, "audio"),
  };
}

export type AppConfig = ReturnType<typeof loadConfig>;

export function isPublishApproved(config: AppConfig): boolean {
  return !config.noteDraftOnly && config.enablePublishConfirm === "YES_I_UNDERSTAND";
}

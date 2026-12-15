import { resolve } from "node:path";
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
});

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const parsed = configSchema.parse(env);
  return {
    host: parsed.HOST,
    port: parsed.PORT,
    webhookSharedSecret: parsed.WEBHOOK_SHARED_SECRET,
    notifyWebhookUrl: parsed.NOTIFY_WEBHOOK_URL,
    dataDir: resolve(parsed.DATA_DIR),
    headless: parsed.HEADLESS,
    dryRun: parsed.DRY_RUN,
    autoRelogin: parsed.NOTE_AUTO_RELOGIN,
    noteEmail: parsed.NOTE_EMAIL,
    notePassword: parsed.NOTE_PASSWORD,
    sessionReauthCooldownMinutes: parsed.SESSION_REAUTH_COOLDOWN_MINUTES,
    noteDraftOnly: parsed.NOTE_DRAFT_ONLY,
    enablePublishConfirm: parsed.ENABLE_PUBLISH_CONFIRM,
  };
}

export type AppConfig = ReturnType<typeof loadConfig>;

export function isPublishApproved(config: AppConfig): boolean {
  return !config.noteDraftOnly && config.enablePublishConfirm === "YES_I_UNDERSTAND";
}

import { randomUUID } from "node:crypto";
import { mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "../src/config";
import { createApp } from "../src/webhook/routes";
import { enqueueArticle, markFailed, markPosted, peekNextArticle } from "../src/queue/store";
import { articleId, jpegBytes, validPayload } from "./fixtures";

let dataDir: string;
let config: AppConfig;

beforeEach(async () => {
  dataDir = join(process.cwd(), ".test-tmp", randomUUID());
  await mkdir(dataDir, { recursive: true });
  config = {
    host: "127.0.0.1",
    port: 8788,
    webhookSharedSecret: "a".repeat(64),
    notifyWebhookUrl: "",
    dataDir,
    headless: true,
    dryRun: false,
    autoRelogin: false,
    noteEmail: "",
    notePassword: "",
    sessionReauthCooldownMinutes: 360,
    noteDraftOnly: true,
    enablePublishConfirm: "",
    cloudflareAccountId: "",
    cloudflareApiToken: "",
    llmModel: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    imageModel: "@cf/black-forest-labs/flux-1-schnell",
    ttsModel: "@cf/deepgram/aura-2-en",
    ttsSpeaker: "athena",
    audioOutputDir: "/tmp/audio",
  };
});

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

function request(app: ReturnType<typeof createApp>, secret = config.webhookSharedSecret, payload: unknown = validPayload) {
  return app.request("/api/v1/articles", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Webhook-Secret": secret,
      "X-Article-Id": articleId,
    },
    body: JSON.stringify(payload),
  });
}

describe("webhook routes", () => {
  it("returns 401 for an invalid secret", async () => {
    const app = createApp(config, { fetchImpl: vi.fn() });
    expect((await request(app, "b".repeat(64))).status).toBe(401);
  });

  it("returns 400 for a schema violation", async () => {
    const app = createApp(config, { fetchImpl: vi.fn() });
    const response = await request(app, config.webhookSharedSecret, { version: "2" });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ ok: false, error: "VALIDATION" });
  });

  it("downloads the image and queues a valid article", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(jpegBytes, { status: 200 }));
    const app = createApp(config, { fetchImpl, receivedAt: () => "2026-12-07T00:00:00.000Z" });
    const response = await request(app);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, queuedAs: articleId });
    expect(await readdir(join(dataDir, "articles", "queue"))).toHaveLength(1);
    expect(await readdir(join(dataDir, "images"))).toEqual([`${articleId}.jpg`]);
  });

  it("returns 502 without queueing when image download fails", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response("missing", { status: 404 }));
    const app = createApp(config, { fetchImpl });
    expect((await request(app)).status).toBe(502);
    expect(await readdir(join(dataDir, "articles", "queue"))).toEqual([]);
  });

  it("skips a duplicate queued article before downloading again", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => new Response(jpegBytes, { status: 200 }));
    const app = createApp(config, { fetchImpl });
    await request(app);
    const duplicate = await request(app);
    expect(duplicate.status).toBe(200);
    expect(await duplicate.json()).toMatchObject({ duplicate: true, status: "queued" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(await readdir(join(dataDir, "articles", "queue"))).toHaveLength(1);
  });

  it("never requeues a posted article", async () => {
    const entry = await enqueueArticle(dataDir, articleId, validPayload);
    const queued = await peekNextArticle(dataDir);
    await markPosted(dataDir, entry, queued?.path ?? "", "https://editor.note.com/notes/n123/edit");
    const fetchImpl = vi.fn<typeof fetch>();
    const app = createApp(config, { fetchImpl });
    const response = await request(app);
    expect(await response.json()).toMatchObject({ duplicate: true, status: "posted" });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(await readdir(join(dataDir, "articles", "queue"))).toEqual([]);
  });

  it("does not automatically requeue a failed article", async () => {
    const entry = await enqueueArticle(dataDir, articleId, validPayload);
    const queued = await peekNextArticle(dataDir);
    await markFailed(dataDir, entry, queued?.path ?? "", new Error("failed"), null);
    const app = createApp(config, { fetchImpl: vi.fn() });
    const response = await request(app);
    expect(await response.json()).toMatchObject({ duplicate: true, status: "failed" });
    expect(await readdir(join(dataDir, "articles", "queue"))).toEqual([]);
  });

  it("validates but does not download or queue in dry-run mode", async () => {
    config.dryRun = true;
    const fetchImpl = vi.fn<typeof fetch>();
    const app = createApp(config, { fetchImpl });
    const response = await request(app);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ dryRun: true });
    expect(fetchImpl).not.toHaveBeenCalled();
    await expect(readdir(join(dataDir, "articles", "queue"))).rejects.toThrow();
  });
});

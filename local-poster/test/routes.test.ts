import { randomUUID } from "node:crypto";
import { mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "../src/config";
import { createApp } from "../src/webhook/routes";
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
    noteDraftOnly: true,
    enablePublishConfirm: "",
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
    await expect(readdir(join(dataDir, "articles", "queue"))).rejects.toThrow();
  });
});

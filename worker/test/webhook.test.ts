import { describe, expect, it, vi } from "vitest";
import { createPayload, deliverArticle, redactUrls, serializePayload } from "../src/delivery/webhook";
import type { Env } from "../src/config";
import { imageAsset, validArticle } from "./fixtures";

function environment(): Env {
  return {
    AI: { run: vi.fn() },
    KV: { put: vi.fn() } as unknown as KVNamespace,
    R2: {} as R2Bucket,
    ENVIRONMENT: "test",
    LLM_MODEL: "model",
    IMAGE_MODEL: "image-model",
    NEWS_SOURCES_JSON: "[]",
    LOCAL_WEBHOOK_URL: "https://tunnel.example.com/api/v1/articles",
    LOCAL_WEBHOOK_SECRET: "a".repeat(64),
    R2_ACCOUNT_ID: "account",
    R2_ACCESS_KEY_ID: "access",
    R2_SECRET_ACCESS_KEY: "secret",
    R2_BUCKET_NAME: "bucket",
  };
}

describe("webhook delivery", () => {
  it("builds a versioned payload without the image prompt", () => {
    const payload = createPayload(validArticle, imageAsset);
    expect(payload.version).toBe("1");
    expect(payload).not.toHaveProperty("imagePrompt");
    expect(serializePayload(payload)).toContain(validArticle.id);
  });

  it("retries twice with the specified backoff", async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("no", { status: 500 }))
      .mockResolvedValueOnce(new Response("no", { status: 502 }))
      .mockResolvedValueOnce(new Response("ok", { status: 200 }));
    const sleep = vi.fn().mockResolvedValue(undefined);
    await deliverArticle(environment(), validArticle, imageAsset, { fetchImpl, sleep });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls.map(([milliseconds]) => milliseconds)).toEqual([10_000, 60_000]);
    const request = fetchImpl.mock.calls[2]?.[1];
    expect(request?.headers).toMatchObject({ "X-Article-Id": validArticle.id });
  });

  it("redacts signed URL query strings from errors", () => {
    const redacted = redactUrls(`failed ${imageAsset.url}`);
    expect(redacted).not.toContain("X-Amz-Signature");
    expect(redacted).not.toContain("signature=test");
  });

  it("creates a dead letter after all attempts fail", async () => {
    const env = environment();
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => new Response("no", { status: 500 }));
    await expect(deliverArticle(env, validArticle, imageAsset, {
      fetchImpl,
      sleep: vi.fn().mockResolvedValue(undefined),
    })).rejects.toThrow("created dl:");
    expect(env.KV.put).toHaveBeenCalledWith(`dl:${validArticle.id}`, expect.stringContaining(lastErrorText()));
    const stored = JSON.parse(String(vi.mocked(env.KV.put).mock.calls[0]?.[1] ?? "{}"));
    expect(stored.r2Key).toBe(imageAsset.r2Key);
    expect(stored.payload).toEqual(createPayload(validArticle, imageAsset));
  });
});

function lastErrorText(): string {
  return "HTTP 500";
}

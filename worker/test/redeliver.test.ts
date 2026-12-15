import { describe, expect, it, vi } from "vitest";
import type { Env } from "../src/config";
import { redeliverDeadLetter } from "../src/delivery/redeliver";
import { createPayload } from "../src/delivery/webhook";
import type { DeadLetter } from "../src/delivery/webhook";
import { imageAsset, validArticle } from "./fixtures";

describe("manual dead-letter redelivery", () => {
  it("does not send during dry-run", async () => {
    const env = { DRY_RUN: "true" } as Env;
    await expect(redeliverDeadLetter(env, validArticle.id)).rejects.toThrow("disabled during DRY_RUN");
  });

  it("re-signs the existing R2 key and keeps the same article id without generation", async () => {
    const payload = createPayload(validArticle, imageAsset);
    const deadLetter: DeadLetter = {
      version: "1",
      id: validArticle.id,
      createdAt: "2026-12-15T00:00:00.000Z",
      r2Key: imageAsset.r2Key,
      payload,
      error: "expired",
    };
    const run = vi.fn();
    const env = {
      AI: { run },
      KV: {
        get: vi.fn(async () => deadLetter),
        delete: vi.fn(),
        put: vi.fn(),
      } as unknown as KVNamespace,
      R2: { head: vi.fn(async () => ({ key: imageAsset.r2Key })) } as unknown as R2Bucket,
      LOCAL_WEBHOOK_URL: "https://hook.example.com/api/v1/articles",
      LOCAL_WEBHOOK_SECRET: "a".repeat(64),
      R2_ACCOUNT_ID: "account",
      R2_ACCESS_KEY_ID: "access",
      R2_SECRET_ACCESS_KEY: "secret",
      R2_BUCKET_NAME: "bucket",
    } as unknown as Env;
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response("ok", { status: 200 }));
    await redeliverDeadLetter(env, validArticle.id, { fetchImpl });
    expect(run).not.toHaveBeenCalled();
    expect(env.R2.head).toHaveBeenCalledWith(imageAsset.r2Key);
    const request = fetchImpl.mock.calls[0]?.[1];
    expect(request?.headers).toMatchObject({ "X-Article-Id": validArticle.id });
    const body = JSON.parse(String(request?.body));
    expect(body.image.r2Key).toBe(imageAsset.r2Key);
    expect(body.image.url).toContain("X-Amz-Expires=3600");
    expect(body.image.url).not.toBe(imageAsset.url);
    expect(env.KV.delete).toHaveBeenCalledWith(`dl:${validArticle.id}`);
  });
});

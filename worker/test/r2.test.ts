import { describe, expect, it, vi } from "vitest";
import { createPresignedGetUrl, imageKey, uploadImage } from "../src/delivery/r2";
import type { Env } from "../src/config";

describe("R2 delivery", () => {
  it("uses the required date-based object key", () => {
    expect(imageKey("01ARZ3NDEKTSV4RRFFQ69G5FAV", "2026-12-07T00:00:00.000Z"))
      .toBe("images/2026/12/07/01ARZ3NDEKTSV4RRFFQ69G5FAV.jpg");
  });

  it("uploads a private R2 object with JPEG metadata", async () => {
    const put = vi.fn();
    const env = {
      R2: { put } as unknown as R2Bucket,
      R2_ACCOUNT_ID: "account",
      R2_ACCESS_KEY_ID: "access",
      R2_SECRET_ACCESS_KEY: "secret",
      R2_BUCKET_NAME: "bucket",
    } as Env;
    const asset = await uploadImage(env, "01ARZ3NDEKTSV4RRFFQ69G5FAV", "2026-12-07T00:00:00.000Z", {
      bytes: new Uint8Array([1, 2, 3]), width: 1024, height: 576,
    });
    expect(put).toHaveBeenCalledWith(asset.r2Key, expect.any(Uint8Array), {
      httpMetadata: { contentType: "image/jpeg" },
      customMetadata: { articleId: "01ARZ3NDEKTSV4RRFFQ69G5FAV" },
    });
    expect(asset.url).toContain("X-Amz-Expires=3600");
  });

  it("signs a GET URL with a one-hour expiry", async () => {
    const env = {
      R2_ACCOUNT_ID: "account",
      R2_ACCESS_KEY_ID: "access",
      R2_SECRET_ACCESS_KEY: "secret",
      R2_BUCKET_NAME: "bucket",
    } as Env;
    const url = new URL(await createPresignedGetUrl(env, "images/2026/12/07/article.jpg"));
    expect(url.protocol).toBe("https:");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("3600");
    expect(url.searchParams.get("X-Amz-Signature")).toBeTruthy();
    expect(url.searchParams.get("x-id")).toBe("GetObject");
    expect(url.hostname).toBe("account.r2.cloudflarestorage.com");
    expect(url.hostname).not.toContain("r2.dev");
  });
});

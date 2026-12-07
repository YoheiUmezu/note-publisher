import { describe, expect, it } from "vitest";
import { createPresignedGetUrl, imageKey } from "../src/delivery/r2";
import type { Env } from "../src/config";

describe("R2 delivery", () => {
  it("uses the required date-based object key", () => {
    expect(imageKey("01ARZ3NDEKTSV4RRFFQ69G5FAV", "2026-12-07T00:00:00.000Z"))
      .toBe("images/2026/12/07/01ARZ3NDEKTSV4RRFFQ69G5FAV.jpg");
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
  });
});

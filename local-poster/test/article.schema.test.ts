import { describe, expect, it } from "vitest";
import { articleWebhookSchema } from "../src/webhook/article.schema";
import { validPayload } from "./fixtures";

describe("articleWebhookSchema", () => {
  it("accepts a valid version 1 payload", () => {
    expect(articleWebhookSchema.parse(validPayload)).toEqual(validPayload);
  });

  it("rejects an unknown version", () => {
    expect(articleWebhookSchema.safeParse({ ...validPayload, version: "2" }).success).toBe(false);
  });

  it("rejects missing sources and oversized images", () => {
    expect(articleWebhookSchema.safeParse({
      ...validPayload,
      article: { ...validPayload.article, sources: [] },
    }).success).toBe(false);
    expect(articleWebhookSchema.safeParse({
      ...validPayload,
      image: { ...validPayload.image, bytes: 1_000_001 },
    }).success).toBe(false);
  });
});

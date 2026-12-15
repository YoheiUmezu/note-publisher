import { describe, expect, it, vi } from "vitest";
import { filterUnseen, markSeen, urlHash } from "../src/pipeline/dedup";
import { topic } from "./fixtures";

describe("KV deduplication", () => {
  it("filters seen URLs and marks new URLs for exactly 30 days", async () => {
    const other = { ...topic, url: "https://example.com/other", title: "Other" };
    const kv = {
      get: vi.fn(async (key: string) => key === `seen:url:${await urlHash(topic.url)}` ? "seen" : null),
      put: vi.fn(),
    } as unknown as KVNamespace;
    expect(await filterUnseen(kv, [topic, other])).toEqual([other]);
    await markSeen(kv, other, "2026-12-15T00:00:00.000Z");
    expect(kv.put).toHaveBeenCalledWith(
      `seen:url:${await urlHash(other.url)}`,
      expect.any(String),
      { expirationTtl: 2_592_000 },
    );
  });
});

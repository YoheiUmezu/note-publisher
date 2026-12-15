import { describe, expect, it } from "vitest";
import { compressTopic, estimateTokens } from "../src/generator/material";
import { topic } from "./fixtures";

describe("topic compression", () => {
  it("removes HTML, limits source length, and preserves important numbers", () => {
    const longTopic = {
      ...topic,
      description: `<p>Opening context for visitors.</p><p>${"Background detail. ".repeat(300)}</p><p>Tickets cost ¥5,800 from 2027-01-16 and sessions last 90 minutes.</p>`,
    };
    const compressed = compressTopic(longTopic);
    expect(compressed.material.summary.length).toBeLessThanOrEqual(1200);
    expect(compressed.material.summary).not.toContain("<p>");
    expect(compressed.material.importantNumbers).toEqual(expect.arrayContaining(["¥5,800", "2027-01-16", "90 minutes"]));
    expect(compressed.material.summary).toContain("¥5,800");
    expect(compressed.material.summary).toContain("90 minutes");
    expect(compressed.metrics.afterTokensEstimated).toBeLessThan(compressed.metrics.beforeTokensEstimated);
    expect(compressed.sample.before.length).toBeLessThanOrEqual(240);
    expect(compressed.sample.after.length).toBeLessThanOrEqual(240);
  });

  it("estimates tokens deterministically", () => {
    expect(estimateTokens("abcd")).toBe(1);
    expect(estimateTokens("abcde")).toBe(2);
  });
});

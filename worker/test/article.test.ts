import { describe, expect, it, vi } from "vitest";
import { extractJson, generateArticle } from "../src/generator/article";
import { generatedArticleSchema } from "../src/generator/schema";
import { topic, validArticle } from "./fixtures";

describe("article generation", () => {
  it("validates a fixed generated article", () => {
    expect(generatedArticleSchema.parse(validArticle)).toEqual(validArticle);
  });

  it("extracts fenced JSON", () => {
    expect(extractJson(`prefix\n\`\`\`json\n{"version":"1"}\n\`\`\``)).toEqual({ version: "1" });
  });

  it("feeds validation failures back and retries", async () => {
    const run = vi.fn()
      .mockResolvedValueOnce({ response: "{}" })
      .mockResolvedValueOnce({ response: JSON.stringify(validArticle) });
    const article = await generateArticle({ run }, "model", topic, validArticle.id, validArticle.generatedAt);
    expect(article).toEqual(validArticle);
    expect(run).toHaveBeenCalledTimes(2);
    const retryOptions = run.mock.calls[1]?.[1] as { messages: Array<{ content: string }> };
    expect(retryOptions.messages.at(-1)?.content).toContain("failed validation");
  });

  it("rejects output outside the word limit", () => {
    const invalid = { ...validArticle, article: { ...validArticle.article, bodyMarkdown: "Too short" } };
    expect(generatedArticleSchema.safeParse(invalid).success).toBe(false);
  });
});

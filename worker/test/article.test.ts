import { describe, expect, it, vi } from "vitest";
import { completeArticle, DEFAULT_MAX_TOKENS, extractJson, generateArticle } from "../src/generator/article";
import { generatedArticleSchema } from "../src/generator/schema";
import { topic, validAiArticle, validArticle } from "./fixtures";

describe("article generation", () => {
  it("validates a fixed generated article", () => {
    expect(generatedArticleSchema.parse(validArticle)).toEqual(validArticle);
  });

  it("extracts fenced JSON", () => {
    expect(extractJson(`prefix\n\`\`\`json\n{"version":"1"}\n\`\`\``)).toEqual({ version: "1" });
  });

  it("adds metadata and sources in code and records measured usage", async () => {
    const run = vi.fn().mockResolvedValue({
      response: JSON.stringify(validAiArticle),
      usage: { prompt_tokens: 500, completion_tokens: 1200 },
    });
    const result = await generateArticle({ run }, "model", topic, validArticle.id, validArticle.generatedAt);
    expect(result.article).toEqual(completeArticle(validAiArticle, topic, validArticle.id, validArticle.generatedAt));
    expect(result.article.meta.topicUrl).toBe(topic.url);
    expect(result.article.article.sources).toEqual([{ title: topic.title, url: topic.url }]);
    expect(result.metrics).toMatchObject({
      inputTokens: 500,
      outputTokens: 1200,
      source: "measured",
      llmAttempts: 1,
      regenerationCount: 0,
    });
    expect(run.mock.calls[0]?.[1]).toMatchObject({ max_tokens: DEFAULT_MAX_TOKENS });
  });

  it("repairs structural errors without resending source material", async () => {
    const numberedTopic = { ...topic, description: "Tickets cost ¥5,800 and each session lasts 90 minutes." };
    const run = vi.fn()
      .mockResolvedValueOnce({ response: "{}" })
      .mockResolvedValueOnce({ response: JSON.stringify(validAiArticle) });
    const result = await generateArticle({ run }, "model", numberedTopic, validArticle.id, validArticle.generatedAt);
    expect(result.metrics.regenerationCount).toBe(1);
    expect(run).toHaveBeenCalledTimes(2);
    const retryOptions = run.mock.calls[1]?.[1] as { messages: Array<{ content: string }> };
    const repair = JSON.parse(retryOptions.messages[1]?.content ?? "{}");
    expect(repair.invalidOutput).toBe("{}");
    expect(repair.allowed.urls).toEqual([topic.url]);
    expect(repair.allowed.titles).toEqual([topic.title]);
    expect(repair.allowed.importantNumbers).toEqual(expect.arrayContaining(["¥5,800", "90 minutes"]));
    expect(repair).not.toHaveProperty("compressedMaterial");
    expect(retryOptions.messages[1]?.content).not.toContain(numberedTopic.description);
    expect(result.metrics.source).toBe("estimated");
  });

  it("uses compressed material for content repairs", async () => {
    const invalid = {
      ...validAiArticle,
      article: { ...validAiArticle.article, bodyMarkdown: "## Short\n\nToo short" },
    };
    const run = vi.fn()
      .mockResolvedValueOnce({ response: JSON.stringify(invalid) })
      .mockResolvedValueOnce({ response: JSON.stringify(validAiArticle) });
    await generateArticle({ run }, "model", topic, validArticle.id, validArticle.generatedAt);
    const retryOptions = run.mock.calls[1]?.[1] as { messages: Array<{ content: string }> };
    const repair = JSON.parse(retryOptions.messages[1]?.content ?? "{}");
    expect(repair.compressedMaterial.summary).toBe(topic.description);
    expect(repair.compressedMaterial).not.toHaveProperty("description");
  });

  it("stops after two regeneration attempts", async () => {
    const run = vi.fn().mockResolvedValue({ response: "{}" });
    await expect(generateArticle({ run }, "model", topic, validArticle.id, validArticle.generatedAt))
      .rejects.toThrow("after 3 attempts");
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("rejects output outside the final word limit", () => {
    const invalid = { ...validArticle, article: { ...validArticle.article, bodyMarkdown: "Too short" } };
    expect(generatedArticleSchema.safeParse(invalid).success).toBe(false);
  });
});

import { describe, expect, it, vi } from "vitest";
import {
  buildEditorialTitle,
  buildHashtags,
  completeArticle,
  DEFAULT_MAX_TOKENS,
  extractMarkdownArticle,
  generateArticle,
} from "../src/generator/article";
import { generatedArticleSchema, markdownArticleSchema } from "../src/generator/schema";
import { topic, validArticle, validMarkdown, validMarkdownArticle } from "./fixtures";

describe("Markdown article generation", () => {
  it("validates a fixed final article", () => {
    expect(generatedArticleSchema.parse(validArticle)).toEqual(validArticle);
  });

  it("extracts Markdown, removes an H1 and generated Sources, and normalizes the lead", () => {
    const raw = `# Temporary title\n\n**Bottom line:** A quiet conclusion with two sentences. It remains factual.\n\n${validMarkdownArticle.bodyMarkdown}\n\n## Sources:\n\n- [Invented](https://example.com/invented)`;
    const result = extractMarkdownArticle(raw);
    expect(result.lead.startsWith("Bottom line:")).toBe(true);
    expect(result.bodyMarkdown).toBe(validMarkdownArticle.bodyMarkdown);
    expect(result.bodyMarkdown).not.toContain("Invented");
  });

  it("assembles metadata in code without JSON mode and records measured usage", async () => {
    const run = vi.fn().mockResolvedValue({
      response: validMarkdown,
      usage: { prompt_tokens: 500, completion_tokens: 1200 },
    });
    const result = await generateArticle({ run }, "model", topic, validArticle.id, validArticle.generatedAt);
    expect(result.article).toEqual(completeArticle(validMarkdownArticle, topic, validArticle.id, validArticle.generatedAt));
    expect(result.article.article.title).toBe(buildEditorialTitle(topic.title));
    expect(result.article.article.hashtags).toEqual(buildHashtags(topic));
    expect(result.article.article.sources).toEqual([{ title: topic.title, url: topic.url }]);
    expect(result.metrics).toMatchObject({
      inputTokens: 500,
      outputTokens: 1200,
      source: "measured",
      llmAttempts: 1,
      regenerationCount: 0,
    });
    expect(run.mock.calls[0]?.[1]).toMatchObject({ max_tokens: DEFAULT_MAX_TOKENS, temperature: 0.1 });
    expect(run.mock.calls[0]?.[1]).not.toHaveProperty("response_format");
  });

  it("repairs structural errors without resending source material", async () => {
    const numberedTopic = { ...topic, description: "Tickets cost ¥5,800 and each session lasts 90 minutes." };
    const run = vi.fn()
      .mockResolvedValueOnce({ response: "not an article" })
      .mockResolvedValueOnce({ response: validMarkdown });
    const result = await generateArticle({ run }, "model", numberedTopic, validArticle.id, validArticle.generatedAt);
    expect(result.metrics.regenerationCount).toBe(1);
    expect(run).toHaveBeenCalledTimes(2);
    const retryOptions = run.mock.calls[1]?.[1] as { messages: Array<{ content: string }> };
    const repair = JSON.parse(retryOptions.messages[1]?.content ?? "{}");
    expect(repair.invalidMarkdown).toBe("not an article");
    expect(repair.requirements.bodyMarkdown).toContain("950-1100 words");
    expect(repair.allowed.urls).toEqual([topic.url]);
    expect(repair.allowed.importantNumbers).toEqual(expect.arrayContaining(["¥5,800", "90 minutes"]));
    expect(repair).not.toHaveProperty("compressedMaterial");
    expect(retryOptions.messages[1]?.content).not.toContain(numberedTopic.description);
    expect(result.metrics.source).toBe("estimated");
  });

  it("uses compressed material to recompose content repairs", async () => {
    const invalid = `${validMarkdownArticle.lead}\n\n## Short\n\nToo short`;
    const run = vi.fn()
      .mockResolvedValueOnce({ response: invalid })
      .mockResolvedValueOnce({ response: validMarkdown });
    await generateArticle({ run }, "model", topic, validArticle.id, validArticle.generatedAt);
    const retryOptions = run.mock.calls[1]?.[1] as { messages: Array<{ content: string }> };
    const repair = JSON.parse(retryOptions.messages[1]?.content ?? "{}");
    expect(repair.compressedMaterial.summary).toBe(topic.description);
    expect(repair).not.toHaveProperty("invalidMarkdown");
  });

  it("normalizes harmless Markdown decoration around the required lead prefix", async () => {
    const run = vi.fn().mockResolvedValue({ response: validMarkdown.replace("Bottom line:", "**Bottom line:**") });
    const result = await generateArticle({ run }, "model", topic, validArticle.id, validArticle.generatedAt);
    expect(result.article.article.lead.startsWith("Bottom line:")).toBe(true);
    expect(result.metrics.llmAttempts).toBe(1);
  });

  it("stops after two regeneration attempts", async () => {
    const run = vi.fn().mockResolvedValue({ response: "not an article" });
    await expect(generateArticle({ run }, "model", topic, validArticle.id, validArticle.generatedAt))
      .rejects.toThrow("after 3 attempts");
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("rejects keyword-stuffed headings and repeated phrases", () => {
    const longHeading = validMarkdownArticle.bodyMarkdown.replace(/^## .+$/mu, `## ${"keyword ".repeat(20)}`);
    expect(markdownArticleSchema.safeParse({
      ...validMarkdownArticle,
      bodyMarkdown: longHeading,
    }).success).toBe(false);
    const repetitive = `${validMarkdownArticle.bodyMarkdown}\n\n${"quiet daily care ritual ".repeat(80)}`;
    expect(markdownArticleSchema.safeParse({
      ...validMarkdownArticle,
      bodyMarkdown: repetitive,
    }).success).toBe(false);
  });

  it("builds bounded titles and category hashtags deterministically", () => {
    expect(buildEditorialTitle("Short title").length).toBeGreaterThanOrEqual(60);
    expect(buildEditorialTitle("A".repeat(140)).length).toBeLessThanOrEqual(100);
    expect(buildHashtags(topic)).toHaveLength(4);
  });

  it("rejects output outside the final word limit", () => {
    const invalid = { ...validArticle, article: { ...validArticle.article, bodyMarkdown: "Too short" } };
    expect(generatedArticleSchema.safeParse(invalid).success).toBe(false);
  });
});

import { describe, expect, it, vi } from "vitest";
import {
  assembleBodyMarkdown,
  buildEditorialTitle,
  buildHashtags,
  completeArticle,
  DEFAULT_LEAD_MAX_TOKENS,
  DEFAULT_SECTION_MAX_TOKENS,
  DEFAULT_TEMPERATURE,
  extractMarkdownArticle,
  generateArticle,
  workersAiResponseText,
} from "../src/generator/article";
import { buildEditorialBrief, selectCategory } from "../src/generator/brief";
import { compressTopic } from "../src/generator/material";
import { generatedArticleSchema, markdownArticleSchema, sectionBodySchema } from "../src/generator/schema";
import {
  topic,
  validArticle,
  validLead,
  validMarkdown,
  validMarkdownArticle,
  validSectionBodies,
} from "./fixtures";

function mockSectionedRun(options?: {
  failLeadOnce?: boolean;
  failSectionOnce?: boolean;
  title?: string;
}) {
  const title = options?.title ?? "Quiet regional rail planning through a measured editorial lens today";
  let leadCalls = 0;
  let sectionCalls = 0;
  const sectionQueue = [...validSectionBodies];
  return vi.fn(async (_model: string, request: { messages: Array<{ role: string; content: string }> }) => {
    const system = request.messages[0]?.content ?? "";
    if (system.includes("write only the article lead") || system.includes("corrected lead only")) {
      leadCalls += 1;
      if (options?.failLeadOnce && leadCalls === 1) {
        return { response: "not a lead", usage: { prompt_tokens: 10, completion_tokens: 5 } };
      }
      return { response: validLead, usage: { prompt_tokens: 40, completion_tokens: 60 } };
    }
    if (system.includes("quiet editorial titles") || system.includes("Repair this title")) {
      return { response: title, usage: { prompt_tokens: 20, completion_tokens: 30 } };
    }
    // Section body or section repair
    sectionCalls += 1;
    if (options?.failSectionOnce && sectionCalls === 1) {
      return { response: "too short", usage: { prompt_tokens: 15, completion_tokens: 8 } };
    }
    const body = sectionQueue.shift() ?? validSectionBodies[0]!;
    return { response: body, usage: { prompt_tokens: 80, completion_tokens: 200 } };
  });
}

describe("Markdown article generation", () => {
  it("validates a fixed final article", () => {
    expect(generatedArticleSchema.parse(validArticle)).toEqual(validArticle);
  });

  it("extracts Markdown, removes an H1 and generated Sources, and strips legacy lead prefixes", () => {
    const raw = `# Temporary title\n\n**Bottom line:** A quiet conclusion with two sentences. It remains factual.\n\n${validMarkdownArticle.bodyMarkdown}\n\n## Sources:\n\n- [Invented](https://example.com/invented)`;
    const result = extractMarkdownArticle(raw);
    expect(result.lead.startsWith("Bottom line:")).toBe(false);
    expect(result.lead).toContain("A quiet conclusion with two sentences");
    expect(result.bodyMarkdown).toBe(validMarkdownArticle.bodyMarkdown);
    expect(result.bodyMarkdown).not.toContain("Invented");
  });

  it("generates lead and sections separately, then assembles metadata in code", async () => {
    const run = mockSectionedRun();
    const result = await generateArticle({ run }, "model", topic, validArticle.id, validArticle.generatedAt);
    expect(result.article.article.lead).toBe(validLead);
    expect(result.article.article.hashtags).toEqual(buildHashtags(topic));
    expect(result.article.article.sources).toEqual([{ title: topic.title, url: topic.url }]);
    expect(extractHeadingsFrom(result.article.article.bodyMarkdown).filter((heading) =>
      !["Sources:", "Product memo", "Editorial memo"].includes(heading),
    )).toHaveLength(4);
    expect(result.article.article.bodyMarkdown).toContain("## Product memo");
    expect(result.metrics.llmAttempts).toBeGreaterThanOrEqual(6); // lead + 4 sections + title
    expect(result.metrics.regenerationCount).toBe(0);
    expect(run.mock.calls[0]?.[1]).toMatchObject({
      max_tokens: DEFAULT_LEAD_MAX_TOKENS,
      temperature: DEFAULT_TEMPERATURE,
    });
    expect(run.mock.calls.some((call) => (call[1] as { max_tokens?: number })?.max_tokens === DEFAULT_SECTION_MAX_TOKENS)).toBe(true);
    expect(run.mock.calls[0]?.[1]).not.toHaveProperty("response_format");
  });

  it("repairs a failed lead without resending unrelated section material", async () => {
    const numberedTopic = { ...topic, description: "Tickets cost ¥5,800 and each session lasts 90 minutes." };
    const run = mockSectionedRun({ failLeadOnce: true });
    const result = await generateArticle({ run }, "model", numberedTopic, validArticle.id, validArticle.generatedAt);
    expect(result.metrics.regenerationCount).toBe(1);
    const repair = JSON.parse((run.mock.calls[1]?.[1] as { messages: Array<{ content: string }> }).messages[1]?.content ?? "{}");
    expect(repair.invalidLead).toBe("not a lead");
    expect(repair.requirements).toContain("habit or scene");
    expect(repair.allowed.importantNumbers).toEqual(expect.arrayContaining(["90 minutes"]));
    expect(repair.allowed.importantNumbers).not.toEqual(expect.arrayContaining(["¥5,800"]));
    expect(repair).not.toHaveProperty("compressedMaterial");
  });

  it("repairs a failed section with only that section's allowed facts", async () => {
    const run = mockSectionedRun({ failSectionOnce: true });
    const result = await generateArticle({ run }, "model", topic, validArticle.id, validArticle.generatedAt);
    expect(result.metrics.regenerationCount).toBe(1);
    const repairCall = run.mock.calls.find((call) =>
      String((call[1] as { messages: Array<{ content: string }> }).messages[0]?.content ?? "").includes("corrected Markdown paragraphs"),
    );
    const repair = JSON.parse((repairCall?.[1] as { messages: Array<{ content: string }> }).messages[1]?.content ?? "{}");
    expect(repair.invalidSection).toBe("too short");
    expect(repair.instruction).toContain("habit");
  });

  it("strips a legacy Bottom line prefix from an otherwise valid lead", async () => {
    const bodies = [...validSectionBodies];
    let index = 0;
    const run = vi.fn(async (_model: string, request: { messages: Array<{ content: string }> }) => {
      const system = request.messages[0]?.content ?? "";
      if (system.includes("article lead") || system.includes("corrected lead")) {
        return { response: `Bottom line: ${validLead}` };
      }
      if (system.includes("editorial titles")) {
        return { response: "Quiet regional rail planning through a measured editorial lens today" };
      }
      return { response: bodies[index++] ?? bodies[0]! };
    });
    const result = await generateArticle({ run }, "model", topic, validArticle.id, validArticle.generatedAt);
    expect(result.article.article.lead.startsWith("Bottom line:")).toBe(false);
    expect(result.article.article.lead).toBe(validLead);
  });

  it("stops after two regeneration attempts on a permanently invalid lead", async () => {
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

  it("partitions facts across sections without reuse and selects fixed headings", () => {
    const rich = {
      ...topic,
      title: "Regional commuting update for weekday rail riders",
      description: [
        "First fact about the weekday pass launch.",
        "Second fact covers regional coverage rules.",
        "Third fact mentions desk purchase options.",
        "Fourth fact notes weekend blackout dates.",
        "Fifth fact adds luggage guidance for riders.",
        "Sixth fact records customer support hours.",
      ].join(" "),
    };
    const brief = buildEditorialBrief(compressTopic(rich).material, rich, validArticle.generatedAt);
    expect(selectCategory(rich)).toBe("04 EVERYDAY JAPAN");
    expect(brief.headings).toHaveLength(4);
    expect(brief.headings.every((heading) => heading.split(/\s+/u).length >= 3 && heading.split(/\s+/u).length <= 8)).toBe(true);
    const allFacts = brief.sections.flatMap((section) => section.facts);
    expect(new Set(allFacts).size).toBe(allFacts.length);
    expect(assembleBodyMarkdown(brief.headings, validSectionBodies)).toContain("## ");
    expect(sectionBodySchema.safeParse(validSectionBodies[0]!).success).toBe(true);
  });

  it("still accepts the assembled fixture Markdown and appends code memos", () => {
    expect(markdownArticleSchema.parse(validMarkdownArticle)).toEqual(validMarkdownArticle);
    expect(validMarkdown.startsWith("Bottom line:")).toBe(false);
    const completed = completeArticle(validMarkdownArticle, topic, validArticle.id, validArticle.generatedAt, undefined, {
      productMemo: ["Price: ¥5,800"],
      editorialMemo: ["Confirm blackout dates on the operator page."],
    });
    expect(completed.imagePrompt).toBe(validArticle.imagePrompt);
    expect(completed.article.bodyMarkdown).toContain("## Product memo");
    expect(completed.article.bodyMarkdown).toContain("## Editorial memo");
    expect(completed.article.bodyMarkdown).toContain("## Sources:");
  });

  it("reads chat content when the response field is not the article text", () => {
    expect(workersAiResponseText({
      response: { category: "04" },
      choices: [{ message: { content: "{\"category\":\"04\"}" } }],
    })).toBe("{\"category\":\"04\"}");
    expect(workersAiResponseText({ response: "lead text" })).toBe("lead text");
  });

  it("rejects standalone product announcements without habit or culture facts", async () => {
    const productOnly = {
      ...topic,
      title: "Brand X launches new serum now available on Amazon",
      source: "prtimes",
      description: "Brand X launched a new serum priced at ¥3,980 including tax. The 30 mL bottle is now available on Amazon and Qoo10.",
    };
    await expect(generateArticle({ run: vi.fn() }, "model", productOnly, validArticle.id, validArticle.generatedAt))
      .rejects.toThrow(/standalone product announcements/i);
  });
});

function extractHeadingsFrom(value: string): string[] {
  return [...value.matchAll(/^##(?!#)\s+(.+)$/gmu)].map((match) => match[1]?.trim() ?? "");
}

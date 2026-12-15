import { describe, expect, it } from "vitest";
import { estimateTokens } from "../src/generator/material";
import { buildUserPrompt, EYECATCH_IMAGE_PROMPT, OUTPUT_REQUIREMENTS, REPAIR_SYSTEM_PROMPT, SYSTEM_PROMPT } from "../src/generator/prompt";
import { articleJsonSchema } from "../src/generator/schema";
import { topic, validAiArticle, validArticle } from "./fixtures";
import { completeArticle } from "../src/generator/article";
import { compressTopic } from "../src/generator/material";

describe("JAPAN, THROUGH HER editorial prompt", () => {
  it("contains the brand, audience, categories, and editorial safeguards", () => {
    expect(SYSTEM_PROMPT).toContain("JAPAN, THROUGH HER");
    expect(SYSTEM_PROMPT).toContain("Japan, seen through a woman's eyes");
    expect(SYSTEM_PROMPT).toContain("slow beauty");
    expect(SYSTEM_PROMPT).toContain("English-speaking Southeast Asia");
    for (const category of [
      "01 BEAUTY & THE JAPANESE WAY",
      "02 STYLE & AESTHETICS",
      "03 CULTURE & TRADITIONS",
      "04 EVERYDAY JAPAN",
    ]) expect(SYSTEM_PROMPT).toContain(category);
    expect(SYSTEM_PROMPT).toContain("Never generalize about all Japanese women");
    expect(SYSTEM_PROMPT).toContain("Separate sourced facts from interpretation");
    expect(SYSTEM_PROMPT).toContain("romanization (漢字)");
    expect(SYSTEM_PROMPT).toContain("requires verification");
    expect(SYSTEM_PROMPT).toContain("Mount Fuji, cherry blossoms, and torii");
    expect(SYSTEM_PROMPT).toContain("No real-name persona");
    expect(SYSTEM_PROMPT).toContain("Do not add a category field");
  });

  it("keeps repair output within the same editorial and factual constraints", () => {
    expect(REPAIR_SYSTEM_PROMPT).toContain("JAPAN, THROUGH HER");
    expect(REPAIR_SYSTEM_PROMPT).toContain("four-section, two-paragraph-per-section");
    expect(OUTPUT_REQUIREMENTS.bodyMarkdown).toContain("exactly 4 refined H2 headings");
    expect(REPAIR_SYSTEM_PROMPT).toContain("prohibition on generalization");
    expect(REPAIR_SYSTEM_PROMPT).toContain("Do not add facts, URLs, titles, dates, prices, or numbers");
  });

  it("keeps a bounded fixed prompt and the existing JSON contract", () => {
    expect(estimateTokens(SYSTEM_PROMPT)).toBeLessThan(700);
    expect(Object.keys(articleJsonSchema.properties)).toEqual(["article"]);
    expect(articleJsonSchema.properties.article.properties).not.toHaveProperty("category");
    expect(articleJsonSchema.properties.article.properties.lead).toEqual({ type: "string", minLength: 1 });
    expect(articleJsonSchema.properties.article.properties.bodyMarkdown.minLength).toBe(3000);
    expect(articleJsonSchema.properties.article.properties.bodyMarkdown.maxLength).toBe(14000);
  });

  it("uses the fixed eyecatch prompt without asking the article LLM to invent one", () => {
    expect(EYECATCH_IMAGE_PROMPT).toContain("Only a woman's hands are visible");
    expect(EYECATCH_IMAGE_PROMPT).toContain("generous negative space on the left side");
    expect(EYECATCH_IMAGE_PROMPT).toContain("deep bordeaux silk cord");
    expect(EYECATCH_IMAGE_PROMPT).toContain("blank, unprinted textured washi paper");
    expect(EYECATCH_IMAGE_PROMPT).toContain("no newspaper, no documents, no calligraphy");
    expect(EYECATCH_IMAGE_PROMPT).toContain("No face, no text, no letters, no logo");
    expect(SYSTEM_PROMPT).not.toContain("imagePrompt:");
    const completed = completeArticle(validAiArticle, topic, validArticle.id, validArticle.generatedAt);
    expect(completed.imagePrompt).toBe(EYECATCH_IMAGE_PROMPT);
  });

  it("passes only compressed source material in the user prompt", () => {
    const compressed = compressTopic(topic);
    const prompt = JSON.parse(buildUserPrompt(compressed.material, "2026-12-15T00:00:00.000Z"));
    expect(prompt.source).toEqual(compressed.material);
    expect(prompt.collectionDate).toBe("2026-12-15");
    expect(prompt).not.toHaveProperty("examples");
    expect(prompt).not.toHaveProperty("previousArticles");
  });
});

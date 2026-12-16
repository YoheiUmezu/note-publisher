import { describe, expect, it } from "vitest";
import { completeArticle } from "../src/generator/article";
import { estimateTokens } from "../src/generator/material";
import { compressTopic } from "../src/generator/material";
import {
  buildUserPrompt,
  EYECATCH_IMAGE_PROMPT,
  HEADING_TEMPLATES,
  LEAD_SYSTEM_PROMPT,
  OUTPUT_REQUIREMENTS,
  SECTION_REPAIR_SYSTEM_PROMPT,
  SYSTEM_PROMPT,
  TITLE_SYSTEM_PROMPT,
} from "../src/generator/prompt";
import { topic, validArticle, validMarkdownArticle } from "./fixtures";

describe("JAPAN, THROUGH HER editorial prompt", () => {
  it("contains the brand, audience, and editorial safeguards in the distilled system prompt", () => {
    expect(SYSTEM_PROMPT).toContain("JAPAN, THROUGH HER");
    expect(SYSTEM_PROMPT).toContain("slow beauty");
    expect(SYSTEM_PROMPT).toContain("Southeast Asia");
    expect(SYSTEM_PROMPT).toContain("Never treat Japan as a tourist destination");
    expect(SYSTEM_PROMPT).toContain("Never generalise about all Japanese women");
    expect(SYSTEM_PROMPT).toContain("Keep facts and observation separate");
    expect(SYSTEM_PROMPT).toContain("Do not invent a persona");
    expect(SYSTEM_PROMPT).toContain("Mount Fuji, cherry blossoms or torii gates");
    expect(SYSTEM_PROMPT).toContain("ONE section at a time");
    expect(SYSTEM_PROMPT).toContain("Return Markdown paragraphs only");
    expect(SYSTEM_PROMPT).toContain("Ban these meta phrases");
    expect(SYSTEM_PROMPT).toContain("Product memo");
    expect(SYSTEM_PROMPT).toContain("at most one soft hedge");
    expect(LEAD_SYSTEM_PROMPT).toContain("habit, scene, or ordinary moment");
    expect(LEAD_SYSTEM_PROMPT).not.toContain('beginning exactly with "Bottom line:"');
    expect(TITLE_SYSTEM_PROMPT).toContain("60-100 characters");
  });

  it("keeps category headings in code templates rather than free model invention", () => {
    for (const category of [
      "01 BEAUTY & THE JAPANESE WAY",
      "02 STYLE & AESTHETICS",
      "03 CULTURE & TRADITIONS",
      "04 EVERYDAY JAPAN",
    ] as const) {
      expect(HEADING_TEMPLATES[category].habit.length).toBeGreaterThan(0);
      expect(HEADING_TEMPLATES[category].living.length).toBeGreaterThan(0);
    }
    expect(SYSTEM_PROMPT).not.toContain("01 BEAUTY & THE JAPANESE WAY");
  });

  it("keeps repair output within factual constraints", () => {
    expect(SECTION_REPAIR_SYSTEM_PROMPT).toContain("JAPAN, THROUGH HER");
    expect(SECTION_REPAIR_SYSTEM_PROMPT).toContain("Do not generalise");
    expect(OUTPUT_REQUIREMENTS.section).toContain("Exactly 2 paragraphs");
    expect(OUTPUT_REQUIREMENTS.bodyMarkdown).toContain("800-1100 words");
    expect(OUTPUT_REQUIREMENTS.glossary).toContain("romaji (漢字)");
  });

  it("keeps a bounded fixed prompt and requires paragraphs instead of JSON mode", () => {
    expect(estimateTokens(SYSTEM_PROMPT)).toBeLessThan(700);
    expect(SYSTEM_PROMPT).toContain("no code fence");
    expect(SYSTEM_PROMPT).toContain("no preamble");
    expect(OUTPUT_REQUIREMENTS.section).toContain("No heading");
  });

  it("uses the fixed eyecatch prompt without asking the article LLM to invent one", () => {
    expect(EYECATCH_IMAGE_PROMPT).toContain("Only a woman's hands are visible");
    expect(EYECATCH_IMAGE_PROMPT).toContain("generous negative space on the left side");
    expect(EYECATCH_IMAGE_PROMPT).toContain("deep bordeaux silk cord");
    expect(EYECATCH_IMAGE_PROMPT).toContain("blank, unprinted textured washi paper");
    expect(EYECATCH_IMAGE_PROMPT).toContain("no newspaper, no documents, no calligraphy");
    expect(EYECATCH_IMAGE_PROMPT).toContain("No face, no text, no letters, no logo");
    expect(SYSTEM_PROMPT).not.toContain("imagePrompt:");
    const completed = completeArticle(validMarkdownArticle, topic, validArticle.id, validArticle.generatedAt);
    expect(completed.imagePrompt).toBe(EYECATCH_IMAGE_PROMPT);
  });

  it("passes only compressed source material in the legacy user prompt helper", () => {
    const compressed = compressTopic(topic);
    const prompt = JSON.parse(buildUserPrompt(compressed.material, "2026-12-15T00:00:00.000Z"));
    expect(prompt.source).toEqual(compressed.material);
    expect(prompt.collectionDate).toBe("2026-12-15");
    expect(prompt).not.toHaveProperty("examples");
    expect(prompt).not.toHaveProperty("previousArticles");
  });
});

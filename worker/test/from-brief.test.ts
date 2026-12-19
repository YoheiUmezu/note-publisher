import { describe, expect, it, vi } from "vitest";
import { editorialBriefFromContent, parseContentBrief } from "../src/generator/content-brief";
import type { ContentBrief } from "../src/generator/content-brief";
import { assertJapaneseProse, generateArticleFromBrief } from "../src/generator/from-brief";
import {
  buildEyecatchPrompt,
  JAPANESE_SYSTEM_PROMPT,
  SYSTEM_PROMPT,
} from "../src/generator/prompt";
import { leadSchema } from "../src/generator/schema";
import { validArticle, validLead, validSectionBodies } from "./fixtures";

const brief: ContentBrief = {
  category: "04",
  theme: "Household bathing after work",
  angle: "Shared heat as quiet recovery",
  facts: [
    { claim: "Households often bathe in the evening after work.", sourceUrl: "https://example.com/a" },
    { claim: "The tub is reheated rather than emptied between baths.", sourceUrl: "https://example.com/b" },
    { claim: "A soak of about ten minutes is a common survey description.", sourceUrl: "https://example.com/c" },
  ],
  observations: ["The heat that remains is a kind of courtesy."],
  term: { romaji: "ofuro", kanji: "お風呂", gloss: "a deep household bath" },
  seaAngle: "Readers in humid cities can keep the soak short.",
  sceneKey: "steam above a wooden tub at dusk",
};

function japaneseSentences(label: string): string {
  return Array.from({ length: 5 }, (_, index) => `${label}では湯と間を静かに繰り返す${index}`).join("。") + "。";
}

const japaneseLead = "夕方の入浴は家の中で熱を分け合うところから始まる。残った温度が一日の終わりを受け止める。回復は大きな宣言ではなく湯の残り方にある。";
const japaneseSection = `${japaneseSentences("所作")}\n\n${japaneseSentences("理由")}`;
const quietTitle = "Quiet regional rail planning through a measured editorial lens today";

function mockAi() {
  const sections = [...validSectionBodies];
  const japanese = [japaneseSection, japaneseSection, japaneseSection, japaneseSection];
  return vi.fn(async (_model: string, request: { messages: Array<{ role: string; content: string }> }) => {
    const system = request.messages[0]?.content ?? "";
    const user = request.messages[1]?.content ?? "";
    if (system.includes("逐語訳")) {
      return { response: system.includes("リードだけ") ? japaneseLead : japanese.shift() };
    }
    if (system.includes("editorial titles")) return { response: quietTitle };
    if (system.includes("article lead")) return { response: validLead };
    expect(system).toBe(SYSTEM_PROMPT);
    expect(user).not.toContain(brief.sceneKey);
    return { response: sections.shift() ?? validSectionBodies[0] };
  });
}

describe("editorial brief generation", () => {
  it("keeps observations out of the fact fields and uses the four code headings", () => {
    const editorial = editorialBriefFromContent(parseContentBrief(brief));
    expect(editorial.headings).toEqual([
      "The habit itself",
      "What it quietly protects",
      "The logic beneath it",
      "Living with it",
    ]);
    const facts = [editorial.leadFacts, ...editorial.sections.map((section) => section.facts)].flat();
    const observations = editorial.sections.flatMap((section) => section.observations);
    expect(facts).not.toContain(brief.observations[0]);
    expect(observations).toContain(brief.observations[0]);
    expect(new Set(facts).size).toBe(facts.length);
    expect(editorial.sections[3]?.seaAngle).toBe(brief.seaAngle);
    expect(editorial.sections[0]?.seaAngle).toBeNull();
    expect(editorial.sections[0]?.glossaryTerms).toEqual([brief.term]);
  });

  it("rejects emoji, hype, generalisation, anecdotes, and tourist motifs in English prose", () => {
    const second = "The room stays still after the water cools.";
    expect(() => leadSchema.parse(`All Japanese women are quiet in the evening. ${second}`)).toThrow(/generalise/u);
    expect(() => leadSchema.parse(`I remember my grandmother folding the towel. ${second}`)).toThrow(/anecdote/u);
    expect(() => leadSchema.parse(`This amazing habit changes the evening completely. ${second}`)).toThrow(/hype/u);
    expect(() => leadSchema.parse(`A torii stands in for the whole habit. ${second}`)).toThrow(/tourist/u);
    expect(() => assertJapaneseProse("日本人女性は皆、夕方に同じ湯を使う。部屋は静かに残る。", "lead")).toThrow(/generalise/u);
    expect(() => assertJapaneseProse("私は子供のころ、湯を分け合った。部屋は静かに残る。", "lead")).toThrow(/anecdote/u);
  });

  it("splits one Japanese block into two paragraphs when the sentences are already there", () => {
    const sentence = "部屋は静かに残る。";
    const block = Array.from({ length: 10 }, () => sentence).join("");
    const arranged = assertJapaneseProse(block, "section");
    expect(arranged.split(/\n\s*\n/u)).toHaveLength(2);
  });

  it("builds the eyecatch from the visual template and sceneKey only", () => {
    const prompt = buildEyecatchPrompt(brief.sceneKey);
    expect(prompt.startsWith("Quiet editorial photograph")).toBe(true);
    expect(prompt).toContain(`Scene: ${brief.sceneKey}.`);
    expect(prompt).not.toContain(brief.theme);
    expect(prompt).not.toContain(brief.angle);
    expect(prompt).not.toContain(brief.facts[0]?.claim);
    expect(prompt).not.toContain(quietTitle);
  });

  it("generates English by section, then a separate Japanese edit, and keeps article text out of the image prompt", async () => {
    const ai = { run: mockAi() };
    const result = await generateArticleFromBrief(ai, "model", brief, validArticle.id, validArticle.generatedAt);
    expect(ai.run).toHaveBeenCalledTimes(11);
    const systems = ai.run.mock.calls.map((call) => {
      const request = call[1] as { messages: Array<{ content: string }> };
      return request.messages[0]?.content ?? "";
    });
    expect(systems.filter((system) => system === SYSTEM_PROMPT)).toHaveLength(4);
    expect(systems.filter((system) => system === JAPANESE_SYSTEM_PROMPT)).toHaveLength(4);
    expect(result.article.imagePrompt).toBe(buildEyecatchPrompt(brief.sceneKey));
    expect(result.article.imagePrompt).not.toContain(result.article.article.title);
    expect(result.article.imagePrompt).not.toContain(result.article.article.lead);
    expect(result.article.article.bodyMarkdown).not.toContain("日本語版");
    expect(result.noteBodyMarkdown).toContain("## 日本語版");
    expect(result.noteBodyMarkdown).toContain("## 習慣そのもの");
    expect(result.noteBodyMarkdown).toContain("## Living with it");
    const sectionCalls = ai.run.mock.calls.filter((call) => {
      const request = call[1] as { messages: Array<{ content: string }> };
      return request.messages[0]?.content === SYSTEM_PROMPT;
    });
    const assignedFacts = sectionCalls.flatMap((call) => {
      const request = call[1] as { messages: Array<{ content: string }> };
      const payload = JSON.parse(request.messages[1]?.content ?? "{}") as { facts?: string[]; observations?: string[] };
      expect(payload.facts ?? []).not.toContain(brief.observations[0]);
      return payload.facts ?? [];
    });
    expect(assignedFacts).toEqual(expect.arrayContaining([
      "The tub is reheated rather than emptied between baths.",
      "A soak of about ten minutes is a common survey description.",
    ]));
    expect(assignedFacts).not.toContain("Households often bathe in the evening after work.");
  });
});

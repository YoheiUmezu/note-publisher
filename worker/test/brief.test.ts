import { describe, expect, it } from "vitest";
import {
  buildEditorialBrief,
  detectSeaAngle,
  extractGlossaryCandidates,
  selectCategory,
  selectHeadings,
} from "../src/generator/brief";
import { compressTopic } from "../src/generator/material";
import type { Topic } from "../src/types";

const base: Topic = {
  title: "Sample topic",
  url: "https://example.com/topic",
  source: "prtimes",
  publishedAt: "2026-12-16T00:00:00.000Z",
  description: "A short description.",
};

describe("editorial brief partitioning", () => {
  it("selects beauty category and humid-climate sea angle from skincare cues", () => {
    const topic = {
      ...base,
      title: "New ceramide serum for humid climates",
      description: "A skincare launch mentions humidity and UV care for Southeast Asia readers.",
    };
    expect(selectCategory(topic)).toBe("01 BEAUTY & THE JAPANESE WAY");
    expect(detectSeaAngle(topic, "01 BEAUTY & THE JAPANESE WAY")).toContain("humid");
  });

  it("assigns disjoint facts and fixed template headings", () => {
    const topic = {
      ...base,
      description: [
        "One. First sourced sentence about the habit.",
        "Two. Second sourced sentence about timing.",
        "Three. Third sourced sentence about price ¥3,980.",
        "Four. Fourth sourced sentence about channels.",
        "Five. Fifth sourced sentence about texture.",
        "Six. Sixth sourced sentence about support hours.",
      ].join(" "),
    };
    const brief = buildEditorialBrief(compressTopic(topic).material, topic, topic.publishedAt);
    expect(brief.headings).toEqual(selectHeadings(brief.category, `${topic.url}:${topic.publishedAt}`));
    const facts = brief.sections.flatMap((section) => section.facts);
    expect(new Set(facts).size).toBe(facts.length);
    expect(brief.sections[0]?.role).toBe("habit");
    expect(brief.sections[3]?.role).toBe("living");
    expect(brief.leadFacts.some((fact) => facts.includes(fact))).toBe(false);
  });

  it("extracts glossary candidates in romaji (kanji) — gloss form", () => {
    const terms = extractGlossaryCandidates("seiketsukan (清潔感) — a polished look of cleanliness is valued.");
    expect(terms).toEqual([
      { romaji: "seiketsukan", kanji: "清潔感", gloss: "a polished look of cleanliness is valued" },
    ]);
  });
});

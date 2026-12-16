import type { CompressedTopicMaterial, Topic } from "../types";
import {
  buildEditorialMemoNotes,
  extractProductMemoFields,
  formatProductMemo,
  isCommercialSentence,
} from "./editorial-constraints";
import { HEADING_TEMPLATES } from "./prompt";

export type EditorialCategory =
  | "01 BEAUTY & THE JAPANESE WAY"
  | "02 STYLE & AESTHETICS"
  | "03 CULTURE & TRADITIONS"
  | "04 EVERYDAY JAPAN";

export type SectionRole = "habit" | "protects" | "logic" | "living";

export const SECTION_ROLES: readonly SectionRole[] = ["habit", "protects", "logic", "living"] as const;

export interface GlossaryTerm {
  romaji: string;
  kanji: string;
  gloss: string;
}

export interface SectionBrief {
  role: SectionRole;
  heading: string;
  facts: string[];
  observations: string[];
  numbers: string[];
  seaAngle: string | null;
  glossaryTerms: GlossaryTerm[];
}

export interface EditorialBrief {
  category: EditorialCategory;
  headings: string[];
  leadFacts: string[];
  leadNumbers: string[];
  sections: SectionBrief[];
  seaAngle: string | null;
  productMemo: string[];
  editorialMemo: string[];
}

function plainSentences(value: string): string[] {
  return value
    .match(/[^.!?。！？]+[.!?。！？]?/gu)
    ?.map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0) ?? [];
}

function hashPick(seed: string, size: number): number {
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return size === 0 ? 0 : hash % size;
}

export function selectCategory(topic: Topic): EditorialCategory {
  const text = `${topic.title} ${topic.description}`.toLowerCase();
  if (/\b(?:skin|beauty|cream|serum|ceramide|cosmetic|fragrance|skincare|facial|makeup|cleans)\w*\b/u.test(text)) {
    return "01 BEAUTY & THE JAPANESE WAY";
  }
  if (/\b(?:style|fashion|dress|kimono|colour|color|aesthetic|fabric|wardrobe|outfit)\w*\b/u.test(text)) {
    return "02 STYLE & AESTHETICS";
  }
  if (/\b(?:culture|tradition|festival|gift|custom|obon|ceremony|ritual)s?\b|new year|seasonal event/u.test(text)) {
    return "03 CULTURE & TRADITIONS";
  }
  return "04 EVERYDAY JAPAN";
}

export function selectHeadings(category: EditorialCategory, seed: string): string[] {
  return SECTION_ROLES.map((role) => {
    const options = HEADING_TEMPLATES[category][role];
    return options[hashPick(`${seed}:${role}`, options.length)] ?? options[0]!;
  });
}

export function detectSeaAngle(topic: Topic, category: EditorialCategory): string | null {
  const text = `${topic.title} ${topic.description}`.toLowerCase();
  if (/humid|humidity|uv|ultraviolet|sunscreen|tropical|southeast asia|singapore|bangkok|jakarta|manila|kuala/u.test(text)) {
    return "Connect the habit to humid climates, UV care, or understated dress where the supplied facts support it. Keep this as practical living guidance, not tourism.";
  }
  if (category === "01 BEAUTY & THE JAPANESE WAY" || category === "02 STYLE & AESTHETICS") {
    return "Where relevant, note how the habit may translate for readers in humid climates without inventing climate-specific product claims.";
  }
  return null;
}

const ROLE_OBSERVATIONS: Record<SectionRole, string> = {
  habit: "Stay close to what is practised. Prefer concrete actions and stated details over interpretation.",
  protects: "Name the value the habit quietly holds. Keep tone calm; do not use meta labels for your reading.",
  logic: "Explain the quiet cultural or aesthetic logic without naming the explanation as interpretation.",
  living: "Connect the habit to ordinary life without second-person instruction lists or meta commentary.",
};

/** Extract optional glossary cues from text; code may pass these to the first relevant section only. */
export function extractGlossaryCandidates(text: string): GlossaryTerm[] {
  const matches = text.matchAll(
    /([A-Za-z][A-Za-z0-9-]{1,40})\s*[（(]\s*([\u3400-\u9FFF々〆ヵヶー]{1,12})\s*[）)]\s*(?:[—–\-−]|:|：)\s*([^.\n]{3,80})/gu,
  );
  const terms: GlossaryTerm[] = [];
  const seen = new Set<string>();
  for (const match of matches) {
    const romaji = match[1]?.trim() ?? "";
    const kanji = match[2]?.trim() ?? "";
    const gloss = match[3]?.trim().replace(/[,;].*$/u, "").trim() ?? "";
    const key = romaji.toLowerCase();
    if (!romaji || !kanji || !gloss || seen.has(key)) continue;
    seen.add(key);
    terms.push({ romaji, kanji, gloss });
  }
  return terms.slice(0, 4);
}

function isCommercialNumber(value: string): boolean {
  return /(?:¥|￥|\$)|(?:mL|ml)\b/iu.test(value);
}

/**
 * Partition compressed material so the lead and each section receive disjoint facts/numbers.
 * Commercial details go to Product memo; open questions go to Editorial memo.
 */
export function buildEditorialBrief(
  material: CompressedTopicMaterial,
  topic: Topic,
  generatedAt: string,
): EditorialBrief {
  const category = selectCategory(topic);
  const headings = selectHeadings(category, `${topic.url}:${generatedAt}`);
  const seaAngle = detectSeaAngle(topic, category);
  const sourceText = `${material.title} ${material.summary} ${topic.description}`;
  const productMemo = formatProductMemo(extractProductMemoFields(sourceText));
  const editorialMemo = buildEditorialMemoNotes(sourceText, productMemo);

  const sentences = plainSentences(material.summary).filter((sentence) => !isCommercialSentence(sentence));
  const numbers = material.importantNumbers.filter((value) => !isCommercialNumber(value));
  const glossary = extractGlossaryCandidates(`${material.title} ${material.summary}`);

  // Lead and sections receive disjoint sentence facts. Title anchors fill empty buckets without reuse.
  const leadFacts = sentences.slice(0, Math.min(2, sentences.length));
  const sectionSentences = sentences.slice(leadFacts.length);
  const buckets: string[][] = [[], [], [], []];
  sectionSentences.forEach((sentence, index) => {
    buckets[index % 4]!.push(sentence);
  });

  const leadNumbers = numbers.slice(0, Math.min(2, numbers.length));
  const sectionNumbers = numbers.slice(leadNumbers.length);
  const numberBuckets: string[][] = [[], [], [], []];
  sectionNumbers.forEach((value, index) => {
    numberBuckets[index % 4]!.push(value);
  });

  let titleAnchorAssigned = false;
  const sections: SectionBrief[] = SECTION_ROLES.map((role, index) => {
    let facts = buckets[index] ?? [];
    if (facts.length === 0) {
      if (!titleAnchorAssigned) {
        facts = [`Source title anchor only: ${material.title}`];
        titleAnchorAssigned = true;
      } else {
        facts = [`No additional source facts for this section. Stay within the established topic: ${material.title}`];
      }
    }
    return {
      role,
      heading: headings[index]!,
      facts,
      observations: [ROLE_OBSERVATIONS[role]],
      numbers: numberBuckets[index] ?? [],
      seaAngle: role === "living" ? seaAngle : null,
      glossaryTerms: role === "habit" ? glossary : [],
    };
  });

  return {
    category,
    headings,
    leadFacts,
    leadNumbers,
    sections,
    seaAngle,
    productMemo,
    editorialMemo,
  };
}

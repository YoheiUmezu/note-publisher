import type { CompressedTopicMaterial } from "../types";

export const SYSTEM_PROMPT = `Write an original English SEO article for international readers. Return only schema-valid JSON.
Lead: start "Bottom line:" or "TL;DR:", 2-3 sentences with conclusion and reader impact.
Body: 800-1400 words, informative H2/H3 Markdown, no second person, no Sources section.
Explain Japanese proper nouns briefly. Give JPY and approximate USD with rate "as of YYYY-MM-DD".
Use 60-100 character accurate title and 3-5 lowercase hashtags without #.
Use only supplied facts and numbers. No copying, invented facts, quotes, dates, prices, URLs, or exchange rates.
imagePrompt: 2-4 English sentences on scene, mood, colors; no faces, hands, text, logos, watermarks.`;

export const REPAIR_SYSTEM_PROMPT = "Return corrected schema-valid JSON only. Do not add facts, URLs, titles, dates, prices, or numbers beyond the allowed values.";

export function buildUserPrompt(material: CompressedTopicMaterial, generatedAt: string): string {
  return JSON.stringify({
    instruction: "Create article JSON from this compressed source material.",
    collectionDate: generatedAt.slice(0, 10),
    source: material,
  });
}

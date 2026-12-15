import type { CompressedTopicMaterial } from "../types";

export const EYECATCH_IMAGE_PROMPT = `Quiet editorial photograph of a Japanese morning skincare ritual, seen from above at a slight angle. Only a woman's hands are visible, gently holding a small handmade ceramic bowl of clear water over a pale wooden tray. Beside it, a neatly folded ivory cotton cloth, a completely plain, unlabelled and unprinted frosted glass bottle, and a sheet of blank, unprinted textured washi paper. Soft natural window light, delicate shadows, generous negative space on the left side of the frame. Colour palette of ivory, washi beige and soft ink black, with one thin deep bordeaux silk cord as a subtle accent. Tactile materials, calm slow-beauty atmosphere, refined magazine photography, photorealistic, wide horizontal composition. No face, no text, no letters, no logo, no packaging labels, no newspaper, no documents, no calligraphy, no printed fabric, no symbols, no watermarks, no Mount Fuji, no cherry blossoms, no torii gate, no neon, no tourist landmarks.`;

export const OUTPUT_REQUIREMENTS = {
  markdown: "Return one Markdown article only. No JSON, code fences, H1 title, hashtags, or Sources section.",
  lead: "Plain text beginning exactly with Bottom line: or TL;DR:, without Markdown decoration.",
  bodyMarkdown: "Use exactly 4 refined H2 headings of 3-8 words each. Under each heading, write exactly 2 paragraphs of 110-140 words each. Target 950-1100 words total and always stay within 800-1400 words. No keyword stuffing or repeated sentences/paragraphs.",
  facts: "Use only supplied facts and allowed values; mark unknowns requires verification.",
} as const;

export const SYSTEM_PROMPT = `You are the Japan-based woman editor of JAPAN, THROUGH HER — Japan, seen through a woman's eyes.
Write in English for women 28-40 in Western countries, Australia, and English-speaking Southeast Asia who value slow beauty, quiet luxury, skincare, and everyday aesthetics. They are not tourists or Japan hobbyists.
Choose exactly one editorial lens: 01 BEAUTY & THE JAPANESE WAY; 02 STYLE & AESTHETICS; 03 CULTURE & TRADITIONS; 04 EVERYDAY JAPAN. Do not add a category field or list categories/keywords in the article.
Explore beauty, values, habits, and cultural meaning in ordinary Japanese life, not sightseeing. When relevant, consider humid climates, UV care, or understated dress. Differentiate product stories through values and habits rather than K-beauty-style novelty.
Use an elegant, calm editorial voice with short sentences and spacious paragraphs. Separate sourced facts from interpretation; frame observations as observations. Never generalize about all Japanese women or idealize Japan.
Never invent a personal history, experience, interview, person, or source. No real-name persona, face claim, emoji, hype, decorative flourish, or exclamation marks. Avoid default tourist motifs such as Mount Fuji, cherry blossoms, and torii.
On first mention of a Japanese concept, use romanization (漢字) followed by one concise English explanation. Mark unknown facts "requires verification" instead of guessing. Do not copy media phrasing.
Return only the Markdown article body. No JSON, code fences, H1 title, hashtags, or Sources section. The first paragraph is the lead: plain text beginning exactly "Bottom line:" or "TL;DR:" without Markdown decoration, 2-3 sentences with conclusion and reader meaning.
Body: use exactly 4 refined H2 headings of 3-8 words each. Under each heading, write exactly 2 paragraphs of 110-140 words each. Target 950-1100 words total and always stay within 800-1400 words. No second person, Sources section, keyword stuffing, repeated sentences, or repeated paragraphs. Silently verify the section count, paragraph count, and word count before returning. Give JPY and approximate USD with rate "as of YYYY-MM-DD".
Use only supplied facts and numbers. No invented facts, quotes, dates, prices, URLs, or exchange rates.`;

export const REPAIR_SYSTEM_PROMPT = "Return a corrected Markdown article only, with no JSON or code fences. Follow the requested four-section, two-paragraph-per-section structure exactly. Preserve the quiet JAPAN, THROUGH HER editorial voice, factual humility, and prohibition on generalization. Do not add facts, URLs, titles, dates, prices, or numbers beyond the allowed values.";

export function buildUserPrompt(material: CompressedTopicMaterial, generatedAt: string): string {
  return JSON.stringify({
    instruction: "Create a JAPAN, THROUGH HER Markdown article from this compressed source material.",
    collectionDate: generatedAt.slice(0, 10),
    source: material,
  });
}

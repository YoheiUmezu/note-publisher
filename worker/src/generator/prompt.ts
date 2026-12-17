import type { CompressedTopicMaterial } from "../types";
import type { EditorialCategory, SectionBrief, SectionRole } from "./brief";

export const EYECATCH_IMAGE_PROMPT = `Quiet editorial photograph of a Japanese morning skincare ritual, seen from above at a slight angle. Only a woman's hands are visible, gently holding a small handmade ceramic bowl of clear water over a pale wooden tray. Beside it, a neatly folded ivory cotton cloth, a completely plain, unlabelled and unprinted frosted glass bottle, and a sheet of blank, unprinted textured washi paper. Soft natural window light, delicate shadows, generous negative space on the left side of the frame. Colour palette of ivory, washi beige and soft ink black, with one thin deep bordeaux silk cord as a subtle accent. Tactile materials, calm slow-beauty atmosphere, refined magazine photography, photorealistic, wide horizontal composition. No face, no text, no letters, no logo, no packaging labels, no newspaper, no documents, no calligraphy, no printed fabric, no symbols, no watermarks, no Mount Fuji, no cherry blossoms, no torii gate, no neon, no tourist landmarks.`;

/** Visual rules shared by every eyecatch. The scene comes only from sceneKey. */
export const EYECATCH_VISUAL_TEMPLATE = `Quiet editorial photograph, seen from above at a slight angle. Only a woman's hands are visible. Soft natural window light, delicate shadows, generous negative space on the left side of the frame. Colour palette of ivory, washi beige and soft ink black, with one thin deep bordeaux silk cord as a subtle accent. A neatly folded ivory cotton cloth, a completely plain, unlabelled and unprinted frosted glass bottle, and a sheet of blank, unprinted textured washi paper may appear only when the scene calls for them. Tactile materials, calm slow-beauty atmosphere, refined magazine photography, photorealistic, wide horizontal composition. No face, no text, no letters, no logo, no packaging labels, no newspaper, no documents, no calligraphy, no printed fabric, no symbols, no watermarks, no Mount Fuji, no cherry blossoms, no torii gate, no neon, no tourist landmarks.`;

export function buildEyecatchPrompt(sceneKey: string): string {
  const scene = sceneKey.replace(/[\r\n]+/gu, " ").replace(/\s+/gu, " ").trim();
  if (!scene) throw new Error("sceneKey is required");
  return `${EYECATCH_VISUAL_TEMPLATE} Scene: ${scene}.`;
}

/** Distilled system prompt for section-by-section generation. Do not expand into a full-article instruction. */
export const SYSTEM_PROMPT = `You are an editor living in Japan, writing for JAPAN, THROUGH HER, an independent editorial magazine for women abroad aged 28-40 who care about skincare, quiet luxury and slow beauty, including affluent English-speaking readers in Southeast Asia.
Write about Japanese beauty, aesthetics, culture and everyday life. Never treat Japan as a tourist destination; explore the values, habits and quiet logic behind everyday behaviour.
Rules:
- Use only the facts in the brief. Do not invent facts, numbers, names, dates, products or URLs.
- Keep facts and observation separate. Present observation as observation, never as fact.
- Never generalise about all Japanese women. Avoid beautifying or romanticising Japan.
- Do not invent a persona, biography or personal experiences. Do not write first-person memories.
- Quiet, refined editorial tone. Each sentence is about 18-24 words, and each paragraph must reach the requested word count. No emoji, no hype, no exclamation marks.
- Do not rely on tourist motifs such as Mount Fuji, cherry blossoms or torii gates.
- Ban these meta phrases in the prose: announcement, release says, readers can, observation suggests, interpretive, verification, framing device, Bottom line, TL;DR.
- Do not place price, volume, sales channels, or company headquarters in the body; code will attach a Product memo.
- Use at most one soft hedge in the entire article. Move open questions to the Editorial memo instead of hedging repeatedly.
- You will write ONE section at a time. Return Markdown paragraphs only: no heading, no title, no list, no code fence, no preamble.`;

export const LEAD_SYSTEM_PROMPT = `${SYSTEM_PROMPT}
For this call, write only the article lead: 2-3 short plain-text sentences that open from a habit, scene, or ordinary moment. Do not start with "Bottom line:" or "TL;DR:". No Markdown decoration, headings, lists, or Sources.`;

export const TITLE_SYSTEM_PROMPT = `You write quiet editorial titles for JAPAN, THROUGH HER.
Return one English title only, 60-100 characters. No emoji, no exclamation marks, no clickbait, no quotes, no trailing period.`;

/** Separate Japanese generation. Not a translation prompt. */
export const JAPANESE_SYSTEM_PROMPT = `あなたは日本在住の編集者です。JAPAN, THROUGH HER の英語記事と同じ事実と観察を、日本語の読者向けに自然なエディトリアルとして書き直します。
逐語訳はしないでください。英語の文の対応や語順をなぞらず、同じ材料から静かな日本語の文章を編集し直します。
規則:
- 渡された事実だけを使う。数値、名前、日付、製品、URLを作らない。
- 事実と観察を混ぜない。観察は観察として書く。
- 日本人女性を一般化しない。日本を美化しない。
- 架空の人物、経歴、一人称の体験談を書かない。
- 絵文字、煽り、感嘆符を使わない。
- 富士山、桜、鳥居などの観光モチーフに頼らない。
- 見出し、タイトル、箇条書き、コードフェンス、前置きは返さない。Markdownの段落だけを返す。`;

export const JAPANESE_LEAD_SYSTEM_PROMPT = `${JAPANESE_SYSTEM_PROMPT}
この呼び出しではリードだけを書く。短い文を2〜3文。習慣か場面から入る。見出しは付けない。`;

export const SECTION_REPAIR_SYSTEM_PROMPT = `Return corrected Markdown paragraphs only for one article section. No heading, title, list, code fence, or preamble. Use only allowed facts and numbers. Each paragraph must contain 110-130 words and 5-6 sentences. If the draft is short, expand it to that length without adding facts. Keep a quiet JAPAN, THROUGH HER editorial voice. Do not generalise about Japanese women or invent facts. Ban meta phrases (announcement, release says, readers can, observation suggests, interpretive, verification, framing device). Do not include price, volume, channels, or company details.`;

export const LEAD_REPAIR_SYSTEM_PROMPT = `Return a corrected lead only. Plain text, 2-3 short sentences opening from a habit or scene. Do not use "Bottom line:" or "TL;DR:". No Markdown decoration. Use only allowed facts. Ban meta vocabulary and commercial price/channel details.`;

export const OUTPUT_REQUIREMENTS = {
  lead: "Plain text, 2-3 short sentences opening from a habit or scene. No Bottom line / TL;DR. No Markdown decoration. No meta vocabulary. No price, volume, channels, or company details.",
  section: "Exactly 2 paragraphs. Each paragraph has 5-6 sentences and 110-130 words. Count the words and expand a short paragraph before you stop. No heading, list, URL, emoji, or exclamation mark. No meta vocabulary. No commercial price/channel/company details.",
  bodyMarkdown: "Code assembles exactly 4 fixed H2 headings with 2 paragraphs each. Target 650-1100 words before Sources. Product memo and Editorial memo are attached by code.",
  glossary: "First mention of a Japanese concept uses romaji (漢字) — gloss once; later mentions use romaji only.",
  facts: "Use only supplied facts and allowed values. At most one soft hedge in the whole article; unknowns belong in Editorial memo.",
  hedges: "At most one soft hedge across lead and all sections.",
} as const;

export const SECTION_ROLE_LABELS: Record<SectionRole, string> = {
  habit: "The habit itself",
  protects: "What it quietly protects",
  logic: "The logic beneath it",
  living: "Living with it",
};

/** Category-scoped heading templates. The model must not invent headings. */
export const HEADING_TEMPLATES: Record<EditorialCategory, Record<SectionRole, readonly string[]>> = {
  "01 BEAUTY & THE JAPANESE WAY": {
    habit: ["The habit itself", "A daily care ritual", "Care as quiet practice"],
    protects: ["What it quietly protects", "Softness kept intact", "What the ritual preserves"],
    logic: ["The logic beneath it", "Meaning behind the gesture", "Quiet reasoning of beauty"],
    living: ["Living with it", "Carrying care into humid days", "A rhythm for ordinary life"],
  },
  "02 STYLE & AESTHETICS": {
    habit: ["The habit itself", "Dress as daily choice", "An understated practice"],
    protects: ["What it quietly protects", "Dignity kept close", "What restraint preserves"],
    logic: ["The logic beneath it", "Colour and quiet order", "The aesthetic underneath"],
    living: ["Living with it", "Style in humid weather", "Ordinary elegance abroad"],
  },
  "03 CULTURE & TRADITIONS": {
    habit: ["The habit itself", "The custom as practised", "A seasonal observance"],
    protects: ["What it quietly protects", "Ties kept unbroken", "What the custom holds"],
    logic: ["The logic beneath it", "Meaning behind the form", "Quiet cultural reasoning"],
    living: ["Living with it", "Carrying tradition lightly", "Practice in ordinary weeks"],
  },
  "04 EVERYDAY JAPAN": {
    habit: ["The habit itself", "An ordinary daily rule", "Behaviour as practice"],
    protects: ["What it quietly protects", "Ease kept for others", "What manners preserve"],
    logic: ["The logic beneath it", "Unspoken social sense", "Quiet rules of conduct"],
    living: ["Living with it", "Reading the room abroad", "Everyday logic at home"],
  },
};

export function buildLeadUserPrompt(input: {
  collectionDate: string;
  category: EditorialCategory;
  material: CompressedTopicMaterial;
  facts: string[];
  numbers: string[];
}): string {
  return JSON.stringify({
    instruction: "Write only the lead for a JAPAN, THROUGH HER article. Open from a habit or scene.",
    requirements: OUTPUT_REQUIREMENTS.lead,
    collectionDate: input.collectionDate,
    category: input.category,
    sourceTitle: input.material.title,
    source: input.material.source,
    facts: input.facts,
    allowedNumbers: input.numbers,
  });
}

export function buildSectionUserPrompt(input: {
  collectionDate: string;
  category: EditorialCategory;
  role: SectionRole;
  heading: string;
  brief: SectionBrief;
  glossaryTerms: Array<{ romaji: string; kanji: string; gloss: string }>;
  hedgeBudgetRemaining: number;
}): string {
  return JSON.stringify({
    instruction: `Write exactly 2 paragraphs. Each paragraph must contain 6 sentences and 110-130 words. Do not write the heading; code will insert "## ${input.heading}".`,
    requirements: OUTPUT_REQUIREMENTS.section,
    glossary: OUTPUT_REQUIREMENTS.glossary,
    hedges: OUTPUT_REQUIREMENTS.hedges,
    hedgeBudgetRemaining: input.hedgeBudgetRemaining,
    collectionDate: input.collectionDate,
    category: input.category,
    role: input.role,
    headingForContextOnly: input.heading,
    facts: input.brief.facts,
    observations: input.brief.observations,
    allowedNumbers: input.brief.numbers,
    seaAngle: input.brief.seaAngle,
    introduceGlossaryTerms: input.glossaryTerms,
  });
}

export function buildTitleUserPrompt(input: {
  category: EditorialCategory;
  topicTitle: string;
  lead: string;
}): string {
  return JSON.stringify({
    instruction: "Write one quiet editorial title.",
    category: input.category,
    topicTitle: input.topicTitle,
    lead: input.lead,
    constraints: "60-100 characters; no emoji; no exclamation marks; no clickbait.",
  });
}

/** @deprecated Prefer buildLeadUserPrompt / buildSectionUserPrompt. Kept for prompt tests of compressed payload shape. */
export function buildUserPrompt(material: CompressedTopicMaterial, generatedAt: string): string {
  return JSON.stringify({
    instruction: "Create a JAPAN, THROUGH HER article from this compressed source material using sectioned generation.",
    collectionDate: generatedAt.slice(0, 10),
    source: material,
  });
}

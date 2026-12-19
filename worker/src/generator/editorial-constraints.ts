import type { Topic } from "../types";

/** Meta vocabulary that must not appear in lead or section prose. */
export const BANNED_META_VOCAB_PATTERN =
  /\b(?:announcement|release says|the release|readers can|observation suggests|interpretive|verification|framing device|requires verification|bottom line|tl;dr)\b/iu;

/** Soft hedges / caveats; at most one match across lead + body sections. */
export const HEDGE_PATTERN =
  /\b(?:appears to|seem(?:s|ed)? to|may(?:be)?|might|possibly|perhaps|unclear|unknown|if confirmed|not settled|cannot (?:yet )?confirm|remain(?:s)? uncertain)\b/iu;

/** Claims that treat Japanese women as a single type. */
export const GENERALIZATION_PATTERN =
  /\b(?:all|every)\s+Japanese\s+women\b|\bJapanese\s+women\s+(?:are|always|never|all)\b|\b(?:every|all)\s+women\s+in\s+Japan\b|\b(?:the\s+)?Japanese\s+woman\s+(?:is|always|never)\b/iu;

/** Invented first-person memories and personal anecdotes. */
export const ANECDOTE_PATTERN =
  /\b(?:I|we)\s+(?:remember|grew up|once|used to|learned)\b|\bmy\s+(?:mother|grandmother|childhood|memory|memories)\b|\bwhen I was\b|\bI (?:have|had) always\b/iu;

/** Sensational wording beyond exclamation marks and emoji. */
export const HYPE_PATTERN =
  /\b(?:shocking|amazing|unbelievable|you won't believe|must[- ]see|game[- ]changer|insane|stunning|ultimate guide)\b/iu;

/** Commercial / company detail that belongs in the Product memo, not body prose. */
export const COMMERCIAL_DETAIL_PATTERN =
  /(?:¥|￥|US\$|\$)\s*[\d,]+|\b\d+\s*(?:mL|ml|g\b|kg\b)|(?:priced at|tax[- ]included|including tax|sales channels?|headquartered|representative director|\bAmazon\b|\bQoo10\b|\bRakuten\b|TikTok Shop)/iu;

const HABIT_CULTURE_PATTERN =
  /\b(?:habit|ritual|custom|practice|everyday|daily care|ofuro|bathing|fermentation|seasonal|gift(?:-|\s)?giving|manners|aesthetic|quiet care|self-care|routine|tradition|observance|attention|softness|restraint)\b/iu;

const PRODUCT_LAUNCH_PATTERN =
  /\b(?:launches?|launched|releases?|released|new product|now available|on sale|first item|SKU)\b/iu;

export function countPatternMatches(value: string, pattern: RegExp): number {
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  const global = new RegExp(pattern.source, flags);
  return [...value.matchAll(global)].length;
}

export function hasBannedMetaVocabulary(value: string): boolean {
  return BANNED_META_VOCAB_PATTERN.test(value);
}

export function hedgeCount(value: string): number {
  return countPatternMatches(value, HEDGE_PATTERN);
}

/** Remove soft hedges so a section can stay inside the one-hedge article budget. */
export function stripSoftHedges(value: string): string {
  return value
    .replace(/\bappears to\b/giu, "")
    .replace(/\bseemed to\b/giu, "")
    .replace(/\bseems to\b/giu, "")
    .replace(/\bseem to\b/giu, "")
    .replace(/\bmay be\b/giu, "is")
    .replace(/\bmight be\b/giu, "is")
    .replace(/\bmaybe\b/giu, "")
    .replace(/\bmay\b/giu, "")
    .replace(/\bmight\b/giu, "")
    .replace(/\bpossibly\b/giu, "")
    .replace(/\bperhaps\b/giu, "")
    .replace(/\bif confirmed\b/giu, "")
    .replace(/\bnot settled\b/giu, "")
    .replace(/\bcannot yet confirm\b/giu, "")
    .replace(/\bcannot confirm\b/giu, "")
    .replace(/\bremains uncertain\b/giu, "")
    .replace(/\bremain uncertain\b/giu, "")
    .replace(/\bunclear\b/giu, "")
    .replace(/\bunknown\b/giu, "")
    .replace(/[ \t]{2,}/gu, " ")
    .replace(/ +([,.;])/gu, "$1");
}

export function hasCommercialDetails(value: string): boolean {
  return COMMERCIAL_DETAIL_PATTERN.test(value);
}

export function hasGeneralization(value: string): boolean {
  return GENERALIZATION_PATTERN.test(value);
}

export function hasFictionalAnecdote(value: string): boolean {
  return ANECDOTE_PATTERN.test(value);
}

export function hasHypeWording(value: string): boolean {
  return HYPE_PATTERN.test(value);
}

export function isCommercialSentence(value: string): boolean {
  return COMMERCIAL_DETAIL_PATTERN.test(value);
}

export function isHabitCultureSentence(value: string): boolean {
  return HABIT_CULTURE_PATTERN.test(value);
}

function plainSentences(value: string): string[] {
  return value
    .match(/[^.!?。！？]+[.!?。！？]?/gu)
    ?.map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0) ?? [];
}

export interface ProductMemoFields {
  price: string | null;
  volume: string | null;
  channels: string[];
  company: string | null;
  headquarters: string | null;
}

export function extractProductMemoFields(text: string): ProductMemoFields {
  const price = text.match(/(?:¥|￥)\s*[\d,]+(?:\s*(?:including tax|tax[- ]included|（税込）|税込))?/iu)?.[0]?.trim()
    ?? text.match(/(?:US\$|\$)\s*[\d,]+/iu)?.[0]?.trim()
    ?? null;
  const volume = text.match(/\b\d+\s*(?:mL|ml)\b/iu)?.[0]?.trim() ?? null;
  const channels = [...new Set(
    (text.match(/\b(?:Amazon|Qoo10|Rakuten|TikTok Shop)\b/giu) ?? []).map((item) => item.trim()),
  )];
  const company = text.match(/\b([A-Z][A-Za-z0-9&.'\-\s]{2,60}?)\s+(?:launched|released|founded|announced)/u)?.[1]?.trim()
    ?? null;
  const headquarters = text.match(/headquartered in ([^.;]+)/iu)?.[1]?.trim()
    ?? text.match(/\b(?:in|at)\s+([A-Za-z\s-]+(?:,\s*[A-Za-z\s-]+)*Tokyo)/iu)?.[1]?.trim()
    ?? null;

  return { price, volume, channels, company, headquarters };
}

export function formatProductMemo(fields: ProductMemoFields): string[] {
  const lines: string[] = [];
  if (fields.price) lines.push(`Price: ${fields.price}`);
  if (fields.volume) lines.push(`Volume: ${fields.volume}`);
  if (fields.channels.length > 0) lines.push(`Channels: ${fields.channels.join(", ")}`);
  if (fields.company) lines.push(`Company: ${fields.company}`);
  if (fields.headquarters) lines.push(`Headquarters: ${fields.headquarters}`);
  return lines;
}

export function buildEditorialMemoNotes(text: string, productLines: string[]): string[] {
  const notes: string[] = [];
  if (/requires verification|not (?:fully )?(?:listed|itemised|settled)|independent (?:lab )?confirmation/iu.test(text)) {
    notes.push("Source leaves some claims open; confirm against primary packaging or company records before stronger restatement.");
  }
  if (productLines.length > 0) {
    notes.push("Commercial figures and channels are listed only in Product memo; do not treat body prose as a price sheet.");
  }
  const incomplete = plainSentences(text).filter((sentence) =>
    /not (?:provided|listed|specified)|unknown|unclear|beyond the (?:release|summary)/iu.test(sentence),
  );
  for (const sentence of incomplete.slice(0, 2)) {
    notes.push(sentence.replace(/\s+/gu, " ").trim());
  }
  return [...new Set(notes)].slice(0, 4);
}

/**
 * Standalone press releases that are only new-product announcements are rejected
 * unless the material also carries multiple habit/culture theme facts.
 */
export function isEditorialEligibleTopic(topic: Topic): boolean {
  const text = `${topic.title} ${topic.description}`;
  const habitFacts = plainSentences(text).filter(isHabitCultureSentence);
  const productHeavy = PRODUCT_LAUNCH_PATTERN.test(text) && hasCommercialDetails(text);

  if (productHeavy && habitFacts.length < 2) return false;
  if (PRODUCT_LAUNCH_PATTERN.test(text) && habitFacts.length < 2 && /prtimes/iu.test(topic.source)) {
    return false;
  }
  return true;
}

export function filterEditorialTopics(topics: Topic[]): Topic[] {
  return topics.filter(isEditorialEligibleTopic);
}

import type { CompressedTopic, CompressedTopicMaterial, Topic } from "../types";

const MAX_SUMMARY_CHARS = 1200;
const MAX_SENTENCES = 6;
const MAX_NUMBERS = 20;

export function estimateTokens(value: string): number {
  return Math.ceil(value.length / 4);
}

function plainText(value: string): string {
  return value
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/giu, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/giu, " ")
    .replace(/<[^>]+>/gu, " ")
    .replace(/&nbsp;/giu, " ")
    .replace(/&amp;/giu, "&")
    .replace(/&lt;/giu, "<")
    .replace(/&gt;/giu, ">")
    .replace(/&quot;/giu, '"')
    .replace(/&#(?:x0*39|0*39);/giu, "'")
    .replace(/\s+/gu, " ")
    .trim();
}

function sentences(value: string): string[] {
  return value.match(/[^.!?。！？]+[.!?。！？]?/gu)?.map((sentence) => sentence.trim()).filter(Boolean) ?? [];
}

function importantNumbers(value: string): string[] {
  const matches = value.match(/(?:\b\d{4}[-/]\d{1,2}[-/]\d{1,2}\b|(?:¥|￥|US\$|\$)?\d[\d,.]*(?:\s?(?:%|円| yen|JPY|USD|minutes?|hours?|days?|years?|歳|日|時間|分|年))?)/giu);
  return [...new Set(matches?.map((match) => match.trim()).filter(Boolean) ?? [])].slice(0, MAX_NUMBERS);
}

function truncate(value: string, maximum: number): string {
  return value.length <= maximum ? value : `${value.slice(0, maximum - 1).trimEnd()}…`;
}

export function compressTopic(topic: Topic): CompressedTopic {
  const before = plainText(topic.description);
  const allSentences = sentences(before);
  const selected = new Set<number>();
  for (let index = 0; index < Math.min(2, allSentences.length); index += 1) selected.add(index);
  for (let index = 0; index < allSentences.length && selected.size < MAX_SENTENCES; index += 1) {
    if (/\d/u.test(allSentences[index] ?? "")) selected.add(index);
  }
  for (let index = 0; index < allSentences.length && selected.size < MAX_SENTENCES; index += 1) selected.add(index);
  const summary = truncate([...selected].sort((a, b) => a - b).map((index) => allSentences[index]).join(" "), MAX_SUMMARY_CHARS);
  const material: CompressedTopicMaterial = {
    title: truncate(plainText(topic.title), 300),
    url: topic.url,
    source: topic.source,
    publishedAt: topic.publishedAt,
    summary,
    importantNumbers: importantNumbers(before),
  };
  return {
    material,
    metrics: {
      beforeChars: before.length,
      afterChars: summary.length,
      beforeTokensEstimated: estimateTokens(before),
      afterTokensEstimated: estimateTokens(summary),
    },
    sample: {
      before: truncate(before, 240),
      after: summary.length > 240 ? `${summary.slice(0, 100)}… ${summary.slice(-120)}` : summary,
    },
  };
}

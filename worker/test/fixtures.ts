import type { GeneratedArticle, ImageAsset, Topic } from "../src/types";
import type { MarkdownArticle } from "../src/generator/schema";
import { EYECATCH_IMAGE_PROMPT } from "../src/generator/prompt";

export const topic: Topic = {
  title: "New seasonal rail pass announced for regional Japan",
  url: "https://Example.com/news/rail-pass",
  source: "prtimes",
  publishedAt: "2026-12-07T00:00:00.000Z",
  description: "A regional railway announced a seasonal pass for international visitors. Tickets cost ¥5,800 and each session lasts 90 minutes.",
};

const SECTION_HEADINGS = [
  "The habit itself",
  "What it quietly protects",
  "The logic beneath it",
  "Living with it",
] as const;

function sentence(label: string, index: number): string {
  const tag = `${label}${index}`;
  return `Word${tag}a word${tag}b word${tag}c word${tag}d word${tag}e word${tag}f word${tag}g word${tag}h word${tag}i word${tag}j word${tag}k word${tag}l word${tag}m word${tag}n word${tag}o word${tag}p word${tag}q word${tag}r word${tag}s word${tag}t.`;
}

function paragraph(label: string, start: number): string {
  return Array.from({ length: 5 }, (_, offset) => sentence(label, start + offset)).join(" ");
}

function sectionBody(label: string): string {
  return `${paragraph(label, 1)}\n\n${paragraph(label, 6)}`;
}

export const editorialHeadings = [...SECTION_HEADINGS];

export const editorialBody = SECTION_HEADINGS
  .map((heading, index) => `## ${heading}\n\n${sectionBody(`s${index}`)}`)
  .join("\n\n");

export const validLead =
  "Weekday commuting often begins with one quiet choice about how to move through a dense city. A seasonal rail pass can turn that choice into a repeatable habit rather than a scramble for tickets. The change is practical rather than scenic.";

export const validSectionBodies = SECTION_HEADINGS.map((_, index) => sectionBody(`s${index}`));

export const validArticle: GeneratedArticle = {
  version: "1",
  id: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
  generatedAt: "2026-12-07T00:02:11.000Z",
  article: {
    title: "Japan's New Regional Rail Pass Makes Winter Travel Easier for Visitors",
    lead: validLead,
    bodyMarkdown: `${editorialBody}\n\n## Sources:\n\n- [Railway announcement](https://example.com/news/rail-pass)`,
    hashtags: ["japan", "travel", "railways"],
    sources: [{ title: "Railway announcement", url: "https://example.com/news/rail-pass" }],
    estimatedReadMinutes: 5,
  },
  imagePrompt: EYECATCH_IMAGE_PROMPT,
  meta: {
    topicUrl: topic.url,
    topicTitle: topic.title,
    source: topic.source,
  },
};

export const validMarkdownArticle: MarkdownArticle = {
  lead: validArticle.article.lead,
  bodyMarkdown: validArticle.article.bodyMarkdown.split("\n\n## Sources:")[0] ?? "",
};

export const validMarkdown = `${validMarkdownArticle.lead}\n\n${validMarkdownArticle.bodyMarkdown}`;

export const imageAsset: ImageAsset = {
  r2Key: "images/2026/12/07/01ARZ3NDEKTSV4RRFFQ69G5FAV.jpg",
  url: "https://account.r2.cloudflarestorage.com/note-auto-images/image.jpg?X-Amz-Signature=test",
  width: 1024,
  height: 576,
  bytes: 243_210,
};

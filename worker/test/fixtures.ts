import type { GeneratedArticle, ImageAsset, Topic } from "../src/types";
import type { AiArticle } from "../src/generator/schema";
import { EYECATCH_IMAGE_PROMPT } from "../src/generator/prompt";

export const topic: Topic = {
  title: "New seasonal rail pass announced for regional Japan",
  url: "https://Example.com/news/rail-pass",
  source: "prtimes",
  publishedAt: "2026-12-07T00:00:00.000Z",
  description: "A regional railway announced a seasonal pass for international visitors.",
};

const editorialBody = [
  "The meaning of daily care",
  "Texture and routine",
  "Fragrance in close proximity",
  "A quiet editorial perspective",
].map((heading, section) => {
  const paragraph = (start: number) => Array.from(
    { length: 100 },
    (_, index) => `detail${section}-${start + index}`,
  ).join(" ");
  return `## ${heading}\n\n${paragraph(0)}\n\n${paragraph(100)}`;
}).join("\n\n");

export const validArticle: GeneratedArticle = {
  version: "1",
  id: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
  generatedAt: "2026-12-07T00:02:11.000Z",
  article: {
    title: "Japan's New Regional Rail Pass Makes Winter Travel Easier for Visitors",
    lead: "Bottom line: A new pass makes regional rail travel simpler. International visitors can plan fewer individual tickets.",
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

export const validAiArticle: AiArticle = {
  article: {
    title: validArticle.article.title,
    lead: validArticle.article.lead,
    bodyMarkdown: validArticle.article.bodyMarkdown.split("\n\n## Sources:")[0] ?? "",
    hashtags: validArticle.article.hashtags,
    estimatedReadMinutes: validArticle.article.estimatedReadMinutes,
  },
};

export const imageAsset: ImageAsset = {
  r2Key: "images/2026/12/07/01ARZ3NDEKTSV4RRFFQ69G5FAV.jpg",
  url: "https://account.r2.cloudflarestorage.com/note-auto-images/image.jpg?X-Amz-Signature=test",
  width: 1024,
  height: 576,
  bytes: 243_210,
};

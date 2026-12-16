import type { ArticleWebhook } from "../src/webhook/article.schema";

export const validPayload: ArticleWebhook = {
  version: "1",
  article: {
    title: "A practical guide to a new regional rail pass in Japan",
    lead: "Weekday travel often starts with one quiet choice about how to move. A regional pass can make that choice repeatable instead of a scramble for tickets.",
    bodyMarkdown: "## Why it matters\n\nThe pass covers selected regional lines.\n\n## Sources:\n\n- [Announcement](https://example.com/news/rail-pass)",
    hashtags: ["japan", "travel", "railways"],
    sources: [{ title: "Announcement", url: "https://example.com/news/rail-pass" }],
    estimatedReadMinutes: 5,
  },
  image: {
    r2Key: "images/2026/12/07/01ARZ3NDEKTSV4RRFFQ69G5FAV.jpg",
    url: "https://account.r2.cloudflarestorage.com/bucket/image.jpg?signature=test",
    width: 1024,
    height: 576,
    bytes: 4,
  },
  meta: {
    topicUrl: "https://example.com/news/rail-pass",
    topicTitle: "New regional rail pass",
    source: "prtimes",
  },
};

export const articleId = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
export const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);

import type { Topic } from "../types";

export const SYSTEM_PROMPT = `You write original English SEO articles about Japanese news for international readers.
Return only one JSON object that conforms exactly to the supplied schema. If structured output is unavailable, return only a fenced json code block.
Start the lead with "Bottom line:" or "TL;DR:" and state the conclusion and reader impact in 2-3 sentences.
Write bodyMarkdown in 800-1500 words using informative H2 and H3 headings. Never use second person.
State every monetary amount in both JPY and approximate USD, and state the exchange rate "as of YYYY-MM-DD" using the collection date.
At first mention, explain Japanese places, facilities, organizations, and systems briefly in English parentheses or an appositive.
End bodyMarkdown with a "Sources:" section listing every original URL together with its title.
Use a clear, accurate, click-worthy but not clickbait title of 60-100 characters. Use 3-5 lowercase English hashtags without #.
Do not copy source text or images. Do not invent facts, quotes, prices, dates, or exchange rates; clearly identify estimates and uncertainty.
imagePrompt must be 2-4 English sentences describing scene, atmosphere, and color palette without faces, hands, readable text, logos, or watermarks.
Set sources to the supplied source title and URL. Echo the supplied version, id, generatedAt, and meta values exactly.`;

export function buildUserPrompt(topic: Topic, id: string, generatedAt: string): string {
  return JSON.stringify({
    instruction: "Create the article JSON from this source material.",
    version: "1",
    id,
    generatedAt,
    collectionDate: generatedAt.slice(0, 10),
    meta: {
      topicUrl: topic.url,
      topicTitle: topic.title,
      source: topic.source,
    },
    source: {
      title: topic.title,
      url: topic.url,
      publishedAt: topic.publishedAt,
      description: topic.description,
    },
  });
}

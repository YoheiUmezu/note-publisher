import { describe, expect, it, vi } from "vitest";
import { crawlSources, normalizeUrl, parseReddit, parseRss } from "../src/pipeline/crawler";

const source = { name: "prtimes", url: "https://prtimes.jp/index.rdf" };

describe("crawler", () => {
  it("normalizes tracking parameters, fragments, host case, and trailing slashes", () => {
    expect(normalizeUrl("https://EXAMPLE.com/news/?utm_source=x&gclid=y&id=2#top"))
      .toBe("https://example.com/news?id=2");
  });

  it("parses RSS and limits entries to 25", () => {
    const entries = Array.from({ length: 30 }, (_, index) =>
      `<item><title>Story ${index}</title><link>https://example.com/${index}</link><pubDate>Mon, 07 Dec 2026 00:00:00 GMT</pubDate><description>Summary</description></item>`,
    ).join("");
    const topics = parseRss(`<rss><channel>${entries}</channel></rss>`, source);
    expect(topics).toHaveLength(25);
    expect(topics[0]).toMatchObject({ title: "Story 0", source: "prtimes", description: "Summary" });
  });

  it("parses Reddit listings", () => {
    const [topic] = parseReddit({
      data: { children: [{ data: { title: "Trip report", permalink: "/r/JapanTravel/comments/1/trip/", created_utc: 1_700_000_000, selftext: "Details" } }] },
    }, { name: "reddit-japantravel", url: "https://www.reddit.com/r/JapanTravel/new.json?limit=25" });
    expect(topic?.url).toBe("https://www.reddit.com/r/JapanTravel/comments/1/trip");
    expect(topic?.description).toBe("Details");
  });

  it("keeps successful sources when another source fails", async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("<rss><channel><item><title>Story</title><link>https://example.com/story</link></item></channel></rss>"))
      .mockRejectedValueOnce(new Error("offline"));
    const result = await crawlSources([
      source,
      { name: "reddit", url: "https://www.reddit.com/r/JapanTravel/new.json?limit=25" },
    ], fetchImpl);
    expect(result.topics).toHaveLength(1);
    expect(result.errors).toHaveLength(1);
  });
});

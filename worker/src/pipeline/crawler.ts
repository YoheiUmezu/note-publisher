import { XMLParser } from "fast-xml-parser";
import type { NewsSource, Topic } from "../types";

const USER_AGENT = "note-auto-publisher/0.1 (+https://github.com/YoheiUmezu/note-publisher)";
const MAX_ITEMS = 25;

export function normalizeUrl(value: string): string {
  const url = new URL(value);
  url.hostname = url.hostname.toLowerCase();
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (key.toLowerCase().startsWith("utm_") || ["fbclid", "gclid"].includes(key.toLowerCase())) {
      url.searchParams.delete(key);
    }
  }
  url.pathname = url.pathname.replace(/\/+$/u, "") || "/";
  return url.toString();
}

function text(value: unknown): string {
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (typeof value === "object" && value !== null && "#text" in value) return text(value["#text"]);
  return "";
}

function items(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null);
  return typeof value === "object" && value !== null ? [value as Record<string, unknown>] : [];
}

function isoDate(value: unknown): string {
  const timestamp = Date.parse(text(value));
  return Number.isNaN(timestamp) ? new Date(0).toISOString() : new Date(timestamp).toISOString();
}

export function parseRss(xml: string, source: NewsSource): Topic[] {
  const parser = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true });
  const document = parser.parse(xml) as Record<string, unknown>;
  const rss = document.rss as Record<string, unknown> | undefined;
  const channel = rss?.channel as Record<string, unknown> | undefined;
  const rdf = document.RDF as Record<string, unknown> | undefined;
  const feed = document.feed as Record<string, unknown> | undefined;
  const entries = items(channel?.item ?? rdf?.item ?? feed?.entry).slice(0, MAX_ITEMS);

  return entries.flatMap((entry) => {
    const url = text(entry.link || entry.guid);
    const title = text(entry.title).trim();
    if (!url || !title) return [];
    return [{
      title,
      url: normalizeUrl(url),
      source: source.name,
      publishedAt: isoDate(entry.pubDate ?? entry.date ?? entry.published ?? entry.updated),
      description: text(entry.description ?? entry.summary ?? entry.content).trim(),
    }];
  });
}

interface RedditListing {
  data?: {
    children?: Array<{
      data?: {
        title?: string;
        url?: string;
        permalink?: string;
        created_utc?: number;
        selftext?: string;
      };
    }>;
  };
}

export function parseReddit(listing: RedditListing, source: NewsSource): Topic[] {
  return (listing.data?.children ?? []).slice(0, MAX_ITEMS).flatMap(({ data }) => {
    if (!data?.title) return [];
    const url = data.url ?? (data.permalink ? `https://www.reddit.com${data.permalink}` : "");
    if (!url) return [];
    return [{
      title: data.title,
      url: normalizeUrl(url),
      source: source.name,
      publishedAt: new Date((data.created_utc ?? 0) * 1000).toISOString(),
      description: data.selftext ?? "",
    }];
  });
}

async function crawlSource(source: NewsSource, fetchImpl: typeof fetch): Promise<Topic[]> {
  const response = await fetchImpl(source.url, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/rss+xml, application/xml, application/json" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`${source.name} returned HTTP ${response.status}`);
  const isReddit = new URL(source.url).hostname.endsWith("reddit.com");
  return isReddit
    ? parseReddit(await response.json() as RedditListing, source)
    : parseRss(await response.text(), source);
}

export async function crawlSources(
  sources: NewsSource[],
  fetchImpl: typeof fetch = fetch,
): Promise<{ topics: Topic[]; errors: string[] }> {
  const results = await Promise.allSettled(sources.map((source) => crawlSource(source, fetchImpl)));
  const topics: Topic[] = [];
  const errors: string[] = [];
  results.forEach((result, index) => {
    if (result.status === "fulfilled") topics.push(...result.value);
    else errors.push(`${sources[index]?.name ?? "unknown"}: ${String(result.reason)}`);
  });
  return { topics, errors };
}

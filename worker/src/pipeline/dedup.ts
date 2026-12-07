import type { Topic } from "../types";

const THIRTY_DAYS_SECONDS = 30 * 24 * 60 * 60;

export async function urlHash(normalizedUrl: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalizedUrl));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function filterUnseen(kv: KVNamespace, topics: Topic[]): Promise<Topic[]> {
  const checks = await Promise.all(topics.map(async (topic) => ({
    topic,
    seen: await kv.get(`seen:url:${await urlHash(topic.url)}`),
  })));
  return checks.filter(({ seen }) => seen === null).map(({ topic }) => topic);
}

export async function markSeen(kv: KVNamespace, topic: Topic, firstSeenAt: string): Promise<void> {
  await kv.put(
    `seen:url:${await urlHash(topic.url)}`,
    JSON.stringify({ title: topic.title, source: topic.source, firstSeenAt }),
    { expirationTtl: THIRTY_DAYS_SECONDS },
  );
}

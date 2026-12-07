import type { Topic } from "../types";

export function pickLatest(topics: Topic[]): Topic | null {
  return [...topics].sort((left, right) =>
    Date.parse(right.publishedAt) - Date.parse(left.publishedAt),
  )[0] ?? null;
}

import { CATEGORY_CODES } from "../../../worker/src/generator/content-brief";
import type { CategoryCode } from "../../../worker/src/generator/content-brief";

const TOKYO = "Asia/Tokyo";

export function tokyoDateKey(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TOKYO,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** One category per Tokyo calendar day, rotating 01 through 04. */
export function categoryForTokyoDate(now: Date): CategoryCode {
  const key = tokyoDateKey(now);
  const [year, month, day] = key.split("-").map((part) => Number(part));
  const dayOfYear = Math.floor((Date.UTC(year!, month! - 1, day!) - Date.UTC(year!, 0, 1)) / 86_400_000) + 1;
  return CATEGORY_CODES[(dayOfYear - 1) % CATEGORY_CODES.length]!;
}

export function dailyIdentitySalt(now: Date): string {
  return `tokyo:${tokyoDateKey(now)}`;
}

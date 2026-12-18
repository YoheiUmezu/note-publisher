import { ZodError } from "zod";
import { workersAiResponseText } from "../../../worker/src/generator/article";
import { CATEGORY_BY_CODE, parseContentBrief } from "../../../worker/src/generator/content-brief";
import type { CategoryCode, ContentBrief } from "../../../worker/src/generator/content-brief";
import type { AiRunner } from "../../../worker/src/types";

const BRIEF_SYSTEM = `You write one editorial brief for JAPAN, THROUGH HER. Return one JSON object and nothing else.
Use only sourced claims. Do not invent numbers, dates, product names, or URLs.
Observations are not facts. sceneKey is a visual scene only, with no title and no article sentences.
Do not generalise about all Japanese women. Do not use Mount Fuji, cherry blossoms, or torii.`;

export function jsonObjectFromModel(raw: string): unknown {
  const fenced = raw.trim().match(/```(?:json)?\s*([\s\S]*?)```/iu);
  const candidate = (fenced?.[1] ?? raw).trim();
  for (let start = candidate.indexOf("{"); start >= 0; start = candidate.indexOf("{", start + 1)) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let index = start; index < candidate.length; index += 1) {
      const char = candidate[index];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === "\"") inString = false;
        continue;
      }
      if (char === "\"") inString = true;
      else if (char === "{") depth += 1;
      else if (char === "}") {
        depth -= 1;
        if (depth === 0) {
          try {
            return JSON.parse(candidate.slice(start, index + 1)) as unknown;
          } catch {
            break;
          }
        }
      }
    }
  }
  throw new Error("Brief response was not JSON");
}

function looksLikeBrief(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && "theme" in value && "facts" in value;
}

function withScheduledCategory(value: unknown, category: CategoryCode): unknown {
  if (!looksLikeBrief(value)) return value;
  const raw = value.category;
  const next = typeof raw === "string" && raw.startsWith(category) ? { ...value, category } : value;
  const term = next.term;
  if (typeof term !== "object" || term === null) return next;
  const kanji = (term as Record<string, unknown>).kanji;
  const kept = typeof kanji === "string" ? kanji.match(/[\u3040-\u30FF\u3400-\u9FFF々〆ヵヶー]/gu)?.join("") ?? "" : "";
  if (!kept) return next;
  return { ...next, term: { ...(term as Record<string, unknown>), kanji: kept } };
}

/** Models sometimes echo the instruction and nest the brief under shape. */
export function briefValueFromModel(raw: string): unknown {
  const parsed = jsonObjectFromModel(raw);
  if (looksLikeBrief(parsed)) return parsed;
  if (typeof parsed !== "object" || parsed === null) return parsed;
  for (const key of ["shape", "brief", "contentBrief"]) {
    const nested = (parsed as Record<string, unknown>)[key];
    if (looksLikeBrief(nested)) return nested;
  }
  return parsed;
}

function repairHint(error: unknown): string {
  if (error instanceof ZodError) {
    return error.issues.slice(0, 6).map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join(".") : "brief";
      return `${path} ${issue.code}`;
    }).join("; ");
  }
  const message = error instanceof Error ? error.message.split("\n")[0] : "invalid brief";
  return message?.slice(0, 180) || "invalid brief";
}

async function sourcesRespond(brief: ContentBrief, fetchImpl: typeof fetch): Promise<boolean> {
  const urls = [...new Set(brief.facts.map((fact) => fact.sourceUrl))];
  const checks = await Promise.all(urls.map(async (url) => {
    try {
      const response = await fetchImpl(url, { method: "GET", redirect: "follow", signal: AbortSignal.timeout(12_000) });
      return response.ok;
    } catch {
      return false;
    }
  }));
  return checks.every(Boolean);
}

export async function generateDailyBrief(
  ai: AiRunner,
  model: string,
  category: CategoryCode,
  fetchImpl: typeof fetch = fetch,
): Promise<ContentBrief> {
  let lastError = "Brief generation failed";
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const response = await ai.run(model, {
      messages: [
        { role: "system", content: BRIEF_SYSTEM },
        {
          role: "user",
          content: [
            `Write the brief for category ${category} (${CATEGORY_BY_CODE[category]}).`,
            "The whole reply is one JSON object. Put category, theme, angle, facts, observations, term, seaAngle, and sceneKey on that object. Do not wrap them.",
            `category must be exactly "${category}".`,
            "facts has at least 3 items of {claim, sourceUrl}. Each sourceUrl is a real https page for that claim.",
            "observations is an array of exactly 3 strings. Each string is one sentence under 200 characters and does not repeat a claim.",
            "term is an object with romaji, kanji, and gloss. kanji is one Japanese word such as 朝市, with no Latin letters and no parentheses.",
            "sceneKey is one visual scene of at most 120 characters.",
            attempt === 0 ? "" : `The previous reply was rejected: ${lastError}`,
          ].filter(Boolean).join("\n"),
        },
      ],
      max_tokens: 1200,
      temperature: 0.2,
    });
    try {
      const brief = parseContentBrief(withScheduledCategory(
        briefValueFromModel(workersAiResponseText(response)),
        category,
      ));
      if (brief.category !== category) throw new Error("Brief category did not match the scheduled category");
      if (!await sourcesRespond(brief, fetchImpl)) throw new Error("A brief source URL did not respond");
      return brief;
    } catch (error) {
      lastError = repairHint(error);
    }
  }
  throw new Error(`Daily brief failed validation: ${lastError}`);
}

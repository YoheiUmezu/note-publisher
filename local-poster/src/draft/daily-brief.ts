import { CATEGORY_BY_CODE, parseContentBrief } from "../../../worker/src/generator/content-brief";
import type { CategoryCode, ContentBrief } from "../../../worker/src/generator/content-brief";
import type { AiRunner } from "../../../worker/src/types";

const BRIEF_SYSTEM = `You write one editorial brief for JAPAN, THROUGH HER. Return one JSON object and nothing else.
Use only sourced claims. Do not invent numbers, dates, product names, or URLs.
Observations are not facts. sceneKey is a visual scene only, with no title and no article sentences.
Do not generalise about all Japanese women. Do not use Mount Fuji, cherry blossoms, or torii.`;

function responseText(response: unknown): string {
  if (typeof response === "string") return response;
  if (typeof response === "object" && response !== null && "response" in response) {
    const value = response.response;
    return typeof value === "string" ? value : "";
  }
  return "";
}

export function jsonObjectFromModel(raw: string): unknown {
  const fenced = raw.trim().match(/```(?:json)?\s*([\s\S]*?)```/iu);
  const candidate = (fenced?.[1] ?? raw).trim();
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("Brief response was not JSON");
  return JSON.parse(candidate.slice(start, end + 1)) as unknown;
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
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await ai.run(model, {
      messages: [
        { role: "system", content: BRIEF_SYSTEM },
        {
          role: "user",
          content: JSON.stringify({
            category,
            categoryLabel: CATEGORY_BY_CODE[category],
            shape: {
              category: "01 | 02 | 03 | 04",
              theme: "string",
              angle: "string",
              facts: [{ claim: "string", sourceUrl: "https URL" }],
              observations: ["string"],
              term: { romaji: "string", kanji: "string", gloss: "string" },
              seaAngle: "string",
              sceneKey: "visual scene only",
            },
            minimumFacts: 3,
            repair: attempt === 0 ? null : lastError,
          }),
        },
      ],
      max_tokens: 1200,
      temperature: 0.4,
    });
    try {
      const brief = parseContentBrief(jsonObjectFromModel(responseText(response)));
      if (brief.category !== category) throw new Error("Brief category did not match the scheduled category");
      if (!await sourcesRespond(brief, fetchImpl)) throw new Error("A brief source URL did not respond");
      return brief;
    } catch (error) {
      lastError = error instanceof Error ? error.message.split("\n")[0] ?? lastError : lastError;
    }
  }
  throw new Error("Daily brief failed validation");
}

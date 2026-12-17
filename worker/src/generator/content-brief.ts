import { z } from "zod";
import type { EditorialBrief, SectionBrief } from "./brief";
import { SECTION_ROLES } from "./brief";
import { isCommercialSentence } from "./editorial-constraints";
import { SECTION_ROLE_LABELS } from "./prompt";

export const CATEGORY_CODES = ["01", "02", "03", "04"] as const;

export type CategoryCode = (typeof CATEGORY_CODES)[number];

export const CATEGORY_BY_CODE = {
  "01": "01 BEAUTY & THE JAPANESE WAY",
  "02": "02 STYLE & AESTHETICS",
  "03": "03 CULTURE & TRADITIONS",
  "04": "04 EVERYDAY JAPAN",
} as const;

export const JAPANESE_SECTION_HEADINGS = [
  "習慣そのもの",
  "静かに守っているもの",
  "その下にある論理",
  "ともに暮らす",
] as const;

const sourcedFactSchema = z.object({
  claim: z.string().trim().min(1).max(500),
  sourceUrl: z.url().refine((value) => value.startsWith("https://"), "sourceUrl must be https"),
});

export const contentBriefSchema = z.object({
  category: z.enum(CATEGORY_CODES),
  theme: z.string().trim().min(1).max(200),
  angle: z.string().trim().min(1).max(400),
  facts: z.array(sourcedFactSchema).min(3).max(12),
  observations: z.array(z.string().trim().min(1).max(400)).min(1).max(8),
  term: z.object({
    romaji: z.string().trim().regex(/^[A-Za-z][A-Za-z0-9-]*$/u),
    kanji: z.string().trim().regex(/^[\u3040-\u30FF\u3400-\u9FFF々〆ヵヶー]+$/u),
    gloss: z.string().trim().min(2).max(80),
  }),
  seaAngle: z.string().trim().min(1).max(400).optional(),
  sceneKey: z.string().trim().min(1).max(120),
}).superRefine((brief, ctx) => {
  const claims = new Set(brief.facts.map((fact) => fact.claim.trim()));
  brief.observations.forEach((observation, index) => {
    if (claims.has(observation.trim())) {
      ctx.addIssue({
        code: "custom",
        message: "observations must not repeat a fact claim",
        path: ["observations", index],
      });
    }
  });
});

export type ContentBrief = z.infer<typeof contentBriefSchema>;

export function parseContentBrief(value: unknown): ContentBrief {
  return contentBriefSchema.parse(value);
}

function numbersIn(value: string): string[] {
  return value.match(/\d[\d,.]*/gu) ?? [];
}

function distribute<T>(items: T[]): T[][] {
  const buckets: T[][] = [[], [], [], []];
  items.forEach((item, index) => {
    buckets[index % 4]!.push(item);
  });
  return buckets;
}

/**
 * Turn an editorial brief into section assignments.
 * Facts and observations stay in separate fields. The same claim is not reused.
 */
export function editorialBriefFromContent(brief: ContentBrief): EditorialBrief {
  const category = CATEGORY_BY_CODE[brief.category];
  const headings = SECTION_ROLES.map((role) => SECTION_ROLE_LABELS[role]);
  const narrativeFacts = brief.facts.filter((fact) => !isCommercialSentence(fact.claim));
  const leadFacts = narrativeFacts.slice(0, 1).map((fact) => fact.claim);
  const sectionFacts = distribute(narrativeFacts.slice(1).map((fact) => fact.claim));
  const sectionObservations = distribute(brief.observations);
  const leadNumbers = numbersIn(leadFacts.join(" "));
  const sections: SectionBrief[] = SECTION_ROLES.map((role, index) => ({
    role,
    heading: headings[index]!,
    facts: sectionFacts[index] ?? [],
    observations: sectionObservations[index] ?? [],
    numbers: numbersIn((sectionFacts[index] ?? []).join(" ")),
    seaAngle: role === "living" ? brief.seaAngle ?? null : null,
    glossaryTerms: role === "habit" ? [brief.term] : [],
  }));

  return {
    category,
    headings,
    leadFacts,
    leadNumbers,
    sections,
    seaAngle: brief.seaAngle ?? null,
    productMemo: [],
    editorialMemo: [],
  };
}

export function hashtagsForCategory(category: CategoryCode): string[] {
  if (category === "01") return ["beauty", "skincare", "slowbeauty", "japan"];
  if (category === "02") return ["style", "aesthetics", "japan", "quietluxury"];
  if (category === "03") return ["culture", "traditions", "japan", "everydayjapan"];
  return ["japan", "everydayjapan", "slowliving", "culture"];
}

export function sourceLinks(brief: ContentBrief): Array<{ title: string; url: string }> {
  const seen = new Set<string>();
  const links: Array<{ title: string; url: string }> = [];
  for (const fact of brief.facts) {
    if (seen.has(fact.sourceUrl)) continue;
    seen.add(fact.sourceUrl);
    links.push({ title: fact.claim.replaceAll("[", "\\[").replaceAll("]", "\\]").slice(0, 120), url: fact.sourceUrl });
  }
  return links;
}

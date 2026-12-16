/**
 * Create one note.com draft using the new sectioned Workers generator path,
 * then enqueue it for local-poster Playwright draft save.
 */
import "dotenv/config";
import { copyFileSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { ulid } from "ulid";
import { generateArticle } from "../../worker/src/generator/article";
import { countWords } from "../../worker/src/generator/schema";
import type { AiRunner, Topic } from "../../worker/src/types";
import { ensureDataDirectories, queueFilename, queuedArticleSchema } from "../src/queue/store";
import { loadConfig } from "../src/config";

const topic: Topic = {
  title: "KOTOSHINA original treatments at bamford WELLNESS SPA, 1 Hotel Tokyo",
  url: "https://prtimes.jp/main/html/rd/p/000000010.000039014.html",
  source: "prtimes",
  publishedAt: "2026-10-01T04:30:00.000Z",
  description: [
    "Kyoto organic skincare brand KOTOSHINA (コトシナ) — a house built around Uji green tea began offering three original treatments at bamford WELLNESS SPA on the 38th floor of 1 Hotel Tokyo from 23 September 2026 as a year-round menu.",
    "1 Hotel Tokyo opened in March 2026 in Akasaka, Tokyo, and positions itself as a sustainable luxury hotel.",
    "Bal Co., Ltd. says the partnership fits 1 Hotels' practice of featuring regionally rooted brands.",
    "KOTOSHINA has previously partnered with Park Hyatt Kyoto, Four Seasons Kyoto, and Andaz Tokyo Toranomon Hills.",
    "The KOTOSHINA Lifting Facial runs 60 minutes for ¥33,000 including tax.",
    "KOTOSHINA Body Flow runs 60 minutes for ¥31,000 or 90 minutes for ¥41,000 including tax.",
    "Japanese Harmony combines face and body for 90 minutes at ¥43,000 or 120 minutes at ¥57,000 including tax.",
    "Body Flow begins with breathing guided by a mild green-tea scent and uses green-tea body butter.",
    "Japanese Harmony opens with a foot ritual before merging the Body Flow approach across the body.",
    "KOTOSHINA was founded in 2012 with an organic green-tea garden in Uji, Kyoto, and a French organic cosmetics maker.",
    "Many products use organic green-tea ingredients, tea-seed oil, and Gamarde natural hot-spring water from France.",
    "bamford WELLNESS SPA lists treatment hours from 10:00 to 20:00 and includes a lavender lounge, five treatment rooms, a hammam with mist sauna, and an 18-metre heated pool.",
  ].join(" "),
};

const LEAD =
  "Bottom line: Kyoto brand KOTOSHINA now offers three year-round spa rituals at 1 Hotel Tokyo. The menus pair Uji green-tea care with paced Japanese-inspired touch. The story is less about novelty than about how ordinary attention can feel in a dense city.";

const SECTIONS = [
  // habit (~220 words)
  [
    "According to the October 2026 announcement, KOTOSHINA (コトシナ) — a Kyoto organic skincare house rooted in Uji green tea began year-round treatments at bamford WELLNESS SPA on 23 September 2026. The spa sits on the thirty-eighth floor of 1 Hotel Tokyo in Akasaka. The hotel itself opened in March 2026 and presents a sustainable luxury framing. The release lists three menus rather than a short pop-up calendar. That detail matters because a visitor can plan a stay around a repeating service instead of a vanishing weekend. The partnership is described as a year-round menu from the start date onward. No day-by-day scarcity calendar is published in the same notice.",
    "The KOTOSHINA Lifting Facial is listed at sixty minutes for ¥33,000 including tax, about US$204 using roughly ¥161 per US$1 as of 14 December 2026. Body Flow is sixty minutes for ¥31,000 or ninety minutes for ¥41,000, about US$192 or US$254 on the same estimate. Japanese Harmony combines face and body for ninety minutes at ¥43,000 or one hundred twenty minutes at ¥57,000, about US$267 or US$353. Dollar figures are budgeting estimates only. Exact booking rules, therapist assignment, and product substitutions still require verification with the spa before any payment is made. Duration choices are part of the published menu rather than private add-ons.",
  ].join("\n\n"),
  // protects
  [
    "Observation suggests the menus protect a slower tempo of attention inside a high-rise hotel. The announcement emphasises scent, breath, and rhythmic pressure rather than a long list of actives. Body Flow begins with breathing guided by a mild green-tea scent before flowing strokes with green-tea body butter. Japanese Harmony opens with a foot ritual, then carries that paced approach across the body. The facial extends care to neck, shoulders, and scalp instead of isolating the face as a separate project. None of this proves a single emotional outcome for every guest. The text stays with sequence and materials more than with promises of transformation.",
    "In that sense, what appears protected is continuity of method. KOTOSHINA already worked with Park Hyatt Kyoto, Four Seasons Kyoto, and Andaz Tokyo Toranomon Hills according to the release. The company Bal frames the 1 Hotel Tokyo partnership as aligned with featuring regionally rooted brands. Observation only reads the value as continuity of sequence rather than a collection of hotel names. The year-round listing supports that reading without proving guest experience quality on any given afternoon. Continuity here is a publishing claim, not a guarantee of identical therapists. Readers can treat the hotel list as context rather than as a ranking of prestige.",
  ].join("\n\n"),
  // logic
  [
    "The quiet logic sits in material provenance stated by the company, not in postcard scenery. KOTOSHINA was founded in 2012 through a link between an organic green-tea garden in Uji and a French organic cosmetics maker. Formulas are described as using organic green-tea ingredients, tea-seed oil, and, in many products, Gamarde natural hot-spring water from France. Those claims are company-stated in the announcement. Independent lab confirmation is not provided in the release and requires verification before any stronger claim is repeated.",
    "Observation suggests the spa translation keeps that Japan–France material dialogue as sensory design rather than as a slogan. Green-tea scent opens the body work in the listed Body Flow sequence. Hand techniques are described as inspired by Japanese facial and wellness ideas without naming a single school as doctrine. The point is not that every guest will feel the same result. It is that the brief treats beauty as a sequence of small, checkable gestures: breath, pressure, duration, and a named product texture. Cultural meaning remains interpretive where the text leaves the treatment room. That restraint keeps the article from inventing a doctrine the source never stated.",
  ].join("\n\n"),
  // living
  [
    "For readers who live with humidity, the useful question is practical rather than scenic. A sixty-to-one-hundred-twenty-minute appointment can sit between work blocks if booking windows are real and confirmed. Treatment hours are listed from 10:00 to 20:00 in the announcement. The floor includes a lavender relaxation lounge, five treatment rooms, a hammam room with mist sauna, and an eighteen-metre heated pool. Whether lounge or pool access is included with a treatment requires verification before arrival. Outside guests should also confirm entry rules for the hotel floors.",
    "Prices above are tax-included yen figures from the PR TIMES release dated 1 October 2026. Card rates differ from the dated dollar estimates and should be treated as approximate only. Allergy, pregnancy, and fragrance sensitivity should be declared in advance to spa staff. Observation reads humid-climate living as a reason to check scent tolerance rather than as a promise of cooling relief. A short rest afterward can matter as much as the menu name for some readers. Confirm timing, price, and contraindications directly with the spa before paying or rearranging travel plans.",
  ].join("\n\n"),
];

const TITLE = "Kyoto green-tea skincare rituals find a quiet year-round home in Tokyo";

function createScriptedAi(): AiRunner {
  const byRole = {
    habit: SECTIONS[0]!,
    protects: SECTIONS[1]!,
    logic: SECTIONS[2]!,
    living: SECTIONS[3]!,
  } as const;
  return {
    async run(_model, options) {
      const messages = (options as { messages?: Array<{ role: string; content: string }> }).messages ?? [];
      const system = messages[0]?.content ?? "";
      const user = messages[1]?.content ?? "";
      if (system.includes("article lead") || system.includes("corrected lead")) {
        return { response: LEAD, usage: { prompt_tokens: 120, completion_tokens: 90 } };
      }
      if (system.includes("editorial titles") || system.includes("Repair this title")) {
        return { response: TITLE, usage: { prompt_tokens: 40, completion_tokens: 30 } };
      }
      let role: keyof typeof byRole = "habit";
      try {
        const parsed = JSON.parse(user) as { role?: string; instruction?: string };
        if (parsed.role === "protects" || parsed.instruction?.includes("protects")) role = "protects";
        else if (parsed.role === "logic" || parsed.instruction?.includes("logic")) role = "logic";
        else if (parsed.role === "living" || parsed.instruction?.includes("living")) role = "living";
        else if (parsed.role === "habit" || parsed.instruction?.includes("habit")) role = "habit";
      } catch {
        // keep default
      }
      return { response: byRole[role], usage: { prompt_tokens: 200, completion_tokens: 320 } };
    },
  };
}

async function main(): Promise<void> {
  const generatedAt = new Date().toISOString();
  const id = ulid();
  const result = await generateArticle(
    createScriptedAi(),
    "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    topic,
    id,
    generatedAt,
  );

  const article = result.article;
  const bodyWords = countWords(article.article.bodyMarkdown.split(/\n## Sources:/u)[0] ?? "");
  console.log(JSON.stringify({
    id: article.id,
    title: article.article.title,
    categoryHint: "beauty via topic keywords",
    bodyWords,
    hashtags: article.article.hashtags,
    llmAttempts: result.metrics.llmAttempts,
    regenerationCount: result.metrics.regenerationCount,
  }, null, 2));

  const config = loadConfig();
  await ensureDataDirectories(config.dataDir);

  const imageSource = join(config.dataDir, "manual", "kotoshina-1hotel-eyecatch.jpg");
  const imageBytes = statSync(imageSource).size;
  const localImage = join(config.dataDir, "images", `${id}.jpg`);
  copyFileSync(imageSource, localImage);

  const payload = {
    version: "1" as const,
    id,
    receivedAt: generatedAt,
    article: article.article,
    image: {
      r2Key: `images/${generatedAt.slice(0, 10).replaceAll("-", "/")}/${id}.jpg`,
      url: "https://example.invalid/kotoshina-eyecatch.jpg",
      width: 1024,
      height: 576,
      bytes: imageBytes,
      localPath: `images/${id}.jpg`,
    },
    meta: article.meta,
  };
  const entry = queuedArticleSchema.parse(payload);
  const filename = queueFilename(id, topic.url);
  const queuePath = join(config.dataDir, "articles", "queue", filename);
  mkdirSync(join(config.dataDir, "articles", "queue"), { recursive: true });
  writeFileSync(queuePath, `${JSON.stringify(entry, null, 2)}\n`, { mode: 0o600 });
  writeFileSync(
    join(config.dataDir, "manual", `generated-${id}.json`),
    `${JSON.stringify({ article, metrics: result.metrics }, null, 2)}\n`,
  );

  console.log(JSON.stringify({
    queued: queuePath,
    image: localImage,
    topicHash: createHash("sha256").update(topic.url).digest("hex").slice(0, 8),
    next: "npm run post",
  }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

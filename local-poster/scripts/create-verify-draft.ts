/**
 * Verification draft using sectioned generation + new editorial constraints.
 * Topic: ofuro / bathing as everyday care habit (culture-rich, not product-only PR).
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
  title: "Ofuro habits: evening bathing as quiet recovery in everyday Japan",
  url: "https://example.com/editorial/ofuro-evening-bathing-habits",
  source: "editorial-research",
  publishedAt: "2026-12-16T05:00:00.000Z",
  description: [
    "In many Japanese homes, evening bathing in an ofuro (お風呂) — a deep soak tub kept for soaking rather than washing — remains a quiet daily habit after the body is already cleaned.",
    "The practice separates washing outside the tub from soaking inside it, so the water stays for family members who bathe later in a shared household rhythm.",
    "Heat, stillness, and a short pause before sleep are treated as ordinary recovery rather than as a spa event.",
    "Parents often teach children to rinse thoroughly before entering, to keep the shared water clear for the next person.",
    "In humid seasons, a shorter soak or a cooler finish can keep the habit usable without turning the bathroom into a long performance.",
    "The cultural logic sits in consideration for others in a compact home, and in returning the body to a calmer evening pace.",
  ].join(" "),
};

function sectionFromProse(paragraphs: [string, string]): string {
  return paragraphs.join("\n\n");
}

const LEAD =
  "Evening often ends with water, heat, and a short pause before sleep. In many homes the ofuro (お風呂) — a deep soak tub kept for soaking rather than washing — holds that pause as an ordinary habit. The ritual is quiet recovery, not a performance.";

const SECTIONS = [
  sectionFromProse([
    "After the day settles, washing happens outside the tub so the soak water stays clear for whoever enters next in the household. The body is rinsed first with care, then the person steps into heat that does not need to be refreshed for every turn through the evening. Family members often share one fill across an evening, entering in a practised order that keeps the bathroom calm. Children learn to rinse thoroughly before they enter, treating the water as a shared resource rather than a private claim. The habit is concrete in its sequence: clean first, soak second, leave the water usable for the next person waiting. Nothing in the practice needs a tourist postcard of Japan or a dramatic transformation story to justify the steps.",
    "Timing is usually after dinner or late work, when the house grows quieter and errands finally stop pulling at attention. A short soak can be enough when the day has already been long and the body only needs a gentle reset. In compact homes the bathroom becomes a brief private room before sleep without asking for extra square metres. Steam and warmth mark the shift from errands to night without needing special equipment stacked beside the tub. The same steps repeat most evenings, which is why the habit feels ordinary rather than ceremonial or staged. What matters is continuity of care for the body and for the household order arranged around that shared water.",
  ]),
  sectionFromProse([
    "What the habit holds is consideration inside a shared evening rather than a display of self-care language. Keeping the water clean protects the next person who will soak after you without turning the bathroom into a negotiation. Heat and stillness protect a softer pace before sleep when the day has been crowded with errands and screens. The practice also protects a boundary between washing dirt away and resting the body in the same small room. That boundary keeps the soak from becoming another task list item that must be optimised. Dignity here is quiet: no one needs an audience for a private recovery step at the end of an ordinary day.",
    "In humid weeks the same care still matters, even when soaks grow shorter and the air already feels heavy. A cooler finish can keep softness without overheating a tired body that still needs sleep. The habit protects ease for others in the queue as much as comfort for the self waiting outside the door. Parents pass the rinse rule as manners taught at home, not as a lecture about national character. Nothing claims that every household bathes the same way every night across the country. The protective reading stays close to household logistics and evening calm instead of sweeping cultural slogans.",
  ]),
  sectionFromProse([
    "The quiet logic sits in how a compact home manages heat, water, and turn-taking without constant conflict. One fill serves several people when washing stays outside the tub and dirt never enters the soak. That arrangement saves time and resources while keeping the soak welcoming for whoever comes later. Consideration becomes practical architecture rather than an abstract virtue speech delivered at the dinner table. Evening recovery is folded into the same sequence as cleaning the body, which keeps the habit sustainable. The form teaches patience: wait for your turn, leave the water ready, keep the pace unhurried through the night.",
    "Cultural meaning arrives through repetition across ordinary weeks, not through a single spectacular bath night. Heat signals the end of errands more reliably than any slogan about wellness layered onto the bathroom. Stillness after rinsing gives the nervous system a simple cue to slow down before sleep. The logic does not need postcard scenery to hold its shape in ordinary apartments. It is a domestic technology of care that fits school nights and late work equally well. Understanding the form means watching the sequence carefully, not inventing a single national personality for every household.",
  ]),
  sectionFromProse([
    "In humid climates the useful question is how to keep a short evening soak workable when rooms stay warm. A briefer sit in warm water can still mark the shift into night without draining energy needed for the morning. Cooler finishes help when bedrooms stay warm and sleep already feels heavy before the lights go out. The rinse-before-soak rule still applies wherever a tub is shared with family across an evening. Living with the habit means adjusting duration to weather while keeping the clean-then-rest sequence intact. The point is a repeatable pause, not a long spa recreation staged at home for effect.",
    "Abroad, a deep tub is not always available, yet the order of clean-then-rest can still travel into different bathrooms. A warm shower followed by a few still minutes can echo the same evening cue without copying every detail. Household consideration remains portable even when the bathroom layout changes from city to city. Teach the rinse rule where water is shared; keep the pause where solitude is scarce after long days. Humid days ask for shorter heat and clearer boundaries between washing and resting the body. Carried lightly, the habit stays ordinary care rather than a souvenir collected from travel.",
  ]),
];

const TITLE = "Evening ofuro habits turn shared heat into quiet recovery at home";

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
        return { response: LEAD, usage: { prompt_tokens: 100, completion_tokens: 80 } };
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
      return { response: byRole[role], usage: { prompt_tokens: 180, completion_tokens: 300 } };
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
    lead: article.article.lead,
    bodyWords,
    hashtags: article.article.hashtags,
    headings: [...article.article.bodyMarkdown.matchAll(/^## (?!Sources:)(.+)$/gmu)].map((m) => m[1]),
    hasProductMemo: article.article.bodyMarkdown.includes("## Product memo"),
    hasEditorialMemo: article.article.bodyMarkdown.includes("## Editorial memo"),
    llmAttempts: result.metrics.llmAttempts,
    regenerationCount: result.metrics.regenerationCount,
  }, null, 2));

  const config = loadConfig();
  await ensureDataDirectories(config.dataDir);

  const imageSource = join(config.dataDir, "manual", "kotoshina-1hotel-eyecatch.jpg");
  const imageBytes = statSync(imageSource).size;
  copyFileSync(imageSource, join(config.dataDir, "images", `${id}.jpg`));

  const payload = {
    version: "1" as const,
    id,
    receivedAt: generatedAt,
    article: article.article,
    image: {
      r2Key: `images/${generatedAt.slice(0, 10).replaceAll("-", "/")}/${id}.jpg`,
      url: "https://example.invalid/ofuro-eyecatch.jpg",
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
    join(config.dataDir, "manual", `verify-${id}.json`),
    `${JSON.stringify({ article, metrics: result.metrics }, null, 2)}\n`,
  );
  console.log(JSON.stringify({
    queued: queuePath,
    topicHash: createHash("sha256").update(topic.url).digest("hex").slice(0, 8),
    next: "npm run post",
  }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

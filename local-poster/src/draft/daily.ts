import "dotenv/config";
import { pathToFileURL } from "node:url";
import { createWorkersAi } from "../ai/workers-ai";
import { loadConfig } from "../config";
import { publicErrorText } from "../retention/ledger";
import { createDraft } from "./create";
import { generateDailyBrief } from "./daily-brief";
import { categoryForTokyoDate, dailyIdentitySalt } from "./schedule";

export async function runDailyDraft(now = new Date()): Promise<number> {
  try {
    const config = loadConfig();
    const ai = createWorkersAi(config.cloudflareAccountId, config.cloudflareApiToken);
    const category = categoryForTokyoDate(now);
    const brief = await generateDailyBrief(ai, config.llmModel, category);
    const result = await createDraft(config, brief, ai, () => now, undefined, dailyIdentitySalt(now));
    if (result.status === "generation_failed") {
      console.error("Draft generation failed");
      return result.exitCode;
    }
    if (result.status !== "duplicate" && result.status !== "dry_run" && result.imageAttempts < 1) {
      console.error("Eyecatch was not created");
      return 1;
    }
    console.log(JSON.stringify({
      status: result.status,
      exitCode: result.exitCode,
      title: result.title,
      draftUrl: result.draftUrl,
      imageAttempts: result.imageAttempts,
      audioPath: result.audioPath ?? null,
      category,
    }));
    return result.exitCode;
  } catch (error) {
    console.error(publicErrorText(error));
    return 1;
  }
}

const entryPoint = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (import.meta.url === entryPoint) {
  runDailyDraft().then((code) => {
    process.exitCode = code;
  }).catch(() => {
    process.exitCode = 1;
  });
}

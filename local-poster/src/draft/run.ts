import "dotenv/config";
import { readFile, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ZodError } from "zod";
import { createWorkersAi } from "../ai/workers-ai";
import { loadConfig } from "../config";
import { publicErrorText } from "../retention/ledger";
import { createDraft } from "./create";
import type { DraftResult } from "./create";
import { parseTopic } from "./topic";

interface DraftRunner {
  loadConfig: typeof loadConfig;
  createWorkersAi: typeof createWorkersAi;
  createDraft: typeof createDraft;
}

const defaultRunner: DraftRunner = { loadConfig, createWorkersAi, createDraft };

export async function runDraft(
  topicPath = process.argv[2],
  runner: DraftRunner = defaultRunner,
): Promise<number> {
  try {
    if (!topicPath) {
      console.error("Usage: npm run draft -- topic.json");
      return 1;
    }
    const config = runner.loadConfig();
    const topic = parseTopic(JSON.parse(await readFile(resolve(topicPath), "utf8")));
    const ai = runner.createWorkersAi(config.cloudflareAccountId, config.cloudflareApiToken);
    const result: DraftResult = await runner.createDraft(config, topic, ai);
    console.log(JSON.stringify(result));
    return result.exitCode;
  } catch (error) {
    console.error(error instanceof ZodError ? "Invalid topic file" : publicErrorText(error));
    return 1;
  } finally {
    if (topicPath) await rm(resolve(topicPath), { force: true });
  }
}

const entryPoint = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (import.meta.url === entryPoint) {
  runDraft().then((code) => {
    process.exitCode = code;
  }).catch(() => {
    process.exitCode = 1;
  });
}

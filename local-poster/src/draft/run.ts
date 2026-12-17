import "dotenv/config";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createWorkersAi } from "../ai/workers-ai";
import { loadConfig } from "../config";
import { createDraft } from "./create";
import { parseTopic } from "./topic";

export async function runDraft(topicPath = process.argv[2]): Promise<number> {
  if (!topicPath) {
    console.error("Usage: npm run draft -- topic.json");
    return 1;
  }
  const config = loadConfig();
  const topic = parseTopic(JSON.parse(await readFile(resolve(topicPath), "utf8")));
  const ai = createWorkersAi(config.cloudflareAccountId, config.cloudflareApiToken);
  const result = await createDraft(config, topic, ai);
  console.log(JSON.stringify(result));
  return result.exitCode;
}

const entryPoint = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (import.meta.url === entryPoint) {
  runDraft().then((code) => {
    process.exitCode = code;
  }).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}

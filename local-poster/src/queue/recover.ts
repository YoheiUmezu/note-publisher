import "dotenv/config";
import { loadConfig } from "../config";
import { recoverFailedArticle } from "./store";

const id = process.argv[2];
if (!id) {
  console.error("Usage: npm run recover -- <article-ulid>");
  process.exitCode = 1;
} else {
  const config = loadConfig();
  if (config.dryRun) {
    console.log(JSON.stringify({ ok: true, articleId: id, dryRun: true, requeued: false }));
  } else {
    recoverFailedArticle(config.dataDir, id).then((path) => {
      console.log(JSON.stringify({ ok: true, articleId: id, requeued: true, path }));
    }).catch((error) => {
      console.error(error instanceof Error ? error.message : "Recovery failed");
      process.exitCode = 1;
    });
  }
}

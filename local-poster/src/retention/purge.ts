import { readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { appendLedger, hashTopicUrl } from "./ledger";
import type { LedgerEntry, LedgerStatus } from "./ledger";

async function filesUnder(directory: string): Promise<string[]> {
  const found: string[] = [];
  const entries = await readdir(directory, { withFileTypes: true }).catch((error) => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  });
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...await filesUnder(path));
    else if (entry.isFile()) found.push(path);
  }
  return found;
}

function legacyReceipt(value: unknown): LedgerEntry | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const meta = record.meta;
  const topicUrl = typeof meta === "object" && meta !== null
    ? (meta as { topicUrl?: unknown }).topicUrl
    : undefined;
  if (typeof topicUrl !== "string" || topicUrl.length === 0) return null;
  const draftUrl = typeof record.draftUrl === "string" ? record.draftUrl : null;
  const at = typeof record.postedAt === "string" ? record.postedAt : new Date(0).toISOString();
  const status: LedgerStatus = draftUrl && !record.failure ? "draft_saved" : "post_failed";
  return { urlHash: hashTopicUrl(topicUrl), draftUrl, at, status };
}

/**
 * Deletes leftover article bodies and images from the previous queue layout.
 * A posted file contributes only url hash, draft URL, time, and status to the ledger.
 */
export async function purgeLegacyContent(dataDir: string): Promise<number> {
  const posted = await filesUnder(join(dataDir, "articles", "posted"));
  const failed = await filesUnder(join(dataDir, "articles", "failed"));
  let migrated = 0;
  for (const path of [...posted, ...failed]) {
    if (!path.endsWith(".json")) continue;
    try {
      const receipt = legacyReceipt(JSON.parse(await readFile(path, "utf8")));
      if (!receipt) continue;
      await appendLedger(dataDir, receipt, new Date());
      migrated += 1;
    } catch {
      // Unreadable legacy files are deleted with the directory below.
    }
  }
  await Promise.all([
    rm(join(dataDir, "articles"), { recursive: true, force: true }),
    rm(join(dataDir, "images"), { recursive: true, force: true }),
    rm(join(dataDir, "manual"), { recursive: true, force: true }),
  ]);
  return migrated;
}

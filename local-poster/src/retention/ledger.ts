import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const LEDGER_FILE = "ledger.jsonl";
export const FAILURE_LOG_DIR = "failure-logs";
const LEDGER_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const DIAGNOSTIC_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const DIAGNOSTIC_KEEP = 3;

export type LedgerStatus = "draft_saved" | "post_failed" | "generation_failed";

export interface LedgerEntry {
  urlHash: string;
  draftUrl: string | null;
  at: string;
  status: LedgerStatus;
}

export function hashTopicUrl(url: string): string {
  return createHash("sha256").update(url).digest("hex");
}

/** Dedup key for an editorial brief. Stores no theme, claim, or observation text. */
export function hashBriefIdentity(sourceUrls: readonly string[], salt = ""): string {
  const canonical = [...new Set(sourceUrls)].sort().join("\n");
  const material = salt ? `${canonical}\n${salt}` : canonical;
  return createHash("sha256").update(material).digest("hex");
}

export function publicErrorText(error: unknown): string {
  const raw = error instanceof Error ? error.message : "Draft failed";
  const line = raw.split("\n")[0] ?? "Draft failed";
  if (/bearer|api[_-]?token|password|secret|prompt|bodyMarkdown|description|article generation failed|theme|sceneKey|observation/iu.test(line)) {
    return "Draft failed";
  }
  return line.slice(0, 180);
}

function ledgerPath(dataDir: string): string {
  return join(dataDir, LEDGER_FILE);
}

function isLedgerEntry(value: unknown): value is LedgerEntry {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return typeof record.urlHash === "string"
    && (typeof record.draftUrl === "string" || record.draftUrl === null)
    && typeof record.at === "string"
    && (record.status === "draft_saved" || record.status === "post_failed" || record.status === "generation_failed")
    && Object.keys(record).every((key) => ["urlHash", "draftUrl", "at", "status"].includes(key));
}

export async function readLedger(dataDir: string): Promise<LedgerEntry[]> {
  try {
    const text = await readFile(ledgerPath(dataDir), "utf8");
    return text.split("\n").flatMap((line) => {
      if (!line.trim()) return [];
      try {
        const parsed = JSON.parse(line) as unknown;
        return isLedgerEntry(parsed) ? [parsed] : [];
      } catch {
        return [];
      }
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

async function writeLedger(dataDir: string, entries: LedgerEntry[]): Promise<void> {
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const body = entries.length === 0 ? "" : `${entries.map((entry) => JSON.stringify(entry)).join("\n")}\n`;
  const path = ledgerPath(dataDir);
  await writeFile(`${path}.tmp`, body, { mode: 0o600 });
  await rename(`${path}.tmp`, path);
}

export function pruneLedgerEntries(entries: LedgerEntry[], now: Date): LedgerEntry[] {
  const cutoff = now.getTime() - LEDGER_RETENTION_MS;
  return entries.filter((entry) => {
    const time = Date.parse(entry.at);
    return Number.isFinite(time) && time >= cutoff;
  });
}

export async function pruneLedger(dataDir: string, now: Date): Promise<void> {
  const entries = pruneLedgerEntries(await readLedger(dataDir), now);
  if (entries.length === 0 && !(await readLedger(dataDir)).length) return;
  await writeLedger(dataDir, entries);
}

export async function appendLedger(dataDir: string, entry: LedgerEntry, now = new Date(entry.at)): Promise<void> {
  const entries = pruneLedgerEntries(await readLedger(dataDir), now);
  entries.push(entry);
  await writeLedger(dataDir, entries);
}

export async function findSavedDraft(dataDir: string, topicUrl: string, now = new Date()): Promise<LedgerEntry | null> {
  return findSavedDraftByHash(dataDir, hashTopicUrl(topicUrl), now);
}

export async function findSavedDraftByHash(dataDir: string, urlHash: string, now = new Date()): Promise<LedgerEntry | null> {
  const matches = pruneLedgerEntries(await readLedger(dataDir), now)
    .filter((entry) => entry.urlHash === urlHash && entry.status === "draft_saved");
  return matches.at(-1) ?? null;
}

async function filesIn(directory: string): Promise<Array<{ path: string; mtimeMs: number }>> {
  const names = await readdir(directory).catch((error) => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  });
  const files: Array<{ path: string; mtimeMs: number }> = [];
  for (const name of names) {
    const path = join(directory, name);
    const info = await stat(path).catch(() => null);
    if (info?.isFile()) files.push({ path, mtimeMs: info.mtimeMs });
  }
  return files;
}

export async function pruneDiagnostics(dataDir: string, now: Date): Promise<void> {
  for (const directory of ["screenshots", FAILURE_LOG_DIR]) {
    const files = await filesIn(join(dataDir, directory));
    const fresh = files.filter((file) => now.getTime() - file.mtimeMs <= DIAGNOSTIC_RETENTION_MS);
    const expired = files.filter((file) => now.getTime() - file.mtimeMs > DIAGNOSTIC_RETENTION_MS);
    await Promise.all(expired.map((file) => rm(file.path, { force: true })));
    const ranked = fresh.sort((left, right) => right.mtimeMs - left.mtimeMs);
    await Promise.all(ranked.slice(DIAGNOSTIC_KEEP).map((file) => rm(file.path, { force: true })));
  }
}

export async function writeFailureNote(dataDir: string, status: LedgerStatus, error: unknown, now = new Date()): Promise<void> {
  const directory = join(dataDir, FAILURE_LOG_DIR);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const name = `${now.toISOString().replace(/[:.]/gu, "-")}_${status}.txt`;
  await writeFile(join(directory, name), `${status}\n${publicErrorText(error)}\n`, { mode: 0o600 });
  await pruneDiagnostics(dataDir, now);
}

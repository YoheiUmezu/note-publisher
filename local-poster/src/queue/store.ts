import { createHash } from "node:crypto";
import { access, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { z } from "zod";
import { articleWebhookSchema } from "../webhook/article.schema";
import type { ArticleWebhook } from "../webhook/article.schema";
import { acquireLock } from "./lock";

const ULID_PATTERN = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/u;

export const queuedArticleSchema = articleWebhookSchema.extend({
  id: z.string().regex(ULID_PATTERN),
  receivedAt: z.iso.datetime(),
  image: articleWebhookSchema.shape.image.extend({ localPath: z.string().min(1) }),
  postedAt: z.iso.datetime().optional(),
  draftUrl: z.url().optional(),
  failure: z.object({
    error: z.object({ name: z.string(), message: z.string() }),
    screenshot: z.string().nullable(),
    failedAt: z.iso.datetime(),
  }).optional(),
});

export type QueuedArticle = z.infer<typeof queuedArticleSchema>;
export type ReceiptStatus = "queued" | "posted" | "failed";

export function queueFilename(id: string, topicUrl: string): string {
  if (!ULID_PATTERN.test(id)) throw new Error("Invalid article ULID");
  const hash = createHash("sha256").update(topicUrl).digest("hex").slice(0, 8);
  return `${id}__${hash}.json`;
}

export async function ensureDataDirectories(dataDir: string): Promise<void> {
  await Promise.all([
    "articles/queue",
    "articles/posted",
    "articles/failed",
    "screenshots",
    "images",
  ].map((directory) => mkdir(join(dataDir, directory), { recursive: true })));
}

async function writeJsonAtomic(path: string, id: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporaryPath = join(dirname(path), `${id}.tmp`);
  await writeFile(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await rename(temporaryPath, path);
}

async function directoryContains(directory: string, filename: string): Promise<boolean> {
  try {
    return (await readdir(directory)).includes(filename);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export async function findReceipt(dataDir: string, id: string, topicUrl: string): Promise<ReceiptStatus | null> {
  const filename = queueFilename(id, topicUrl);
  if (await directoryContains(join(dataDir, "articles", "queue"), filename)) return "queued";
  if (await directoryContains(join(dataDir, "articles", "failed"), filename)) return "failed";
  const postedDir = join(dataDir, "articles", "posted");
  try {
    const months = await readdir(postedDir, { withFileTypes: true });
    for (const month of months) {
      if (month.isDirectory() && await directoryContains(join(postedDir, month.name), filename)) return "posted";
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return null;
}

export async function saveDownloadedImage(
  dataDir: string,
  id: string,
  bytes: Uint8Array,
): Promise<string> {
  await ensureDataDirectories(dataDir);
  const path = join(dataDir, "images", `${id}.jpg`);
  const temporaryPath = join(dataDir, "images", `${id}.tmp`);
  await writeFile(temporaryPath, bytes, { mode: 0o600 });
  await rename(temporaryPath, path);
  return `images/${id}.jpg`;
}

export async function enqueueArticle(
  dataDir: string,
  id: string,
  payload: ArticleWebhook,
  receivedAt = new Date().toISOString(),
): Promise<QueuedArticle> {
  await ensureDataDirectories(dataDir);
  const entry: QueuedArticle = {
    ...payload,
    id,
    receivedAt,
    image: { ...payload.image, localPath: `images/${id}.jpg` },
  };
  const filename = queueFilename(id, payload.meta.topicUrl);
  await writeJsonAtomic(join(dataDir, "articles", "queue", filename), id, entry);
  return entry;
}

export async function receiveArticle(
  dataDir: string,
  id: string,
  payload: ArticleWebhook,
  loadImage: () => Promise<Uint8Array>,
  receivedAt = new Date().toISOString(),
): Promise<{ status: ReceiptStatus; entry: QueuedArticle | null }> {
  await ensureDataDirectories(dataDir);
  const lock = await acquireLock(dataDir);
  try {
    const existing = await findReceipt(dataDir, id, payload.meta.topicUrl);
    if (existing) return { status: existing, entry: null };
    const bytes = await loadImage();
    await saveDownloadedImage(dataDir, id, bytes);
    try {
      const entry = await enqueueArticle(dataDir, id, payload, receivedAt);
      return { status: "queued", entry };
    } catch (error) {
      await rm(join(dataDir, "images", `${id}.jpg`), { force: true });
      throw error;
    }
  } finally {
    await lock.release();
  }
}

export async function recoverFailedArticle(dataDir: string, id: string): Promise<string> {
  if (!ULID_PATTERN.test(id)) throw new Error("Invalid article ULID");
  const lock = await acquireLock(dataDir);
  try {
    const failedDir = join(dataDir, "articles", "failed");
    const filenames = await readdir(failedDir).catch((error) => {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    });
    const filename = filenames.find((name) => name.startsWith(`${id}__`) && name.endsWith(".json"));
    if (!filename) throw new Error("Failed article not found; posted articles cannot be requeued");
    const source = join(failedDir, filename);
    const parsed = queuedArticleSchema.parse(JSON.parse(await readFile(source, "utf8")));
    await access(join(dataDir, parsed.image.localPath));
    const entry = { ...parsed };
    delete entry.failure;
    const destination = join(dataDir, "articles", "queue", filename);
    await writeJsonAtomic(destination, id, entry);
    await rm(source);
    return destination;
  } finally {
    await lock.release();
  }
}

export async function peekNextArticle(dataDir: string): Promise<{ entry: QueuedArticle; path: string } | null> {
  const queueDir = join(dataDir, "articles", "queue");
  await mkdir(queueDir, { recursive: true });
  const filename = (await readdir(queueDir)).filter((name) => name.endsWith(".json")).sort()[0];
  if (!filename) return null;
  const path = join(queueDir, filename);
  return { entry: queuedArticleSchema.parse(JSON.parse(await readFile(path, "utf8"))), path };
}

export async function markPosted(
  dataDir: string,
  entry: QueuedArticle,
  queuePath: string,
  draftUrl: string,
  postedAt = new Date().toISOString(),
): Promise<string> {
  const month = postedAt.slice(0, 7);
  const destinationDir = join(dataDir, "articles", "posted", month);
  await mkdir(destinationDir, { recursive: true });
  const destination = join(destinationDir, basename(queuePath));
  const receipt = {
    version: "receipt" as const,
    id: entry.id,
    postedAt,
    draftUrl,
    meta: { topicUrl: entry.meta.topicUrl },
  };
  await writeJsonAtomic(destination, entry.id, receipt);
  await rm(queuePath);
  await rm(join(dataDir, "images", basename(entry.image.localPath)), { force: true });
  return destination;
}

export async function markFailed(
  dataDir: string,
  entry: QueuedArticle,
  queuePath: string,
  error: unknown,
  screenshot: string | null,
  failedAt = new Date().toISOString(),
): Promise<string> {
  const destination = join(dataDir, "articles", "failed", basename(queuePath));
  const updated = {
    ...entry,
    failure: {
      error: {
        name: error instanceof Error ? error.name : "Error",
        message: error instanceof Error ? error.message : String(error),
      },
      screenshot,
      failedAt,
    },
  };
  await writeJsonAtomic(destination, entry.id, updated);
  await rm(queuePath);
  return destination;
}

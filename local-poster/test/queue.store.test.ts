import { randomUUID } from "node:crypto";
import { access, mkdir, readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { acquireLock, LockHeldError } from "../src/queue/lock";
import { enqueueArticle, markFailed, markPosted, peekNextArticle, queueFilename, recoverFailedArticle, saveDownloadedImage } from "../src/queue/store";
import { articleId, jpegBytes, validPayload } from "./fixtures";

let dataDir: string;

beforeEach(async () => {
  dataDir = join(process.cwd(), ".test-tmp", randomUUID());
  await mkdir(dataDir, { recursive: true });
});

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

describe("queue store", () => {
  it("writes, reads, and moves an article to posted", async () => {
    await saveDownloadedImage(dataDir, articleId, jpegBytes);
    const entry = await enqueueArticle(dataDir, articleId, validPayload, "2026-12-07T00:00:00.000Z");
    expect(queueFilename(articleId, validPayload.meta.topicUrl)).toMatch(/^[0-9A-Z]{26}__[0-9a-f]{8}\.json$/u);
    const queued = await peekNextArticle(dataDir);
    expect(queued?.entry.id).toBe(entry.id);
    await markPosted(dataDir, entry, queued?.path ?? "", "https://editor.note.com/notes/n123/edit", "2026-12-07T01:00:00.000Z");
    expect(await peekNextArticle(dataDir)).toBeNull();
    const [receiptName] = await readdir(join(dataDir, "articles", "posted", "2026-12"));
    const receipt = JSON.parse(await readFile(join(dataDir, "articles", "posted", "2026-12", receiptName ?? ""), "utf8"));
    expect(receipt).toEqual({
      version: "receipt",
      id: articleId,
      postedAt: "2026-12-07T01:00:00.000Z",
      draftUrl: "https://editor.note.com/notes/n123/edit",
      meta: { topicUrl: validPayload.meta.topicUrl },
    });
    expect(receipt.article).toBeUndefined();
    await expect(access(join(dataDir, "images", `${articleId}.jpg`))).rejects.toThrow();
  });

  it("moves a failed article with error metadata", async () => {
    const entry = await enqueueArticle(dataDir, articleId, validPayload);
    const queued = await peekNextArticle(dataDir);
    await markFailed(dataDir, entry, queued?.path ?? "", new Error("selector missing"), "screenshots/error.png");
    expect(await peekNextArticle(dataDir)).toBeNull();
    expect(await readdir(join(dataDir, "articles", "failed"))).toHaveLength(1);
  });

  it("requeues failed articles only through explicit recovery", async () => {
    await saveDownloadedImage(dataDir, articleId, jpegBytes);
    const entry = await enqueueArticle(dataDir, articleId, validPayload);
    const queued = await peekNextArticle(dataDir);
    await markFailed(dataDir, entry, queued?.path ?? "", new Error("selector missing"), "screenshots/error.png");
    await recoverFailedArticle(dataDir, articleId);
    const recovered = await peekNextArticle(dataDir);
    expect(recovered?.entry.id).toBe(articleId);
    expect(recovered?.entry.failure).toBeUndefined();
    expect(await readdir(join(dataDir, "articles", "failed"))).toEqual([]);
  });

  it("does not recover an article that is not in failed", async () => {
    await expect(recoverFailedArticle(dataDir, articleId)).rejects.toThrow("Failed article not found");
  });

  it("prevents concurrent poster processes and releases the lock", async () => {
    await rm(dataDir, { recursive: true, force: true });
    const lock = await acquireLock(dataDir);
    await expect(acquireLock(dataDir)).rejects.toBeInstanceOf(LockHeldError);
    await lock.release();
    const next = await acquireLock(dataDir);
    await next.release();
  });
});

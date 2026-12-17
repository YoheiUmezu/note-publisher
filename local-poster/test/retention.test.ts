import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, stat, utimes, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { hashTopicUrl, pruneDiagnostics, pruneLedgerEntries } from "../src/retention/ledger";
import { purgeLegacyContent } from "../src/retention/purge";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe("local retention", () => {
  it("moves only the ledger fields out of legacy article files and deletes the files", async () => {
    const dataDir = join(process.cwd(), ".test-tmp", randomUUID());
    directories.push(dataDir);
    const body = "FULL_ARTICLE_BODY";
    await mkdir(join(dataDir, "articles", "posted", "2026-12"), { recursive: true });
    await mkdir(join(dataDir, "images"), { recursive: true });
    await mkdir(join(dataDir, "manual"), { recursive: true });
    await writeFile(join(dataDir, "auth.json"), "{\"cookies\":[]}");
    await writeFile(join(dataDir, "articles", "posted", "2026-12", "old.json"), JSON.stringify({
      article: { bodyMarkdown: body, title: "keep out" },
      meta: { topicUrl: "https://example.com/ofuro", topicTitle: "Ofuro" },
      draftUrl: "https://editor.note.com/notes/nold/edit/",
      postedAt: "2026-12-01T00:00:00.000Z",
    }));
    await writeFile(join(dataDir, "images", "old.jpg"), Buffer.from([0xff, 0xd8]));
    await writeFile(join(dataDir, "manual", "topic.json"), body);
    expect(await purgeLegacyContent(dataDir)).toBe(1);
    await expect(readdir(join(dataDir, "articles"))).rejects.toThrow();
    await expect(readdir(join(dataDir, "images"))).rejects.toThrow();
    expect(await readFile(join(dataDir, "auth.json"), "utf8")).toContain("cookies");
    const ledger = await readFile(join(dataDir, "ledger.jsonl"), "utf8");
    expect(ledger).toContain(hashTopicUrl("https://example.com/ofuro"));
    expect(ledger).toContain("https://editor.note.com/notes/nold/edit/");
    expect(ledger).not.toContain(body);
    expect(ledger).not.toContain("https://example.com/ofuro");
    expect(ledger).not.toContain("keep out");
  });

  it("drops ledger rows older than 30 days", () => {
    const now = new Date("2026-12-17T00:00:00.000Z");
    const kept = pruneLedgerEntries([
      { urlHash: "a", draftUrl: null, at: "2026-11-01T00:00:00.000Z", status: "draft_saved" },
      { urlHash: "b", draftUrl: "https://editor.note.com/notes/nnew/edit/", at: "2026-12-01T00:00:00.000Z", status: "draft_saved" },
    ], now);
    expect(kept.map((entry) => entry.urlHash)).toEqual(["b"]);
  });

  it("keeps at most three diagnostic files from the last seven days", async () => {
    const dataDir = join(process.cwd(), ".test-tmp", randomUUID());
    directories.push(dataDir);
    const shots = join(dataDir, "screenshots");
    await mkdir(shots, { recursive: true });
    const now = new Date("2026-12-17T00:00:00.000Z");
    for (const [name, days] of [["old.png", 8], ["a.png", 1], ["b.png", 1], ["c.png", 1], ["d.png", 1]] as const) {
      const path = join(shots, name);
      await writeFile(path, name);
      const time = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
      await utimes(path, time, time);
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
    await utimes(join(shots, "b.png"), new Date(now.getTime() - 3_000), new Date(now.getTime() - 3_000));
    await utimes(join(shots, "c.png"), new Date(now.getTime() - 2_000), new Date(now.getTime() - 2_000));
    await utimes(join(shots, "d.png"), new Date(now.getTime() - 1_000), new Date(now.getTime() - 1_000));
    await pruneDiagnostics(dataDir, now);
    const names = (await readdir(shots)).sort();
    expect(names).not.toContain("old.png");
    expect(names).toHaveLength(3);
    const newest = await Promise.all(names.map(async (name) => ({ name, mtime: (await stat(join(shots, name))).mtimeMs })));
    expect(newest.every((file) => now.getTime() - file.mtime <= 7 * 24 * 60 * 60 * 1000)).toBe(true);
  });
});

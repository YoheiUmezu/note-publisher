import { readFile, readdir } from "node:fs/promises";
import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";

async function sourceFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = await Promise.all(entries.map(async (entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? sourceFiles(path) : entry.name.endsWith(".ts") ? [path] : [];
  }));
  return files.flat();
}

describe("daily runtime", () => {
  it("contains no Kimi agent or API integration", async () => {
    const roots = [join(process.cwd(), "src"), join(process.cwd(), "..", "worker", "src")];
    const files = (await Promise.all(roots.map(sourceFiles))).flat();
    const sources = await Promise.all(files.map((file) => readFile(file, "utf8")));
    expect(sources.join("\n")).not.toMatch(/kimi|moonshot/iu);
    const localFiles = await sourceFiles(roots[0] ?? "");
    const posterFiles = localFiles.filter((file) => !file.includes(`${sep}draft${sep}`) && !file.includes(`${sep}ai${sep}`));
    const posterSources = await Promise.all(posterFiles.map((file) => readFile(file, "utf8")));
    expect(posterSources.join("\n")).not.toMatch(/generateArticle|generateImage|AI\.run/u);
    const wrangler = await readFile(join(process.cwd(), "..", "worker", "wrangler.toml"), "utf8");
    expect(wrangler).toContain('LLM_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast"');
    expect(wrangler).toContain('crons = ["0 0 * * *"]');
  });
});

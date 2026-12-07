import "dotenv/config";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { chromium } from "playwright";
import { loadConfig } from "../config";

const config = loadConfig();
await mkdir(config.dataDir, { recursive: true, mode: 0o700 });
const browser = await chromium.launch({ headless: false });
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto("https://note.com/login", { waitUntil: "domcontentloaded" });
  const readline = createInterface({ input: process.stdin, output: process.stdout });
  await readline.question("Log in to note.com, then press Enter to save the session. ");
  readline.close();
  const state = await context.storageState();
  await writeFile(join(config.dataDir, "auth.json"), `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  console.log("Saved the authenticated session to data/auth.json.");
} finally {
  await browser.close();
}

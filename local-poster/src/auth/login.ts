import "dotenv/config";
import { mkdir } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { chromium } from "playwright";
import { loadConfig } from "../config";
import { clearReauthFailure, saveAuthState } from "../poster/auth";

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
  await saveAuthState(context, config.dataDir);
  await clearReauthFailure(config.dataDir);
  console.log("Saved the authenticated session to data/auth.json.");
} finally {
  await browser.close();
}

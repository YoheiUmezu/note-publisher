import { access } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import type { Browser, BrowserContext } from "playwright";
import type { AppConfig } from "../config";

export async function createAuthenticatedContext(
  config: AppConfig,
): Promise<{ browser: Browser; context: BrowserContext }> {
  const authPath = join(config.dataDir, "auth.json");
  await access(authPath).catch(() => {
    throw new Error("Authentication state is missing. Run npm run auth first.");
  });
  const browser = await chromium.launch({ headless: config.headless });
  try {
    const context = await browser.newContext({ storageState: authPath });
    return { browser, context };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

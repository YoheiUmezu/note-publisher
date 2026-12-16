import { access, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import type { Browser, BrowserContext } from "playwright";
import type { AppConfig } from "../config";
import { SELECTORS } from "./selectors";

export class SessionRecoveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SessionRecoveryError";
  }
}

function cooldownPath(dataDir: string): string {
  return join(dataDir, ".session-reauth-failed.json");
}

export async function saveAuthState(context: BrowserContext, dataDir: string): Promise<void> {
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const state = await context.storageState();
  const path = join(dataDir, "auth.json");
  const temporaryPath = join(dataDir, "auth.json.tmp");
  await writeFile(temporaryPath, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  await rename(temporaryPath, path);
}

export async function clearReauthFailure(dataDir: string): Promise<void> {
  await rm(cooldownPath(dataDir), { force: true });
}

async function assertReauthAllowed(config: AppConfig): Promise<void> {
  if (!config.autoRelogin) throw new SessionRecoveryError("Automatic re-login is disabled. Run npm run auth manually.");
  if (!config.noteEmail || !config.notePassword) {
    throw new SessionRecoveryError("Automatic re-login credentials are not configured. Run npm run auth manually.");
  }
  try {
    const record = JSON.parse(await readFile(cooldownPath(config.dataDir), "utf8")) as { failedAt?: string };
    const failedAt = Date.parse(record.failedAt ?? "");
    const cooldownMs = config.sessionReauthCooldownMinutes * 60_000;
    if (Number.isFinite(failedAt) && Date.now() - failedAt < cooldownMs) {
      throw new SessionRecoveryError("Automatic re-login is cooling down after a failure. Run npm run auth manually.");
    }
  } catch (error) {
    if (error instanceof SessionRecoveryError) throw error;
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      if (error instanceof SyntaxError) return;
      throw error;
    }
  }
}

async function recordReauthFailure(dataDir: string): Promise<void> {
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  await writeFile(cooldownPath(dataDir), `${JSON.stringify({ failedAt: new Date().toISOString() })}\n`, { mode: 0o600 });
}

export async function createAuthenticatedContext(
  config: AppConfig,
): Promise<{ browser: Browser; context: BrowserContext; reauthenticated: boolean }> {
  const authPath = join(config.dataDir, "auth.json");
  const hasStoredState = await access(authPath).then(() => true).catch(() => false);
  if (!hasStoredState && !config.autoRelogin) {
    throw new Error("Authentication state is missing. Run npm run auth first.");
  }
  const browser = await chromium.launch({ headless: config.headless });
  try {
    if (hasStoredState) {
      try {
        const context = await browser.newContext({ storageState: authPath });
        return { browser, context, reauthenticated: false };
      } catch (error) {
        if (!config.autoRelogin) throw error;
      }
    }
    const context = await reauthenticateWithCredentials(browser, config);
    return { browser, context, reauthenticated: true };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

export async function reauthenticateWithCredentials(
  browser: Browser,
  config: AppConfig,
): Promise<BrowserContext> {
  await assertReauthAllowed(config);
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto("https://note.com/login", { waitUntil: "domcontentloaded" });
    await page.locator(SELECTORS.loginEmailInput).first().waitFor({ state: "visible", timeout: 15_000 });
    await page.locator(SELECTORS.loginEmailInput).first().fill(config.noteEmail);
    await page.locator(SELECTORS.loginPasswordInput).first().fill(config.notePassword);
    await page.locator(SELECTORS.loginSubmitButton).first().click();
    const authenticated = page.waitForURL(SELECTORS.authenticatedUrlPattern, { timeout: 45_000 })
      .then(() => "authenticated" as const);
    const rejected = page.locator(SELECTORS.loginError).first()
      .waitFor({ state: "visible", timeout: 45_000 })
      .then(() => "rejected" as const);
    const outcome = await Promise.race([authenticated, rejected]);
    if (outcome === "rejected") throw new Error("Stored credentials were rejected");
    // Confirm the session can open the editor; note.com can briefly leave /login before bouncing back.
    await page.goto("https://editor.note.com/new", { waitUntil: "domcontentloaded" });
    if (/\/login(?:[/?#]|$)/u.test(page.url())) {
      throw new Error("Login appeared to succeed but the editor still redirects to login");
    }
    await saveAuthState(context, config.dataDir);
    await clearReauthFailure(config.dataDir);
    return context;
  } catch (error) {
    await context.close();
    await recordReauthFailure(config.dataDir);
    if (error instanceof SessionRecoveryError) throw error;
    throw new SessionRecoveryError("Automatic re-login failed. Run npm run auth manually; two-factor authentication or CAPTCHA may be required.");
  }
}

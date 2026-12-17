import "dotenv/config";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Browser, BrowserContext, Page } from "playwright";
import { loadConfig } from "../config";
import type { AppConfig } from "../config";
import { notify } from "../notify/notify";
import { acquireLock } from "../queue/lock";
import type { LockHandle } from "../queue/lock";
import { markFailed, markPosted, peekNextArticle } from "../queue/store";
import type { QueuedArticle } from "../queue/store";
import { createAuthenticatedContext, reauthenticateWithCredentials, SessionRecoveryError } from "./auth";
import { fillArticle, saveDraft } from "./fill";
import { assertActiveSession, SessionExpiredError } from "./session-guard";
import { publicErrorText } from "../retention/ledger";

async function captureFailure(page: Page | null, dataDir: string, entry: QueuedArticle, reason: string): Promise<string | null> {
  if (!page) return null;
  const screenshotsDir = join(dataDir, "screenshots");
  await mkdir(screenshotsDir, { recursive: true });
  const timestamp = new Date().toISOString().replace(/[:.]/gu, "-");
  const filename = `${entry.id}_${reason}_${timestamp}.png`;
  await page.screenshot({ path: join(screenshotsDir, filename), fullPage: true });
  return `screenshots/${filename}`;
}

async function closeBrowser(browser: Browser | null): Promise<void> {
  if (browser) await browser.close();
}

async function attemptPost(page: Page, entry: QueuedArticle, dataDir: string): Promise<string> {
  await page.goto("https://editor.note.com/new", { waitUntil: "domcontentloaded" });
  await assertActiveSession(page);
  await fillArticle(page, entry, dataDir);
  await assertActiveSession(page);
  const draftUrl = await saveDraft(page);
  await assertActiveSession(page);
  return draftUrl;
}

export async function runPost(config: AppConfig = loadConfig()): Promise<number> {
  let lock: LockHandle;
  try {
    lock = await acquireLock(config.dataDir);
  } catch (error) {
    console.error(error);
    return 2;
  }

  let queued: Awaited<ReturnType<typeof peekNextArticle>> = null;
  let browser: Browser | null = null;
  let page: Page | null = null;
  let reauthenticated = false;
  let recoveryScreenshot: string | null = null;
  try {
    queued = await peekNextArticle(config.dataDir);
    if (!queued) return 0;
    if (config.dryRun) {
      console.log(JSON.stringify({
        status: "DRY_RUN_OK",
        articleId: queued.entry.id,
        title: queued.entry.article.title,
        queueUnchanged: true,
      }));
      return 0;
    }
    const authenticated = await createAuthenticatedContext(config);
    browser = authenticated.browser;
    reauthenticated = authenticated.reauthenticated ?? false;
    let context: BrowserContext = authenticated.context;

    while (true) {
      try {
        page = await context.newPage();
        const draftUrl = await attemptPost(page, queued.entry, config.dataDir);
        await markPosted(config.dataDir, queued.entry, queued.path, draftUrl);
        await notify(config.notifyWebhookUrl, {
          code: "POST_DRAFT_SAVED",
          level: "info",
          articleId: queued.entry.id,
          reason: queued.entry.article.title,
          draftUrl,
          nextAction: "Review the draft in note.com and publish it manually if appropriate.",
        });
        return 0;
      } catch (error) {
        if (!(error instanceof SessionExpiredError) || reauthenticated || !config.autoRelogin) throw error;
        reauthenticated = true;
        recoveryScreenshot = await captureFailure(page, config.dataDir, queued.entry, "SESSION_EXPIRED")
          .catch(() => null);
        await notify(config.notifyWebhookUrl, {
          code: "SESSION_REAUTH_ATTEMPT",
          level: "info",
          articleId: queued.entry.id,
          reason: "The saved session expired; attempting one automatic re-login.",
          nextAction: "If automatic recovery fails, run npm run auth manually.",
        });
        await context.close().catch(() => {});
        context = await reauthenticateWithCredentials(authenticated.browser, config);
        recoveryScreenshot = null;
        await notify(config.notifyWebhookUrl, {
          code: "SESSION_REAUTH_SUCCEEDED",
          level: "info",
          articleId: queued.entry.id,
          reason: "Automatic re-login succeeded; retrying the same queued article once.",
          nextAction: "No manual action is required unless the retry fails.",
        });
      }
    }
  } catch (error) {
    if (!queued) {
      console.error("Could not read the article queue", error);
      return 1;
    }
    const sessionStopped = error instanceof SessionExpiredError || error instanceof SessionRecoveryError;
    const reason = sessionStopped && (reauthenticated || error instanceof SessionRecoveryError)
      ? "SESSION_REAUTH_FAILED"
      : sessionStopped ? "SESSION_EXPIRED" : "POST_FAILED";
    const screenshot = recoveryScreenshot ?? await captureFailure(page, config.dataDir, queued.entry, reason)
      .catch((screenshotError) => {
        console.error("Screenshot failed", screenshotError);
        return null;
      });
    if (!sessionStopped) await markFailed(config.dataDir, queued.entry, queued.path, error, screenshot);
    await notify(config.notifyWebhookUrl, {
      code: reason,
      level: "critical",
      articleId: queued.entry.id,
      reason: `${error instanceof Error ? error.message : String(error)}; screenshot: ${screenshot ?? "unavailable"}`,
      nextAction: sessionStopped
        ? "Run npm run auth to refresh the note.com session; the article remains queued."
        : "Inspect the failed article and screenshot, then review selectors.ts before manual recovery.",
    });
    return sessionStopped ? 3 : 1;
  } finally {
    try {
      await closeBrowser(browser);
    } finally {
      await lock.release();
    }
  }
}

export async function postPreparedArticle(
  config: AppConfig,
  prepared: {
    id: string;
    article: QueuedArticle["article"];
    imagePath: string;
    meta: QueuedArticle["meta"];
  },
): Promise<{ exitCode: number; draftUrl: string | null; errorText: string | null }> {
  const entry: QueuedArticle = {
    version: "1",
    id: prepared.id,
    receivedAt: new Date().toISOString(),
    article: prepared.article,
    image: {
      r2Key: "local",
      url: "https://example.invalid/local-flux-eyecatch.jpg",
      width: 1024,
      height: 576,
      bytes: 1,
      localPath: prepared.imagePath,
    },
    meta: prepared.meta,
  };
  let browser: Browser | null = null;
  let page: Page | null = null;
  let reauthenticated = false;
  try {
    const authenticated = await createAuthenticatedContext(config);
    browser = authenticated.browser;
    reauthenticated = authenticated.reauthenticated ?? false;
    let context: BrowserContext = authenticated.context;
    while (true) {
      try {
        page = await context.newPage();
        const draftUrl = await attemptPost(page, entry, config.dataDir);
        await notify(config.notifyWebhookUrl, {
          code: "POST_DRAFT_SAVED",
          level: "info",
          articleId: entry.id,
          reason: "Draft saved",
          draftUrl,
          nextAction: "Review the draft in note.com.",
        });
        return { exitCode: 0, draftUrl, errorText: null };
      } catch (error) {
        if (!(error instanceof SessionExpiredError) || reauthenticated || !config.autoRelogin) throw error;
        reauthenticated = true;
        await captureFailure(page, config.dataDir, entry, "SESSION_EXPIRED").catch(() => null);
        await context.close().catch(() => {});
        context = await reauthenticateWithCredentials(authenticated.browser, config);
      }
    }
  } catch (error) {
    const sessionStopped = error instanceof SessionExpiredError || error instanceof SessionRecoveryError;
    const reason = sessionStopped ? "SESSION_EXPIRED" : "POST_FAILED";
    await captureFailure(page, config.dataDir, entry, reason).catch(() => null);
    const errorText = publicErrorText(error);
    console.error(errorText);
    return { exitCode: sessionStopped ? 3 : 1, draftUrl: null, errorText };
  } finally {
    await closeBrowser(browser);
  }
}

const entryPoint = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (import.meta.url === entryPoint) {
  runPost().then((code) => {
    process.exitCode = code;
  }).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

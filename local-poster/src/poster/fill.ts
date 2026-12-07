import { resolve } from "node:path";
import type { Page } from "playwright";
import type { QueuedArticle } from "../queue/store";
import { SELECTORS } from "./selectors";

export async function fillArticle(page: Page, entry: QueuedArticle, dataDir: string): Promise<void> {
  await page.locator(SELECTORS.titleInput).first().fill(entry.article.title);
  const body = `${entry.article.lead}\n\n${entry.article.bodyMarkdown}`;
  const editor = page.locator(SELECTORS.bodyEditor).first();
  await editor.click();
  await editor.fill(body);

  const upload = page.waitForResponse((response) =>
    response.request().method() === "POST" &&
    SELECTORS.imageUploadResponse.test(response.url()) &&
    response.ok(),
  { timeout: 60_000 });
  await page.locator(SELECTORS.imageFileInput).first().setInputFiles(resolve(dataDir, entry.image.localPath));
  await upload;

  const hashtagInput = page.locator(SELECTORS.hashtagInput).first();
  for (const hashtag of entry.article.hashtags) {
    await hashtagInput.fill(hashtag);
    await hashtagInput.press("Enter");
  }
}

export async function saveDraft(page: Page): Promise<string> {
  await page.locator(SELECTORS.draftSaveButton).first().click();
  const urlChanged = page.waitForURL(SELECTORS.draftUrlPattern, { timeout: 60_000 });
  const publishDialog = page.locator(SELECTORS.publishDialog).first()
    .waitFor({ state: "visible", timeout: 60_000 })
    .then(() => "dialog" as const);
  const outcome = await Promise.race([
    urlChanged.then(() => "saved" as const),
    publishDialog,
  ]);
  if (outcome === "dialog") {
    await page.locator(SELECTORS.publishCancelButton).first().click();
    throw new Error("Draft action opened a publish dialog; cancelled for safety");
  }
  return page.url();
}

import { resolve } from "node:path";
import type { Page } from "playwright";
import type { QueuedArticle } from "../queue/store";
import { SELECTORS } from "./selectors";

export async function uploadEyecatch(page: Page, absoluteImagePath: string): Promise<void> {
  const addButton = page.locator(SELECTORS.imageAddButton).first();
  await addButton.waitFor({ state: "visible", timeout: 30_000 });
  await addButton.click();
  const menuItem = page.locator(SELECTORS.imageUploadMenuItem).first();
  await menuItem.waitFor({ state: "visible", timeout: 15_000 });

  const uploaded = page.waitForResponse((response) =>
    response.request().method() === "POST"
    && response.ok()
    && SELECTORS.eyecatchUploadResponse.test(response.url()),
  { timeout: 60_000 });

  const chooser = page.waitForEvent("filechooser", { timeout: 10_000 });
  await menuItem.click();
  try {
    await (await chooser).setFiles(absoluteImagePath);
  } catch {
    const fileInput = page.locator(SELECTORS.imageFileInput).first();
    await fileInput.waitFor({ state: "attached", timeout: 15_000 });
    await fileInput.setInputFiles(absoluteImagePath);
  }

  const cropModal = page.locator(SELECTORS.imageCropModal).first();
  const cropShown = await cropModal.waitFor({ state: "visible", timeout: 15_000 }).then(() => true).catch(() => false);
  if (cropShown) {
    await cropModal.getByRole("button", { name: "保存", exact: true }).click({ timeout: 15_000 });
    await cropModal.waitFor({ state: "hidden", timeout: 30_000 });
  }
  await uploaded;
}

export async function fillArticle(page: Page, entry: QueuedArticle, dataDir: string): Promise<void> {
  const title = page.locator(SELECTORS.titleInput).first();
  await title.waitFor({ state: "visible", timeout: 60_000 });
  await title.fill(entry.article.title);
  const body = `${entry.article.lead}\n\n${entry.article.bodyMarkdown}`;
  const editor = page.locator(SELECTORS.bodyEditor).first();
  await editor.waitFor({ state: "visible", timeout: 60_000 });
  await editor.click();
  await editor.fill(body);

  await uploadEyecatch(page, resolve(dataDir, entry.image.localPath));

  const hashtagInput = page.locator(SELECTORS.hashtagInput).first();
  if (await hashtagInput.count() && await hashtagInput.isVisible().catch(() => false)) {
    for (const hashtag of entry.article.hashtags) {
      await hashtagInput.fill(hashtag);
      await hashtagInput.press("Enter");
    }
  }
}

export async function saveDraft(page: Page): Promise<string> {
  const alreadyOnDraft = SELECTORS.draftUrlPattern.test(page.url());
  await page.locator(SELECTORS.draftSaveButton).first().click();
  if (alreadyOnDraft) {
    const savedToast = page.locator(SELECTORS.draftSavedIndicator).first()
      .waitFor({ state: "visible", timeout: 15_000 })
      .then(() => "saved" as const)
      .catch(() => null);
    const publishDialog = page.locator(SELECTORS.publishDialog).first()
      .waitFor({ state: "visible", timeout: 15_000 })
      .then(() => "dialog" as const)
      .catch(() => null);
    const settled = await Promise.race([
      savedToast,
      publishDialog,
      page.waitForTimeout(4_000).then(() => "timeout" as const),
    ]);
    if (settled === "dialog") {
      await page.locator(SELECTORS.publishCancelButton).first().click();
      throw new Error("Draft action opened a publish dialog; cancelled for safety");
    }
    return page.url();
  }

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

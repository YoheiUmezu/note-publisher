import type { Page } from "playwright";
import { SELECTORS } from "./selectors";

export class SessionExpiredError extends Error {
  constructor() {
    super("note.com redirected to login or displayed a login indicator");
    this.name = "SessionExpiredError";
  }
}

export async function assertActiveSession(page: Page): Promise<void> {
  if (/\/login(?:[/?#]|$)/u.test(page.url())) throw new SessionExpiredError();
  if (await page.locator(SELECTORS.loginIndicator).first().isVisible()) {
    throw new SessionExpiredError();
  }
}

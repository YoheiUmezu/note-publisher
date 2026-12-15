import { describe, expect, it, vi } from "vitest";
import type { Page } from "playwright";
import { assertActiveSession, SessionExpiredError } from "../src/poster/session-guard";

function page(url: string, loginVisible = false): Page {
  return {
    url: () => url,
    locator: () => ({ first: () => ({ isVisible: vi.fn(async () => loginVisible) }) }),
  } as unknown as Page;
}

describe("session guard", () => {
  it("accepts an active editor session", async () => {
    await expect(assertActiveSession(page("https://editor.note.com/new"))).resolves.toBeUndefined();
  });

  it("stops on login redirects and login indicators", async () => {
    await expect(assertActiveSession(page("https://note.com/login"))).rejects.toBeInstanceOf(SessionExpiredError);
    await expect(assertActiveSession(page("https://editor.note.com/new", true))).rejects.toBeInstanceOf(SessionExpiredError);
  });
});

import { describe, expect, it, vi } from "vitest";
import type { Page } from "playwright";
import { saveDraft } from "../src/poster/fill";
import { SELECTORS } from "../src/poster/selectors";

function draftPage(options: { publishDialog: boolean }) {
  const draftClick = vi.fn();
  const cancelClick = vi.fn();
  const never = new Promise<never>(() => {});
  const page = {
    locator: vi.fn((selector: string) => ({
      first: () => {
        if (selector === SELECTORS.draftSaveButton) return { click: draftClick };
        if (selector === SELECTORS.draftSavedIndicator) {
          return { waitFor: vi.fn(() => never) };
        }
        if (selector === SELECTORS.publishDialog) {
          return {
            waitFor: vi.fn(() => options.publishDialog ? Promise.resolve() : never),
          };
        }
        if (selector === SELECTORS.publishCancelButton) return { click: cancelClick };
        throw new Error(`Unexpected selector: ${selector}`);
      },
    })),
    waitForURL: vi.fn(() => options.publishDialog ? never : Promise.resolve()),
    // Keep timeout from winning the race ahead of dialog/toast handlers.
    waitForTimeout: vi.fn(() => never),
    url: () => "https://editor.note.com/notes/n123/edit/",
  } as unknown as Page;
  return { page, draftClick, cancelClick };
}

describe("draft saving", () => {
  it("clicks only draft save and returns the draft URL when already editing", async () => {
    const draftClick = vi.fn();
    const cancelClick = vi.fn();
    const never = new Promise<never>(() => {});
    const page = {
      locator: vi.fn((selector: string) => ({
        first: () => {
          if (selector === SELECTORS.draftSaveButton) return { click: draftClick };
          if (selector === SELECTORS.draftSavedIndicator) {
            return { waitFor: vi.fn(async () => undefined) };
          }
          if (selector === SELECTORS.publishDialog) {
            return { waitFor: vi.fn(() => never) };
          }
          if (selector === SELECTORS.publishCancelButton) return { click: cancelClick };
          throw new Error(`Unexpected selector: ${selector}`);
        },
      })),
      waitForURL: vi.fn(),
      waitForTimeout: vi.fn(() => never),
      url: () => "https://editor.note.com/notes/n123/edit/",
    } as unknown as Page;
    await expect(saveDraft(page)).resolves.toBe("https://editor.note.com/notes/n123/edit/");
    expect(draftClick).toHaveBeenCalledTimes(1);
    expect(cancelClick).not.toHaveBeenCalled();
  });

  it("cancels a publish dialog and fails closed", async () => {
    const { page, cancelClick } = draftPage({ publishDialog: true });
    await expect(saveDraft(page)).rejects.toThrow("cancelled for safety");
    expect(cancelClick).toHaveBeenCalledTimes(1);
  });
});

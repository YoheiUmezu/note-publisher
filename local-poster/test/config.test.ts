import { describe, expect, it } from "vitest";
import { isPublishApproved, loadConfig } from "../src/config";

const environment = { WEBHOOK_SHARED_SECRET: "a".repeat(64) };

describe("publish safety", () => {
  it("defaults to draft-only and requires both explicit publish settings", () => {
    const defaults = loadConfig(environment);
    expect(defaults.noteDraftOnly).toBe(true);
    expect(defaults.autoRelogin).toBe(false);
    expect(defaults.sessionReauthCooldownMinutes).toBe(360);
    expect(isPublishApproved(defaults)).toBe(false);
    expect(isPublishApproved(loadConfig({ ...environment, NOTE_DRAFT_ONLY: "false" }))).toBe(false);
    expect(isPublishApproved(loadConfig({
      ...environment,
      NOTE_DRAFT_ONLY: "false",
      ENABLE_PUBLISH_CONFIRM: "YES_I_UNDERSTAND",
    }))).toBe(true);
  });
});

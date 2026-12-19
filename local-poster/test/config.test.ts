import { describe, expect, it } from "vitest";
import { isPublishApproved, loadConfig } from "../src/config";

const environment = { WEBHOOK_SHARED_SECRET: "a".repeat(64) };

describe("publish safety", () => {
  it("defaults to draft-only and requires both explicit publish settings", () => {
    const defaults = loadConfig(environment);
    expect(defaults.noteDraftOnly).toBe(true);
    expect(defaults.llmModel).toBe("@cf/meta/llama-3.3-70b-instruct-fp8-fast");
    expect(defaults.imageModel).toBe("@cf/black-forest-labs/flux-1-schnell");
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

describe("tts config", () => {
  it("defaults to Aura-2 athena and data/audio", () => {
    const config = loadConfig({ ...environment, DATA_DIR: "/tmp/np-data" });
    expect(config.ttsModel).toBe("@cf/deepgram/aura-2-en");
    expect(config.ttsSpeaker).toBe("athena");
    expect(config.audioOutputDir).toBe("/tmp/np-data/audio");
    expect(loadConfig({ ...environment, DATA_DIR: "/tmp/np-data", AUDIO_OUTPUT_DIR: "" }).audioOutputDir).toBe("/tmp/np-data/audio");
    expect(loadConfig({ ...environment, AUDIO_OUTPUT_DIR: "/tmp/voices" }).audioOutputDir).toBe("/tmp/voices");
  });
});

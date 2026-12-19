import { randomUUID } from "node:crypto";
import { mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "../src/config";
import { SessionRecoveryError } from "../src/poster/auth";
import { postPreparedArticle } from "../src/poster/post";
import { SessionExpiredError } from "../src/poster/session-guard";
import { validPayload } from "./fixtures";

const mocks = vi.hoisted(() => ({
  createContext: vi.fn(),
  reauthenticate: vi.fn(),
  fill: vi.fn(),
  save: vi.fn(),
  notify: vi.fn(),
}));

vi.mock("../src/poster/auth", async (importOriginal) => ({
  ...await importOriginal<object>(),
  createAuthenticatedContext: mocks.createContext,
  reauthenticateWithCredentials: mocks.reauthenticate,
}));
vi.mock("../src/poster/fill", () => ({ fillArticle: mocks.fill, saveDraft: mocks.save }));
vi.mock("../src/notify/notify", () => ({ notify: mocks.notify }));

let dataDir: string;
let config: AppConfig;

beforeEach(async () => {
  dataDir = join(process.cwd(), ".test-tmp", randomUUID());
  await mkdir(dataDir, { recursive: true });
  config = {
    host: "127.0.0.1",
    port: 8788,
    webhookSharedSecret: "a".repeat(64),
    notifyWebhookUrl: "",
    dataDir,
    headless: true,
    dryRun: false,
    autoRelogin: true,
    noteEmail: "editor@example.invalid",
    notePassword: "not-logged",
    sessionReauthCooldownMinutes: 360,
    noteDraftOnly: true,
    enablePublishConfirm: "",
    cloudflareAccountId: "",
    cloudflareApiToken: "",
    llmModel: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    imageModel: "@cf/black-forest-labs/flux-1-schnell",
    ttsModel: "@cf/deepgram/aura-2-en",
    ttsSpeaker: "athena",
    audioOutputDir: "/tmp/audio",
  };
  const page = {
    screenshot: vi.fn(async () => {}),
    goto: vi.fn(),
    url: vi.fn(() => "https://editor.note.com/new"),
    locator: vi.fn(() => ({ first: () => ({ isVisible: vi.fn(async () => false) }) })),
  };
  mocks.createContext.mockReset();
  mocks.createContext.mockResolvedValue({
    browser: { close: vi.fn() },
    context: { newPage: vi.fn(async () => page), close: vi.fn(async () => {}) },
  });
  mocks.reauthenticate.mockReset();
  mocks.reauthenticate.mockResolvedValue({ newPage: vi.fn(async () => page), close: vi.fn(async () => {}) });
  mocks.fill.mockReset();
  mocks.save.mockReset();
  mocks.notify.mockReset();
});

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

describe("prepared draft posting", () => {
  it("retries the same article once and does not write the body to data", async () => {
    mocks.fill.mockRejectedValueOnce(new SessionExpiredError()).mockResolvedValueOnce(undefined);
    mocks.save.mockResolvedValue("https://editor.note.com/notes/n123/edit/");
    const result = await postPreparedArticle(config, {
      id: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
      article: validPayload.article,
      imagePath: "/tmp/eyecatch-prepared.jpg",
      meta: validPayload.meta,
    });
    expect(result).toEqual({
      exitCode: 0,
      draftUrl: "https://editor.note.com/notes/n123/edit/",
      errorText: null,
    });
    expect(mocks.fill).toHaveBeenCalledTimes(2);
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(mocks.reauthenticate).toHaveBeenCalledTimes(1);
    const names = await readdir(dataDir);
    expect(names.filter((name) => name.endsWith(".json") || name.endsWith(".jpg"))).toEqual([]);
  });

  it("does not keep a second retry when reauthentication fails", async () => {
    mocks.fill.mockRejectedValue(new SessionExpiredError());
    mocks.reauthenticate.mockRejectedValue(new SessionRecoveryError("reauthentication failed"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await postPreparedArticle(config, {
      id: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
      article: validPayload.article,
      imagePath: "/tmp/eyecatch-prepared.jpg",
      meta: validPayload.meta,
    });
    expect(result.exitCode).toBe(3);
    expect(result.draftUrl).toBeNull();
    expect(mocks.fill).toHaveBeenCalledTimes(1);
    expect(error.mock.calls.join("\n")).not.toContain(validPayload.article.bodyMarkdown);
    error.mockRestore();
  });
});

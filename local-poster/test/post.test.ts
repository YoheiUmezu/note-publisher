import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "../src/config";
import { runPost } from "../src/poster/post";
import { SessionRecoveryError } from "../src/poster/auth";
import { SessionExpiredError } from "../src/poster/session-guard";
import { enqueueArticle, saveDownloadedImage } from "../src/queue/store";
import { articleId, jpegBytes, validPayload } from "./fixtures";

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
let page: { screenshot: ReturnType<typeof vi.fn>; goto: ReturnType<typeof vi.fn>; url: ReturnType<typeof vi.fn>; locator: ReturnType<typeof vi.fn> };
let close: ReturnType<typeof vi.fn>;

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
    autoRelogin: false,
    noteEmail: "",
    notePassword: "",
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
  await saveDownloadedImage(dataDir, articleId, jpegBytes);
  await enqueueArticle(dataDir, articleId, validPayload);
  page = {
    screenshot: vi.fn(async ({ path }: { path: string }) => {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, "screenshot");
    }),
    goto: vi.fn(),
    url: vi.fn(() => "https://editor.note.com/new"),
    locator: vi.fn(() => ({ first: () => ({ isVisible: vi.fn(async () => false) }) })),
  };
  close = vi.fn();
  mocks.createContext.mockReset();
  mocks.createContext.mockResolvedValue({
    browser: { close },
    context: { newPage: vi.fn(async () => page), close: vi.fn(async () => {}) },
  });
  mocks.reauthenticate.mockReset();
  mocks.fill.mockReset();
  mocks.save.mockReset();
  mocks.notify.mockReset();
  mocks.notify.mockResolvedValue(undefined);
});

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

describe("poster failure handling", () => {
  it("stores a screenshot and failed metadata without retrying", async () => {
    mocks.fill.mockRejectedValue(new Error("selector missing"));
    await expect(runPost(config)).resolves.toBe(1);
    expect(mocks.fill).toHaveBeenCalledTimes(1);
    expect(mocks.createContext).toHaveBeenCalledTimes(1);
    const failedDir = join(dataDir, "articles", "failed");
    const [filename] = await readdir(failedDir);
    const failed = JSON.parse(await readFile(join(failedDir, filename ?? ""), "utf8"));
    expect(failed.failure.screenshot).toMatch(/^screenshots\/.*POST_FAILED.*\.png$/u);
    const screenshot = failed.failure.screenshot as string;
    expect(await readFile(join(dataDir, screenshot), "utf8")).toBe("screenshot");
    expect(mocks.notify).toHaveBeenCalledWith("", expect.objectContaining({ code: "POST_FAILED" }));
  });

  it("stops with exit 3 and keeps the queue when the session expires", async () => {
    mocks.fill.mockRejectedValue(new SessionExpiredError());
    await expect(runPost(config)).resolves.toBe(3);
    expect(await readdir(join(dataDir, "articles", "queue"))).toHaveLength(1);
    expect(mocks.notify).toHaveBeenCalledWith("", expect.objectContaining({ code: "SESSION_EXPIRED" }));
  });

  it("reauthenticates and retries the same article once after session expiry", async () => {
    config.autoRelogin = true;
    mocks.fill.mockRejectedValueOnce(new SessionExpiredError()).mockResolvedValueOnce(undefined);
    mocks.save.mockResolvedValue("https://editor.note.com/notes/n123/edit/");
    const secondContext = { newPage: vi.fn(async () => page), close: vi.fn(async () => {}) };
    mocks.reauthenticate.mockResolvedValue(secondContext);
    await expect(runPost(config)).resolves.toBe(0);
    expect(mocks.reauthenticate).toHaveBeenCalledTimes(1);
    expect(mocks.fill).toHaveBeenCalledTimes(2);
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(await readdir(join(dataDir, "articles", "posted", new Date().toISOString().slice(0, 7)))).toHaveLength(1);
    expect(mocks.notify).toHaveBeenCalledWith("", expect.objectContaining({ code: "SESSION_REAUTH_SUCCEEDED" }));
    expect(mocks.notify).toHaveBeenCalledWith("", expect.objectContaining({ code: "POST_DRAFT_SAVED" }));
  });

  it("keeps the queue and exits 3 when automatic reauthentication fails", async () => {
    config.autoRelogin = true;
    mocks.fill.mockRejectedValue(new SessionExpiredError());
    mocks.reauthenticate.mockRejectedValue(new SessionRecoveryError("reauthentication failed"));
    await expect(runPost(config)).resolves.toBe(3);
    expect(mocks.reauthenticate).toHaveBeenCalledTimes(1);
    expect(await readdir(join(dataDir, "articles", "queue"))).toHaveLength(1);
    expect(mocks.notify).toHaveBeenCalledWith("", expect.objectContaining({ code: "SESSION_REAUTH_FAILED" }));
  });

  it("does not retry more than once when the refreshed session also expires", async () => {
    config.autoRelogin = true;
    mocks.fill.mockRejectedValue(new SessionExpiredError());
    mocks.reauthenticate.mockResolvedValue({ newPage: vi.fn(async () => page), close: vi.fn(async () => {}) });
    await expect(runPost(config)).resolves.toBe(3);
    expect(mocks.reauthenticate).toHaveBeenCalledTimes(1);
    expect(mocks.fill).toHaveBeenCalledTimes(2);
    expect(await readdir(join(dataDir, "articles", "queue"))).toHaveLength(1);
  });

  it("does not automatically retry a non-session posting failure", async () => {
    config.autoRelogin = true;
    mocks.fill.mockRejectedValue(new Error("selector missing"));
    await expect(runPost(config)).resolves.toBe(1);
    expect(mocks.reauthenticate).not.toHaveBeenCalled();
    expect(mocks.fill).toHaveBeenCalledTimes(1);
  });

  it("does not launch a browser or consume the queue in dry-run mode", async () => {
    config.dryRun = true;
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await expect(runPost(config)).resolves.toBe(0);
    expect(mocks.createContext).not.toHaveBeenCalled();
    expect(await readdir(join(dataDir, "articles", "queue"))).toHaveLength(1);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("DRY_RUN_OK"));
    log.mockRestore();
  });
});

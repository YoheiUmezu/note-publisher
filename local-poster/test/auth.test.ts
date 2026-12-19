import { randomUUID } from "node:crypto";
import { access, mkdir, readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Browser, BrowserContext, Page } from "playwright";
import type { AppConfig } from "../src/config";
import { createAuthenticatedContext, reauthenticateWithCredentials, SessionRecoveryError } from "../src/poster/auth";
import { SELECTORS } from "../src/poster/selectors";

const chromiumMock = vi.hoisted(() => ({ launch: vi.fn() }));
vi.mock("playwright", () => ({ chromium: { launch: chromiumMock.launch } }));

let dataDir: string;
let config: AppConfig;

beforeEach(async () => {
  chromiumMock.launch.mockReset();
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
    noteEmail: "test@example.invalid",
    notePassword: "test-only-password",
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
});

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

function loginBrowser(rejected = false) {
  const emailFill = vi.fn();
  const passwordFill = vi.fn();
  const submit = vi.fn();
  const close = vi.fn();
  const browserClose = vi.fn();
  const never = new Promise<never>(() => {});
  let currentUrl = "https://note.com/login";
  const page = {
    goto: vi.fn(async (url: string) => {
      currentUrl = url;
    }),
    url: () => currentUrl,
    waitForTimeout: vi.fn(async () => undefined),
    waitForURL: vi.fn(async () => {
      if (rejected) return never;
      currentUrl = "https://note.com/";
    }),
    locator: vi.fn((selector: string) => ({
      first: () => {
        if (selector === SELECTORS.loginEmailInput) {
          return { fill: emailFill, waitFor: vi.fn(async () => undefined) };
        }
        if (selector === SELECTORS.loginPasswordInput) return { fill: passwordFill };
        if (selector === SELECTORS.loginSubmitButton) return { click: submit };
        if (selector === SELECTORS.loginError) {
          return { waitFor: vi.fn(() => rejected ? Promise.resolve() : never) };
        }
        throw new Error(`Unexpected selector: ${selector}`);
      },
    })),
  } as unknown as Page;
  const context = {
    newPage: vi.fn(async () => page),
    storageState: vi.fn(async () => ({ cookies: [], origins: [] })),
    close,
  } as unknown as BrowserContext;
  const browser = {
    newContext: vi.fn(async () => context),
    close: browserClose,
  } as unknown as Browser;
  return { browser, context, emailFill, passwordFill, submit, close };
}

describe("automatic note reauthentication", () => {
  it("saves refreshed storage state atomically with restricted permissions", async () => {
    const { browser, emailFill, passwordFill, submit } = loginBrowser();
    const context = await reauthenticateWithCredentials(browser, config);
    expect(context).toBeDefined();
    expect(emailFill).toHaveBeenCalledWith(config.noteEmail);
    expect(passwordFill).toHaveBeenCalledWith(config.notePassword);
    expect(submit).toHaveBeenCalledTimes(1);
    const authPath = join(dataDir, "auth.json");
    expect((await stat(authPath)).mode & 0o777).toBe(0o600);
    await expect(access(join(dataDir, "auth.json.tmp"))).rejects.toThrow();
  });

  it("fails closed and applies cooldown after rejected credentials", async () => {
    const first = loginBrowser(true);
    await expect(reauthenticateWithCredentials(first.browser, config)).rejects.toBeInstanceOf(SessionRecoveryError);
    expect(first.close).toHaveBeenCalledTimes(1);
    const cooldown = JSON.parse(await readFile(join(dataDir, ".session-reauth-failed.json"), "utf8"));
    expect(cooldown.failedAt).toBeDefined();
    const second = loginBrowser();
    await expect(reauthenticateWithCredentials(second.browser, config)).rejects.toThrow("cooling down");
    expect(second.browser.newContext).not.toHaveBeenCalled();
  });

  it("recovers a missing storage state without a second retry", async () => {
    const { browser, context } = loginBrowser();
    chromiumMock.launch.mockResolvedValue(browser);
    const result = await createAuthenticatedContext(config);
    expect(result.browser).toBe(browser);
    expect(result.context).toBe(context);
    expect(result.reauthenticated).toBe(true);
    expect(chromiumMock.launch).toHaveBeenCalledTimes(1);
  });

  it("does not start a browser context when automatic re-login is disabled", async () => {
    config.autoRelogin = false;
    const { browser } = loginBrowser();
    await expect(reauthenticateWithCredentials(browser, config)).rejects.toThrow("disabled");
    expect(browser.newContext).not.toHaveBeenCalled();
  });
});

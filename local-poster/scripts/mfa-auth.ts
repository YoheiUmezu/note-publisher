import "dotenv/config";
import { mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import { clearReauthFailure, saveAuthState } from "../src/poster/auth";
import { SELECTORS } from "../src/poster/selectors";
import { loadConfig } from "../src/config";

const config = loadConfig();
await mkdir(join(config.dataDir, "screenshots"), { recursive: true });
const codePath = join(config.dataDir, "mfa-code.txt");
const statusPath = join(config.dataDir, "mfa-status.txt");
await rm(codePath, { force: true });
await writeFile(statusPath, "starting\n");

const browser = await chromium.launch({ headless: false, slowMo: 50 });
const context = await browser.newContext();
const page = await context.newPage();
try {
  await page.goto("https://note.com/login", { waitUntil: "domcontentloaded" });
  await page.locator(SELECTORS.loginEmailInput).first().fill(config.noteEmail);
  await page.locator(SELECTORS.loginPasswordInput).first().fill(config.notePassword);
  await page.locator(SELECTORS.loginSubmitButton).first().click();
  await page.waitForURL(/mfa_login/u, { timeout: 45_000 });
  await page.locator(SELECTORS.mfaSendCodeButton).first().click({ timeout: 15_000 });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: join(config.dataDir, "screenshots", "mfa-after-send.png"), fullPage: true });

  const dump = await page.evaluate(() => ({
    url: location.href,
    text: document.body.innerText.slice(0, 800),
    inputs: [...document.querySelectorAll("input,textarea")].map((el) => {
      const input = el as HTMLInputElement;
      return {
        tag: el.tagName,
        type: input.type,
        name: input.name,
        maxLength: input.maxLength,
        aria: el.getAttribute("aria-label"),
        placeholder: input.placeholder,
        className: String(el.className).slice(0, 80),
      };
    }),
  }));
  console.log("DUMP", JSON.stringify(dump, null, 2));
  await writeFile(statusPath, "code_sent_waiting\n");
  console.log("MFA_CODE_SENT");

  const deadline = Date.now() + 10 * 60_000;
  let code = "";
  while (Date.now() < deadline) {
    try {
      code = (await readFile(codePath, "utf8")).trim();
      if (/^\d{4,8}$/u.test(code)) break;
    } catch {
      // keep waiting
    }
    await page.waitForTimeout(1500);
  }
  if (!/^\d{4,8}$/u.test(code)) throw new Error("Timed out waiting for MFA code in data/mfa-code.txt");

  let filled = false;
  const selectors = [
    'input[inputmode="numeric"]',
    'input[maxlength="6"]',
    'input[maxlength="8"]',
    'input[autocomplete="one-time-code"]',
    'input[name*="code" i]',
    'input[type="tel"]',
    'form input[type="text"]',
  ];
  for (const sel of selectors) {
    const loc = page.locator(sel).first();
    if ((await loc.count()) > 0 && await loc.isVisible().catch(() => false)) {
      await loc.fill(code);
      filled = true;
      console.log("filled", sel);
      break;
    }
  }
  if (!filled) {
    filled = await page.evaluate((otp) => {
      const el = [...document.querySelectorAll("input")].find((input) => {
        const aria = input.getAttribute("aria-label") ?? "";
        const ph = input.placeholder ?? "";
        if (/検索/u.test(`${aria}${ph}`)) return false;
        const style = window.getComputedStyle(input);
        if (style.display === "none" || style.visibility === "hidden") return false;
        return input.offsetParent !== null || style.opacity !== "0";
      });
      if (!el) return false;
      el.focus();
      el.value = otp;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }, code);
  }
  if (!filled) throw new Error("Could not fill MFA code input");

  const submit = page.locator('button:has-text("認証する"), button:has-text("確認"), button:has-text("送信"), button[type="submit"]').first();
  if (await submit.count()) await submit.click();
  else await page.keyboard.press("Enter");

  await page.waitForTimeout(4000);
  console.log("after_code_url", page.url());
  if (/mfa_login|\/login(?:[/?#]|$)/u.test(page.url())) {
    await page.screenshot({ path: join(config.dataDir, "screenshots", "mfa-code-failed.png"), fullPage: true });
    throw new Error(`MFA still pending at ${page.url()}`);
  }

  await page.goto("https://editor.note.com/new", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(3000);
  if (/mfa_login|\/login(?:[/?#]|$)/u.test(page.url())) {
    throw new Error(`Editor auth failed at ${page.url()}`);
  }
  await saveAuthState(context, config.dataDir);
  await clearReauthFailure(config.dataDir);
  await writeFile(statusPath, `authenticated:${page.url()}\n`);
  console.log("MFA_AUTH_OK", page.url());
} catch (error) {
  await writeFile(statusPath, `failed:${error instanceof Error ? error.message : String(error)}\n`);
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser.close();
}

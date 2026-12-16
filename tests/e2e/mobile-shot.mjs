#!/usr/bin/env node
// Mobile layout evidence: render popup + options at a phone viewport and
// screenshot them (extension pages via persistent Chromium context).
import { chromium } from "playwright-core";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const extDir = join(root, "dist", "chrome");
const shots = join(here, "screenshots");
mkdirSync(shots, { recursive: true });
const profileDir = mkdtempSync(join(tmpdir(), "crumboff-mobile-profile-"));
const ctx = await chromium.launchPersistentContext(profileDir, {
  channel: "chromium",
  headless: true,
  viewport: { width: 390, height: 844 },
  args: [`--load-extension=${extDir}`, `--disable-extensions-except=${extDir}`, "--no-sandbox"],
});
const sw = await ctx.waitForEvent("serviceworker", { timeout: 15000 });
const extId = new URL(sw.url()).host;
const page = await ctx.newPage();
await page.goto(`chrome-extension://${extId}/popup/popup.html`);
await page.waitForTimeout(1500);
await page.screenshot({ path: join(shots, "mobile-popup.png") });
console.log("mobile popup screenshot done");
await page.goto(`chrome-extension://${extId}/options/options.html`);
await page.waitForTimeout(1200);
await page.screenshot({ path: join(shots, "mobile-options.png"), fullPage: true });
console.log("mobile options screenshot done");
await ctx.close();

// Real-Chromium popup interaction test: cookie selection retention
// across search, Escape/backdrop modal cancel, and confirm-to-clean.
// Uses a test copy of dist/chrome with pre-granted host permissions
// (headless cannot answer real permission prompts, same disclosure as
// run.mjs) and patches tabs.query in the popup page so activeTab()
// resolves to the seeded site tab. Shipped code is untouched.
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok }); console.log(`${ok ? "PASS" : "FAIL"} ${name} ${detail}`); };

const server = createServer((req, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end("<title>site</title>hi"); });
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = `http://127.0.0.1:${server.address().port}`;

const extDir = mkdtempSync(join(tmpdir(), "crumboff-modal-ext-"));
cpSync(join(repoRoot, "dist", "chrome"), extDir, { recursive: true });
const manifest = JSON.parse(readFileSync(join(extDir, "manifest.json"), "utf8"));
manifest.host_permissions = ["*://*/*"]; // test copy only, like run.mjs
writeFileSync(join(extDir, "manifest.json"), JSON.stringify(manifest, null, 2));
const profileDir = mkdtempSync(join(tmpdir(), "crumboff-modal-profile-"));

const context = await chromium.launchPersistentContext(profileDir, {
  headless: true,
  channel: "chromium",
  args: [`--load-extension=${extDir}`, `--disable-extensions-except=${extDir}`, "--no-sandbox", "--disable-dev-shm-usage"],
});
try {
  const sw = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker", { timeout: 15000 });
  const extensionId = new URL(sw.url()).host;
  await context.addCookies([
    { name: "sid", value: "v1", url: origin + "/" },
    { name: "prefs", value: "dark", url: origin + "/" },
  ]);
  const sitePage = await context.newPage();
  await sitePage.goto(origin + "/");
  await sitePage.evaluate(() => localStorage.setItem("token", "abc"));
  const siteTab = await sw.evaluate(async (originUrl) => {
    const tabs = await chrome.tabs.query({});
    const t = tabs.find((x) => x.url && x.url.startsWith(originUrl));
    return { id: t.id, url: t.url, favIconUrl: "" };
  }, origin);
  check("site tab found", !!siteTab?.id, JSON.stringify(siteTab));

  const popup = await context.newPage();
  const errors = [];
  popup.on("pageerror", (e) => errors.push(String(e)));
  popup.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  // Point the popup's activeTab() at the site tab (a page navigated to
  // popup.html is its own active tab, which would show the state box).
  await popup.addInitScript((tab) => {
    const orig = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = (q, cb) => {
      if (q && q.active) { if (cb) { cb([tab]); return undefined; } return Promise.resolve([tab]); }
      return orig(q, cb);
    };
  }, siteTab);
  await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`, { waitUntil: "domcontentloaded" });
  await popup.waitForFunction(() => document.querySelector("#siteHost")?.textContent?.includes("127.0.0.1"), null, { timeout: 10000 });
  check("popup bound to site tab", true);
  await popup.waitForFunction(() => document.querySelectorAll("#storageRows .row").length === 6, null, { timeout: 10000 });
  await popup.waitForTimeout(250);
  await popup.screenshot({ path: join(repoRoot, "tests", "e2e", "screenshots", "popup-main.png") });

  // --- Cookie selection survives search re-renders ---
  await popup.click("#storageRows .row:first-child .row-detail");
  await popup.waitForFunction(() => document.querySelectorAll("#cookieList li").length >= 2, null, { timeout: 10000 });
  await popup.evaluate(() => {
    const row = [...document.querySelectorAll("#cookieList li")].find((li) => li.querySelector(".entity-name")?.textContent === "sid");
    row.querySelector("input[type=checkbox]").click();
  });
  const checkedAfterClick = await popup.$$eval("#cookieList input[type=checkbox]:checked", (els) => els.length);
  await popup.fill("#cookieSearch", "sid");
  await popup.waitForTimeout(300);
  const checkedAfterSearch = await popup.$$eval("#cookieList input[type=checkbox]:checked", (els) => els.length);
  check("selection survives search typing", checkedAfterClick === 1 && checkedAfterSearch === 1, `click=${checkedAfterClick} search=${checkedAfterSearch}`);
  await popup.fill("#cookieSearch", "");
  await popup.waitForTimeout(300);
  const checkedAfterClear = await popup.$$eval("#cookieList input[type=checkbox]:checked", (els) => els.length);
  check("selection survives clearing search", checkedAfterClear === 1, `checked=${checkedAfterClear}`);
  // Delete selected -> confirm -> gone
  await popup.click("#deleteSelectedCookies");
  await popup.waitForFunction(() => !document.querySelector("#modalBackdrop").hidden, null, { timeout: 5000 });
  await popup.click("#modalConfirm");
  await popup.waitForFunction(() => ![...document.querySelectorAll("#cookieList .entity-name")].some((n) => n.textContent === "sid"), null, { timeout: 10000 });
  const jarNames = await sw.evaluate(async (o) => (await chrome.cookies.getAll({ domain: "127.0.0.1" })).map((c) => c.name), origin);
  check("selected cookie deleted, other kept", !jarNames.includes("sid") && jarNames.includes("prefs"), JSON.stringify(jarNames));

  // --- Back to main; Escape cancels modal and resolves the promise ---
  await popup.click("[data-back]");
  await popup.waitForFunction(() => !document.querySelector("#mainView").hidden, null, { timeout: 5000 });
  await popup.click("#cleanBtn");
  await popup.waitForFunction(() => !document.querySelector("#modalBackdrop").hidden, null, { timeout: 5000 });
  await popup.keyboard.press("Escape");
  await popup.waitForFunction(() => document.querySelector("#modalBackdrop").hidden, null, { timeout: 5000 });
  const lsAfterEscape = await sitePage.evaluate(() => localStorage.getItem("token"));
  check("Escape cancels clean (nothing deleted)", lsAfterEscape === "abc", `token=${lsAfterEscape}`);

  // --- Backdrop click cancels ---
  await popup.click("#cleanBtn");
  await popup.waitForFunction(() => !document.querySelector("#modalBackdrop").hidden, null, { timeout: 5000 });
  await popup.mouse.click(5, 5);
  await popup.waitForFunction(() => document.querySelector("#modalBackdrop").hidden, null, { timeout: 5000 });
  const lsAfterBackdrop = await sitePage.evaluate(() => localStorage.getItem("token"));
  check("backdrop click cancels clean", lsAfterBackdrop === "abc", `token=${lsAfterBackdrop}`);

  // --- Confirm path still works after two cancels ---
  await popup.click("#cleanBtn");
  await popup.waitForFunction(() => !document.querySelector("#modalBackdrop").hidden, null, { timeout: 5000 });
  await popup.click("#modalConfirm");
  let cleaned = false;
  for (let i = 0; i < 50 && !cleaned; i++) {
    cleaned = await sitePage.evaluate(() => localStorage.getItem("token") === null).catch(() => false);
    if (!cleaned) await new Promise((r) => setTimeout(r, 300));
  }
  check("confirm actually cleaned (polled)", cleaned === true);
  const jarFinal = await sw.evaluate(async () => (await chrome.cookies.getAll({ domain: "127.0.0.1" })).map((c) => c.name));
  check("confirm cleans LS + cookies after cancels", jarFinal.length === 0, JSON.stringify(jarFinal));

  check("no page errors in popup", errors.length === 0, errors.join("; ").slice(0, 400));
} finally {
  await context.close();
  server.close();
}
const failed = results.filter((r) => !r.ok);
console.log(failed.length ? `\n${failed.length} FAILURE(S)` : "\nPOPUP INTERACTIONS ALL PASS");
process.exit(failed.length ? 1 : 0);

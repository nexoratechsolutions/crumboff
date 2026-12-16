#!/usr/bin/env node
// CrumbOff real-browser E2E (Chromium via Playwright).
// Loads the BUILT extension (dist/chrome), seeds several origins, runs the
// production cleaner core inside the extension context, then verifies by
// re-inspecting real page storage + real cookie jar that the selected
// site's data is gone and unrelated sites are untouched.
//
// TEST-COPY NOTE: headless Chromium can't answer a real permissions.request
// prompt (it needs a trusted user gesture on browser UI). So the E2E copy
// of the extension gets host_permissions pre-granted. That grants access
// the same way Chrome would after user approval; the request *flow* is
// covered by tests/integration (fake API) + docs manual checklist.
// Every evaluate is time-boxed: a hang is a failure, never a stall.
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { execSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const extSrc = process.env.CRUMBOFF_EXT_DIR || join(root, "dist", "chrome");
if (!existsSync(join(extSrc, "manifest.json"))) {
  console.error("FAIL: dist/chrome not built. Run: npm run build");
  process.exit(1);
}

let failures = 0;
const check = (label, cond, extra = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${extra ? " — " + extra : ""}`);
  if (!cond) failures++;
};
const EVALUATE_TIMEOUT_MS = 30000;
async function evalHarness(page, fn, arg, label) {
  const raced = Promise.race([
    page.evaluate(fn, arg),
    new Promise((_, reject) => setTimeout(() => reject(new Error(`evaluate timed out after ${EVALUATE_TIMEOUT_MS}ms: ${label}`)), EVALUATE_TIMEOUT_MS)),
  ]);
  return raced;
}

const fixtureHtml = readFileSync(join(root, "tests", "fixtures", "test-site.html"));
const fixtureSw = readFileSync(join(root, "tests", "fixtures", "sw.js"));
function serveFixture() {
  const server = createServer((req, res) => {
    if (req.url === "/sw.js") { res.writeHead(200, { "content-type": "text/javascript" }); res.end(fixtureSw); }
    else { res.writeHead(200, { "content-type": "text/html" }); res.end(fixtureHtml); }
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

// --- E2E extension copy: harness files + pre-granted host permissions ---
const extDir = mkdtempSync(join(tmpdir(), "crumboff-e2e-ext-"));
cpSync(extSrc, extDir, { recursive: true });
cpSync(join(here, "harness.html"), join(extDir, "harness.html"));
cpSync(join(here, "harness.js"), join(extDir, "harness.js"));
const e2eManifest = JSON.parse(readFileSync(join(extDir, "manifest.json"), "utf8"));
e2eManifest.host_permissions = ["*://*/*"]; // E2E copy only — never in shipped builds
writeFileSync(join(extDir, "manifest.json"), JSON.stringify(e2eManifest, null, 2));
const profileDir = mkdtempSync(join(tmpdir(), "crumboff-e2e-profile-"));

// --- HTTPS fixture cert (self-signed, test profile only) ---
const certDir = mkdtempSync(join(tmpdir(), "crumboff-e2e-cert-"));
execSync(`openssl req -x509 -newkey rsa:2048 -keyout ${join(certDir, "key.pem")} -out ${join(certDir, "cert.pem")} -days 2 -nodes -subj "/CN=127.0.0.1" -addext "subjectAltName=IP:127.0.0.1,DNS:site-a.test,DNS:site-b.test,DNS:a.example.test,DNS:b.example.test,DNS:other.test"`, { stdio: "ignore" });
const httpsServer = createHttpsServer(
  { key: readFileSync(join(certDir, "key.pem")), cert: readFileSync(join(certDir, "cert.pem")) },
  (req, res) => {
    if (req.url === "/sw.js") { res.writeHead(200, { "content-type": "text/javascript" }); res.end(fixtureSw); }
    else { res.writeHead(200, { "content-type": "text/html" }); res.end(fixtureHtml); }
  }
);
await new Promise((r) => httpsServer.listen(0, "127.0.0.1", r));
const httpsPort = httpsServer.address().port;
const httpsOrigin = `https://127.0.0.1:${httpsPort}`;

async function serveFixtureHttps() {
  const server = createHttpsServer(
    { key: readFileSync(join(certDir, "key.pem")), cert: readFileSync(join(certDir, "cert.pem")) },
    (req, res) => {
      if (req.url === "/sw.js") { res.writeHead(200, { "content-type": "text/javascript" }); res.end(fixtureSw); }
      else { res.writeHead(200, { "content-type": "text/html" }); res.end(fixtureHtml); }
    }
  );
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}
// A/B over HTTPS + distinct hostnames: cookies are host-scoped (ports are
// shared), and Cache Storage/service workers need a secure context.
const srvA = await serveFixtureHttps();
const srvB = await serveFixtureHttps();
const srvC = await serveFixture();
const originA = `https://site-a.test:${srvA.address().port}`;
const originB = `https://site-b.test:${srvB.address().port}`;
const portC = srvC.address().port;
console.log(`origins: A=${originA} B=${originB} C=http://a.example.test:${portC} HTTPS=${httpsOrigin}`);

let context;
try {
  // CRUMBOFF_BROWSER_BIN: run against a branded browser binary (Chrome,
  // Edge, Brave) instead of the Playwright Chromium build.
  const browserBin = process.env.CRUMBOFF_BROWSER_BIN || "";
  const launchOpts = {
    headless: true,
    args: [
      `--load-extension=${extDir}`,
      `--disable-extensions-except=${extDir}`,
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--ignore-certificate-errors",
      "--host-resolver-rules=MAP a.example.test 127.0.0.1,MAP b.example.test 127.0.0.1,MAP other.test 127.0.0.1,MAP site-a.test 127.0.0.1,MAP site-b.test 127.0.0.1",
    ],
  };
  if (browserBin) {
    launchOpts.executablePath = browserBin;
    // Playwright's default --disable-extensions wins over --load-extension
    // in branded Chrome/Edge/Brave (verified: extension absent). Drop it.
    launchOpts.ignoreDefaultArgs = ["--disable-extensions"];
    console.log(`browser binary: ${browserBin}`);
  } else {
    launchOpts.channel = "chromium";
  }
  context = await chromium.launchPersistentContext(profileDir, launchOpts);
} catch (e) {
  console.error("FAIL: could not launch Chromium with extension:", e.message);
  process.exit(1);
}

try {
  const sw = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker", { timeout: 15000 });
  const extensionId = new URL(sw.url()).host;
  check("extension loaded (MV3 service worker started)", !!extensionId, extensionId);

  await context.addCookies([
    { name: "sid", value: "secret-a", url: originA + "/", httpOnly: true, secure: false },
    { name: "prefs", value: "dark", url: originA + "/" },
    { name: "other-cookie", value: "keep-me", url: originB + "/" },
  ]);

  const pageA = await context.newPage();
  const pageB = await context.newPage();
  await pageA.goto(originA + "/");
  await pageB.goto(originB + "/");
  await pageA.waitForFunction(() => window.__seeded && window.__seeded.idb && window.__seeded.cache, null, { timeout: 10000 });
  await pageB.waitForFunction(() => window.__seeded && window.__seeded.idb, null, { timeout: 10000 });

  const seededA = await pageA.evaluate(async () => ({
    ls: localStorage.length,
    ss: sessionStorage.length,
    idb: (await indexedDB.databases()).length,
    caches: (await caches.keys()).length,
    sw: (await navigator.serviceWorker.getRegistrations()).length,
  }));
  check("site A seeded (LS/SS/IDB/cache/SW present)", seededA.ls === 2 && seededA.ss === 1 && seededA.idb >= 1 && seededA.caches >= 1,
    JSON.stringify(seededA));

  const harness = await context.newPage();
  const harnessErrors = [];
  harness.on("pageerror", (e) => harnessErrors.push(String(e)));
  await harness.goto(`chrome-extension://${extensionId}/harness.html`);
  await harness.waitForFunction(() => window.__crumbReady === true, null, { timeout: 10000 });
  check("harness loaded production core modules", harnessErrors.length === 0, harnessErrors.join("; "));

  const t0 = Date.now();
  const cleanResult = await evalHarness(harness, async ({ originA }) => {
    const granted = await chrome.permissions.contains({ origins: [originA + "/*"] });
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find((t) => t.url && t.url.startsWith(originA));
    if (!tab) return { error: "site A tab not found", granted, urls: tabs.map((t) => t.url) };
    const site = window.__crumb.parseSiteUrl(tab.url);
    const inspected = await window.__crumb.inspectPageStorage(tab.id, { includeKeys: true });
    const cleaned = await window.__crumb.cleanSite({
      tab, site, scope: { mode: "origin" },
      types: ["cookies", "localStorage", "sessionStorage", "indexedDB", "cacheStorage", "serviceWorkers"],
      recordHistory: false,
    });
    const after = await window.__crumb.inspectPageStorage(tab.id);
    const cookiesAfter = await chrome.cookies.getAll({ domain: "site-a.test" });
    const cookiesB = await chrome.cookies.getAll({ domain: "site-b.test" });
    return { granted, inspected, cleaned, after, cookiesAfter: cookiesAfter.map((c) => c.name), cookiesB: cookiesB.map((c) => c.name) };
  }, { originA }, "main cleanSite");
  const cleanMs = Date.now() - t0;

  check("host permission present in extension context", cleanResult.granted === true);
  check("inspect saw seeded A storage", cleanResult.inspected?.counts?.localStorage === 2,
    JSON.stringify(cleanResult.inspected?.counts));
  const statuses = Object.fromEntries(Object.entries(cleanResult.cleaned?.results ?? {}).map(([k, v]) => [k, v.status]));
  check("cleanSite statuses all ok (real browser)", Object.values(statuses).every((s) => s === "ok"), JSON.stringify(statuses));
  check("re-inspection: A storage empty", cleanResult.after?.counts?.localStorage === 0 &&
    cleanResult.after?.counts?.sessionStorage === 0 && cleanResult.after?.counts?.indexedDB === 0 &&
    cleanResult.after?.counts?.cacheStorage === 0, JSON.stringify(cleanResult.after?.counts));
  check("cookie jar: A cookies gone (incl. HttpOnly sid)", !cleanResult.cookiesAfter?.includes("sid") &&
    !cleanResult.cookiesAfter?.includes("prefs") && !cleanResult.cookiesAfter?.includes("visible"),
    "remaining: " + JSON.stringify(cleanResult.cookiesAfter));
  check("cookie jar: B cookie preserved", cleanResult.cookiesB?.includes("other-cookie") === true, JSON.stringify(cleanResult.cookiesB));
  console.log(`       cleanSite duration: ${cleanResult.cleaned?.summary?.durationMs} ms (wall ${cleanMs} ms incl. setup)`);

  const verifyA = await pageA.evaluate(async () => ({
    ls: localStorage.length,
    idb: (await indexedDB.databases()).length,
    caches: (await caches.keys()).length,
  }));
  check("reopened A page: storage really empty", verifyA.ls === 0 && verifyA.idb === 0 && verifyA.caches === 0, JSON.stringify(verifyA));
  const verifyB = await pageB.evaluate(async () => ({
    ls: localStorage.length,
    token: localStorage.getItem("token"),
    idb: (await indexedDB.databases()).length,
  }));
  check("reopened B page: storage untouched", verifyB.ls === 2 && verifyB.token === "fixture-token-do-not-leak" && verifyB.idb >= 1,
    JSON.stringify(verifyB));

  // Selective clean.
  await pageA.evaluate(() => { localStorage.setItem("again", "1"); document.cookie = "again=1; path=/"; });
  const selective = await evalHarness(harness, async ({ originA }) => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find((t) => t.url && t.url.startsWith(originA));
    const site = window.__crumb.parseSiteUrl(tab.url);
    const r = await window.__crumb.cleanSite({ tab, site, scope: { mode: "origin" }, types: ["localStorage"], recordHistory: false });
    const cookies = await chrome.cookies.getAll({ domain: "site-a.test" });
    return { status: r.results.localStorage?.status, cookies: cookies.map((c) => c.name) };
  }, { originA }, "selective clean");
  const lsAfterSelective = await pageA.evaluate(() => localStorage.length);
  check("selective clean removes only Local Storage", selective.status === "ok" && lsAfterSelective === 0 &&
    selective.cookies.includes("again"), JSON.stringify(selective));

  // Blocked IndexedDB: page holds a connection open (like real apps).
  // Cleanup must report an error promptly — never hang the popup.
  await pageA.evaluate(() => window.__holdIdb("held-db"));
  const blocked = await evalHarness(harness, async ({ originA }) => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find((t) => t.url && t.url.startsWith(originA));
    const t = Date.now();
    const r = await window.__crumb.clearPageStorageType(tab.id, "indexedDB");
    return { status: r.status, ms: Date.now() - t };
  }, { originA }, "blocked indexedDB");
  check("blocked IndexedDB reports error promptly (no hang)", blocked.status === "error" && blocked.ms < 15000, JSON.stringify(blocked));
  await pageA.evaluate(() => window.__releaseIdb());
  const afterRelease = await evalHarness(harness, async ({ originA }) => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find((t) => t.url && t.url.startsWith(originA));
    const r = await window.__crumb.clearPageStorageType(tab.id, "indexedDB");
    return r.status;
  }, { originA }, "indexedDB after release");
  check("IndexedDB clears after held connection released", afterRelease === "ok", afterRelease);

  // ---- Phase 2: domain-mode cookies across subdomains (real hostnames) ----
  const hostA = `http://a.example.test:${portC}`;
  const hostB = `http://b.example.test:${portC}`;
  const hostOther = `http://other.test:${portC}`;
  await context.addCookies([
    { name: "aonly", value: "a", url: hostA + "/" },
    { name: "bonly", value: "b", url: hostB + "/" },
    { name: "unrelated", value: "u", url: hostOther + "/" },
  ]);
  const pageC = await context.newPage();
  await pageC.goto(hostA + "/");
  await pageC.waitForFunction(() => window.__seeded && window.__seeded.idb, null, { timeout: 10000 });
  // Real parent-domain cookie (Domain=.example.test) set from the page.
  await pageC.evaluate(() => { document.cookie = "shared=s; domain=example.test; path=/"; });

  const originPhase = await evalHarness(harness, async ({ hostA }) => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find((t) => t.url && t.url.startsWith(hostA));
    const site = window.__crumb.parseSiteUrl(tab.url);
    await window.__crumb.cleanSite({ tab, site, scope: { mode: "origin" }, types: ["cookies"], recordHistory: false });
    const all = await chrome.cookies.getAll({});
    return all.map((c) => c.name).sort();
  }, { hostA }, "domain phase: origin clean");
  check("origin mode: a.example.test host cookie + parent-domain shared cookie removed; sibling/unrelated kept",
    !originPhase.includes("shared") && !originPhase.includes("aonly") &&
    originPhase.includes("bonly") && originPhase.includes("unrelated"),
    JSON.stringify(originPhase));

  const domainPhase = await evalHarness(harness, async ({ hostA }) => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find((t) => t.url && t.url.startsWith(hostA));
    const site = window.__crumb.parseSiteUrl(tab.url);
    const r = await window.__crumb.cleanSite({ tab, site, scope: { mode: "domain", domain: "example.test" }, types: ["cookies"], recordHistory: false });
    const all = await chrome.cookies.getAll({});
    return { status: r.results.cookies?.status, names: all.map((c) => c.name).sort() };
  }, { hostA }, "domain phase: domain clean");
  check("domain mode: example.test + subdomains removed, other.test preserved",
    domainPhase.status === "ok" && !domainPhase.names.includes("shared") && !domainPhase.names.includes("bonly") &&
    domainPhase.names.includes("unrelated"), JSON.stringify(domainPhase));

  // ---- Phase 3: HTTPS origin with Secure cookie ----
  await context.addCookies([
    { name: "secure-sid", value: "shh", url: httpsOrigin + "/", secure: true, httpOnly: true },
  ]);
  const pageS = await context.newPage();
  await pageS.goto(httpsOrigin + "/");
  await pageS.waitForFunction(() => window.__seeded && window.__seeded.idb, null, { timeout: 10000 });
  const httpsResult = await evalHarness(harness, async ({ httpsOrigin }) => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find((t) => t.url && t.url.startsWith(httpsOrigin));
    if (!tab) return { error: "https tab not found" };
    const site = window.__crumb.parseSiteUrl(tab.url);
    const r = await window.__crumb.cleanSite({
      tab, site, scope: { mode: "origin" },
      types: ["cookies", "localStorage"], recordHistory: false,
    });
    return { statuses: Object.fromEntries(Object.entries(r.results).map(([k, v]) => [k, v.status])) };
  }, { httpsOrigin }, "https clean");
  const httpsLs = await pageS.evaluate(() => localStorage.length);
  const jarAfterHttps = await context.cookies(httpsOrigin);
  check("HTTPS origin clean: Secure/HttpOnly cookie + LS removed",
    httpsResult.statuses?.cookies === "ok" && httpsResult.statuses?.localStorage === "ok" &&
    httpsLs === 0 && !jarAfterHttps.some((c) => c.name === "secure-sid"),
    JSON.stringify(httpsResult) + " jar=" + JSON.stringify(jarAfterHttps.map((c) => c.name)));

  // ---- Real popup page ----
  const popup = await context.newPage();
  const popupErrors = [];
  popup.on("pageerror", (e) => popupErrors.push(String(e)));
  popup.on("console", (m) => { if (m.type() === "error") popupErrors.push(m.text()); });
  const p0 = Date.now();
  await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`, { waitUntil: "domcontentloaded" });
  await popup.waitForFunction(() => document.querySelector(".brand-name")?.textContent === "CrumbOff", null, { timeout: 8000 });
  const popupMs = Date.now() - p0;
  const popupState = await popup.evaluate(() => ({
    title: document.querySelector("#stateTitle")?.textContent || "",
  }));
  check("popup loads in real Chromium without JS errors", popupErrors.length === 0, popupErrors.join("; "));
  check("popup shows honest state for extension page", popupState.title.length > 0, popupState.title);
  console.log(`       popup DOMContentLoaded+ready: ${popupMs} ms`);

  const shotsDir = join(here, "screenshots");
  mkdirSync(shotsDir, { recursive: true });
  await popup.screenshot({ path: join(shotsDir, "popup.png") });
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options/options.html`);
  await options.waitForTimeout(400);
  await options.screenshot({ path: join(shotsDir, "options.png"), fullPage: true });
  console.log("       screenshots: tests/e2e/screenshots/popup.png, options.png");
} finally {
  await context.close().catch(() => {});
  srvA.close(); srvB.close(); srvC.close(); httpsServer.close();
}

console.log(failures ? `\nE2E FAILED (${failures})` : "\nE2E ALL PASS");
process.exit(failures ? 1 : 0);

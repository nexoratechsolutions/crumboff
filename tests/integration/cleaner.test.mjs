import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeBrowser, makePageEnv, installFakeBrowser } from "../fake-browser.mjs";
import { parseSiteUrl } from "../../src/shared/domain.js";

const TAB_URL = "https://shop.example.com/cart";
const OTHER_URL = "https://other.test/";

function seedCookies() {
  return [
    { name: "sid", value: "s3cr3t", domain: "shop.example.com", path: "/", secure: true, httpOnly: true, sameSite: "Lax" },
    { name: "prefs", value: "dark", domain: ".example.com", path: "/", secure: false },
    { name: "blogid", value: "b1", domain: "blog.example.com", path: "/", secure: false },
    { name: "track", value: "t", domain: "other.test", path: "/", secure: false },
    { name: "evil", value: "e", domain: "evilexample.com", path: "/", secure: false },
    { name: "chips", value: "c", domain: "shop.example.com", path: "/", secure: true, partitionKey: { topLevelSite: "https://ads.tracker.test" } },
  ];
}

async function setup({ granted = true } = {}) {
  const shopEnv = makePageEnv("https://shop.example.com", {
    localStorage: { cart: "[1,2]", token: "abc" },
    sessionStorage: { wizard: "step2" },
  });
  const otherEnv = makePageEnv("https://other.test", { localStorage: { keep: "me" } });
  const pages = new Map([
    ["https://shop.example.com", shopEnv],
    ["https://other.test", otherEnv],
  ]);
  const tabs = [
    { id: 1, url: TAB_URL, _active: true, favIconUrl: "" },
    { id: 2, url: OTHER_URL, _active: false, favIconUrl: "" },
  ];
  const fake = createFakeBrowser({ cookies: seedCookies(), pages, tabs, granted });
  await installFakeBrowser(fake);
  return { fake, shopEnv, otherEnv, tab: tabs[0], site: parseSiteUrl(TAB_URL) };
}

const names = (fake) => fake._cookies.map((c) => c.name).sort();

test("origin cookie cleanup removes host-only + parent-domain cookies (incl. partitioned), preserves rest", async () => {
  const { fake, tab, site } = await setup();
  const { cleanSite } = await import("../../src/core/cleaner.js");
  const { results, summary } = await cleanSite({ tab, site, scope: { mode: "origin" }, types: ["cookies"], recordHistory: false });
  assert.equal(results.cookies.status, "ok");
  // sid (host-only), prefs (Domain=.example.com parent cookie sent to the
  // tab), chips (partitioned host-only). blog.example.com is not sent.
  assert.equal(results.cookies.deleted, 3);
  assert.equal(summary.cookiesDeleted, 3);
  assert.deepEqual(names(fake), ["blogid", "evil", "track"]);
});

test("domain cookie cleanup removes domain + subdomains, preserves unrelated & look-alike", async () => {
  const { fake, tab, site } = await setup();
  const { cleanSite } = await import("../../src/core/cleaner.js");
  const { results } = await cleanSite({ tab, site, scope: { mode: "domain", domain: "example.com" }, types: ["cookies"], recordHistory: false });
  assert.equal(results.cookies.status, "ok");
  assert.equal(results.cookies.deleted, 4); // sid, prefs, blogid, chips
  assert.deepEqual(names(fake), ["evil", "track"]);
});

test("without host permission, cookie cleanup reports unsupported (not a fake ok/0) — jar untouched", async () => {
  const { fake, tab, site } = await setup({ granted: false });
  const { cleanSite } = await import("../../src/core/cleaner.js");
  const { results } = await cleanSite({ tab, site, scope: { mode: "origin" }, types: ["cookies"], recordHistory: false });
  assert.equal(results.cookies.status, "unsupported");
  assert.match(results.cookies.message, /permission/i);
  assert.equal(results.cookies.deleted, 0);
  assert.equal(fake._cookies.length, 6); // untouched
});

test("full page-storage clean empties active origin only, verified by re-inspection", async () => {
  const { shopEnv, otherEnv, tab, site } = await setup();
  const { cleanSite } = await import("../../src/core/cleaner.js");
  const { inspectPageStorage } = await import("../../src/core/page-storage.js");
  const { results } = await cleanSite({
    tab, site, scope: { mode: "origin" },
    types: ["localStorage", "sessionStorage", "indexedDB", "cacheStorage", "serviceWorkers"],
    recordHistory: false,
  });
  for (const t of ["localStorage", "sessionStorage", "indexedDB", "cacheStorage", "serviceWorkers"]) {
    assert.equal(results[t].status, "ok", `${t}: ${JSON.stringify(results[t])}`);
  }
  // "Reopen the website" — fresh inspection must show empty.
  const after = await inspectPageStorage(tab.id);
  assert.equal(after.ok, true);
  assert.equal(after.counts.localStorage, 0);
  assert.equal(after.counts.sessionStorage, 0);
  assert.equal(after.counts.indexedDB, 0);
  assert.equal(after.counts.cacheStorage, 0);
  assert.equal(after.counts.serviceWorkers, 0);
  // Unrelated origin untouched.
  assert.equal(otherEnv.localStorage.getItem("keep"), "me");
  assert.equal(shopEnv.localStorage.length, 0);
});

test("selective combination leaves unselected types intact", async () => {
  const { shopEnv, tab, site } = await setup();
  const { cleanSite } = await import("../../src/core/cleaner.js");
  await cleanSite({ tab, site, scope: { mode: "origin" }, types: ["localStorage"], recordHistory: false });
  assert.equal(shopEnv.localStorage.length, 0);
  assert.equal(shopEnv.sessionStorage.length, 1);
  assert.equal(shopEnv.indexedDB._dbs.size, 2);
});

test("inaccessible tab reports unsupported, never fake success", async () => {
  const { fake, site } = await setup();
  const { cleanSite } = await import("../../src/core/cleaner.js");
  const chromeTab = { id: 99, url: "chrome://settings" };
  fake.tabs.query = () => {};
  // register tab 99 in fake by direct map access is not exposed; instead
  // call clearPageStorageType against unknown tab id → error status.
  const { results } = await cleanSite({ tab: chromeTab, site, scope: { mode: "origin" }, types: ["localStorage"], recordHistory: false });
  // Unknown/internal tabs must never report success.
  assert.notEqual(results.localStorage.status, "ok");
  assert.ok(["unsupported", "error"].includes(results.localStorage.status), results.localStorage.status);
  assert.ok(results.localStorage.message.length > 0);
});

test("protected cookies are skipped by bulk clean and counted", async () => {
  const { fake, tab, site } = await setup();
  const { cleanSite } = await import("../../src/core/cleaner.js");
  const { results } = await cleanSite({
    tab, site, scope: { mode: "origin" }, types: ["cookies"],
    protectedCookies: [{ name: "sid", domain: "shop.example.com" }],
    recordHistory: false,
  });
  assert.equal(results.cookies.status, "ok");
  assert.equal(results.cookies.deleted, 2); // prefs + chips
  assert.equal(results.cookies.skippedProtected, 1); // sid kept
  assert.ok(names(fake).includes("sid"));
  assert.ok(!names(fake).includes("chips"));
});

test("all cookies protected: nothing deleted, honest note", async () => {
  const { fake, tab, site } = await setup();
  const { cleanSite } = await import("../../src/core/cleaner.js");
  const { results } = await cleanSite({
    tab, site, scope: { mode: "origin" }, types: ["cookies"],
    protectedCookies: [
      { name: "sid", domain: "shop.example.com" },
      { name: "prefs", domain: ".example.com" },
      { name: "chips", domain: "shop.example.com" },
    ],
    recordHistory: false,
  });
  assert.equal(results.cookies.deleted, 0);
  assert.equal(results.cookies.skippedProtected, 3);
  assert.equal(fake._cookies.length, 6);
});

test("cleanup history is recorded (bounded, metadata only)", async () => {
  const { tab, site } = await setup();
  const { cleanSite } = await import("../../src/core/cleaner.js");
  const settings = await import("../../src/shared/settings.js");
  await settings.clearHistory();
  await cleanSite({ tab, site, scope: { mode: "origin" }, types: ["localStorage"] });
  const history = await settings.loadHistory();
  assert.equal(history.length, 1);
  assert.equal(history[0].host, "shop.example.com");
  assert.equal(history[0].statuses.localStorage, "ok");
  assert.ok(!JSON.stringify(history).includes("s3cr3t"), "no cookie values in history");
  await settings.clearHistory();
  assert.equal((await settings.loadHistory()).length, 0);
});

test("cookie values are stripped by default in listCookies", async () => {
  const { tab, site } = await setup();
  void tab;
  const { listCookies } = await import("../../src/core/cookies.js");
  const { cookies } = await listCookies(site, { mode: "origin" });
  assert.ok(cookies.length > 0);
  assert.ok(cookies.every((c) => c.value === null));
  const withValues = await listCookies(site, { mode: "origin" }, { includeValues: true });
  assert.ok(withValues.cookies.some((c) => c.value === "s3cr3t"));
});

test("inspect is origin-isolated: other tab shows its own counts", async () => {
  const { tab } = await setup();
  const { inspectPageStorage } = await import("../../src/core/page-storage.js");
  const other = await inspectPageStorage(2);
  assert.equal(other.ok, true);
  assert.equal(other.counts.localStorage, 1);
  const mine = await inspectPageStorage(tab.id, { includeKeys: true });
  assert.equal(mine.localEntries.length, 2);
});

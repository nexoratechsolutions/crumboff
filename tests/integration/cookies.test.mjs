import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeBrowser, makePageEnv, installFakeBrowser } from "../fake-browser.mjs";
import { parseSiteUrl } from "../../src/shared/domain.js";

const SITE = parseSiteUrl("https://shop.example.com/cart");
const ORIGIN = { mode: "origin" };
const DOMAIN = { mode: "domain", domain: "example.com" };

function jar() {
  return [
    { name: "hostonly", value: "h", domain: "shop.example.com", path: "/", storeId: "0" },
    { name: "shared", value: "s", domain: ".example.com", path: "/", storeId: "0" },
    { name: "shared", value: "dup-same-identity", domain: ".example.com", path: "/", storeId: "0" },
    { name: "sibling", value: "b", domain: "blog.example.com", path: "/", storeId: "0" },
    { name: "unrelated", value: "u", domain: "other.test", path: "/", storeId: "0" },
    { name: "evil", value: "e", domain: "evilexample.com", path: "/", storeId: "0" },
  ];
}

async function setup({ cookies = jar(), granted = true, engine = "chrome", activeTab = false,
  requireFirstPartyDomain = false, tabs = [{ id: 1, url: "https://shop.example.com/cart", _active: true }],
  pages = new Map([["https://shop.example.com", makePageEnv("https://shop.example.com")]]) } = {}) {
  const fake = createFakeBrowser({ cookies, pages, tabs, granted, engine, activeTab, requireFirstPartyDomain });
  const gets = [];
  const reqs = [];
  const origGetAll = fake.cookies.getAll.bind(fake.cookies);
  fake.cookies.getAll = (q, cb) => { gets.push(q); return origGetAll(q, cb); };
  const origRequest = fake.permissions.request.bind(fake.permissions);
  fake.permissions.request = (q, cb) => { reqs.push(q); return origRequest(q, cb); };
  await installFakeBrowser(fake);
  return { fake, gets, reqs };
}

test("listCookies exact name filter queries one name for Copy", async () => {
  const { gets } = await setup();
  const { listCookies } = await import("../../src/core/cookies.js");
  const r = await listCookies(SITE, ORIGIN, { storeId: "0", name: "hostonly" });
  assert.equal(gets.length, 1);
  assert.equal(gets[0].name, "hostonly");
  assert.deepEqual(r.cookies.map((c) => c.name), ["hostonly"]);
});

test("origin listing: ONE url query, includes host-only + parent-domain, excludes siblings, dedupes identity", async () => {
  const { fake, gets } = await setup();
  const { listCookies } = await import("../../src/core/cookies.js");
  const r = await listCookies(SITE, ORIGIN, { storeId: "0" });
  assert.equal(r.permissionNeeded, false);
  assert.equal(r.error, null);
  assert.deepEqual(r.cookies.map((c) => c.name), ["hostonly", "shared"]);
  assert.ok(r.cookies.every((c) => c.value === null));
  assert.equal(gets.length, 1, "exactly one cookies query");
  assert.equal(gets[0].url, "https://shop.example.com/cart");
  assert.equal(gets[0].domain, undefined);
  assert.equal(gets[0].storeId, "0");
  assert.deepEqual(gets[0].partitionKey, {});
});

test("domain listing unchanged/correct: domain + subdomains, never look-alikes", async () => {
  const { fake, gets } = await setup();
  const { listCookies } = await import("../../src/core/cookies.js");
  const r = await listCookies(SITE, DOMAIN, { storeId: "0" });
  assert.equal(gets.length, 1);
  assert.equal(gets[0].domain, "example.com");
  assert.deepEqual(gets[0].partitionKey, {});
  assert.deepEqual(r.cookies.map((c) => c.name), ["hostonly", "shared", "sibling"]);
});

test("no host grant: honest permissionNeeded state with ZERO getAll calls (Firefox silent-empty quirk modelled)", async () => {
  const { fake, gets } = await setup({ granted: false, engine: "firefox" });
  const { listCookies } = await import("../../src/core/cookies.js");
  // Engine behaviour we are defending against: no grant -> silent [] [url query], contains false.
  const raw = await fake.cookies.getAll({ url: "https://shop.example.com/cart", partitionKey: {} });
  assert.deepEqual(raw, []);
  assert.equal(await fake.permissions.contains({ origins: ["*://*.example.com/*"] }), false);
  const getsBefore = gets.length;
  const r = await listCookies(SITE, ORIGIN);
  assert.equal(r.permissionNeeded, true);
  assert.equal(r.error, null);
  assert.equal(r.supported, true);
  assert.deepEqual(r.cookies, []);
  assert.equal(gets.length - getsBefore, 0, "no cookies query when permission is missing");
});

test("gesture-safe request: request first works; awaiting contains first loses gesture in Firefox", async () => {
  const permissions = await import("../../src/core/permissions.js");
  const { listCookies } = await import("../../src/core/cookies.js");

  // Fixed flow: request is the first async call from the click handler.
  const ok = await setup({ granted: false, engine: "firefox" });
  ok.fake.startGesture();
  const granted = await permissions.requestScopePermission(SITE, ORIGIN);
  assert.equal(granted, true);
  assert.equal(ok.reqs.length, 1);
  assert.deepEqual(ok.reqs[0], { origins: ["*://*.example.com/*"] });
  assert.equal(await ok.fake.permissions.contains({ origins: ["*://*.example.com/*"] }), true);
  const listed = await listCookies(SITE, ORIGIN, { storeId: "0" });
  assert.equal(listed.permissionNeeded, false);
  assert.deepEqual(listed.cookies.map((c) => c.name), ["hostonly", "shared"]);
  assert.equal(ok.gets.length, 1, "grant-then-list does one getAll");

  // Buggy flow: contains awaited before request loses the user-input handler.
  const bad = await setup({ granted: false, engine: "firefox" });
  bad.fake.startGesture();
  async function containsThenRequest() {
    if (await bad.fake.permissions.contains({ origins: ["*://*.example.com/*"] })) return true;
    return permissions.requestScopePermission(SITE, ORIGIN);
  }
  await assert.rejects(containsThenRequest(), /user input handler/);
  assert.equal(bad.reqs.length, 1);
  assert.equal(bad.fake._grants.size, 0, "permission not granted after lost gesture");
});

test("activeTab: Firefox scripting yes/cookies no; Chrome cookies yes; wildcard parent grant still needed for listCookies", async () => {
  const { fake: ff } = await setup({ granted: false, engine: "firefox", activeTab: true,
    cookies: [{ name: "hostonly", value: "h", domain: "shop.example.com", path: "/", storeId: "0" }] });
  const { listCookies } = await import("../../src/core/cookies.js");
  const { inspectPageStorage } = await import("../../src/core/page-storage.js");
  assert.equal(await ff.permissions.contains({ origins: ["*://*.example.com/*"] }), false);
  assert.deepEqual(await ff.cookies.getAll({ url: "https://shop.example.com/cart", partitionKey: {} }), []);
  const ffList = await listCookies(SITE, ORIGIN);
  assert.equal(ffList.permissionNeeded, true);
  const inspected = await inspectPageStorage(1);
  assert.equal(inspected.ok, true, "Firefox activeTab still allows scripting/Local Storage");

  const { fake: chrome } = await setup({ granted: false, engine: "chrome", activeTab: true,
    cookies: [{ name: "hostonly", value: "h", domain: "shop.example.com", path: "/", storeId: "0" }] });
  // Chrome activeTab lets the cookies API read host-only cookies for the active tab...
  assert.deepEqual((await chrome.cookies.getAll({ url: "https://shop.example.com/cart", partitionKey: {} })).map((c) => c.name), ["hostonly"]);
  // ...but it does not cover the parent-domain wildcard needed to guarantee
  // parent-domain cookies are not silently filtered, so the honest state
  // is still permissionNeeded (banner asks for the per-site wildcard grant).
  assert.equal(await chrome.permissions.contains({ origins: ["*://*.example.com/*"] }), false);
  const cList = await listCookies(SITE, ORIGIN);
  assert.equal(cList.permissionNeeded, true);
});

test("partitioned cookies: listed with partitionKey:{} preserved, verification catches a silent survivor", async () => {
  const partitioned = {
    name: "chips", value: "c", domain: "shop.example.com", path: "/", secure: true,
    storeId: "0", partitionKey: { topLevelSite: "https://ads.tracker.test", hasCrossSiteAncestor: false },
  };
  const { fake, gets } = await setup({
    cookies: [
      { name: "hostonly", value: "h", domain: "shop.example.com", path: "/", storeId: "0" },
      partitioned,
    ],
    tabs: [{ id: 1, url: "https://shop.example.com/cart", _active: true }],
  });
  const { listCookies, deleteCookie } = await import("../../src/core/cookies.js");
  // Without partitionKey in the query, engine omits partitioned cookies.
  const rawNoPk = await fake.cookies.getAll({ url: "https://shop.example.com/cart" });
  assert.deepEqual(rawNoPk.map((c) => c.name), ["hostonly"]);
  const getsBefore = gets.length;
  const listed = await listCookies(SITE, ORIGIN, { storeId: "0" });
  assert.deepEqual(listed.cookies.map((c) => c.name), ["chips", "hostonly"]);
  assert.deepEqual(listed.cookies.find((c) => c.name === "chips").partitionKey, partitioned.partitionKey);
  assert.equal(gets.length - getsBefore, 1);
  assert.deepEqual(gets[getsBefore].partitionKey, {});

  // Browser claims removal but keeps the partitioned cookie; verification
  // must re-read WITH partitionKey:{} and report failure (not false success).
  fake.cookies.remove = (details, cb) => {
    if (cb) { cb({ name: details.name }); return undefined; }
    return Promise.resolve({ name: details.name });
  };
  const chipsMeta = listed.cookies.find((c) => c.name === "chips");
  const r = await deleteCookie(chipsMeta);
  assert.equal(r.ok, false);
  assert.match(r.message, /did not remove/i);
  const verifyQuery = gets[gets.length - 1];
  assert.deepEqual(verifyQuery.partitionKey, {});
  assert.equal(verifyQuery.storeId, "0");
  assert.ok(fake._cookies.some((c) => c.name === "chips"));
});

test("batch delete (>25): one shared partition-aware verify per (domain,store); silent partitioned survivor reported", async () => {
  const cookies = [];
  for (let i = 0; i < 30; i++) {
    cookies.push({
      name: `c${i}`, value: "v", domain: "shop.example.com", path: "/", secure: true, storeId: "0",
      ...(i === 7 ? { partitionKey: { topLevelSite: "https://ads.tracker.test", hasCrossSiteAncestor: false } } : {}),
    });
  }
  const { fake, gets } = await setup({ cookies });
  const { listCookies, deleteCookies } = await import("../../src/core/cookies.js");
  const listed = await listCookies(SITE, ORIGIN, { storeId: "0" });
  assert.equal(listed.cookies.length, 30);
  const getsBefore = gets.length;
  const origRemove = fake.cookies.remove.bind(fake.cookies);
  fake.cookies.remove = (details, cb) => {
    if (details.name === "c7") {
      if (cb) { cb({ name: "c7" }); return undefined; }
      return Promise.resolve({ name: "c7" });
    }
    return origRemove(details, cb);
  };
  const r = await deleteCookies(listed.cookies);
  assert.equal(r.deleted, 29);
  assert.equal(r.failed.length, 1);
  assert.equal(r.failed[0].name, "c7");
  const verifyCalls = gets.slice(getsBefore);
  assert.equal(verifyCalls.length, 1, "one shared verification read for the (domain,store) group");
  assert.equal(verifyCalls[0].domain, "shop.example.com");
  assert.equal(verifyCalls[0].storeId, "0");
  assert.deepEqual(verifyCalls[0].partitionKey, {});
  assert.ok(fake._cookies.some((c) => c.name === "c7"));
});

test("FPI enabled: listCookies retries exactly once with firstPartyDomain:null", async () => {
  const { gets } = await setup({ requireFirstPartyDomain: true });
  const { listCookies } = await import("../../src/core/cookies.js");
  const r = await listCookies(SITE, ORIGIN, { storeId: "0" });
  assert.equal(r.permissionNeeded, false);
  assert.equal(r.error, null);
  assert.deepEqual(r.cookies.map((c) => c.name), ["hostonly", "shared"]);
  assert.equal(gets.length, 2, "one FPI-rejected query + one bounded retry");
  assert.ok(!Object.prototype.hasOwnProperty.call(gets[0], "firstPartyDomain"));
  assert.deepEqual(gets[0].partitionKey, {});
  assert.equal(gets[1].firstPartyDomain, null);
  assert.ok(Object.prototype.hasOwnProperty.call(gets[1], "firstPartyDomain"));
  assert.deepEqual(gets[1].partitionKey, {});
  assert.equal(gets[1].url, "https://shop.example.com/cart");
});

test("FPI enabled: verification retries once and partitioned survivor still reports failure", async () => {
  const partitioned = {
    name: "chips", value: "c", domain: "shop.example.com", path: "/", secure: true,
    storeId: "0", partitionKey: { topLevelSite: "https://ads.tracker.test", hasCrossSiteAncestor: false },
  };
  const { fake, gets } = await setup({
    requireFirstPartyDomain: true,
    cookies: [
      { name: "hostonly", value: "h", domain: "shop.example.com", path: "/", storeId: "0" },
      partitioned,
    ],
  });
  const { listCookies, deleteCookie } = await import("../../src/core/cookies.js");
  const listed = await listCookies(SITE, ORIGIN, { storeId: "0" });
  assert.deepEqual(listed.cookies.map((c) => c.name), ["chips", "hostonly"]);
  fake.cookies.remove = (details, cb) => {
    if (cb) { cb({ name: details.name }); return undefined; }
    return Promise.resolve({ name: details.name });
  };
  const before = gets.length;
  const r = await deleteCookie(listed.cookies.find((c) => c.name === "chips"));
  assert.equal(r.ok, false);
  assert.match(r.message, /did not remove/i);
  assert.equal(gets.length - before, 2, "verify: one FPI-rejected read + one retry");
  assert.ok(!Object.prototype.hasOwnProperty.call(gets[before], "firstPartyDomain"));
  assert.equal(gets[before + 1].firstPartyDomain, null);
  assert.deepEqual(gets[before + 1].partitionKey, {});
  assert.ok(fake._cookies.some((c) => c.name === "chips"));
});

test("FPI enabled: batch verification retries with firstPartyDomain:null and reports survivor", async () => {
  const cookies = [];
  for (let i = 0; i < 26; i++) {
    cookies.push({
      name: `c${i}`, value: "v", domain: "shop.example.com", path: "/", secure: true, storeId: "0",
      ...(i === 5 ? { partitionKey: { topLevelSite: "https://ads.tracker.test", hasCrossSiteAncestor: false } } : {}),
    });
  }
  const { fake, gets } = await setup({ cookies, requireFirstPartyDomain: true });
  const { listCookies, deleteCookies } = await import("../../src/core/cookies.js");
  const listed = await listCookies(SITE, ORIGIN, { storeId: "0" });
  const before = gets.length;
  const origRemove = fake.cookies.remove.bind(fake.cookies);
  fake.cookies.remove = (details, cb) => {
    if (details.name === "c5") {
      if (cb) { cb({ name: "c5" }); return undefined; }
      return Promise.resolve({ name: "c5" });
    }
    return origRemove(details, cb);
  };
  const r = await deleteCookies(listed.cookies);
  assert.equal(r.deleted, 25);
  assert.equal(r.failed.length, 1);
  assert.equal(r.failed[0].name, "c5");
  const verifyCalls = gets.slice(before);
  assert.equal(verifyCalls.length, 2, "batch verify: one FPI-rejected read + one retry");
  assert.ok(!Object.prototype.hasOwnProperty.call(verifyCalls[0], "firstPartyDomain"));
  assert.equal(verifyCalls[1].firstPartyDomain, null);
  assert.deepEqual(verifyCalls[1].partitionKey, {});
  assert.equal(verifyCalls[1].storeId, "0");
});

test("non-FPI errors do NOT retry (single getAll, honest error state)", async () => {
  const { fake, gets } = await setup();
  const { listCookies } = await import("../../src/core/cookies.js");
  fake.cookies.getAll = (q, cb) => {
    gets.push(q);
    const err = new Error("some other cookies failure");
    if (cb) { fake.runtime.lastError = { message: err.message }; cb(undefined); fake.runtime.lastError = null; return undefined; }
    return Promise.reject(err);
  };
  const before = gets.length;
  const r = await listCookies(SITE, ORIGIN, { storeId: "0" });
  assert.equal(gets.length - before, 1, "no retry for non-FPI errors");
  assert.equal(r.permissionNeeded, false);
  assert.equal(r.supported, false);
  assert.match(r.error, /some other cookies failure/);
  assert.deepEqual(r.cookies, []);
});

test("perf: 10k-cookie origin listing is ONE indexed getAll and O(n) filtering", async () => {
  const big = [];
  for (let i = 0; i < 10000; i++) {
    big.push({
      name: `c${i}`, value: "v", domain: i % 5 === 0 ? ".example.com" : "shop.example.com",
      path: "/", secure: false, storeId: "0",
    });
  }
  big.push({ name: "other", value: "v", domain: "other.test", path: "/", storeId: "0" });
  const { gets } = await setup({ cookies: big });
  const { listCookies } = await import("../../src/core/cookies.js");
  const t0 = performance.now();
  const r = await listCookies(SITE, ORIGIN, { storeId: "0" });
  const dt = performance.now() - t0;
  assert.equal(gets.length, 1, "one browser query for 10k cookies");
  assert.equal(gets[0].domain, undefined);
  assert.equal(gets[0].url, "https://shop.example.com/cart");
  assert.equal(r.cookies.length, 10000);
  assert.ok(r.cookies.every((c) => c.value === null));
  assert.ok(dt < 1000, `10k listCookies took ${dt.toFixed(1)} ms`);
  console.log(`       perf: 10k cookies listCookies = 1 getAll, ${dt.toFixed(2)} ms (simulated fake)`);
});

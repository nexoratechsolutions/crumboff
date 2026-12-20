import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeBrowser, makePageEnv, installFakeBrowser } from "../fake-browser.mjs";

function seedJar(n) {
  const cookies = [];
  for (let i = 0; i < n; i++) {
    cookies.push({
      name: `c${i}`, value: "v", domain: "shop.example.com", path: "/",
      secure: true, httpOnly: false, sameSite: "Lax", storeId: "0",
    });
  }
  cookies.push({ name: "other", value: "v", domain: "other.test", path: "/", storeId: "0" });
  return cookies;
}

function meta(c) {
  return {
    name: c.name, value: null, domain: c.domain,
    hostOnlyDomain: c.domain.replace(/^\./, ""), path: c.path || "/",
    secure: !!c.secure, httpOnly: !!c.httpOnly, session: !c.expirationDate,
    expirationDate: null, sameSite: c.sameSite || "unspecified",
    storeId: c.storeId ?? "0", partitionKey: c.partitionKey ?? null,
  };
}

async function setupWithJar(jar) {
  const pages = new Map([["https://shop.example.com", makePageEnv("https://shop.example.com")]]);
  const tabs = [{ id: 1, url: "https://shop.example.com/", _active: true, favIconUrl: "" }];
  const fake = createFakeBrowser({ cookies: jar, pages, tabs, granted: true });
  let getAllCalls = 0;
  const origGetAll = fake.cookies.getAll.bind(fake.cookies);
  fake.cookies.getAll = (q, cb) => { getAllCalls++; return origGetAll(q, cb); };
  await installFakeBrowser(fake);
  return { fake, getGetAllCalls: () => getAllCalls };
}

test("batch delete verifies with O(1) reads for large lists", async () => {
  const jar = seedJar(60);
  const { fake, getGetAllCalls } = await setupWithJar(jar);
  const { deleteCookies } = await import("../../src/core/cookies.js");
  const targets = jar.filter((c) => c.domain === "shop.example.com").map(meta);
  const before = getGetAllCalls();
  const r = await deleteCookies(targets);
  const reads = getGetAllCalls() - before;
  assert.equal(r.deleted, 60);
  assert.equal(r.failed.length, 0);
  // One verification sweep over one distinct domain, not one read per cookie.
  assert.ok(reads <= 2, `verification reads: ${reads}`);
  assert.deepEqual(fake._cookies.map((c) => c.name), ["other"]);
});

test("batch delete reports survivors honestly", async () => {
  const jar = seedJar(30);
  const { fake } = await setupWithJar(jar);
  const origRemove = fake.cookies.remove.bind(fake.cookies);
  fake.cookies.remove = (details, cb) => {
    if (details.name === "c7") { // simulate browser silently keeping it
      if (cb) { cb(null); return undefined; }
      return Promise.resolve(null);
    }
    return origRemove(details, cb);
  };
  const { deleteCookies } = await import("../../src/core/cookies.js");
  const targets = jar.filter((c) => c.domain === "shop.example.com").map(meta);
  const r = await deleteCookies(targets);
  assert.equal(r.deleted, 29);
  assert.equal(r.failed.length, 1);
  assert.equal(r.failed[0].name, "c7");
  assert.ok(fake._cookies.some((c) => c.name === "c7"));
});

test("inspectPageStorage uses exactly one scripting round-trip on success", async () => {
  const { fake } = await setupWithJar([]);
  let scriptCalls = 0;
  const origExec = fake.scripting.executeScript.bind(fake.scripting);
  fake.scripting.executeScript = (details, cb) => { scriptCalls++; return origExec(details, cb); };
  const { inspectPageStorage } = await import("../../src/core/page-storage.js");
  const r = await inspectPageStorage(1);
  assert.equal(r.ok, true);
  assert.equal(scriptCalls, 1);
  assert.equal(r.counts.localStorage, 0);
});

test("batch delete does not conflate same-name cookies across stores", async () => {
  const jar = seedJar(28);
  jar.push({ name: "dup", value: "v", domain: "shop.example.com", path: "/", secure: true, storeId: "0" });
  jar.push({ name: "dup", value: "v", domain: "shop.example.com", path: "/", secure: true, storeId: "1" });
  const { fake } = await setupWithJar(jar);
  const origRemove = fake.cookies.remove.bind(fake.cookies);
  fake.cookies.remove = (d, cb) => {
    if (d.name === "dup") { // browser claims removal but keeps both copies
      const claimed = { name: "dup" };
      if (cb) { cb(claimed); return undefined; }
      return Promise.resolve(claimed);
    }
    return origRemove(d, cb);
  };
  const { deleteCookies } = await import("../../src/core/cookies.js");
  const targets = jar.filter((c) => c.domain === "shop.example.com").map(meta);
  const r = await deleteCookies(targets);
  assert.equal(r.deleted, 28);
  assert.equal(r.failed.length, 2);
  assert.equal(fake._cookies.filter((c) => c.name === "dup").length, 2);
});

test("deleteCookie treats a null remove as failure even if verification fails", async () => {
  const jar = [{ name: "x", value: "v", domain: "shop.example.com", path: "/", secure: true, storeId: "0" }];
  const { fake } = await setupWithJar(jar);
  fake.cookies.remove = (d, cb) => { if (cb) { cb(null); return undefined; } return Promise.resolve(null); };
  fake.cookies.getAll = (q, cb) => {
    const err = new Error("read failed");
    if (cb) { fake.runtime.lastError = { message: "read failed" }; cb(undefined); fake.runtime.lastError = null; return undefined; }
    return Promise.reject(err);
  };
  const { deleteCookie } = await import("../../src/core/cookies.js");
  const r = await deleteCookie(meta(jar[0]));
  assert.equal(r.ok, false);
  assert.match(r.message, /did not remove/i);
});

test("batch delete overlaps remove round-trips (bounded concurrency)", async () => {
  const jar = seedJar(40);
  const { fake } = await setupWithJar(jar);
  let inFlight = 0, maxInFlight = 0;
  const origRemove = fake.cookies.remove.bind(fake.cookies);
  fake.cookies.remove = async (d, cb) => {
    inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((r) => setTimeout(r, 5));
    try { return await origRemove(d, cb); } finally { inFlight--; }
  };
  const { deleteCookies } = await import("../../src/core/cookies.js");
  const targets = jar.filter((c) => c.domain === "shop.example.com").map(meta);
  const r = await deleteCookies(targets);
  assert.equal(r.deleted, 40);
  assert.equal(r.failed.length, 0);
  assert.ok(maxInFlight >= 4, `expected overlapping removes, max in flight was ${maxInFlight}`);
  assert.deepEqual(fake._cookies.map((c) => c.name), ["other"]);
});

test("deleteCookie never throws on malformed cookie fields", async () => {
  await setupWithJar([]);
  const { deleteCookie } = await import("../../src/core/cookies.js");
  const r = await deleteCookie({ name: 42, domain: 123, path: 9, secure: "yes" });
  assert.equal(r.ok, false);
});

test("settings are cached within a context (one storage read)", async () => {
  const { fake } = await setupWithJar([]);
  let reads = 0;
  const origGet = fake.storage.local.get.bind(fake.storage.local);
  fake.storage.local.get = (keys, cb) => { reads++; return origGet(keys, cb); };
  const settings = await import("../../src/shared/settings.js");
  const a = await settings.loadSettings();
  const b = await settings.loadSettings();
  assert.equal(reads, 1);
  assert.equal(a.defaultScope, b.defaultScope);
  await settings.saveSettings({ accent: "ember" });
  const c = await settings.loadSettings();
  assert.equal(c.accent, "ember");
  assert.equal(reads, 1);
});

test("concurrent settings saves do not lose either patch", async () => {
  await setupWithJar([]);
  const settings = await import("../../src/shared/settings.js");
  await Promise.all([
    settings.saveSettings({ confirmBeforeClean: false }),
    settings.saveSettings({ showCookieValues: true }),
  ]);
  const s = await settings.loadSettings();
  assert.equal(s.confirmBeforeClean, false);
  assert.equal(s.showCookieValues, true);
});

test("returned settings cannot mutate the cache through shared arrays", async () => {
  await setupWithJar([]);
  const settings = await import("../../src/shared/settings.js");
  const a = await settings.loadSettings();
  a.protectedCookies.push({ name: "injected", domain: "evil.test" });
  a.autoCleanHosts.push({ host: "evil.test" });
  const b = await settings.loadSettings();
  assert.ok(!b.protectedCookies.some((p) => p.name === "injected"));
  assert.ok(!b.autoCleanHosts.some((r) => r.host === "evil.test"));
});

test("small cookie list uses one shared verification read", async () => {
  const jar = seedJar(6);
  const { fake, getGetAllCalls } = await setupWithJar(jar);
  const { deleteCookies } = await import("../../src/core/cookies.js");
  const targets = jar.filter((c) => c.domain === "shop.example.com").map(meta);
  const before = getGetAllCalls();
  const r = await deleteCookies(targets);
  assert.equal(r.deleted, 6);
  assert.equal(r.failed.length, 0);
  assert.equal(getGetAllCalls() - before, 1, "one verification read for the whole list");
  assert.deepEqual(fake._cookies.map((c) => c.name), ["other"]);
});

test("inspectPageStorage fails fast with one executeScript on an inaccessible tab", async () => {
  const { fake } = await setupWithJar([]);
  let scriptCalls = 0;
  const origExec = fake.scripting.executeScript.bind(fake.scripting);
  fake.scripting.executeScript = (details, cb) => { scriptCalls++; return origExec(details, cb); };
  const { inspectPageStorage } = await import("../../src/core/page-storage.js");
  const r = await inspectPageStorage(99);
  assert.equal(r.ok, false);
  assert.equal(scriptCalls, 1, "no legacy fallback retry after an injection error");
});

test("unchanged settings saves skip storage writes (including array values)", async () => {
  const { fake } = await setupWithJar([]);
  const settings = await import("../../src/shared/settings.js");
  const current = await settings.loadSettings();
  let writes = 0;
  const origSet = fake.storage.local.set.bind(fake.storage.local);
  fake.storage.local.set = (obj, cb) => { writes++; return origSet(obj, cb); };
  await settings.saveSettings({ accent: current.accent });
  assert.equal(writes, 0, "same primitive value must not write");
  await settings.saveSettings({ protectedCookies: current.protectedCookies });
  assert.equal(writes, 0, "equal array value must not write");
  const nextAccent = current.accent === "ember" ? "amber" : "ember";
  await settings.saveSettings({ accent: nextAccent });
  assert.equal(writes, 1, "changed value writes once");
  const protect = [{ name: "session", domain: "shop.example.com" }];
  await settings.saveSettings({ protectedCookies: protect });
  assert.equal(writes, 2);
  await settings.saveSettings({ protectedCookies: protect.map((p) => ({ ...p })) });
  assert.equal(writes, 2, "equal object array must not write");
});

test("repeated cleanup history uses one storage read per context", async () => {
  const { fake } = await setupWithJar([]);
  const settings = await import("../../src/shared/settings.js");
  let reads = 0, writes = 0;
  const origGet = fake.storage.local.get.bind(fake.storage.local);
  const origSet = fake.storage.local.set.bind(fake.storage.local);
  fake.storage.local.get = (keys, cb) => { reads++; return origGet(keys, cb); };
  fake.storage.local.set = (obj, cb) => { writes++; return origSet(obj, cb); };
  reads = 0; writes = 0;
  for (let i = 0; i < 5; i++) {
    await settings.recordCleanup({
      at: new Date().toISOString(), host: "shop.example.com", scopeLabel: "origin",
      types: ["cookies"], statuses: { cookies: "ok" }, cookiesDeleted: 1, durationMs: 1,
    });
  }
  assert.equal(reads, 1, "history loaded from storage once, then read from memory");
  assert.equal(writes, 5, "each cleanup still persists its metadata");
  const history = await settings.loadHistory();
  assert.equal(history.length, 5);
  assert.equal(reads, 1);
});

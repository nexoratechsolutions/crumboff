import { test } from "node:test";
import assert from "node:assert/strict";
import { makePageEnv, runInPageEnv } from "../fake-browser.mjs";
import {
  pageInspectStorage, pageInspectAsyncCounts, pageInspectCombined, pageClearLocalStorage,
  pageClearSessionStorage, pageDeleteLocalKey, pageClearIndexedDB,
  pageClearCacheStorage, pageUnregisterServiceWorkers,
} from "../../src/core/page-storage.js";

test("pageInspectStorage counts + optional keys, values truncated", async () => {
  const env = makePageEnv("https://shop.example.com", {
    localStorage: { a: "1", big: "x".repeat(500) },
    sessionStorage: { s: "v" },
  });
  const countsOnly = await runInPageEnv(env, pageInspectStorage, [{ includeKeys: false }]);
  assert.equal(countsOnly.counts.localStorage, 2);
  assert.equal(countsOnly.localEntries, null);
  const withKeys = await runInPageEnv(env, pageInspectStorage, [{ includeKeys: true }]);
  assert.equal(withKeys.localEntries.length, 2);
  const big = withKeys.localEntries.find((e) => e.key === "big");
  assert.equal(big.truncated, true);
  assert.ok(big.value.length <= 240);
  assert.ok(withKeys.localBytesApprox > 900);
});

test("pageInspectCombined (single injected call) matches two-step inspect", async () => {
  const env = makePageEnv("https://shop.example.com", {
    localStorage: { a: "1", big: "x".repeat(500) },
    sessionStorage: { s: "v" },
  });
  const combined = await runInPageEnv(env, pageInspectCombined, [{ includeKeys: true }]);
  assert.equal(combined.counts.localStorage, 2);
  assert.equal(combined.counts.sessionStorage, 1);
  assert.equal(combined.counts.indexedDB, 2);
  assert.equal(combined.counts.cacheStorage, 2);
  assert.equal(combined.counts.serviceWorkers, 1);
  assert.equal(combined.supported.cacheStorage, true);
  assert.equal(combined.supported.serviceWorkers, true);
  assert.equal(combined.localEntries.length, 2);
  const two = await runInPageEnv(env, pageInspectStorage, [{ includeKeys: false }]);
  assert.equal(two.counts.localStorage, combined.counts.localStorage);
});

test("pageInspectAsyncCounts reads indexedDB/caches/serviceWorkers", async () => {
  const env = makePageEnv("https://a.test");
  const r = await runInPageEnv(env, pageInspectAsyncCounts);
  assert.equal(r.indexedDB, 2);
  assert.equal(r.cacheStorage, 2);
  assert.equal(r.serviceWorkers, 1);
});

test("inspect tolerates the page mutating Local Storage mid-iteration (null key)", async () => {
  const env = makePageEnv("https://a.test", { localStorage: { a: "1", b: "2" } });
  const origKey = env.localStorage.key.bind(env.localStorage);
  env.localStorage.key = (i) => (i === 0 ? null : origKey(i));
  for (const fn of [pageInspectStorage, pageInspectCombined]) {
    const r = await runInPageEnv(env, fn, [{ includeKeys: true }]);
    assert.equal(r.supported.localStorage, true, fn.name);
    assert.equal(r.counts.localStorage, 2, fn.name);
    assert.equal(r.localEntries.length, 1, fn.name);
    assert.equal(r.localEntries[0].key, "b", fn.name);
  }
});

test("counts-only inspect never reads Local Storage values (perf)", async () => {
  const env = makePageEnv("https://a.test", { localStorage: { a: "x".repeat(1000), b: "y".repeat(1000) } });
  let reads = 0;
  const origGet = env.localStorage.getItem.bind(env.localStorage);
  env.localStorage.getItem = (k) => { reads++; return origGet(k); };
  for (const fn of [pageInspectStorage, pageInspectCombined]) {
    reads = 0;
    const countsOnly = await runInPageEnv(env, fn, [{ includeKeys: false }]);
    assert.equal(countsOnly.counts.localStorage, 2, fn.name);
    assert.equal(reads, 0, `${fn.name} read values on a counts-only inspect`);
    assert.equal(countsOnly.localBytesApprox, 0, fn.name);
    const withKeys = await runInPageEnv(env, fn, [{ includeKeys: true }]);
    assert.ok(reads > 0, `${fn.name} must read values when keys are requested`);
    assert.ok(withKeys.localBytesApprox > 3000, fn.name);
  }
});

test("pageDeleteLocalKey on an absent key is ok (already gone), not a failure", async () => {
  const env = makePageEnv("https://a.test", { localStorage: { x: "1" } });
  const r = await runInPageEnv(env, pageDeleteLocalKey, ["missing"]);
  assert.equal(r.ok, true);
  assert.equal(r.existed, false);
  assert.equal(env.localStorage.getItem("x"), "1");
});

test("clear local/session actually empties; delete single key keeps others", async () => {
  const env = makePageEnv("https://a.test", { localStorage: { x: "1", y: "2" }, sessionStorage: { s: "1", t: "2" } });
  let r = await runInPageEnv(env, pageDeleteLocalKey, ["x"]);
  assert.equal(r.ok, true);
  assert.equal(env.localStorage.getItem("y"), "2");
  r = await runInPageEnv(env, pageClearLocalStorage);
  assert.equal(r.ok, true);
  assert.equal(env.localStorage.length, 0);
  r = await runInPageEnv(env, pageClearSessionStorage);
  assert.equal(r.removed, 2);
  assert.equal(env.sessionStorage.length, 0);
});

test("blocked IndexedDB delete (page holds connection) times out honestly, no hang", async () => {
  const env = makePageEnv("https://a.test", { indexedDB: ["only-db"] });
  env.indexedDB.deleteDatabase = () => ({}); // never calls back, like a blocked delete
  const t0 = Date.now();
  const r = await runInPageEnv(env, pageClearIndexedDB);
  const ms = Date.now() - t0;
  assert.equal(r.ok, false);
  assert.ok(ms < 5000, `returned in ${ms}ms`);
  assert.ok(r.failed >= 1);
});

test("many blocked databases respect the global deadline", async () => {
  const env = makePageEnv("https://a.test", { indexedDB: ["d1", "d2", "d3", "d4", "d5"] });
  env.indexedDB.deleteDatabase = () => ({});
  const t0 = Date.now();
  const r = await runInPageEnv(env, pageClearIndexedDB);
  const ms = Date.now() - t0;
  assert.equal(r.ok, false);
  assert.equal(r.failed, 5);
  assert.ok(ms < 9500, `global deadline respected, took ${ms}ms (per-db timeouts alone would be 15s)`);
});

test("clear indexedDB / cache / service workers actually empties", async () => {
  const env = makePageEnv("https://a.test");
  let r = await runInPageEnv(env, pageClearIndexedDB);
  assert.equal(r.ok, true); assert.equal(r.deleted, 2); assert.equal(env.indexedDB._dbs.size, 0);
  r = await runInPageEnv(env, pageClearCacheStorage);
  assert.equal(r.ok, true); assert.equal(env.caches._names.size, 0);
  r = await runInPageEnv(env, pageUnregisterServiceWorkers);
  assert.equal(r.ok, true); assert.equal(env.navigator.serviceWorker._regs.size, 0);
});

test("pageClearCacheStorage handles many caches with bounded concurrency", async () => {
  const names = Array.from({ length: 40 }, (_, i) => `cache-${i}`);
  const env = makePageEnv("https://a.test", { caches: names });
  let inFlight = 0, maxInFlight = 0;
  const origDelete = env.caches.delete.bind(env.caches);
  env.caches.delete = async (name) => {
    inFlight++;
    if (inFlight > maxInFlight) maxInFlight = inFlight;
    await new Promise((r) => setTimeout(r, 1));
    try { return await origDelete(name); } finally { inFlight--; }
  };
  const r = await runInPageEnv(env, pageClearCacheStorage);
  assert.equal(r.ok, true);
  assert.equal(r.deleted, 40);
  assert.equal(r.failed, 0);
  assert.equal(env.caches._names.size, 0);
  assert.ok(maxInFlight <= 8, `expected at most 8 in flight, saw ${maxInFlight}`);
  assert.ok(maxInFlight >= 2, `expected overlapping deletes, saw ${maxInFlight}`);
});

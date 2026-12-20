#!/usr/bin/env node
// Reproducible performance and I/O benchmark for CrumbOff.
// Run: node --expose-gc scripts/perf-bench.mjs
// Each section runs in its own Node process so module memory caches and fake
// storage start fresh, matching one extension context per measurement.
// Timings use the faithful fake WebExtension API with optional fixed latency
// per browser call; API/storage call counts are exact. Simulated, not real
// browser timings.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { createFakeBrowser, makePageEnv, installFakeBrowser } from "../tests/fake-browser.mjs";
import { parseSiteUrl } from "../src/shared/domain.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const me = fileURLToPath(import.meta.url);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cookiesMod = await import("../src/core/cookies.js");
const { cleanSite, STORAGE_TYPES } = await import("../src/core/cleaner.js");
const settingsMod = await import("../src/shared/settings.js");

function countStore() {
  return {
    getAll: 0, remove: 0, executeScript: 0, permContains: 0,
    storageGet: 0, storageSet: 0, storageRemove: 0, tabsQuery: 0,
  };
}
function wrapCallback(obj, name, stats, key, latencyMs = 0) {
  if (!obj || typeof obj[name] !== "function") return;
  const orig = obj[name].bind(obj);
  obj[name] = (...args) => {
    stats[key]++;
    const cbIndex = args.findIndex((a) => typeof a === "function");
    if (latencyMs > 0 && cbIndex >= 0) {
      setTimeout(() => orig(...args), latencyMs);
      return undefined;
    }
    return orig(...args);
  };
}
function instrument(fake, latencyMs = 0) {
  const stats = countStore();
  wrapCallback(fake.cookies, "getAll", stats, "getAll", latencyMs);
  wrapCallback(fake.cookies, "remove", stats, "remove", latencyMs);
  wrapCallback(fake.scripting, "executeScript", stats, "executeScript", latencyMs);
  wrapCallback(fake.permissions, "contains", stats, "permContains", latencyMs);
  wrapCallback(fake.tabs, "query", stats, "tabsQuery", latencyMs);
  wrapCallback(fake.storage.local, "get", stats, "storageGet", latencyMs);
  wrapCallback(fake.storage.local, "set", stats, "storageSet", latencyMs);
  return stats;
}
function seedJar(n, domain = "shop.example.com") {
  const jar = [];
  for (let i = 0; i < n; i++) {
    jar.push({ name: `c${i}`, value: "v", domain, path: "/", secure: true, storeId: "0" });
  }
  return jar;
}
async function setupFake({ cookies = [], latencyMs = 0, granted = true } = {}) {
  const env = makePageEnv("https://shop.example.com", {
    localStorage: { cart: "[1,2]", token: "abc" },
    sessionStorage: { wizard: "step2" },
  });
  const pages = new Map([["https://shop.example.com", env]]);
  const tabs = [{ id: 1, url: "https://shop.example.com/cart", _active: true, favIconUrl: "" }];
  const fake = createFakeBrowser({ cookies, pages, tabs, granted });
  const stats = instrument(fake, latencyMs);
  await installFakeBrowser(fake);
  return { fake, stats, env, tab: tabs[0], site: parseSiteUrl(tabs[0].url) };
}
function backgroundSandbox({ local, session, jar, latencyMs = 0, counts, asyncStorage = false }) {
  const listeners = {};
  const delayed = asyncStorage ? (fn) => setTimeout(fn, latencyMs) : (fn) => fn();
  const area = (map, getKey, setKey, removeKey) => ({
    get(key, cb) {
      counts[getKey]++;
      const out = {};
      if (map.has(key)) out[key] = map.get(key);
      delayed(() => cb(out));
    },
    set(obj, cb) {
      counts[setKey]++;
      for (const [k, v] of Object.entries(obj)) map.set(k, v);
      if (obj && obj["crumboff.history.v1"] && counts._onHistory && !counts._historySeen) {
        counts._historySeen = true;
        setTimeout(counts._onHistory, 1);
      }
      delayed(() => cb());
    },
    remove(key, cb) {
      if (removeKey) counts[removeKey]++;
      map.delete(key);
      delayed(() => cb());
    },
  });
  const chrome = {
    runtime: { lastError: null, onInstalled: { addListener: (fn) => { listeners.installed = fn; } } },
    storage: {
      onChanged: { addListener: (fn) => { listeners.storageChanged = fn; } },
      local: area(local, "localGet", "localSet"),
      session: area(session, "sessionGet", "sessionSet", "sessionRemove"),
    },
    permissions: { contains(q, cb) { delayed(() => cb(true)); } },
    tabs: {
      onUpdated: { addListener: (fn) => { listeners.updated = fn; } },
      onRemoved: { addListener: (fn) => { listeners.removed = fn; } },
      query(q, cb) { counts.tabsQuery++; delayed(() => cb([])); },
    },
    cookies: {
      getAll(q, cb) {
        counts.cookieGetAll++;
        const domain = (q.domain || "").toLowerCase();
        const out = jar.filter((c) => {
          const d = c.domain.replace(/^\./, "").toLowerCase();
          return d === domain || d.endsWith("." + domain);
        }).map((c) => ({ ...c }));
        delayed(() => cb(out));
      },
      remove(details, cb) {
        counts.cookieRemove++;
        const u = new URL(details.url);
        const idx = jar.findIndex((c) =>
          c.name === details.name &&
          c.domain.replace(/^\./, "").toLowerCase() === u.hostname.toLowerCase() &&
          (c.path || "/") === u.pathname);
        const removed = idx >= 0 ? jar.splice(idx, 1)[0] : null;
        delayed(() => cb(removed));
      },
    },
  };
  const sandbox = { chrome, console, URL, Promise, Date, JSON, Object, Array, Math, setTimeout };
  sandbox.globalThis = sandbox;
  const src = readFileSync(join(root, "src/background/background.js"), "utf8");
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  return { listeners, chrome };
}

const SECTIONS = {
  async "list-cookies-10k"() {
    const jar = seedJar(10000);
    jar.push({ name: "other", value: "v", domain: "other.test", path: "/", storeId: "0" });
    const { stats, site } = await setupFake({ cookies: jar });
    let best = Infinity;
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      const r = await cookiesMod.listCookies(site, { mode: "origin" });
      const dt = performance.now() - t0;
      if (r.cookies.length !== 10000) throw new Error("bad count " + r.cookies.length);
      if (dt < best) best = dt;
    }
    console.log(`[list-cookies-10k] best=${best.toFixed(2)} ms getAllPerCall=${stats.getAll / 3} reps=3`);
  },

  async "delete-cookies-10"() {
    const { stats, fake } = await setupFake({ cookies: seedJar(10), latencyMs: 1 });
    const targets = fake._cookies.slice(0, 10).map((c) => ({
      name: c.name, value: null, domain: c.domain, hostOnlyDomain: c.domain, path: c.path,
      secure: c.secure, httpOnly: false, session: true, expirationDate: null,
      sameSite: "unspecified", storeId: c.storeId, partitionKey: null,
    }));
    const t0 = performance.now();
    const r = await cookiesMod.deleteCookies(targets);
    console.log(`[delete-cookies-10] wall=${(performance.now() - t0).toFixed(2)} ms deleted=${r.deleted} failed=${r.failed.length} getAll=${stats.getAll} remove=${stats.remove}`);
  },

  async "delete-cookies-200"() {
    const { stats, fake } = await setupFake({ cookies: seedJar(200), latencyMs: 1 });
    const targets = fake._cookies.slice(0, 200).map((c) => ({
      name: c.name, value: null, domain: c.domain, hostOnlyDomain: c.domain, path: c.path,
      secure: c.secure, httpOnly: false, session: true, expirationDate: null,
      sameSite: "unspecified", storeId: c.storeId, partitionKey: null,
    }));
    const t0 = performance.now();
    const r = await cookiesMod.deleteCookies(targets);
    console.log(`[delete-cookies-200] wall=${(performance.now() - t0).toFixed(2)} ms deleted=${r.deleted} failed=${r.failed.length} getAll=${stats.getAll} remove=${stats.remove}`);
  },

  async "clean-site-all"() {
    const jar = seedJar(8);
    jar.push({ name: "parent", value: "p", domain: ".example.com", path: "/", secure: false, storeId: "0" });
    const { stats, tab, site, fake } = await setupFake({ cookies: jar, latencyMs: 1 });
    const t0 = performance.now();
    const r = await cleanSite({
      tab, site, scope: { mode: "origin" }, types: [...STORAGE_TYPES], recordHistory: true,
    });
    const ms = performance.now() - t0;
    console.log(`[clean-site-all] wall=${ms.toFixed(2)} ms statuses=${Object.values(r.results).map((v) => v.status).join(",")} cookies=${fake._cookies.length}`);
    console.log(`               getAll=${stats.getAll} remove=${stats.remove} executeScript=${stats.executeScript} permContains=${stats.permContains} storageGet=${stats.storageGet} storageSet=${stats.storageSet}`);
  },

  async "clean-site-repeat-20"() {
    const { fake, stats, env, tab, site } = await setupFake({ cookies: [] });
    for (let i = 0; i < 20; i++) {
      fake._cookies.push({ name: `t${i}`, value: "v", domain: "shop.example.com", path: "/", secure: true, storeId: "0" });
      env.localStorage.setItem("k", "v");
      await cleanSite({ tab, site, scope: { mode: "origin" }, types: ["cookies", "localStorage"], recordHistory: true });
    }
    const hist = await settingsMod.loadHistory();
    console.log(`[clean-site-repeat-20] historyLen=${hist.length} getAll=${stats.getAll} remove=${stats.remove} executeScript=${stats.executeScript} storageGet=${stats.storageGet} storageSet=${stats.storageSet}`);
  },

  async "settings-saves"() {
    const { fake } = await setupFake();
    const c = countStore();
    wrapCallback(fake.storage.local, "set", c, "storageSet");
    wrapCallback(fake.storage.local, "get", c, "storageGet");
    await settingsMod.loadSettings();
    const beforeWrites = c.storageSet;
    for (let i = 0; i < 20; i++) await settingsMod.saveSettings({ accent: "amber" });
    const unchangedWrites = c.storageSet - beforeWrites;
    for (let i = 0; i < 20; i++) await settingsMod.saveSettings({ accent: i % 2 ? "amber" : "ember" });
    const changedWrites = c.storageSet - beforeWrites - unchangedWrites;
    console.log(`[settings-saves] unchanged(20) writes=${unchangedWrites} changed(20) writes=${changedWrites} reads=${c.storageGet}`);
  },

  async "background-no-rules"() {
    const counts = { localGet: 0, localSet: 0, sessionGet: 0, sessionSet: 0, sessionRemove: 0, cookieGetAll: 0, cookieRemove: 0, tabsQuery: 0 };
    const local = new Map();
    const session = new Map();
    const { listeners } = backgroundSandbox({ local, session, jar: [], counts });
    await sleep(20);
    for (let i = 0; i < 10; i++) {
      listeners.updated(9, { url: `https://shop${i}.example.com/` }, { id: 9, url: `https://shop${i}.example.com/` });
    }
    listeners.removed(9, {});
    await sleep(60);
    console.log(`[background-no-rules] localGet=${counts.localGet} localSet=${counts.localSet} sessionGet=${counts.sessionGet} sessionSet=${counts.sessionSet} tabsQuery=${counts.tabsQuery} cookieGetAll=${counts.cookieGetAll} cookieRemove=${counts.cookieRemove}`);
  },

  async "background-autoclean-50"() {
    const counts = { localGet: 0, localSet: 0, sessionGet: 0, sessionSet: 0, sessionRemove: 0, cookieGetAll: 0, cookieRemove: 0, tabsQuery: 0, _historySeen: false, _onHistory: null };
    let historyResolve;
    const historyWritten = new Promise((resolve) => { historyResolve = resolve; });
    counts._onHistory = historyResolve;
    const local = new Map([["crumboff.settings.v1", { autoCleanHosts: [{ host: "shop.example.com" }], protectedCookies: [] }]]);
    const session = new Map();
    const jar = seedJar(50);
    jar.push({ name: "other", value: "o", domain: "other.test", path: "/", storeId: "0" });
    const { listeners } = backgroundSandbox({ local, session, jar, latencyMs: 1, counts, asyncStorage: true });
    await sleep(15);
    listeners.updated(7, { url: "https://shop.example.com/cart" }, { id: 7, url: "https://shop.example.com/cart" });
    await sleep(10);
    const t0 = performance.now();
    listeners.removed(7, {});
    await Promise.race([historyWritten, sleep(1000)]);
    const ms = performance.now() - t0;
    await sleep(20);
    const remaining = jar.filter((c) => c.domain === "shop.example.com").length;
    console.log(`[background-autoclean-50] wall=${ms.toFixed(1)} ms remaining=${remaining} leftOther=${jar.some((c) => c.name === "other")} cookieGetAll=${counts.cookieGetAll} cookieRemove=${counts.cookieRemove} localGet=${counts.localGet} localSet=${counts.localSet} sessionGet=${counts.sessionGet} sessionSet=${counts.sessionSet} tabsQuery=${counts.tabsQuery}`);
  },

  async "history-200"() {
    const { fake } = await setupFake();
    const c = countStore();
    wrapCallback(fake.storage.local, "get", c, "storageGet");
    wrapCallback(fake.storage.local, "set", c, "storageSet");
    if (global.gc) global.gc();
    const before = process.memoryUsage().heapUsed;
    for (let i = 0; i < 200; i++) {
      await settingsMod.recordCleanup({
        at: new Date().toISOString(), host: "shop.example.com", scopeLabel: "origin",
        types: ["cookies"], statuses: { cookies: "ok" }, cookiesDeleted: 1, durationMs: 1,
      });
    }
    if (global.gc) global.gc();
    const after = process.memoryUsage().heapUsed;
    const hist = await settingsMod.loadHistory();
    console.log(`[history-200] len=${hist.length} storageGet=${c.storageGet} storageSet=${c.storageSet} heapDelta=${((after - before) / 1024).toFixed(1)} KiB`);
  },
};

const sectionArg = process.argv.find((a) => a.startsWith("--section="));
if (sectionArg) {
  const name = sectionArg.slice("--section=".length);
  if (!SECTIONS[name]) { console.error("unknown section:", name); process.exit(2); }
  await SECTIONS[name]();
} else {
  console.log("== CrumbOff simulated performance benchmark ==");
  console.log("Each section runs in a fresh Node process with simulated browser latency where noted; call counts are exact.\n");
  for (const name of Object.keys(SECTIONS)) {
    const r = spawnSync(process.execPath, ["--expose-gc", me, `--section=${name}`], { stdio: "inherit" });
    if (r.status !== 0) process.exitCode = r.status || 1;
  }
  console.log("\nNote: timings use simulated latency on a fake API. Real-browser timings are in docs/BENCHMARKS.md.");
}

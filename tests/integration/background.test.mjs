import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

// Drive the classic background script in a vm context with a stub chrome.
function loadBackground({ settings, cookies, sharedStore, sharedJar, permissionsGranted, requireFirstPartyDomain = false, withSession = false, sharedSession, tabs = [] }) {
  const listeners = {};
  const store = sharedStore || new Map(Object.entries(settings || {}));
  const jar = sharedJar || (cookies || []).map((c) => ({ ...c, storeId: "0" }));
  const getAllCalls = [];
  const permissionCalls = [];
  const counts = { localGet: 0, localSet: 0, sessionGet: 0, sessionSet: 0, sessionRemove: 0, cookieGetAll: 0, cookieRemove: 0, tabsQuery: 0 };
  const session = sharedSession || new Map();
  const chrome = {
    runtime: {
      lastError: null,
      onInstalled: { addListener: (fn) => { listeners.installed = fn; } },
    },
    storage: {
      onChanged: { addListener: (fn) => { listeners.storageChanged = fn; } },
      local: {
        get(key, cb) {
          counts.localGet++;
          const out = {};
          if (store.has(key)) out[key] = store.get(key);
          if (cb) { cb(out); return undefined; }
          return Promise.resolve(out);
        },
        set(obj, cb) {
          counts.localSet++;
          for (const [k, v] of Object.entries(obj)) store.set(k, v);
          if (cb) { cb(); return undefined; }
          return Promise.resolve();
        },
      },
    },
    tabs: {
      onUpdated: { addListener: (fn) => { listeners.updated = fn; } },
      onRemoved: { addListener: (fn) => { listeners.removed = fn; } },
    },
    cookies: {
      getAll(query, cb) {
        counts.cookieGetAll++;
        getAllCalls.push(query);
        if (requireFirstPartyDomain && !Object.prototype.hasOwnProperty.call(query, "firstPartyDomain")) {
          const message = "Cookie API call requires firstPartyDomain when First-Party Isolation is enabled";
          if (cb) {
            chrome.runtime.lastError = { message };
            cb(undefined);
            chrome.runtime.lastError = null;
            return undefined;
          }
          return Promise.reject(new Error(message));
        }
        const domain = (query.domain || "").toLowerCase();
        const out = jar.filter((c) => {
          const d = c.domain.replace(/^\./, "").toLowerCase();
          return d === domain || d.endsWith("." + domain);
        });
        if (cb) { cb(out); return undefined; }
        return Promise.resolve(out);
      },
      remove(details, cb) {
        counts.cookieRemove++;
        const url = new URL(details.url);
        const idx = jar.findIndex((c) =>
          c.name === details.name &&
          c.domain.replace(/^\./, "").toLowerCase() === url.hostname.toLowerCase() &&
          (c.path || "/") === url.pathname);
        const removed = idx >= 0 ? jar.splice(idx, 1)[0] : null;
        if (cb) { cb(removed); return undefined; }
        return Promise.resolve(removed);
      },
    },
  };
  if (permissionsGranted !== undefined) {
    chrome.permissions = {
      contains(query, cb) {
        permissionCalls.push(query);
        const value = !!permissionsGranted;
        if (cb) { cb(value); return undefined; }
        return Promise.resolve(value);
      },
    };
  }
  if (withSession) {
    chrome.storage.session = {
      get(key, cb) {
        counts.sessionGet++;
        const out = {};
        if (session.has(key)) out[key] = session.get(key);
        if (cb) { cb(out); return undefined; }
        return Promise.resolve(out);
      },
      set(obj, cb) {
        counts.sessionSet++;
        for (const [k, v] of Object.entries(obj)) session.set(k, v);
        if (cb) { cb(); return undefined; }
        return Promise.resolve();
      },
      remove(key, cb) {
        counts.sessionRemove++;
        session.delete(key);
        if (cb) { cb(); return undefined; }
        return Promise.resolve();
      },
    };
  }
  if (tabs.length) {
    chrome.tabs.query = (query, cb) => {
      counts.tabsQuery++;
      if (cb) { cb(tabs); return undefined; }
      return Promise.resolve(tabs);
    };
  }
  const sandbox = { chrome, console, URL, Promise, Date, JSON, Object, Array, Math };
  sandbox.globalThis = sandbox;
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src", "background", "background.js"), "utf8");
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  return { listeners, store, jar, getAllCalls, permissionCalls, counts, session, api: chrome };
}

const flush = () => new Promise((r) => setTimeout(r, 30));

test("background seeds defaults on install", async () => {
  const { listeners, store } = loadBackground({ settings: {}, cookies: [] });
  listeners.installed({ reason: "install" });
  await flush();
  const seeded = store.get("crumboff.settings.v1");
  assert.ok(seeded && seeded.defaultScope === "origin");
  assert.equal(seeded.protectedCookies.length, 0);
});

test("auto-clean deletes host cookies on tab close, keeps protected, records history", async () => {
  const { listeners, store, jar, getAllCalls } = loadBackground({
    settings: {
      "crumboff.settings.v1": {
        autoCleanHosts: [{ host: "shop.example.com" }],
        protectedCookies: [{ name: "keep", domain: "shop.example.com" }],
      },
    },
    cookies: [
      { name: "track", value: "t", domain: "shop.example.com", path: "/" },
      { name: "keep", value: "k", domain: "shop.example.com", path: "/" },
      { name: "other", value: "o", domain: "other.test", path: "/" },
    ],
  });
  listeners.updated(7, { url: "https://shop.example.com/cart" }, { id: 7, url: "https://shop.example.com/cart" });
  listeners.removed(7, {});
  await flush(); await flush();
  const names = jar.map((c) => c.name).sort();
  assert.deepEqual(names, ["keep", "other"]);
  const history = store.get("crumboff.history.v1") || [];
  assert.equal(history.length, 1);
  assert.equal(history[0].automatic, true);
  assert.equal(history[0].cookieCountBefore, 1);
  assert.equal(history[0].skippedProtected, 1);
  assert.equal(history[0].statuses.cookies, "ok");
  assert.equal(JSON.stringify(getAllCalls[0]), JSON.stringify({ domain: "shop.example.com", partitionKey: {} }));
});

test("auto-clean without host grant deletes nothing and records unsupported + permissionNeeded", async () => {
  const { listeners, store, jar, getAllCalls, permissionCalls } = loadBackground({
    settings: {
      "crumboff.settings.v1": {
        autoCleanHosts: [{ host: "shop.example.com" }],
        protectedCookies: [],
      },
    },
    cookies: [
      { name: "track", value: "t", domain: "shop.example.com", path: "/" },
      { name: "other", value: "o", domain: "other.test", path: "/" },
    ],
    permissionsGranted: false,
  });
  listeners.updated(7, { url: "https://shop.example.com/cart" }, { id: 7, url: "https://shop.example.com/cart" });
  listeners.removed(7, {});
  await flush(); await flush();
  assert.deepEqual(jar.map((c) => c.name).sort(), ["other", "track"], "no cookies deleted without grant");
  assert.equal(getAllCalls.length, 0, "no getAll call when host permission is missing");
  assert.equal(permissionCalls.length, 1);
  assert.equal(JSON.stringify(permissionCalls[0]), JSON.stringify({ origins: ["*://shop.example.com/*"] }));
  const history = store.get("crumboff.history.v1") || [];
  assert.equal(history.length, 1);
  assert.equal(history[0].statuses.cookies, "unsupported");
  assert.equal(history[0].permissionNeeded, true);
  assert.equal(history[0].cookiesDeleted, 0);
  assert.ok(history[0].durationMs >= 0);
  assert.equal(history[0].automatic, true);
});

test("auto-clean with grant: partitionKey query, exact host deleted, parent-domain + protected kept", async () => {
  const { listeners, store, jar, getAllCalls, permissionCalls } = loadBackground({
    settings: {
      "crumboff.settings.v1": {
        autoCleanHosts: [{ host: "shop.example.com" }],
        protectedCookies: [{ name: "keep", domain: "shop.example.com" }],
      },
    },
    cookies: [
      { name: "track", value: "t", domain: "shop.example.com", path: "/" },
      { name: "keep", value: "k", domain: "shop.example.com", path: "/" },
      { name: "sharedparent", value: "p", domain: ".example.com", path: "/" },
      { name: "other", value: "o", domain: "other.test", path: "/" },
    ],
    permissionsGranted: true,
  });
  listeners.updated(7, { url: "https://shop.example.com/cart" }, { id: 7, url: "https://shop.example.com/cart" });
  listeners.removed(7, {});
  await flush(); await flush();
  assert.equal(JSON.stringify(permissionCalls[0]), JSON.stringify({ origins: ["*://shop.example.com/*"] }));
  // One list read + one post-remove verification read.
  assert.equal(getAllCalls.length, 2);
  assert.equal(JSON.stringify(getAllCalls[0]), JSON.stringify({ domain: "shop.example.com", partitionKey: {} }));
  assert.equal(JSON.stringify(getAllCalls[1]), JSON.stringify({ domain: "shop.example.com", partitionKey: {} }));
  assert.deepEqual(jar.map((c) => c.name).sort(), ["keep", "other", "sharedparent"]);
  const history = store.get("crumboff.history.v1") || [];
  assert.equal(history[0].statuses.cookies, "ok");
  assert.equal(history[0].cookiesDeleted, 1);
  assert.equal(history[0].skippedProtected, 1);
  assert.equal(history[0].permissionNeeded, undefined);
});

test("auto-clean with FPI enabled retries once with firstPartyDomain:null and deletes exact-host cookie", async () => {
  const { listeners, store, jar, getAllCalls } = loadBackground({
    settings: {
      "crumboff.settings.v1": { autoCleanHosts: [{ host: "shop.example.com" }], protectedCookies: [] },
    },
    cookies: [{ name: "track", value: "t", domain: "shop.example.com", path: "/" }],
    permissionsGranted: true,
    requireFirstPartyDomain: true,
  });
  listeners.updated(7, { url: "https://shop.example.com/cart" }, { id: 7, url: "https://shop.example.com/cart" });
  listeners.removed(7, {});
  await flush(); await flush();
  // List read and verification read each do one FPI-rejected query + one retry.
  assert.equal(getAllCalls.length, 4);
  assert.equal(JSON.stringify(getAllCalls[0]), JSON.stringify({ domain: "shop.example.com", partitionKey: {} }));
  assert.equal(JSON.stringify(getAllCalls[1]), JSON.stringify({ domain: "shop.example.com", partitionKey: {}, firstPartyDomain: null }));
  assert.ok(Object.prototype.hasOwnProperty.call(getAllCalls[1], "firstPartyDomain"));
  assert.equal(JSON.stringify(getAllCalls[2]), JSON.stringify({ domain: "shop.example.com", partitionKey: {} }));
  assert.equal(JSON.stringify(getAllCalls[3]), JSON.stringify({ domain: "shop.example.com", partitionKey: {}, firstPartyDomain: null }));
  assert.equal(jar.length, 0);
  const history = store.get("crumboff.history.v1") || [];
  assert.equal(history[0].statuses.cookies, "ok");
  assert.equal(history[0].cookiesDeleted, 1);
});

test("auto-clean survives a background restart (persisted tab hosts)", async () => {
  const sharedStore = new Map(Object.entries({
    "crumboff.settings.v1": { autoCleanHosts: [{ host: "shop.example.com" }], protectedCookies: [] },
  }));
  const sharedJar = [
    { name: "track", value: "t", domain: "shop.example.com", path: "/", storeId: "0" },
    { name: "other", value: "o", domain: "other.test", path: "/", storeId: "0" },
  ];
  const first = loadBackground({ sharedStore, sharedJar });
  first.listeners.updated(7, { url: "https://shop.example.com/cart" }, { id: 7, url: "https://shop.example.com/cart" });
  await flush();
  // Simulate the MV3 worker being terminated and restarted: brand-new
  // script instance (empty memory) over the same storage. The tab host
  // must come back from persistence, not from the updated event.
  const second = loadBackground({ sharedStore, sharedJar });
  second.listeners.removed(7, {});
  await flush(); await flush();
  assert.deepEqual(sharedJar.map((c) => c.name), ["other"]);
  const history = sharedStore.get("crumboff.history.v1") || [];
  assert.equal(history.length, 1);
  assert.equal(history[0].cookiesDeleted, 1);
  assert.equal(history[0].statuses.cookies, "ok");
  assert.ok(history[0].durationMs >= 0);
});

test("auto-clean does nothing for hosts without a rule", async () => {
  const { listeners, jar } = loadBackground({
    settings: { "crumboff.settings.v1": { autoCleanHosts: [] } },
    cookies: [{ name: "track", value: "t", domain: "shop.example.com", path: "/" }],
  });
  listeners.updated(9, { url: "https://shop.example.com/" }, { id: 9, url: "https://shop.example.com/" });
  listeners.removed(9, {});
  await flush();
  assert.equal(jar.length, 1);
});

test("background worker with no rules does not read or write tab-host state", async () => {
  const { listeners, counts } = loadBackground({
    settings: { "crumboff.settings.v1": { autoCleanHosts: [] } },
    cookies: [{ name: "track", value: "t", domain: "shop.example.com", path: "/" }],
  });
  for (let i = 0; i < 10; i++) {
    listeners.updated(9, { url: `https://shop${i}.example.com/` }, { id: 9, url: `https://shop${i}.example.com/` });
  }
  listeners.removed(9, {});
  await flush();
  // Settings are read once per worker wake (deduped across the burst).
  assert.equal(counts.localGet, 1);
  assert.equal(counts.localSet, 0);
  assert.equal(counts.sessionGet, 0);
  assert.equal(counts.sessionSet, 0);
  assert.equal(counts.cookieGetAll, 0);
  assert.equal(counts.cookieRemove, 0);
});

test("auto-clean verification reports silent survivors as partial", async () => {
  const cookies = [];
  for (let i = 0; i < 5; i++) {
    cookies.push({ name: `c${i}`, value: "v", domain: "shop.example.com", path: "/" });
  }
  const { listeners, store, jar, api } = loadBackground({
    settings: { "crumboff.settings.v1": { autoCleanHosts: [{ host: "shop.example.com" }], protectedCookies: [] } },
    cookies,
    permissionsGranted: true,
  });
  const origRemove = api.cookies.remove;
  api.cookies.remove = (details, cb) => {
    if (details.name === "c2") {
      // Browser claims success but keeps the cookie (e.g. partitioned survivor).
      if (cb) { cb({ name: "c2" }); return undefined; }
      return Promise.resolve({ name: "c2" });
    }
    return origRemove(details, cb);
  };
  listeners.updated(7, { url: "https://shop.example.com/" }, { id: 7, url: "https://shop.example.com/" });
  listeners.removed(7, {});
  await flush(); await flush();
  assert.ok(jar.some((c) => c.name === "c2"), "survivor stays in jar");
  const history = store.get("crumboff.history.v1") || [];
  assert.equal(history.length, 1);
  assert.equal(history[0].statuses.cookies, "partial");
  assert.equal(history[0].cookiesDeleted, 4);
});

test("enabling auto-clean seeds already-open tabs and clears hosts when disabled", async () => {
  const sharedStore = new Map(Object.entries({
    "crumboff.settings.v1": { autoCleanHosts: [], protectedCookies: [] },
  }));
  const sharedSession = new Map();
  const cookies = [{ name: "track", value: "t", domain: "shop.example.com", path: "/" }];
  const { listeners, jar, counts } = loadBackground({
    sharedStore,
    cookies,
    permissionsGranted: true,
    withSession: true,
    sharedSession,
    tabs: [{ id: 5, url: "https://shop.example.com/cart", active: true }],
  });
  // Popup saves auto-clean rules: background wakes via storage.onChanged.
  listeners.storageChanged({ "crumboff.settings.v1": { newValue: { autoCleanHosts: [{ host: "shop.example.com" }], protectedCookies: [] } } }, "local");
  await flush();
  assert.ok(sharedSession.get("crumboff.tabHosts.v1") && sharedSession.get("crumboff.tabHosts.v1")["5"] === "shop.example.com");
  listeners.removed(5, {});
  await flush(); await flush();
  assert.deepEqual(jar, [], "open tab cookie cleaned without a prior URL update");
  // Turning rules off drops tracker state instead of retaining it.
  listeners.storageChanged({ "crumboff.settings.v1": { newValue: { autoCleanHosts: [], protectedCookies: [] } } }, "local");
  await flush();
  assert.ok(!sharedSession.has("crumboff.tabHosts.v1"), "host map removed when auto-clean is disabled");
  assert.ok(counts.sessionRemove >= 1);
});

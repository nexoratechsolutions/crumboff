import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

// Drive the classic background script in a vm context with a stub chrome.
function loadBackground({ settings, cookies, sharedStore, sharedJar }) {
  const listeners = {};
  const store = sharedStore || new Map(Object.entries(settings || {}));
  const jar = sharedJar || cookies.map((c) => ({ ...c, storeId: "0" }));
  const chrome = {
    runtime: {
      lastError: null,
      onInstalled: { addListener: (fn) => { listeners.installed = fn; } },
    },
    storage: {
      local: {
        get(key, cb) {
          const out = {};
          if (store.has(key)) out[key] = store.get(key);
          if (cb) { cb(out); return undefined; }
          return Promise.resolve(out);
        },
        set(obj, cb) {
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
        const domain = (query.domain || "").toLowerCase();
        const out = jar.filter((c) => {
          const d = c.domain.replace(/^\./, "").toLowerCase();
          return d === domain || d.endsWith("." + domain);
        });
        if (cb) { cb(out); return undefined; }
        return Promise.resolve(out);
      },
      remove(details, cb) {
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
  const sandbox = { chrome, console, URL, Promise, Date, JSON, Object, Array, Math };
  sandbox.globalThis = sandbox;
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src", "background", "background.js"), "utf8");
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox);
  return { listeners, store, jar };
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
  const { listeners, store, jar } = loadBackground({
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

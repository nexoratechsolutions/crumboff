// Page-side storage operations, injected into the active tab with
// scripting.executeScript({ func }).
//
// IMPORTANT: every function below is serialized and executed IN THE PAGE.
// They must be completely self-contained: no imports, no closures over
// extension code. Each touches only globals of the page it runs in, which
// guarantees origin isolation: injected code can only ever affect the
// origin of the tab it runs in.
// They are also directly callable from Node tests against fake globals.

import { B } from "../shared/browser-api.js";

/* ---- Injected page functions (self-contained; do not add references) ---- */

function pageInspectStorage(options) {
  var includeKeys = !!(options && options.includeKeys);
  var out = {
    origin: location.origin,
    supported: {},
    counts: {},
    localEntries: null,
    localBytesApprox: 0,
  };
  try {
    out.supported.localStorage = true;
    out.counts.localStorage = localStorage.length;
    // Reading every value just to size counts-only inspections is the
    // expensive part on sites with megabytes of Local Storage. Only
    // pay it when the caller asked for keys (the Local Storage view).
    if (includeKeys) {
      var bytes = 0;
      var entries = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        // The page can mutate storage mid-iteration; key(i) may go null.
        var ks = k === null ? "" : k;
        var v = k === null ? "" : (localStorage.getItem(k) || "");
        bytes += (ks.length + v.length) * 2;
        if (k !== null) {
          entries.push({ key: k, value: v.length > 240 ? v.slice(0, 240) : v, truncated: v.length > 240, bytes: (ks.length + v.length) * 2 });
        }
      }
      out.localBytesApprox = bytes;
      out.localEntries = entries;
    }
  } catch (e) { out.supported.localStorage = false; out.counts.localStorage = null; }
  try {
    out.supported.sessionStorage = true;
    out.counts.sessionStorage = sessionStorage.length;
  } catch (e) { out.supported.sessionStorage = false; out.counts.sessionStorage = null; }
  try {
    if (typeof indexedDB !== "undefined" && indexedDB.databases) {
      out.supported.indexedDB = true;
      out.counts.indexedDB = null; // filled async below is not possible in sync func; see pageInspectIndexedDB
    } else { out.supported.indexedDB = false; out.counts.indexedDB = null; }
  } catch (e) { out.supported.indexedDB = false; }
  try {
    if (typeof caches !== "undefined") { out.supported.cacheStorage = true; out.counts.cacheStorage = null; }
    else { out.supported.cacheStorage = false; out.counts.cacheStorage = null; }
  } catch (e) { out.supported.cacheStorage = false; }
  try {
    if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) { out.supported.serviceWorkers = true; out.counts.serviceWorkers = null; }
    else { out.supported.serviceWorkers = false; out.counts.serviceWorkers = null; }
  } catch (e) { out.supported.serviceWorkers = false; }
  return out;
}

function pageInspectAsyncCounts() {
  // Returns a promise resolving to counts that need async APIs.
  // The three reads are independent: run them concurrently, not in
  // series (a slow IDB enumeration must not delay cache/SW counts).
  return (async function () {
    var jobs = [
      (async function () {
        try {
          if (typeof indexedDB !== "undefined" && indexedDB.databases) {
            return (await indexedDB.databases()).length;
          }
        } catch (e) { /* fall through */ }
        return null;
      })(),
      (async function () {
        try {
          if (typeof caches !== "undefined") return (await caches.keys()).length;
        } catch (e) { /* fall through */ }
        return null;
      })(),
      (async function () {
        try {
          if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
            return (await navigator.serviceWorker.getRegistrations()).length;
          }
        } catch (e) { /* fall through */ }
        return null;
      })(),
    ];
    var r = await Promise.all(jobs);
    return { indexedDB: r[0], cacheStorage: r[1], serviceWorkers: r[2] };
  })();
}

function pageClearLocalStorage() {
  var removed = 0;
  try {
    removed = localStorage.length;
    localStorage.clear();
    return { ok: localStorage.length === 0, removed: removed, remaining: localStorage.length };
  } catch (e) { return { ok: false, removed: removed, error: String(e && e.message || e) }; }
}

function pageClearSessionStorage() {
  var removed = 0;
  try {
    removed = sessionStorage.length;
    sessionStorage.clear();
    return { ok: sessionStorage.length === 0, removed: removed, remaining: sessionStorage.length };
  } catch (e) { return { ok: false, removed: removed, error: String(e && e.message || e) }; }
}

function pageDeleteLocalKey(key) {
  try {
    var existed = localStorage.getItem(key) !== null;
    localStorage.removeItem(key);
    // Goal state is "key absent". If the page already removed it,
    // existed=false with ok=true (nothing left to do), not a failure.
    return { ok: localStorage.getItem(key) === null, existed: existed };
  } catch (e) { return { ok: false, existed: false, error: String(e && e.message || e) }; }
}

function pageClearIndexedDB() {
  return (async function () {
    var deleted = 0, failed = 0;
    try {
      if (typeof indexedDB === "undefined" || !indexedDB.databases) {
        return { ok: false, deleted: 0, failed: 0, unsupported: true };
      }
      var dbs = await indexedDB.databases();
      // Global deadline across all databases. Deletes run concurrently:
      // each is time-boxed to min(3s, remaining global budget), so the
      // whole operation still always finishes within ~8s. Sequential
      // deletes made a site with many healthy databases wait out each
      // round-trip one by one.
      var deadline = Date.now() + 8000;
      var budget = Math.max(250, Math.min(3000, deadline - Date.now()));
      var outcomes = await Promise.all(dbs.map(function (db) {
        // deleteDatabase BLOCKS while the page holds connections open
        // (very common). Never wait forever: time out and report honestly.
        return new Promise(function (resolve) {
          var settled = false;
          var timer = setTimeout(function () {
            if (!settled) { settled = true; resolve(false); }
          }, budget);
          var req = indexedDB.deleteDatabase(db.name);
          req.onsuccess = function () { if (!settled) { settled = true; clearTimeout(timer); resolve(true); } };
          req.onerror = function () { if (!settled) { settled = true; clearTimeout(timer); resolve(false); } };
          req.onblocked = function () { /* handled by the timeout above */ };
        });
      }));
      for (var i = 0; i < outcomes.length; i++) {
        if (outcomes[i]) deleted++; else failed++;
      }
      var remaining = (await indexedDB.databases()).length;
      return { ok: failed === 0 && remaining === 0, deleted: deleted, failed: failed, remaining: remaining };
    } catch (e) { return { ok: false, deleted: deleted, failed: failed, error: String(e && e.message || e) }; }
  })();
}

function pageClearCacheStorage() {
  return (async function () {
    var deleted = 0, failed = 0;
    try {
      if (typeof caches === "undefined") return { ok: false, deleted: 0, failed: 0, unsupported: true };
      var keys = await caches.keys();
      var outcomes = await Promise.all(keys.map(async function (name) {
        try { return !!(await caches.delete(name)); } catch (e) { return false; }
      }));
      for (var i = 0; i < outcomes.length; i++) {
        if (outcomes[i]) deleted++; else failed++;
      }
      var remaining = (await caches.keys()).length;
      return { ok: failed === 0 && remaining === 0, deleted: deleted, failed: failed, remaining: remaining };
    } catch (e) { return { ok: false, deleted: deleted, failed: failed, error: String(e && e.message || e) }; }
  })();
}

function pageUnregisterServiceWorkers() {
  return (async function () {
    var unregistered = 0, failed = 0;
    try {
      if (!navigator.serviceWorker || !navigator.serviceWorker.getRegistrations) {
        return { ok: false, unregistered: 0, failed: 0, unsupported: true };
      }
      var regs = await navigator.serviceWorker.getRegistrations();
      var outcomes = await Promise.all(regs.map(async function (reg) {
        try { return !!(await reg.unregister()); } catch (e) { return false; }
      }));
      for (var i = 0; i < outcomes.length; i++) {
        if (outcomes[i]) unregistered++; else failed++;
      }
      var remaining = (await navigator.serviceWorker.getRegistrations()).length;
      return { ok: failed === 0 && remaining === 0, unregistered: unregistered, failed: failed, remaining: remaining };
    } catch (e) { return { ok: false, unregistered: unregistered, failed: failed, error: String(e && e.message || e) }; }
  })();
}

function pageInspectCombined(options) {
  // One injected call doing sync inspect + async counts (halves the
  // scripting round-trips of inspectPageStorage). Self-contained: the
  // sync part is inlined here on purpose (no sibling references survive
  // serialization into the page).
  return (async function () {
    var includeKeys = !!(options && options.includeKeys);
    var sync = {
      origin: location.origin,
      supported: {},
      counts: {},
      localEntries: null,
      localBytesApprox: 0,
    };
    try {
      sync.supported.localStorage = true;
      sync.counts.localStorage = localStorage.length;
      // Counts-only callers must not pay for reading every value (see
      // pageInspectStorage). Bytes/entries only when keys requested.
      if (includeKeys) {
        var bytes = 0;
        var entries = [];
        for (var i = 0; i < localStorage.length; i++) {
          var k = localStorage.key(i);
          var ks = k === null ? "" : k;
          var v = k === null ? "" : (localStorage.getItem(k) || "");
          bytes += (ks.length + v.length) * 2;
          if (k !== null) {
            entries.push({ key: k, value: v.length > 240 ? v.slice(0, 240) : v, truncated: v.length > 240, bytes: (ks.length + v.length) * 2 });
          }
        }
        sync.localBytesApprox = bytes;
        sync.localEntries = entries;
      }
    } catch (e) { sync.supported.localStorage = false; sync.counts.localStorage = null; }
    try {
      sync.supported.sessionStorage = true;
      sync.counts.sessionStorage = sessionStorage.length;
    } catch (e) { sync.supported.sessionStorage = false; sync.counts.sessionStorage = null; }
    var asyncCounts = await Promise.all([
      (async function () {
        try {
          if (typeof indexedDB !== "undefined" && indexedDB.databases) {
            return (await indexedDB.databases()).length;
          }
        } catch (e) { /* fall through */ }
        return null;
      })(),
      (async function () {
        try {
          if (typeof caches !== "undefined") return (await caches.keys()).length;
        } catch (e) { /* fall through */ }
        return null;
      })(),
      (async function () {
        try {
          if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
            return (await navigator.serviceWorker.getRegistrations()).length;
          }
        } catch (e) { /* fall through */ }
        return null;
      })(),
    ]);
    sync.counts.indexedDB = asyncCounts[0];
    sync.counts.cacheStorage = asyncCounts[1];
    sync.counts.serviceWorkers = asyncCounts[2];
    try { sync.supported.indexedDB = typeof indexedDB !== "undefined" && !!indexedDB.databases; } catch (e) { sync.supported.indexedDB = false; }
    try { sync.supported.cacheStorage = typeof caches !== "undefined"; } catch (e) { sync.supported.cacheStorage = false; }
    try { sync.supported.serviceWorkers = !!(navigator.serviceWorker && navigator.serviceWorker.getRegistrations); } catch (e) { sync.supported.serviceWorkers = false; }
    return sync;
  })();
}

/* ---- Extension-side runner ---- */

export const PAGE_TYPES = ["localStorage", "sessionStorage", "indexedDB", "cacheStorage", "serviceWorkers"];

function isUnsupportedPageError(err) {
  const m = String(err?.message || err || "").toLowerCase();
  return m.includes("cannot access") || m.includes("cannot script") ||
    m.includes("no tab") || m.includes("discarded") || m.includes("chrome://") ||
    m.includes("about:") || m.includes("extension") && m.includes("cannot");
}

async function run(tabId, func, args = []) {
  return B.executeInTab(tabId, func, args);
}

/** Race a promise against a timeout, always clearing the timer. */
function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Inspect page storage in a tab. includeKeys=true also returns local entries
 * (values truncated page-side). Never throws; returns structured status.
 */
export async function inspectPageStorage(tabId, { includeKeys = false } = {}) {
  try {
    // Single combined injection, time-boxed; falls back to the two-step
    // path if the combined result is malformed on an older engine.
    const combined = await withTimeout(
      run(tabId, pageInspectCombined, [{ includeKeys }]),
      10000, "Inspecting this page timed out.",
    ).catch(() => null);
    if (combined && combined.counts && combined.supported) {
      return {
        ok: true,
        supported: combined.supported,
        counts: combined.counts,
        localEntries: combined.localEntries ?? null,
        localBytesApprox: combined.localBytesApprox || 0,
        origin: combined.origin,
      };
    }
    const countsInspect = await run(tabId, pageInspectStorage, [{ includeKeys }]);
    let asyncCounts = { indexedDB: null, cacheStorage: null, serviceWorkers: null };
    try { asyncCounts = await run(tabId, pageInspectAsyncCounts); } catch { /* keep nulls */ }
    return {
      ok: true,
      supported: countsInspect.supported,
      counts: { ...countsInspect.counts, ...asyncCounts },
      localEntries: countsInspect.localEntries,
      localBytesApprox: countsInspect.localBytesApprox,
      origin: countsInspect.origin,
    };
  } catch (e) {
    return {
      ok: false,
      message: e?.message || "Could not inspect this page.",
      unsupported: isUnsupportedPageError(e),
    };
  }
}

const CLEAR_FUNCS = {
  localStorage: pageClearLocalStorage,
  sessionStorage: pageClearSessionStorage,
  indexedDB: pageClearIndexedDB,
  cacheStorage: pageClearCacheStorage,
  serviceWorkers: pageUnregisterServiceWorkers,
};

const PAGE_OP_TIMEOUT_MS = 15000;

/** Clear one page-storage type in a tab. Never throws, never hangs. */
export async function clearPageStorageType(tabId, type) {
  const func = CLEAR_FUNCS[type];
  if (!func) return { type, status: "unsupported", message: `Unknown storage type: ${type}` };
  try {
    const r = await withTimeout(run(tabId, func), PAGE_OP_TIMEOUT_MS,
      "Cleaning timed out. The page may be busy. Reload the page and try again.");
    if (r && r.unsupported) return { type, status: "unsupported", message: "This browser does not allow CrumbOff to clean that storage here." };
    if (r && r.ok === false) return { type, status: "error", message: r.error || "The page reported it could not fully clear this storage. A database/cache may still be in use by the open page (reload the page and try again).", detail: r };
    return { type, status: "ok", detail: r };
  } catch (e) {
    return {
      type, status: isUnsupportedPageError(e) ? "unsupported" : "error",
      message: e?.message || "Page script could not run.",
    };
  }
}

export async function deleteLocalStorageKey(tabId, key) {
  try {
    const r = await withTimeout(run(tabId, pageDeleteLocalKey, [key]), 10000,
      "Deleting that key timed out. The page may be busy.");
    return { ok: !!(r && r.ok), existed: !!(r && r.existed), message: r?.error ? "The page could not delete that key." : undefined };
  } catch {
    return { ok: false, existed: false, message: "Could not delete that key. The page may be unavailable." };
  }
}

export { pageInspectStorage, pageInspectAsyncCounts, pageInspectCombined, pageClearLocalStorage, pageClearSessionStorage, pageDeleteLocalKey, pageClearIndexedDB, pageClearCacheStorage, pageUnregisterServiceWorkers };

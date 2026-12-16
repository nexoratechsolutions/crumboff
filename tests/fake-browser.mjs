// Faithful in-memory WebExtension fake for Node tests.
// Models the behaviours CrumbOff depends on:
//  - cookies.getAll({domain}) is breadth-limited and needs host permission
//    (returns [] without it, like Chrome), partitionKey-aware remove.
//  - scripting.executeScript serializes the function (toString) and runs it
//    against the target origin's page environment only (origin isolation).
//  - permissions.contains/request with match-pattern-ish origins.

export function makeFakeStorageArea(seed = {}) {
  const m = new Map(Object.entries(seed));
  return {
    _map: m,
    get length() { return m.size; },
    key(i) { return [...m.keys()][i] ?? null; },
    getItem(k) { return m.has(k) ? m.get(k) : null; },
    setItem(k, v) { m.set(String(k), String(v)); },
    removeItem(k) { m.delete(k); },
    clear() { m.clear(); },
  };
}

export function makePageEnv(origin, opts = {}) {
  const idbDbs = new Set(opts.indexedDB ?? ["app-db", "cache-db"]);
  const cacheNames = new Set(opts.caches ?? ["v1-assets", "v1-api"]);
  const registrations = new Set();
  for (const seed of opts.serviceWorkers ?? [{ scope: origin + "/" }]) {
    const reg = { ...seed };
    reg.unregister = async () => registrations.delete(reg);
    registrations.add(reg);
  }
  return {
    origin,
    localStorage: makeFakeStorageArea(opts.localStorage ?? {}),
    sessionStorage: makeFakeStorageArea(opts.sessionStorage ?? {}),
    indexedDB: {
      async databases() { return [...idbDbs].map((name) => ({ name })); },
      deleteDatabase(name) {
        const req = {};
        queueMicrotask(() => {
          const existed = idbDbs.delete(name);
          if (existed) req.onsuccess && req.onsuccess(); else req.onerror && req.onerror();
        });
        return req;
      },
      _dbs: idbDbs,
    },
    caches: {
      async keys() { return [...cacheNames]; },
      async delete(name) { return cacheNames.delete(name); },
      _names: cacheNames,
    },
    navigator: {
      serviceWorker: {
        async getRegistrations() { return [...registrations]; },
        _regs: registrations,
      },
    },
    location: { origin },
  };
}

// Execute a page function the way chrome.scripting does: serialize via
// toString, run with ONLY the page env globals in scope.
export async function runInPageEnv(env, func, args = []) {
  const src = func.toString();
  const runner = new Function(
    "env", "src", "args",
    `with (env) { const f = eval('(' + src + ')'); return f(...args); }`
  );
  return runner(env, src, args);
}

function originPatternToRegExp(pattern) {
  // Minimal match patterns: *://*/*, scheme://host/*, *://*.domain/*
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let p = pattern;
  let scheme = "[^:/]+";
  if (p.startsWith("*://")) { scheme = "[a-z]+"; p = p.slice(5); }
  else { const i = p.indexOf("://"); if (i > 0) { scheme = esc(p.slice(0, i)); p = p.slice(i + 3); } }
  let host = esc(p.split("/")[0]);
  host = host.replace(/^\\\*\\?\./, "([^/]*\\.)?").replace(/\\\*/g, "[^/]*");
  // Match-pattern semantics: host patterns match any port.
  return new RegExp(`^${scheme}://${host}(:[0-9]+)?/`);
}

export function createFakeBrowser({ cookies = [], pages = new Map(), tabs = [], granted = true } = {}) {
  const cookieJar = cookies.map((c) => ({ ...c, storeId: c.storeId ?? "0" }));
  const grantedOrigins = new Set(granted ? ["*://*/*"] : []);
  const storageData = new Map();
  const tabById = new Map(tabs.map((t) => [t.id, t]));

  const matches = (pattern, originUrl) => {
    try { return originPatternToRegExp(pattern).test(originUrl.endsWith("/") ? originUrl : originUrl + "/"); }
    catch { return false; }
  };
  const hasGrantFor = (urlString) => {
    const url = new URL(urlString);
    for (const p of grantedOrigins) {
      if (p === "*://*/*") return true;
      if (matches(p, url.origin)) return true;
    }
    return false;
  };

  const fake = {
    runtime: { lastError: null, getURL: (p) => "chrome-extension://fake/" + p },
    _cookies: cookieJar,
    _pages: pages,
    _grants: grantedOrigins,
    tabs: {
      query(query, cb) {
        let out = [...tabById.values()];
        if (query.active) out = out.filter((t) => t._active);
        if (cb) { cb(out); return undefined; }
        return Promise.resolve(out);
      },
    },
    cookies: {
      getAll(query, cb) {
        const domain = (query?.domain || "").toLowerCase().replace(/^\[(.*)\]$/, "$1");
        const probeHost = (h) => (h.includes(":") ? `[${h}]` : h);
        let out = cookieJar.filter((c) => {
          const stripped = c.domain.replace(/^\./, "").toLowerCase();
          // Chrome requires host permission for the cookie's host.
          const probeUrl = `http://${probeHost(stripped)}/`;
          if (!hasGrantFor(probeUrl)) return false;
          if (!domain) return true;
          return stripped === domain || stripped.endsWith("." + domain) || domain.endsWith("." + stripped) && stripped === domain;
        });
        // Faithful breadth: getAll({domain}) returns that domain + subdomains.
        if (domain) {
          out = cookieJar.filter((c) => {
            const stripped = c.domain.replace(/^\./, "").toLowerCase();
            if (!hasGrantFor(`http://${probeHost(stripped)}/`)) return false;
            return stripped === domain || stripped.endsWith("." + domain);
          });
        }
        if (cb) { cb(out); return undefined; }
        return Promise.resolve(out);
      },
      remove(details, cb) {
        const done = (removed) => { if (cb) { cb(removed); return undefined; } return Promise.resolve(removed); };
        const url = new URL(details.url);
        const host = url.hostname.toLowerCase();
        const idx = cookieJar.findIndex((c) => {
          if (c.name !== details.name) return false;
          if ((details.storeId ?? c.storeId) !== c.storeId) return false;
          const stripped = c.domain.replace(/^\./, "").toLowerCase();
          const bareHost = host.replace(/^\[(.*)\]$/, "$1");
          const domainOk = bareHost === stripped || bareHost.endsWith("." + stripped);
          const pathOk = (c.path || "/") === url.pathname;
          const pk = c.partitionKey ?? null;
          const wantPk = details.partitionKey ?? null;
          const partOk = (pk === null && wantPk === null) ||
            (pk && wantPk && (pk.topLevelSite ?? "") === (wantPk.topLevelSite ?? "") &&
              !!pk.hasCrossSiteAncestor === !!wantPk.hasCrossSiteAncestor);
          return domainOk && pathOk && partOk;
        });
        if (idx < 0) return done(null);
        const [removed] = cookieJar.splice(idx, 1);
        return done(removed);
      },
    },
    permissions: {
      contains(query, cb) {
        const value = (query.origins ?? []).every((p) => grantedOrigins.has(p) || [...grantedOrigins].some((g) => g === "*://*/*"));
        if (cb) { cb(value); return undefined; }
        return Promise.resolve(value);
      },
      request(query, cb) {
        for (const p of query.origins ?? []) grantedOrigins.add(p);
        if (cb) { cb(true); return undefined; }
        return Promise.resolve(true);
      },
    },
    scripting: {
      async executeScript(details, cb) {
        const tab = tabById.get(details.target.tabId);
        const finish = (results) => { if (cb) { cb(results); return undefined; } return results; };
        if (!tab) return finish([{ error: { message: "No tab with id" } }]);
        let url;
        try { url = new URL(tab.url); } catch { return finish([{ error: { message: "Cannot access a chrome:// URL" } }]); }
        if (url.protocol !== "http:" && url.protocol !== "https:") {
          return finish([{ error: { message: `Cannot access contents of url "${tab.url}". Extension manifest must request permission.` } }]);
        }
        const env = pages.get(url.origin);
        if (!env) return finish([{ error: { message: "Cannot access contents of page. No page environment registered in fake." } }]);
        try {
          const result = await runInPageEnv(env, details.func, details.args ?? []);
          return finish([{ result }]);
        } catch (e) {
          return finish([{ error: { message: String(e?.message || e) } }]);
        }
      },
    },
    storage: {
      local: {
        get(keys, cb) {
          const wanted = Array.isArray(keys) ? keys : [keys];
          const out = {};
          for (const k of wanted) if (storageData.has(k)) out[k] = storageData.get(k);
          if (cb) { cb(out); return undefined; }
          return Promise.resolve(out);
        },
        set(obj, cb) {
          for (const [k, v] of Object.entries(obj)) storageData.set(k, v);
          if (cb) { cb(); return undefined; }
          return Promise.resolve();
        },
      },
    },
  };
  return fake;
}

export async function installFakeBrowser(fake) {
  globalThis.browser = fake;
  delete globalThis.chrome;
}

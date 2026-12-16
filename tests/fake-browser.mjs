// Faithful in-memory WebExtension fake for Node tests.
// Models the behaviours CrumbOff depends on, including confirmed engine
// quirks (see docs/TESTING.md and the Firefox runtime repro):
//  - cookies.getAll is host-permission gated and silently returns [] without
//    a host grant; activeTab grants cookies API in Chrome but NOT in Firefox
//    (activeTab allows scripting in both engines).
//  - cookies.getAll({url}) returns cookies applicable to the URL: host-only
//    plus parent-domain cookies (Domain=.example.com on sub.example.com).
//  - cookies.getAll({domain}) returns that domain + subdomains, never parent
//    domains.
//  - partitioned cookies are omitted unless the query passes partitionKey
//    ({} = any partition; topLevelSite/hasCrossSiteAncestor filter fields).
//  - firstPartyDomain requirement mode (requireFirstPartyDomain option):
//    getAll throws synchronously an Error mentioning firstPartyDomain when
//    the query lacks own-property firstPartyDomain (models Firefox
//    First-Party Isolation rejection per MDN; B adapter converts throw to
//    promise rejection via callApi's try/catch).
//  - storeId filters cookies when present.
//  - permissions.contains/request use match-pattern SUBSUMPTION (not string
//    equality); request rejects without a live user gesture, and a gesture
//    token is cleared at the next microtask (an await before request loses
//    the handler, like Firefox).
//  - scripting.executeScript serializes the function (toString) and runs it
//    against the target origin's page environment only (origin isolation).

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

function parsePattern(pattern) {
  if (typeof pattern !== "string") return null;
  if (pattern === "<all_urls>") return { scheme: "*", host: "*", all: true };
  const m = /^(\*|https?|file|ftp):\/\/([^/]+)(\/.*)?$/.exec(pattern);
  if (!m) return null;
  return { scheme: m[1], host: m[2].toLowerCase(), path: m[3] || "/*" };
}

function hostCovers(hostPat, host) {
  if (hostPat === "*" || hostPat === "<all_urls>") return true;
  if (hostPat.startsWith("*.")) {
    const base = hostPat.slice(2);
    return host === base || host.endsWith("." + base);
  }
  return hostPat === host;
}

function schemeCovers(grantedScheme, wantedScheme) {
  if (grantedScheme === "*") return true;
  if (wantedScheme === "*") return false;
  return grantedScheme === wantedScheme;
}

function patternCoversUrl(pattern, urlString) {
  const p = parsePattern(pattern);
  if (!p) return false;
  let u;
  try { u = new URL(urlString); } catch { return false; }
  if (p.all) return true;
  return schemeCovers(p.scheme, u.protocol.replace(":", "")) && hostCovers(p.host, u.hostname.toLowerCase());
}

function patternSubsumes(granted, requested) {
  if (granted === requested) return true;
  const g = parsePattern(granted);
  const r = parsePattern(requested);
  if (!g || !r) return false;
  if (g.all) return true;
  if (!schemeCovers(g.scheme, r.scheme)) return false;
  if (r.host.startsWith("*.")) {
    const rBase = r.host.slice(2);
    if (g.host === "*" || g.host === "<all_urls>") return true;
    if (g.host.startsWith("*.")) {
      const gBase = g.host.slice(2);
      return rBase === gBase || rBase.endsWith("." + gBase);
    }
    return false;
  }
  return hostCovers(g.host, r.host);
}

function partitionMatches(cookiePk, queryPk) {
  // partitionKey omitted/null -> only unpartitioned cookies.
  if (queryPk === undefined || queryPk === null) return cookiePk == null;
  if (typeof queryPk !== "object") return false;
  // {} matches any partition key (incl. unpartitioned); explicit fields filter.
  if (queryPk.topLevelSite !== undefined) {
    if (!cookiePk || cookiePk.topLevelSite !== queryPk.topLevelSite) return false;
  }
  if (queryPk.hasCrossSiteAncestor !== undefined) {
    if (!cookiePk || !!cookiePk.hasCrossSiteAncestor !== !!queryPk.hasCrossSiteAncestor) return false;
  }
  return true;
}

function partitionId(pk) {
  if (!pk || typeof pk !== "object") return "";
  return `${pk.topLevelSite ?? ""}|${pk.hasCrossSiteAncestor ? 1 : 0}`;
}

export function createFakeBrowser({
  cookies = [], pages = new Map(), tabs = [], granted = true,
  engine = "chrome", activeTab = false, requireFirstPartyDomain = false,
  grantedPermissions = [], rejectNonGesture = true,
} = {}) {
  const cookieJar = cookies.map((c) => ({
    ...c, storeId: c.storeId ?? "0", partitionKey: c.partitionKey ?? null,
  }));
  const grantedOrigins = new Set(granted ? ["*://*/*"] : []);
  const grantedPerms = new Set(grantedPermissions);
  const storageData = new Map();
  const tabById = new Map(tabs.map((t) => [t.id, t]));
  let gestureToken = 0;
  let gestureSeq = 0;

  const activeTabObj = tabs.find((t) => t._active);
  let activeTabUrl = null;
  try { activeTabUrl = activeTabObj?.url ? new URL(activeTabObj.url) : null; } catch { activeTabUrl = null; }
  const activeTabHost = activeTabUrl ? activeTabUrl.hostname.toLowerCase() : null;

  const effectiveOrigins = () => {
    const out = [...grantedOrigins];
    // Chrome's activeTab temporarily grants host access for cookies too;
    // Firefox activeTab does NOT grant cookies API / permissions.contains.
    if (activeTab && engine === "chrome" && activeTabHost) out.push(`*://${activeTabHost}/*`);
    return out;
  };
  const hasHostGrantForUrl = (urlString) => [...grantedOrigins].some((p) => patternCoversUrl(p, urlString));
  const hasHostGrantForHost = (host, secure) => {
    for (const pattern of grantedOrigins) {
      const p = parsePattern(pattern);
      if (!p) continue;
      if (!hostCovers(p.host, host)) continue;
      if (p.scheme === "*") return true;
      if (p.scheme === "https") return true;
      if (p.scheme === "http" && !secure) return true;
    }
    return false;
  };
  const activeTabCoversHost = (host) => !!(activeTab && engine === "chrome" && activeTabHost && activeTabHost === host);
  const hasCookieAccessForHost = (host, secure) => hasHostGrantForHost(host, secure) || activeTabCoversHost(host);
  const hasCookieAccessForUrl = (urlString) => {
    if (hasHostGrantForUrl(urlString)) return true;
    if (activeTab && engine === "chrome" && activeTabUrl) {
      try {
        const u = new URL(urlString);
        return u.hostname.toLowerCase() === activeTabUrl.hostname.toLowerCase() &&
          u.protocol === activeTabUrl.protocol;
      } catch { return false; }
    }
    return false;
  };

  const matchesUrl = (c, urlString) => {
    let u;
    try { u = new URL(urlString); } catch { return false; }
    const host = u.hostname.toLowerCase().replace(/^\[(.*)\]$/, "$1");
    const stripped = c.domain.replace(/^\./, "").toLowerCase().replace(/^\[(.*)\]$/, "$1");
    if (c.hostOnly && stripped !== host) return false;
    const domainOk = host === stripped || host.endsWith("." + stripped);
    if (!domainOk) return false;
    if (c.secure && u.protocol !== "https:") return false;
    const cpath = c.path || "/";
    const pathname = u.pathname || "/";
    if (cpath !== "/") {
      const prefix = cpath.endsWith("/") ? cpath : cpath + "/";
      if (pathname !== cpath && !pathname.startsWith(prefix)) return false;
    }
    // Partition key in the URL query: when a query supplies url, partitioned
    // cookies require partitionKey supplied by the caller (handled by
    // partitionMatches in getAll); top-level site compatibility ignored here.
    return true;
  };

  const matchesDomain = (c, domainRaw) => {
    const domain = String(domainRaw || "").toLowerCase().replace(/^\[(.*)\]$/, "$1");
    if (!domain) return false;
    const stripped = c.domain.replace(/^\./, "").toLowerCase().replace(/^\[(.*)\]$/, "$1");
    // Raw domain query returns the domain and its subdomains, never parents.
    return stripped === domain || stripped.endsWith("." + domain);
  };

  const respond = (cb, fn) => {
    try {
      const value = fn();
      if (cb) { cb(value); return undefined; }
      return Promise.resolve(value);
    } catch (e) {
      if (cb) { fake.runtime.lastError = { message: String(e?.message || e) }; cb(undefined); fake.runtime.lastError = null; return undefined; }
      return Promise.reject(e);
    }
  };

  const fake = {
    runtime: { lastError: null, getURL: (p) => "chrome-extension://fake/" + p },
    _cookies: cookieJar,
    _pages: pages,
    _grants: grantedOrigins,
    _permissions: grantedPerms,
    _engine: engine,
    _activeTab: activeTab,
    _requireFirstPartyDomain: requireFirstPartyDomain,
    _rejectNonGesture: rejectNonGesture,
    startGesture() {
      const token = ++gestureSeq;
      gestureToken = token;
      // Handler status is lost as soon as the handler awaits (next microtask).
      queueMicrotask(() => { if (gestureToken === token) gestureToken = 0; });
      return token;
    },
    _hasGesture() { return gestureToken > 0; },
    tabs: {
      query(query, cb) {
        let out = [...tabById.values()];
        if (query?.active) out = out.filter((t) => t._active);
        if (cb) { cb(out); return undefined; }
        return Promise.resolve(out);
      },
    },
    cookies: {
      getAll(query = {}, cb) {
        return respond(cb, () => {
          if (requireFirstPartyDomain && !(query && Object.prototype.hasOwnProperty.call(query, "firstPartyDomain"))) {
            throw new Error("Cookie API call requires firstPartyDomain when First-Party Isolation is enabled");
          }
          const out = cookieJar.filter((c) => {
            const stripped = c.domain.replace(/^\./, "").toLowerCase().replace(/^\[(.*)\]$/, "$1");
            // Host-permission gate is silent: no access -> cookie omitted.
            if (query.url !== undefined) {
              if (engine === "firefox") {
                // Firefox confirms a grant for the query URL exposes cookies
                // applicable to that URL, including parent-domain cookies
                // (Domain=.example.com on sub.example.com with only a
                // sub.example.com grant). Gate on the query URL.
                if (!hasCookieAccessForUrl(query.url)) return false;
              } else {
                // Chrome filters each cookie by host permission for the
                // cookie's own host: a sub.example.com grant alone hides
                // .example.com cookies even in a {url} query; the root-domain
                // wildcard grant (or <all_urls>) exposes them.
                if (!hasCookieAccessForHost(stripped, !!c.secure)) return false;
              }
            } else if (!hasCookieAccessForHost(stripped, !!c.secure)) {
              return false;
            }
            if (query.storeId !== undefined && query.storeId !== null &&
                String(c.storeId) !== String(query.storeId)) return false;
            if (query.name !== undefined && c.name !== query.name) return false;
            if (!partitionMatches(c.partitionKey, query.partitionKey)) return false;
            if (query.url !== undefined && !matchesUrl(c, query.url)) return false;
            if (query.domain !== undefined && !matchesDomain(c, query.domain)) return false;
            return true;
          });
          return out;
        });
      },
      set(details = {}, cb) {
        return respond(cb, () => {
          const url = String(details.url || "");
          if (!hasCookieAccessForUrl(url)) {
            throw new Error("Permission denied to set cookie " + JSON.stringify(details));
          }
          const u = new URL(url);
          const host = u.hostname.toLowerCase();
          const hasDomain = typeof details.domain === "string" && details.domain.length > 0;
          const domain = hasDomain
            ? (details.domain.startsWith(".") ? details.domain : "." + details.domain)
            : host;
          const cookie = {
            name: details.name || "",
            value: details.value ?? "",
            domain,
            hostOnly: !hasDomain,
            path: details.path || "/",
            secure: details.secure ?? (u.protocol === "https:"),
            httpOnly: !!details.httpOnly,
            session: details.expirationDate === undefined,
            expirationDate: details.expirationDate ?? null,
            sameSite: details.sameSite || "unspecified",
            storeId: details.storeId ?? "0",
            partitionKey: details.partitionKey ?? null,
          };
          const identity = `${cookie.name}|${cookie.domain.toLowerCase()}|${cookie.path}|${cookie.storeId}|${partitionId(cookie.partitionKey)}`;
          const idx = cookieJar.findIndex((c) =>
            `${c.name}|${c.domain.toLowerCase()}|${c.path}|${c.storeId ?? ""}|${partitionId(c.partitionKey)}` === identity);
          if (idx >= 0) cookieJar[idx] = cookie; else cookieJar.push(cookie);
          return { ...cookie };
        });
      },
      remove(details = {}, cb) {
        return respond(cb, () => {
          const url = String(details.url || "");
          if (!hasCookieAccessForUrl(url)) return null;
          let u;
          try { u = new URL(url); } catch { return null; }
          const host = u.hostname.toLowerCase().replace(/^\[(.*)\]$/, "$1");
          const idx = cookieJar.findIndex((c) => {
            if (c.name !== details.name) return false;
            if (details.storeId !== undefined && String(details.storeId) !== String(c.storeId)) return false;
            const stripped = c.domain.replace(/^\./, "").toLowerCase().replace(/^\[(.*)\]$/, "$1");
            if (c.hostOnly && stripped !== host) return false;
            const domainOk = host === stripped || host.endsWith("." + stripped);
            if (!domainOk) return false;
            const cpath = c.path || "/";
            const pathname = u.pathname || "/";
            if (cpath !== pathname) return false;
            if (c.partitionKey != null && details.partitionKey === undefined) return false;
            if (!partitionMatches(c.partitionKey, details.partitionKey)) return false;
            return true;
          });
          if (idx < 0) return null;
          const [removed] = cookieJar.splice(idx, 1);
          return removed;
        });
      },
    },
    permissions: {
      contains(query = {}, cb) {
        return respond(cb, () => {
          const origins = effectiveOrigins();
          const originsOk = (query.origins ?? []).every((p) => origins.some((g) => patternSubsumes(g, p)));
          const permsOk = (query.permissions ?? []).every((p) => grantedPerms.has(p));
          return originsOk && permsOk;
        });
      },
      request(query = {}, cb) {
        return respond(cb, () => {
          if (rejectNonGesture && !(gestureToken > 0)) {
            throw new Error("permissions.request may only be called from a user input handler");
          }
          for (const p of query.origins ?? []) grantedOrigins.add(p);
          for (const p of query.permissions ?? []) grantedPerms.add(p);
          return true;
        });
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
        // scripting needs host permission OR activeTab (both engines).
        const allowedByActiveTab = activeTab && !!tab._active;
        if (!hasHostGrantForUrl(tab.url) && !allowedByActiveTab) {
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

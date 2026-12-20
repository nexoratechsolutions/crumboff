// Dev-only preview mock for the real CrumbOff popup/options pages.
// Served by scripts/preview.mjs and injected into popup.html/options.html at
// request time. It is never part of the extension build (src/ is untouched).
(() => {
  const params = new URLSearchParams(location.search);
  const scenario = params.get("scenario") || "main";
  const page = location.pathname.includes("/options/") ? "options" : "popup";
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const nowSec = () => Math.floor(Date.now() / 1000);
  const inDays = (days) => nowSec() + Math.round(days * 86400);

  const SETTINGS_KEY = "crumboff.settings.v1";
  const LAST_CLEANUP_KEY = "crumboff.lastCleanup.v1";
  const HISTORY_KEY = "crumboff.history.v1";

  const SITE_URL = "https://app.acme.dev/dashboard/overview?tab=storage#recent";
  const HOST = "app.acme.dev";
  const PARENT = ".acme.dev";

  const cookieDefaults = {
    path: "/",
    secure: true,
    httpOnly: false,
    sameSite: "lax",
    storeId: "0",
    partitionKey: null,
  };

  function makeCookie(overrides) {
    return {
      ...cookieDefaults,
      domain: HOST,
      session: overrides.expirationDate === undefined,
      ...overrides,
    };
  }

  const ALL_COOKIES = [
    makeCookie({
      name: "__Host-next-auth.csrf-token",
      value: "7f3a9c1e5b2d48f0a6c3e9b1d4f7a2c8e5b0d3f6a9c2e7b4d1f8a3c6e9b2d5f0",
      domain: HOST,
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "lax",
      expirationDate: inDays(1),
    }),
    makeCookie({
      name: "__Secure-next-auth.session-token",
      value: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyXzgyNzE0Iiwib3JnIjoiYWNtZS1sYWJzIn0.5xQ9m2Lr8vN1pT7wKc3Yb6Hd0Zs4Gf",
      domain: HOST,
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "lax",
      expirationDate: inDays(30),
    }),
    makeCookie({
      name: "_ga",
      value: "GA1.1.1483920471.1734567890",
      domain: PARENT,
      path: "/",
      secure: false,
      sameSite: "lax",
      expirationDate: inDays(400),
    }),
    makeCookie({
      name: "_gid",
      value: "GA1.1.982731045.1766102400",
      domain: PARENT,
      path: "/",
      secure: false,
      sameSite: "lax",
      expirationDate: inDays(2),
    }),
    makeCookie({
      name: "intercom-id-jbc25znt",
      value: "b4e1c8a2-7d3f-4a91-9c6e-2f8d5a1b7c3e",
      domain: PARENT,
      path: "/",
      secure: true,
      httpOnly: false,
      sameSite: "lax",
      expirationDate: inDays(300),
    }),
    makeCookie({
      name: "intercom-session-jbc25znt",
      value: "dGhpcyBpcyBhIHNhbXBsZSBzZXNzaW9uIHRva2VuIGZvciBwcmV2aWV3",
      domain: PARENT,
      path: "/",
      secure: true,
      httpOnly: false,
      sameSite: "lax",
      expirationDate: inDays(7),
    }),
    makeCookie({
      name: "OptanonConsent",
      value: "isGpcEnabled=0&datestamp=Sat+Dec+19+2026+16%3A32%3A11+GMT%2B0000&version=202410.1.0&isIABGlobal=false&hosts=&consentId=8c2f4e1a-3b7d-4f9e-a2c6-5d1b8e3f7a90&interactionCount=2&landingPath=NotLandingPage&groups=C0001%3A1%2CC0002%3A1%2CC0003%3A0%2CC0004%3A0",
      domain: PARENT,
      path: "/",
      secure: true,
      httpOnly: false,
      sameSite: "lax",
      expirationDate: inDays(180),
    }),
    makeCookie({
      name: "__cf_bm",
      value: "Bx9kQ2mN7vR4pL1sT8wY3cF6hJ0dG5zA2eU7iO4rK9nM1bV6x",
      domain: PARENT,
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "no_restriction",
      expirationDate: inDays(0.02),
    }),
    makeCookie({
      name: "AWSALB",
      value: "9Kx2mP7vQ4rL1sT8wY3cF6hJ0dG5zA2eU7iO4rK9nM1bV6xQ2mP7vR4pL1sT8wY3cF6hJ0dG5zA2eU7iO4rK9nM1bV6x",
      domain: HOST,
      path: "/",
      secure: false,
      httpOnly: false,
      sameSite: "lax",
      session: true,
    }),
    makeCookie({
      name: "session_id",
      value: "s%3A8f2c4e1a-6b9d-4a3f-9e7c-1d5b2a8f4c6e.Kq7xN2mL9vR4pT1sW8yB3cF6hJ0dG5z",
      domain: HOST,
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "lax",
      session: true,
    }),
    makeCookie({
      name: "prefs",
      value: "compact=1&theme=dark&sidebar=collapsed&tableDensity=comfortable&timezone=Europe%2FLondon&currency=USD&language=en-GB&onboardingStep=7",
      domain: PARENT,
      path: "/",
      secure: true,
      httpOnly: false,
      sameSite: "lax",
      expirationDate: inDays(365),
    }),
    makeCookie({
      name: "ab_variant",
      value: "checkout-layout-v3:variant-b:experiment-2026-q4",
      domain: HOST,
      path: "/",
      secure: true,
      httpOnly: false,
      sameSite: "strict",
      expirationDate: inDays(90),
    }),
    makeCookie({
      name: "cart_id",
      value: "cart_01J8Z3K4M5N6P7Q8R9S0T1U2V3",
      domain: HOST,
      path: "/checkout",
      secure: true,
      httpOnly: false,
      sameSite: "lax",
      expirationDate: inDays(14),
    }),
    makeCookie({
      name: "__Host-cdp_session",
      value: "partitioned-preview-token-4f8a2c9e1b7d3a6f",
      domain: HOST,
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "no_restriction",
      expirationDate: inDays(10),
      partitionKey: { topLevelSite: "https://app.acme.dev", hasCrossSiteAncestor: false },
    }),
    makeCookie({
      name: "legacy_tracker_id",
      value: "LT-9928172635-01",
      domain: ".ads.acme.dev",
      path: "/",
      secure: false,
      httpOnly: false,
      sameSite: "lax",
      expirationDate: inDays(60),
    }),
  ];

  const MAIN_COOKIES = ALL_COOKIES.filter((c) =>
    ["__Host-next-auth.csrf-token", "__Secure-next-auth.session-token", "_ga", "session_id", "prefs", "ab_variant"].includes(c.name));

  const ALL_LOCAL = [
    { key: "persist:root", value: JSON.stringify({ user: { id: "user_82714", org: "acme-labs", plan: "team" }, ui: { theme: "dark", density: "comfortable" }, featureFlags: { newCheckout: true, bulkExport: false } }) },
    { key: "auth0.CLIENT_ID.auth0spa.idToken", value: "eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJodHRwczovL2FjbWUtZGV2LnVzLmF1dGgwLmNvbS8iLCJzdWIiOiJhdXRoMHw2NzI4MTkiLCJhdWQiOlsiaHR0cHM6Ly9hcGkuYWNtZS5kZXYiXSwiZXhwIjoyMDAwMDAwMDAwfQ.preview-signature-not-a-real-token", truncated: true },
    { key: "feature-flags-v2", value: JSON.stringify({ newCheckout: true, aiSummary: false, compactNav: true, usageMeter: "v2" }) },
    { key: "cart:guest:01J8Z3K4M5N6", value: JSON.stringify([{ sku: "ACME-PRO-ANNUAL", qty: 1 }, { sku: "ACME-ADDON-SSO", qty: 2 }]) },
    { key: "onboarding.progress", value: "{\"completed\":[\"profile\",\"workspace\",\"invite\"],\"skipped\":[\"billing\"],\"step\":4}" },
    { key: "lastRoute", value: "/dashboard/overview?tab=storage" },
    { key: "sidebar:collapsed", value: "true" },
    { key: "tableDensity", value: "comfortable" },
    { key: "notifications:read", value: "[\"n_1024\",\"n_1021\",\"n_998\",\"n_977\"]" },
    { key: "theme", value: "dark" },
    { key: "sessionPing", value: "1766102400" },
    { key: "emptyDraft", value: "" },
  ];

  const MAIN_LOCAL = ALL_LOCAL.slice(0, 6);

  const pageConfigs = {
    main: {
      url: SITE_URL,
      cookies: MAIN_COOKIES,
      permissionGranted: true,
      local: MAIN_LOCAL,
      session: 3,
      idb: 2,
      cache: 4,
      sw: 1,
      showValues: false,
      protectedCookies: [],
      channel: null,
      pageError: null,
      lastCleanup: {
        at: new Date(Date.now() - 18 * 3600 * 1000).toISOString(),
        scopeLabel: "cookies this site sends (app.acme.dev + parent-domain cookies)",
        host: HOST,
      },
    },
    export: {
      url: SITE_URL,
      cookies: MAIN_COOKIES,
      permissionGranted: true,
      local: MAIN_LOCAL,
      session: 3,
      idb: 2,
      cache: 4,
      sw: 1,
      showValues: false,
      protectedCookies: [],
      channel: "export",
      lastCleanup: null,
    },
    cookies: {
      url: SITE_URL,
      cookies: ALL_COOKIES,
      permissionGranted: true,
      local: MAIN_LOCAL,
      session: 3,
      idb: 2,
      cache: 4,
      sw: 1,
      showValues: false,
      protectedCookies: [{ name: "__Secure-next-auth.session-token", domain: HOST }],
      channel: "cookies",
      lastCleanup: null,
    },
    "cookies-values": {
      url: SITE_URL,
      cookies: ALL_COOKIES,
      permissionGranted: true,
      local: MAIN_LOCAL,
      session: 3,
      idb: 2,
      cache: 4,
      sw: 1,
      showValues: true,
      protectedCookies: [{ name: "__Secure-next-auth.session-token", domain: HOST }],
      channel: "cookies",
      lastCleanup: null,
    },
    local: {
      url: SITE_URL,
      cookies: MAIN_COOKIES,
      permissionGranted: true,
      local: ALL_LOCAL,
      session: 3,
      idb: 2,
      cache: 4,
      sw: 1,
      showValues: false,
      protectedCookies: [],
      channel: "local",
      lastCleanup: null,
    },
    empty: {
      url: SITE_URL,
      cookies: [],
      permissionGranted: true,
      local: [],
      session: 0,
      idb: 0,
      cache: 0,
      sw: 0,
      showValues: false,
      protectedCookies: [],
      channel: null,
      lastCleanup: null,
    },
    permission: {
      url: SITE_URL,
      cookies: MAIN_COOKIES,
      permissionGranted: false,
      local: MAIN_LOCAL,
      session: 3,
      idb: 2,
      cache: 4,
      sw: 1,
      showValues: false,
      protectedCookies: [],
      channel: null,
      lastCleanup: null,
    },
    blocked: {
      url: SITE_URL,
      cookies: MAIN_COOKIES,
      permissionGranted: true,
      local: MAIN_LOCAL,
      session: 3,
      idb: 2,
      cache: 4,
      sw: 1,
      showValues: false,
      protectedCookies: [],
      channel: null,
      pageError: "Cannot access contents of the page. Extension manifest must request permission to access this host.",
      lastCleanup: null,
    },
    // Internal stress case: domain scope + missing permission + blocked page + last cleanup.
    edge: {
      url: SITE_URL,
      cookies: MAIN_COOKIES,
      permissionGranted: false,
      local: MAIN_LOCAL,
      session: 3,
      idb: 2,
      cache: 4,
      sw: 1,
      showValues: false,
      protectedCookies: [],
      channel: null,
      pageError: "Cannot access contents of the page. Extension manifest must request permission to access this host.",
      lastCleanup: {
        at: new Date(Date.now() - 18 * 3600 * 1000).toISOString(),
        scopeLabel: "the entire domain acme.dev and all of its subdomains (tab: https://app.acme.dev)",
        host: HOST,
      },
    },
    restricted: {
      url: "chrome://extensions/",
      cookies: [],
      permissionGranted: true,
      local: [],
      session: 0,
      idb: 0,
      cache: 0,
      sw: 0,
      showValues: false,
      protectedCookies: [],
      channel: null,
      lastCleanup: null,
    },
  };

  const config = pageConfigs[scenario] || pageConfigs.main;
  const isRestricted = scenario === "restricted";

  const freshSettings = () => ({
    defaultScope: scenario === "edge" ? "domain" : "origin",
    presetOnOpen: "all",
    confirmBeforeClean: true,
    showCookieValues: page === "options" ? false : !!config.showValues,
    exportIncludeCookieValues: scenario === "export" || page === "options",
    accent: params.get("accent") || "amber",
    protectedCookies: page === "options" && scenario === "main"
      ? [{ name: "__Secure-next-auth.session-token", domain: HOST }]
      : config.protectedCookies.map((p) => ({ ...p })),
    autoCleanHosts: page === "options" ? [{ host: "billing.acme.dev" }] : [],
  });

  const freshHistory = () => (page === "options"
    ? [
        { at: new Date(Date.now() - 2 * 3600 * 1000).toISOString(), scopeLabel: "app.acme.dev", host: HOST, types: ["cookies", "localStorage"], statuses: { cookies: "ok", localStorage: "ok" } },
        { at: new Date(Date.now() - 26 * 3600 * 1000).toISOString(), scopeLabel: "the entire domain acme.dev and all of its subdomains (tab: https://app.acme.dev)", host: HOST, types: ["cookies"], statuses: { cookies: "ok" } },
        { at: new Date(Date.now() - 3 * 86400 * 1000).toISOString(), scopeLabel: "docs.acme.dev", host: "docs.acme.dev", types: ["localStorage", "cacheStorage"], statuses: { localStorage: "ok", cacheStorage: "ok" } },
      ]
    : []);

  const previewState = {
    settings: freshSettings(),
    lastCleanup: config.lastCleanup ? { ...config.lastCleanup } : null,
    history: freshHistory(),
    cookies: config.cookies.map((c) => ({ ...c })),
    permissionGranted: !!config.permissionGranted,
    local: config.local.map((e) => ({ ...e })),
    sessionEntries: config.session > 0 ? [
      { key: "checkout:step", value: "payment" },
      { key: "draft:order", value: "{\"items\":2,\"coupon\":\"WELCOME10\"}" },
      { key: "tab:started", value: "1766102400" },
    ].slice(0, config.session) : [],
    idbDbs: [
      { name: "acme-app", version: 3 },
      { name: "acme-analytics", version: 1 },
    ].slice(0, config.idb || 0),
    cacheInfo: [
      { name: "acme-assets-v4", urls: ["https://app.acme.dev/static/app.js", "https://app.acme.dev/static/app.css"] },
      { name: "acme-api-v2", urls: ["https://app.acme.dev/api/me", "https://app.acme.dev/api/notifications"] },
      { name: "next-image", urls: ["https://app.acme.dev/_next/image?url=%2Fhero.png"] },
      { name: "fonts", urls: ["https://app.acme.dev/fonts/inter.woff2"] },
    ].slice(0, config.cache || 0),
    swInfo: config.sw > 0 ? [
      { scope: "https://app.acme.dev/", active: { scriptURL: "https://app.acme.dev/sw.js", state: "activated" }, installing: null, waiting: null },
    ] : [],
    session: config.session,
    idb: config.idb,
    cache: config.cache,
    sw: config.sw,
    pageError: config.pageError,
    tab: {
      id: 42,
      url: config.url,
      title: isRestricted ? "Extensions" : "Acme Labs - Overview",
      favIconUrl: "",
      active: true,
      currentWindow: true,
    },
  };

  const clone = (v) => JSON.parse(JSON.stringify(v));

  function storageData() {
    const out = { [SETTINGS_KEY]: clone(previewState.settings) };
    if (previewState.lastCleanup) out[LAST_CLEANUP_KEY] = clone(previewState.lastCleanup);
    if (previewState.history.length) out[HISTORY_KEY] = clone(previewState.history);
    return out;
  }

  function delayed(fn, value, ms = 90) {
    setTimeout(() => fn(value), ms);
  }

  function cookieHost(c) {
    return String(c.domain || "").replace(/^\./, "").toLowerCase();
  }

  function hostMatchesCookie(host, c) {
    const h = String(host || "").toLowerCase();
    const d = cookieHost(c);
    return c.domain.startsWith(".") ? (h === d || h.endsWith("." + d)) : h === d;
  }

  function matchesQuery(c, query) {
    if (query.url) {
      let u;
      try { u = new URL(query.url); } catch { return false; }
      if (!hostMatchesCookie(u.hostname, c)) return false;
      const path = u.pathname || "/";
      const cp = c.path || "/";
      if (!(path === cp || path.startsWith(cp.endsWith("/") ? cp : cp + "/"))) return false;
      return true;
    }
    if (query.domain) {
      const d = cookieHost(c);
      const wanted = String(query.domain).toLowerCase();
      return d === wanted || d.endsWith("." + wanted);
    }
    return true;
  }

  function samePartition(a, b) {
    if (!a && !b) return true;
    if (!a || !b) return false;
    return (a.topLevelSite || "") === (b.topLevelSite || "") &&
      !!a.hasCrossSiteAncestor === !!b.hasCrossSiteAncestor;
  }

  function pageSnapshot(includeKeys) {
    if (previewState.pageError) return { error: previewState.pageError };
    const localEntries = previewState.local.map((e) => {
      const truncated = e.truncated || e.value.length > 240;
      return {
        key: e.key,
        value: e.value.length > 240 ? e.value.slice(0, 240) : e.value,
        truncated,
        bytes: (e.key.length + e.value.length) * 2,
      };
    });
    const localBytes = localEntries.reduce((sum, e) => sum + e.bytes, 0);
    return {
      origin: isRestricted ? "null" : "https://app.acme.dev",
      supported: { localStorage: true, sessionStorage: true, indexedDB: true, cacheStorage: true, serviceWorkers: true },
      counts: {
        localStorage: localEntries.length,
        sessionStorage: previewState.session,
        indexedDB: previewState.idb,
        cacheStorage: previewState.cache,
        serviceWorkers: previewState.sw,
      },
      localEntries: includeKeys ? localEntries : null,
      localBytesApprox: includeKeys ? localBytes : 0,
    };
  }

  function pageClearResult(fnName, args) {
    if (previewState.pageError) return { error: previewState.pageError };
    if (fnName === "pageClearLocalStorage") {
      const removed = previewState.local.length;
      previewState.local = [];
      return { result: { ok: true, removed, remaining: 0 } };
    }
    if (fnName === "pageClearSessionStorage") {
      const removed = previewState.session;
      previewState.session = 0;
      previewState.sessionEntries = [];
      return { result: { ok: true, removed, remaining: 0 } };
    }
    if (fnName === "pageClearIndexedDB") {
      const removed = previewState.idb;
      previewState.idb = 0;
      previewState.idbDbs = [];
      return { result: { ok: true, deleted: removed, failed: 0, remaining: 0 } };
    }
    if (fnName === "pageClearCacheStorage") {
      const removed = previewState.cache;
      previewState.cache = 0;
      previewState.cacheInfo = [];
      return { result: { ok: true, deleted: removed, failed: 0, remaining: 0 } };
    }
    if (fnName === "pageUnregisterServiceWorkers") {
      const removed = previewState.sw;
      previewState.sw = 0;
      previewState.swInfo = [];
      return { result: { ok: true, unregistered: removed, failed: 0, remaining: 0 } };
    }
    if (fnName === "pageDeleteLocalKey") {
      const key = args && args[0];
      const before = previewState.local.length;
      previewState.local = previewState.local.filter((e) => e.key !== key);
      return { result: { ok: true, existed: previewState.local.length < before } };
    }
    if (fnName === "pageReadLocalKey") {
      const key = args && args[0];
      const entry = previewState.local.find((e) => e.key === key);
      return { result: { ok: true, existed: !!entry, value: entry ? String(entry.value) : "" } };
    }
    if (fnName === "pageExportLocalStorage" || fnName === "pageExportSessionStorage") {
      const src = fnName === "pageExportLocalStorage" ? previewState.local : previewState.sessionEntries;
      const entries = src.map((e) => ({ key: e.key, value: String(e.value ?? ""), bytes: (e.key.length + String(e.value ?? "").length) * 2 }));
      const totalBytes = entries.reduce((sum, e) => sum + e.bytes, 0);
      return { result: { ok: true, entries, totalBytes } };
    }
    if (fnName === "pageExportIndexedDB") {
      return { result: { ok: true, databases: previewState.idbDbs.map((d) => ({ ...d })) } };
    }
    if (fnName === "pageExportCacheStorage") {
      return { result: { ok: true, caches: previewState.cacheInfo.map((c) => ({ name: c.name, urls: [...c.urls] })) } };
    }
    if (fnName === "pageExportServiceWorkers") {
      return { result: { ok: true, registrations: clone(previewState.swInfo) } };
    }
    return null;
  }

  const chrome = {
    runtime: {
      lastError: null,
      getManifest() { return { version: "1.0.2" }; },
      getURL(path) {
        return "/src/" + String(path || "").replace(/^\/+/, "");
      },
      openOptionsPage(cb) {
        setTimeout(() => {
          window.open("/src/options/options.html", "_blank");
          if (cb) cb();
        }, 30);
        return undefined;
      },
    },
    storage: {
      local: {
        get(keys, cb) {
          const data = storageData();
          let out = data;
          if (typeof keys === "string") out = { [keys]: data[keys] };
          else if (Array.isArray(keys)) {
            out = {};
            for (const k of keys) if (k in data) out[k] = data[k];
          }
          delayed(cb, clone(out));
          return undefined;
        },
        set(obj, cb) {
          for (const [k, v] of Object.entries(obj || {})) {
            if (k === SETTINGS_KEY) previewState.settings = clone(v);
            else if (k === LAST_CLEANUP_KEY) previewState.lastCleanup = v ? clone(v) : null;
            else if (k === HISTORY_KEY) previewState.history = clone(v || []);
          }
          delayed(cb, undefined, 30);
          return undefined;
        },
      },
    },
    tabs: {
      query(query, cb) {
        delayed(cb, [clone(previewState.tab)]);
        return undefined;
      },
    },
    cookies: {
      getAll(query, cb) {
        const out = previewState.cookies.filter((c) => matchesQuery(c, query || {}));
        delayed(cb, clone(out), 120);
        return undefined;
      },
      remove(details, cb) {
        let host = "";
        let path = "/";
        try {
          const u = new URL(details.url);
          host = u.hostname.toLowerCase();
          path = u.pathname || "/";
        } catch { /* keep defaults */ }
        const idx = previewState.cookies.findIndex((c) =>
          c.name === details.name &&
          cookieHost(c) === host &&
          (c.path || "/") === path &&
          (!details.partitionKey ? true : samePartition(c.partitionKey, details.partitionKey)));
        if (idx < 0) { delayed(cb, null, 40); return undefined; }
        const [removed] = previewState.cookies.splice(idx, 1);
        delayed(cb, { name: removed.name, url: details.url }, 40);
        return undefined;
      },
    },
    permissions: {
      contains(query, cb) {
        const origins = query && Array.isArray(query.origins) ? query.origins : [];
        const ok = origins.length === 0 || previewState.permissionGranted;
        delayed(cb, ok, 40);
        return undefined;
      },
      request(query, cb) {
        previewState.permissionGranted = true;
        delayed(cb, true, 180);
        return undefined;
      },
    },
    scripting: {
      executeScript(details, cb) {
        const fn = details && details.func;
        const name = fn && fn.name;
        const args = details && details.args ? details.args : [];
        setTimeout(() => {
          if (name === "pageInspectCombined" || name === "pageInspectStorage") {
            const snap = pageSnapshot(!!(args[0] && args[0].includeKeys));
            if (snap.error) cb([{ error: { message: snap.error } }]);
            else cb([{ result: snap }]);
            return;
          }
          if (name === "pageInspectAsyncCounts") {
            const snap = pageSnapshot(false);
            if (snap.error) {
              cb([{ error: { message: snap.error } }]);
              return;
            }
            cb([{ result: { indexedDB: snap.counts.indexedDB, cacheStorage: snap.counts.cacheStorage, serviceWorkers: snap.counts.serviceWorkers } }]);
            return;
          }
          const cleared = pageClearResult(name, args);
          if (cleared && cleared.error) cb([{ error: { message: cleared.error } }]);
          else if (cleared) cb([{ result: cleared.result }]);
          else cb([{ error: { message: `Preview mock has no handler for ${name || "that function"}.` } }]);
        }, 220);
        return undefined;
      },
    },
  };

  window.chrome = chrome;
  window.browser = chrome;
  window.__CRUMBOFF_PREVIEW__ = { scenario, page };

  // Auto-open a manager view when requested by the preview gallery.
  if (page === "popup" && config.channel) {
    const openTarget = () => {
      const busy = document.querySelector("#busyBar");
      const rows = document.querySelectorAll("#storageRows .row");
      if (!rows.length || !busy || !busy.hidden) {
        setTimeout(openTarget, 60);
        return;
      }
      if (config.channel === "export") {
        const exportBtn = document.querySelector("#exportBtn");
        if (exportBtn && !exportBtn.hidden) exportBtn.click();
        return;
      }
      const label = config.channel === "cookies" ? "Manage Cookies" : "Manage Local Storage";
      const btn = document.querySelector(`.row-detail[aria-label="${label}"]`);
      if (btn) btn.click();
    };
    const start = () => setTimeout(openTarget, 80);
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
    else start();
  }
})();

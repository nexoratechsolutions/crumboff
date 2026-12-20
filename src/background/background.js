// CrumbOff background: deliberately minimal, event-driven, no polling.
// Jobs:
//  1. Seed default settings on first install.
//  2. Opt-in auto-clean: when the user enables "clean cookies when this
//     tab closes" for a host (popup toggle, requires the optional tabs
//     permission + host cookie access for that site), delete that exact
//     host's cookies when its tab closes.
//     Listeners are registered unconditionally but only act when a rule
//     matches; there are no timers or intervals.
//     State is loaded lazily: with no auto-clean rules a worker wake
//     reads settings at most once and never reads or writes tab-host
//     state, so idle users pay almost nothing.
// Classic script (no imports): MV3 service worker in Chrome, non-persistent
// background page in Firefox.
(function () {
  var api = (typeof browser !== "undefined" ? browser : chrome);
  var SETTINGS_KEY = "crumboff.settings.v1";
  var HISTORY_KEY = "crumboff.history.v1";
  var LAST_CLEANUP_KEY = "crumboff.lastCleanup.v1";
  var HISTORY_LIMIT = 50;
  var DEFAULTS = {
    defaultScope: "origin",
    presetOnOpen: "all",
    confirmBeforeClean: true,
    showCookieValues: false,
    exportIncludeCookieValues: false,
    accent: "amber",
    protectedCookies: [],
    autoCleanHosts: [],
  };

  function call(invoke) {
    return new Promise(function (resolve, reject) {
      var settled = false;
      function done(v) { if (!settled) { settled = true; resolve(v); } }
      function fail(e) { if (!settled) { settled = true; reject(e); } }
      try {
        var r = invoke(function (v) {
          var err = api.runtime && api.runtime.lastError;
          if (err) fail(new Error(err.message || String(err)));
          else done(v);
        });
        if (r && typeof r.then === "function") r.then(done, fail);
        else if (r !== undefined) done(r);
      } catch (e) { fail(e); }
    });
  }

  /* -------- settings (cached per worker lifetime, kept fresh by onChanged) -------- */
  var settingsCache = null;
  var settingsLoadPromise = null;

  function getSettings() {
    if (settingsCache) return Promise.resolve(Object.assign({}, DEFAULTS, settingsCache));
    // Dedupe concurrent cold loads (burst of tab events on worker wake) into
    // one storage read; later events reuse the cached object.
    if (!settingsLoadPromise) {
      settingsLoadPromise = call(function (cb) { return api.storage.local.get(SETTINGS_KEY, cb); }).then(function (data) {
        var stored = (data && data[SETTINGS_KEY]) || {};
        settingsCache = Object.assign({}, DEFAULTS, stored);
      }).catch(function () { /* fall back to defaults without caching */ }).then(function () {
        settingsLoadPromise = null;
      });
    }
    return settingsLoadPromise.then(function () { return Object.assign({}, DEFAULTS, settingsCache || {}); });
  }

  function hasAutoRules(settings) {
    return !!(settings && settings.autoCleanHosts && settings.autoCleanHosts.length);
  }

  function seedDefaults() {
    return call(function (cb) { return api.storage.local.get(SETTINGS_KEY, cb); }).then(function (data) {
      if (!data || !data[SETTINGS_KEY]) {
        var obj = {};
        obj[SETTINGS_KEY] = DEFAULTS;
        return call(function (cb) { return api.storage.local.set(obj, cb); });
      }
    }).catch(function () { /* defaults also live in code */ });
  }

  if (api.runtime && api.runtime.onInstalled) {
    api.runtime.onInstalled.addListener(function (details) {
      if (details.reason === "install" || details.reason === "update") seedDefaults();
    });
  }

  /* -------- opt-in auto-clean on tab close (cookies only) -------- */
  var tabHosts = {}; // tabId -> hostname, learned from onUpdated (tabs permission)
  var HOSTS_KEY = "crumboff.tabHosts.v1";
  // MV3 service workers are terminated after idle periods, which used to
  // wipe this map: a tab learned before the nap would close afterwards
  // with no recorded host and auto-clean would silently do nothing.
  // Persist to storage.session (in-memory, survives worker restarts within
  // a browser session, cleared on browser restart so tabIds are never
  // stale across sessions); fall back to storage.local elsewhere.
  var hostsLoad = null;
  var seedPromise = null;
  var hostsWrite = null;
  var hostsWriteQueued = false;

  function stripBrackets(h) {
    return typeof h === "string" && h.charAt(0) === "[" && h.charAt(h.length - 1) === "]"
      ? h.slice(1, -1) : h;
  }

  function hostsArea() {
    try {
      var s = api.storage;
      if (s && s.session && s.session.get && s.session.set) return s.session;
      if (s && s.local && s.local.get && s.local.set) return s.local;
    } catch (e) { /* storage unavailable: memory only */ }
    return null;
  }

  function writeHostsNow() {
    var area = hostsArea();
    if (!area) return Promise.resolve();
    var obj = {};
    obj[HOSTS_KEY] = Object.assign({}, tabHosts);
    return call(function (cb) { return area.set(obj, cb); }).catch(function () { /* best-effort */ });
  }

  // Coalesce rapid tab navigations into at most one in-flight write plus
  // one queued follow-up carry the latest map, instead of one write per event.
  function persistTabHosts() {
    if (hostsWrite) {
      hostsWriteQueued = true;
      return hostsWrite;
    }
    hostsWrite = writeHostsNow().then(function flush() {
      if (hostsWriteQueued) {
        hostsWriteQueued = false;
        return writeHostsNow().then(flush);
      }
      hostsWrite = null;
    });
    return hostsWrite;
  }

  function loadTabHosts() {
    var area = hostsArea();
    if (!area) return Promise.resolve();
    return call(function (cb) { return area.get(HOSTS_KEY, cb); }).then(function (data) {
      var saved = (data && data[HOSTS_KEY]) || {};
      Object.keys(saved).forEach(function (id) {
        if (!(id in tabHosts)) tabHosts[id] = saved[id]; // events this wake win
      });
    }).catch(function () { /* memory-only */ });
  }

  function clearPersistedHosts() {
    var area = hostsArea();
    if (!area) return Promise.resolve();
    if (typeof area.remove === "function") {
      return call(function (cb) { return area.remove(HOSTS_KEY, cb); }).catch(function () {});
    }
    var obj = {};
    obj[HOSTS_KEY] = {};
    return call(function (cb) { return area.set(obj, cb); }).catch(function () {});
  }

  function clearTabHosts() {
    var wait = hostsLoad || Promise.resolve();
    tabHosts = {};
    hostsLoad = null;
    seedPromise = null;
    hostsWriteQueued = false;
    wait.then(clearPersistedHosts, clearPersistedHosts);
  }

  function rememberTabHost(tabId, urlString) {
    try {
      var u = new URL(urlString);
      if (u.protocol === "http:" || u.protocol === "https:") {
        var host = stripBrackets(u.hostname);
        if (tabHosts[tabId] !== host) {
          tabHosts[tabId] = host;
          persistTabHosts();
        }
      } else if (tabId in tabHosts) {
        // Navigated to a browser/internal page: the old site is no longer
        // in this tab, so do not auto-clean it later when the tab closes.
        delete tabHosts[tabId];
        persistTabHosts();
      }
    } catch (e) { /* ignore non-URL updates */ }
  }

  function seedOpenTabs() {
    if (!api.tabs || typeof api.tabs.query !== "function") return Promise.resolve();
    return call(function (cb) { return api.tabs.query({}, cb); }).then(function (tabs) {
      if (!Array.isArray(tabs)) return;
      var changed = false;
      tabs.forEach(function (tab) {
        if (tab && typeof tab.id === "number" && tab.url && !(tab.id in tabHosts)) {
          try {
            var u = new URL(tab.url);
            if (u.protocol === "http:" || u.protocol === "https:") {
              tabHosts[tab.id] = stripBrackets(u.hostname);
              changed = true;
            }
          } catch (e) { /* ignore */ }
        }
      });
      if (changed) persistTabHosts();
    }).catch(function () { /* no tabs permission: nothing to seed */ });
  }

  // Load persisted hosts and seed open tabs once, only when rules exist.
  function ensureHostsReady(settings) {
    if (!hasAutoRules(settings)) return Promise.resolve(false);
    if (!hostsLoad) hostsLoad = loadTabHosts();
    return hostsLoad.then(function () {
      if (!seedPromise) seedPromise = seedOpenTabs();
      return seedPromise;
    }).then(function () { return true; });
  }

  function onSettingsChanged(settings) {
    settingsCache = Object.assign({}, DEFAULTS, settings || {});
    if (!hasAutoRules(settingsCache)) {
      // Turning auto-clean off drops tracking state instead of keeping a
      // stale map/session entry for the rest of the browser session.
      clearTabHosts();
      return;
    }
    ensureHostsReady(settingsCache).catch(function () {});
  }

  function stripDot(d) { return d && d.charAt(0) === "." ? d.slice(1) : d; }
  function normHost(d) { return stripBrackets(stripDot(d || "")).toLowerCase(); }

  function isProtected(cookie, list) {
    var domain = normHost(cookie.domain || "");
    return (list || []).some(function (p) {
      return p && p.name === cookie.name && normHost(p.domain || "") === domain;
    });
  }

  function hostPermissionPattern(host) {
    var bare = normHost(host);
    var urlHost = bare.indexOf(":") !== -1 ? "[" + bare + "]" : bare;
    return "*://" + urlHost + "/*";
  }

  function hasHostCookieAccess(host) {
    // If the permissions API is unavailable, fall back to attempting the
    // query (old behaviour; may silently return [] on some engines).
    if (!api.permissions || typeof api.permissions.contains !== "function") return Promise.resolve(true);
    return call(function (cb) {
      return api.permissions.contains({ origins: [hostPermissionPattern(host)] }, cb);
    }).then(function (granted) { return !!granted; }).catch(function () { return false; });
  }

  function getAllForHost(host) {
    var query = { domain: host, partitionKey: {} };
    return call(function (cb) { return api.cookies.getAll(query, cb); }).catch(function (e) {
      // MDN: when Firefox First-Party Isolation is enabled cookies.getAll
      // rejects without firstPartyDomain; retry ONCE with null (no
      // first-party-domain restriction for the extension context per MDN).
      // Bounded error-path retry only.
      if (!/first.?party/i.test(String(e && e.message || e))) throw e;
      var retryQuery = { domain: host, partitionKey: {}, firstPartyDomain: null };
      return call(function (cb) { return api.cookies.getAll(retryQuery, cb); });
    });
  }

  function cookieKey(c) {
    var pk = c.partitionKey && typeof c.partitionKey === "object"
      ? (c.partitionKey.topLevelSite || "") + "|" + (c.partitionKey.hasCrossSiteAncestor ? 1 : 0)
      : "";
    return (c.name || "") + "|" + normHost(c.domain || c.hostOnlyDomain || "") + "|" +
      (c.path || "/") + "|" + (c.storeId || "") + "|" + pk;
  }

  function mapLimit(items, limit, fn) {
    var out = new Array(items.length);
    var next = 0;
    function worker() {
      if (next >= items.length) return Promise.resolve();
      var i = next++;
      return Promise.resolve(fn(items[i], i)).then(function (value) {
        out[i] = value;
        return worker();
      });
    }
    var workers = [];
    for (var w = 0; w < Math.min(limit, items.length); w++) workers.push(worker());
    return Promise.all(workers).then(function () { return out; });
  }

  function removeOneCookie(c) {
    return Promise.resolve().then(function () {
      var scheme = c.secure || c.name.indexOf("__Secure-") === 0 || c.name.indexOf("__Host-") === 0 ? "https" : "http";
      var bare = normHost(c.domain);
      var urlHost = bare.indexOf(":") !== -1 ? "[" + bare + "]" : bare;
      var path = c.path && c.path.charAt(0) === "/" ? c.path : "/";
      var details = { url: scheme + "://" + urlHost + path, name: c.name };
      if (c.storeId) details.storeId = c.storeId;
      if (c.partitionKey) details.partitionKey = c.partitionKey;
      return call(function (cb) { return api.cookies.remove(details, cb); }).then(function (removed) {
        return removed
          ? { ok: true, cookie: c }
          : { ok: false, cookie: c };
      });
    }).catch(function () {
      return { ok: false, cookie: c };
    });
  }

  function cleanCookiesForHost(rawHost, protectedCookies) {
    var host = normHost(rawHost);
    return hasHostCookieAccess(host).then(function (granted) {
      // Without host cookie access getAll would silently return [] and we
      // would record a fake successful clean. Report permissionNeeded instead.
      if (!granted) {
        return { deleted: 0, failed: 0, skippedProtected: 0, permissionNeeded: true };
      }
      // Deliberate scope: the toggle promises "this exact host", so only
      // cookies whose (dot-stripped) domain equals the closed tab host are
      // deleted; parent-domain cookies are retained.
      return getAllForHost(host).then(function (all) {
        var exact = (all || []).filter(function (c) { return normHost(c.domain || "") === host; });
        var targets = exact.filter(function (c) { return !isProtected(c, protectedCookies); });
        var skippedProtected = exact.length - targets.length;
        if (!targets.length) {
          return { deleted: 0, failed: 0, skippedProtected: skippedProtected, permissionNeeded: false };
        }
        // Overlap independent remove IPC round-trips with a bounded pool.
        return mapLimit(targets, 8, removeOneCookie).then(function (outcomes) {
          // One host-scoped verification read confirms removals. A survivor
          // (for example a partitioned cookie the browser kept) is reported
          // as failed instead of counting a fake success.
          return getAllForHost(host).then(function (remaining) {
            var survivors = {};
            (remaining || []).forEach(function (c) { survivors[cookieKey(c)] = true; });
            outcomes.forEach(function (o) {
              if (o.ok && survivors[cookieKey(o.cookie)]) o.ok = false;
            });
          }).catch(function () { /* verification read failed: remove results stand */ }).then(function () {
            var deleted = 0;
            outcomes.forEach(function (o) { if (o.ok) deleted++; });
            return {
              deleted: deleted,
              failed: outcomes.length - deleted,
              skippedProtected: skippedProtected,
              permissionNeeded: false,
            };
          });
        });
      });
    });
  }

  var historyCache = null;
  var historyLoaded = false;

  function loadBackgroundHistory() {
    if (historyLoaded) return Promise.resolve(historyCache || []);
    return call(function (cb) { return api.storage.local.get(HISTORY_KEY, cb); }).then(function (data) {
      var history = (data && Array.isArray(data[HISTORY_KEY])) ? data[HISTORY_KEY] : [];
      historyCache = history.slice(0, HISTORY_LIMIT);
      historyLoaded = true;
      return historyCache;
    }).catch(function () {
      historyCache = [];
      historyLoaded = true;
      return historyCache;
    });
  }

  function recordAutoClean(summary) {
    return loadBackgroundHistory().then(function (history) {
      var next = [summary].concat(history).slice(0, HISTORY_LIMIT);
      historyCache = next;
      historyLoaded = true;
      var obj = {};
      obj[HISTORY_KEY] = next;
      obj[LAST_CLEANUP_KEY] = summary;
      return call(function (cb) { return api.storage.local.set(obj, cb); }).catch(function () { /* best-effort */ });
    }).catch(function () { /* best-effort */ });
  }

  /* -------- event listeners (registered synchronously at top level) -------- */

  if (api.storage && api.storage.onChanged && api.storage.onChanged.addListener) {
    api.storage.onChanged.addListener(function (changes, areaName) {
      if (areaName && areaName !== "local") return;
      var change = changes && changes[SETTINGS_KEY];
      if (!change) return;
      onSettingsChanged(change.newValue || {});
    });
  }

  if (api.tabs && api.tabs.onUpdated) {
    api.tabs.onUpdated.addListener(function (tabId, info, tab) {
      var urlString = info && info.url ? info.url : (tab && tab.url);
      if (!urlString) return;
      return getSettings().then(function (settings) {
        if (!hasAutoRules(settings)) return null;
        return ensureHostsReady(settings).then(function () {
          rememberTabHost(tabId, urlString);
        });
      }).catch(function () { /* never surface background errors */ });
    });
  }

  if (api.tabs && api.tabs.onRemoved) {
    api.tabs.onRemoved.addListener(function (tabId) {
      return getSettings().then(function (settings) {
        if (!hasAutoRules(settings)) return null;
        return ensureHostsReady(settings).then(function () {
          var host = tabHosts[tabId];
          if (!host) return null;
          delete tabHosts[tabId];
          persistTabHosts();
          var rules = settings.autoCleanHosts || [];
          var rule = rules.filter(function (r) { return r && normHost(r.host || "") === host; })[0];
          if (!rule) return null;
          var started = Date.now();
          return cleanCookiesForHost(host, settings.protectedCookies || []).then(function (res) {
            var summary = {
              at: new Date().toISOString(),
              scopeLabel: "auto-clean on tab close (" + host + ")",
              host: host,
              types: ["cookies"],
              cookiesDeleted: res.deleted,
              cookieCountBefore: res.deleted,
              skippedProtected: res.skippedProtected,
              statuses: { cookies: res.permissionNeeded ? "unsupported" : res.failed ? "partial" : "ok" },
              durationMs: Date.now() - started,
              automatic: true,
            };
            if (res.permissionNeeded) summary.permissionNeeded = true;
            return recordAutoClean(summary);
          });
        });
      }).catch(function () { /* never surface background errors */ });
    });
  }
})();

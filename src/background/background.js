// CrumbOff background: deliberately minimal, event-driven, no polling.
// Jobs:
//  1. Seed default settings on first install.
//  2. Opt-in auto-clean: when the user enables "clean cookies when this
//     tab closes" for a host (popup toggle, requires the optional tabs
//     permission + host cookie access for that site), delete that exact
//     host's cookies when its tab closes.
//     Listeners are registered unconditionally but only act when a rule
//     matches; there are no timers or intervals.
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
    confirmBeforeClean: true,
    showCookieValues: false,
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

  function getSettings() {
    return call(function (cb) { return api.storage.local.get(SETTINGS_KEY, cb); }).then(function (data) {
      var stored = (data && data[SETTINGS_KEY]) || {};
      return Object.assign({}, DEFAULTS, stored);
    }).catch(function () { return Object.assign({}, DEFAULTS); });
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
  // Persist to storage.session (survives worker restarts within a
  // browser session, cleared on browser restart so tabIds are never
  // stale across sessions); fall back to storage.local elsewhere.
  var hostsLoad = null;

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

  function persistTabHosts() {
    var area = hostsArea();
    if (!area) return Promise.resolve();
    var obj = {};
    obj[HOSTS_KEY] = Object.assign({}, tabHosts);
    return call(function (cb) { return area.set(obj, cb); }).catch(function () { /* best-effort */ });
  }

  function loadTabHosts() {
    var area = hostsArea();
    if (!area) { hostsLoad = Promise.resolve(); return hostsLoad; }
    hostsLoad = call(function (cb) { return area.get(HOSTS_KEY, cb); }).then(function (data) {
      var saved = (data && data[HOSTS_KEY]) || {};
      Object.keys(saved).forEach(function (id) {
        if (!(id in tabHosts)) tabHosts[id] = saved[id]; // events this wake win
      });
    }).catch(function () { /* memory-only */ });
    return hostsLoad;
  }

  function seedTabHosts() {
    if (!api.tabs || typeof api.tabs.query !== "function") return;
    // Seeding every tab on every worker wake is wasted work when the
    // user has no auto-clean rules (the common case). One settings
    // read gates it; tab-close handling itself stays event-driven.
    getSettings().then(function (settings) {
      if (!settings.autoCleanHosts || !settings.autoCleanHosts.length) return;
      return call(function (cb) { return api.tabs.query({}, cb); });
    }).then(function (tabs) {
      if (!tabs) return;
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

  function rememberTabHost(tabId, urlString) {
    try {
      var u = new URL(urlString);
      if (u.protocol === "http:" || u.protocol === "https:") {
        var host = stripBrackets(u.hostname);
        if (tabHosts[tabId] !== host) {
          tabHosts[tabId] = host;
          persistTabHosts();
        }
      }
    } catch (e) { /* ignore non-URL updates */ }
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
        var chain = Promise.resolve({ deleted: 0, failed: 0 });
        targets.forEach(function (c) {
          chain = chain.then(function (n) {
            var scheme = c.secure || c.name.indexOf("__Secure-") === 0 || c.name.indexOf("__Host-") === 0 ? "https" : "http";
            var bare = normHost(c.domain);
            var urlHost = bare.includes(":") ? "[" + bare + "]" : bare;
            var url = scheme + "://" + urlHost + (c.path && c.path.charAt(0) === "/" ? c.path : "/");
            var details = { url: url, name: c.name };
            if (c.storeId) details.storeId = c.storeId;
            if (c.partitionKey) details.partitionKey = c.partitionKey;
            return call(function (cb) { return api.cookies.remove(details, cb); }).then(function (removed) {
              return removed
                ? { deleted: n.deleted + 1, failed: n.failed }
                : { deleted: n.deleted, failed: n.failed + 1 };
            }).catch(function () { return { deleted: n.deleted, failed: n.failed + 1 }; });
          });
        });
        return chain.then(function (res) {
          return {
            deleted: res.deleted,
            failed: res.failed,
            skippedProtected: exact.length - targets.length,
            permissionNeeded: false,
          };
        });
      });
    });
  }

  function recordAutoClean(summary) {
    return call(function (cb) { return api.storage.local.get(HISTORY_KEY, cb); }).then(function (data) {
      var history = (data && Array.isArray(data[HISTORY_KEY])) ? data[HISTORY_KEY] : [];
      var next = [summary].concat(history).slice(0, HISTORY_LIMIT);
      var obj = {};
      obj[HISTORY_KEY] = next;
      obj[LAST_CLEANUP_KEY] = summary;
      return call(function (cb) { return api.storage.local.set(obj, cb); });
    }).catch(function () { /* best-effort */ });
  }

  if (api.tabs && api.tabs.onUpdated) {
    api.tabs.onUpdated.addListener(function (tabId, info, tab) {
      if (info && info.url) rememberTabHost(tabId, info.url);
      else if (tab && tab.url) rememberTabHost(tabId, tab.url);
    });
  }
  if (api.tabs && api.tabs.onRemoved) {
    api.tabs.onRemoved.addListener(function (tabId) {
      var finish = function () {
        var host = tabHosts[tabId];
        delete tabHosts[tabId];
        persistTabHosts();
        if (!host) return;
        getSettings().then(function (settings) {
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
        }).catch(function () { /* never surface background errors to the user */ });
      };
      // Wait for the persisted-hosts load so a worker that woke up only
      // to handle this very close still knows the host.
      if (hostsLoad) hostsLoad.then(finish, finish);
      else finish();
    });
  }

  loadTabHosts();
  seedTabHosts();
})();

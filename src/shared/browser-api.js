// Thin promisified adapter over chrome.* / browser.* WebExtension APIs.
// Feature detection only: never branch on browser name.
// The API object is resolved lazily on every call: module load order and
// host-page globals must never freeze a stale binding.

export function rawApi() {
  return globalThis.browser ?? globalThis.chrome ?? null;
}

export const hasApi = (obj) => !!obj && typeof obj === "function";

/** Call a WebExtension API that may be promise- or callback-style. */
export function callApi(invoke) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    const fail = (e) => { if (!settled) { settled = true; reject(e); } };
    try {
      const result = invoke((value) => {
        const err = runtimeLastError();
        if (err) fail(new Error(err.message || String(err)));
        else done(value);
      });
      if (result && typeof result.then === "function") {
        result.then(done, fail);
      } else if (result !== undefined) {
        done(result);
      }
      // else: callback-style, wait for callback above.
    } catch (e) { fail(e); }
  });
}

function runtimeLastError() {
  try { return rawApi()?.runtime?.lastError ?? null; } catch { return null; }
}

export const B = {
  get supported() { return !!rawApi(); },
  hasCookies: () => hasApi(rawApi()?.cookies?.getAll),
  hasScripting: () => hasApi(rawApi()?.scripting?.executeScript),
  hasPermissions: () => hasApi(rawApi()?.permissions?.contains),
  hasStorage: () => hasApi(rawApi()?.storage?.local?.get),

  extensionUrl(path) {
    const r = rawApi();
    return r?.runtime?.getURL ? r.runtime.getURL(path) : path;
  },
  manifestVersion() {
    try { return rawApi()?.runtime?.getManifest?.()?.version || ""; } catch { return ""; }
  },
  async openOptionsPage() {
    const r = rawApi();
    if (r?.runtime?.openOptionsPage) { await callApi((cb) => r.runtime.openOptionsPage(cb)); return true; }
    return false;
  },
  async activeTab() {
    const raw = rawApi();
    if (!hasApi(raw?.tabs?.query)) throw new Error("CrumbOff could not find the active tab in this browser.");
    const tabs = await callApi((cb) => raw.tabs.query({ active: true, currentWindow: true }, cb));
    return Array.isArray(tabs) && tabs.length ? tabs[0] : null;
  },
  async cookiesGetAll(query) {
    const raw = rawApi();
    if (!hasApi(raw?.cookies?.getAll)) throw new Error("Cookie listing is not available in this browser.");
    const all = await callApi((cb) => raw.cookies.getAll(query, cb));
    return Array.isArray(all) ? all : [];
  },
  async cookiesRemove(details) {
    const raw = rawApi();
    if (!hasApi(raw?.cookies?.remove)) throw new Error("Cookie deletion is not available in this browser.");
    return callApi((cb) => raw.cookies.remove(details, cb));
  },
  async permissionsContains(query) {
    const raw = rawApi();
    if (!hasApi(raw?.permissions?.contains)) return false;
    return !!(await callApi((cb) => raw.permissions.contains(query, cb)));
  },
  async permissionsRequest(query) {
    const raw = rawApi();
    if (!hasApi(raw?.permissions?.request)) throw new Error("Permission requests are not available in this browser.");
    return !!(await callApi((cb) => raw.permissions.request(query, cb)));
  },
  async executeInTab(tabId, func, args = []) {
    const raw = rawApi();
    if (!hasApi(raw?.scripting?.executeScript)) throw new Error("This browser does not allow page cleaning here. Cookies can still be cleaned.");
    const results = await callApi((cb) =>
      raw.scripting.executeScript({ target: { tabId }, func, args }, cb));
    if (!Array.isArray(results) || results.length === 0) {
      throw new Error("The page did not respond. The tab may have been closed or reloaded.");
    }
    const first = results[0];
    if (first.error) throw new Error(first.error.message || "Page script failed.");
    return first.result;
  },
  async storageGet(keys) {
    const raw = rawApi();
    if (!hasApi(raw?.storage?.local?.get)) return {};
    return (await callApi((cb) => raw.storage.local.get(keys, cb))) ?? {};
  },
  async storageSet(obj) {
    const raw = rawApi();
    if (!hasApi(raw?.storage?.local?.set)) return;
    await callApi((cb) => raw.storage.local.set(obj, cb));
  },
};

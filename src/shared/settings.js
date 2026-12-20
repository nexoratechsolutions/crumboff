// User settings, persisted in storage.local (non-sensitive metadata only).
import { B } from "./browser-api.js";

export const SETTINGS_KEY = "crumboff.settings.v1";
export const LAST_CLEANUP_KEY = "crumboff.lastCleanup.v1";
export const HISTORY_KEY = "crumboff.history.v1";
export const HISTORY_LIMIT = 50;

export const DEFAULT_SETTINGS = Object.freeze({
  defaultScope: "origin",        // "origin" | "domain"
  presetOnOpen: "all",           // "all" | "quick" | "cookies" | "none"
  confirmBeforeClean: true,      // confirm destructive actions
  showCookieValues: false,       // cookie values masked unless user opts in
  exportIncludeCookieValues: false, // default for the export dialog checkbox
  accent: "amber",               // UI accent
  protectedCookies: [],          // [{name, domain}] never bulk-deleted
  autoCleanHosts: [],            // [{host}] clean cookies when a tab on this host closes
});

const memoryStore = new Map();
// In-memory settings cache: popup/options read settings repeatedly
// (every toggle re-saves). One storage read per context instead of one
// per call. Cache is updated on every save in this context; other
// contexts (background/popup) keep their own, which is fine because
// writes are user-driven and last-writer-wins per key patch.
let settingsCache = null;
let settingsLoadPromise = null;

// Shallow copies share the protectedCookies/autoCleanHosts arrays with
// the cache, so a caller pushing into a returned array would silently
// change cached settings. Clone the arrays (and their entries) too.
function cloneSettings(s) {
  return {
    ...s,
    protectedCookies: Array.isArray(s.protectedCookies)
      ? s.protectedCookies.map((p) => ({ ...p })) : s.protectedCookies,
    autoCleanHosts: Array.isArray(s.autoCleanHosts)
      ? s.autoCleanHosts.map((r) => ({ ...r })) : s.autoCleanHosts,
  };
}

export async function loadSettings() {
  if (settingsCache) return cloneSettings(settingsCache);
  // Dedupe concurrent cold loads into one storage read.
  if (!settingsLoadPromise) {
    settingsLoadPromise = (async () => {
      try {
        const data = await B.storageGet([SETTINGS_KEY]);
        settingsCache = cloneSettings({ ...DEFAULT_SETTINGS, ...(data[SETTINGS_KEY] ?? {}) });
      } catch {
        settingsCache = null;
      } finally {
        settingsLoadPromise = null;
      }
    })();
  }
  await settingsLoadPromise;
  return settingsCache ? cloneSettings(settingsCache) : cloneSettings({ ...DEFAULT_SETTINGS });
}

// Serialize every storage write in this context. Two overlapping saves
// (toggle + Keep click) used to compute their next state from the same
// snapshot, so the later write silently discarded the earlier patch.
let writeChain = Promise.resolve();
function enqueueWrite(task) {
  const run = writeChain.then(task, task);
  writeChain = run.catch(() => {});
  return run;
}

function sameSettingValue(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameSettingValue(a[i], b[i])) return false;
    return true;
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (const k of ka) if (!sameSettingValue(a[k], b[k])) return false;
    return true;
  }
  return false;
}

export async function saveSettings(patch) {
  return enqueueWrite(async () => {
    const current = await loadSettings();
    const next = cloneSettings({ ...current, ...patch });
    // Avoid a disk write when the patch changes nothing (for example a
    // toggle re-selected to its current value or duplicate array entry).
    if (sameSettingValue(current, next)) return cloneSettings(current);
    const stored = cloneSettings(next);
    settingsCache = cloneSettings(next);
    try { await B.storageSet({ [SETTINGS_KEY]: stored }); }
    catch { memoryStore.set(SETTINGS_KEY, stored); }
    return cloneSettings(settingsCache);
  });
}

/**
 * Record non-sensitive cleanup metadata (no cookie names/values, no keys).
 * Updates both the "last cleanup" slot and the bounded history list.
 */
let lastCleanupCache;
let lastCleanupLoaded = false;
let historyCache = null;
let historyLoaded = false;
let historyLoadPromise = null;

function clonePlain(v) {
  try { return JSON.parse(JSON.stringify(v)); } catch { return v; }
}

export async function recordCleanup(summary) {
  const clean = clonePlain(summary);
  return enqueueWrite(async () => {
    const history = await loadHistory();
    const next = [clean, ...history].slice(0, HISTORY_LIMIT);
    lastCleanupCache = clean;
    lastCleanupLoaded = true;
    // Keep this context's history cache in sync: repeated cleanups avoid
    // another storage read for every record.
    historyCache = next;
    historyLoaded = true;
    try {
      await B.storageSet({ [LAST_CLEANUP_KEY]: clean, [HISTORY_KEY]: next });
    } catch {
      memoryStore.set(LAST_CLEANUP_KEY, clean);
      memoryStore.set(HISTORY_KEY, next);
    }
  });
}

/** Backwards-compatible alias. */
export const recordLastCleanup = recordCleanup;

export async function loadLastCleanup() {
  if (lastCleanupLoaded) return lastCleanupCache ? clonePlain(lastCleanupCache) : null;
  try {
    const data = await B.storageGet([LAST_CLEANUP_KEY]);
    lastCleanupCache = data[LAST_CLEANUP_KEY] ?? memoryStore.get(LAST_CLEANUP_KEY) ?? null;
    lastCleanupLoaded = true;
    return lastCleanupCache ? clonePlain(lastCleanupCache) : null;
  } catch {
    lastCleanupCache = memoryStore.get(LAST_CLEANUP_KEY) ?? null;
    lastCleanupLoaded = true;
    return lastCleanupCache ? clonePlain(lastCleanupCache) : null;
  }
}

export async function loadHistory() {
  if (historyLoaded) return clonePlain(historyCache ?? []);
  // Dedupe concurrent cold loads into one storage read.
  if (!historyLoadPromise) {
    historyLoadPromise = (async () => {
      try {
        const data = await B.storageGet([HISTORY_KEY]);
        const h = data[HISTORY_KEY] ?? memoryStore.get(HISTORY_KEY) ?? [];
        historyCache = Array.isArray(h) ? h.slice(0, HISTORY_LIMIT) : [];
      } catch {
        const h = memoryStore.get(HISTORY_KEY) ?? [];
        historyCache = Array.isArray(h) ? h.slice(0, HISTORY_LIMIT) : [];
      } finally {
        historyLoaded = true;
        historyLoadPromise = null;
      }
    })();
  }
  await historyLoadPromise;
  return clonePlain(historyCache ?? []);
}

export async function clearHistory() {
  return enqueueWrite(async () => {
    lastCleanupCache = null;
    lastCleanupLoaded = true;
    historyCache = [];
    historyLoaded = true;
    try { await B.storageSet({ [HISTORY_KEY]: [], [LAST_CLEANUP_KEY]: null }); }
    catch { memoryStore.set(HISTORY_KEY, []); memoryStore.set(LAST_CLEANUP_KEY, null); }
  });
}

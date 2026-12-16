// User settings, persisted in storage.local (non-sensitive metadata only).
import { B } from "./browser-api.js";

export const SETTINGS_KEY = "crumboff.settings.v1";
export const LAST_CLEANUP_KEY = "crumboff.lastCleanup.v1";
export const HISTORY_KEY = "crumboff.history.v1";
export const HISTORY_LIMIT = 50;

export const DEFAULT_SETTINGS = Object.freeze({
  defaultScope: "origin",        // "origin" | "domain"
  confirmBeforeClean: true,      // confirm destructive actions
  showCookieValues: false,       // cookie values masked unless user opts in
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

export async function saveSettings(patch) {
  return enqueueWrite(async () => {
    const next = cloneSettings({ ...(await loadSettings()), ...patch });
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
  try {
    const data = await B.storageGet([HISTORY_KEY]);
    const h = data[HISTORY_KEY] ?? memoryStore.get(HISTORY_KEY) ?? [];
    return Array.isArray(h) ? clonePlain(h.slice(0, HISTORY_LIMIT)) : [];
  } catch { return clonePlain(memoryStore.get(HISTORY_KEY) ?? []); }
}

export async function clearHistory() {
  return enqueueWrite(async () => {
    lastCleanupCache = null;
    lastCleanupLoaded = true;
    try { await B.storageSet({ [HISTORY_KEY]: [], [LAST_CLEANUP_KEY]: null }); }
    catch { memoryStore.set(HISTORY_KEY, []); memoryStore.set(LAST_CLEANUP_KEY, null); }
  });
}

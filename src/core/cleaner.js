// Orchestrates one cleanup operation across cookies + page storage.
// Every sub-operation reports its own verified status; partial success is
// reported as partial success: never dressed up as full success.
import { listCookies, deleteCookies } from "./cookies.js";
import { clearPageStorageType, PAGE_TYPES } from "./page-storage.js";
import { recordLastCleanup } from "../shared/settings.js";
import { describeScope, isProtectedCookie } from "../shared/domain.js";

export const STORAGE_TYPES = ["cookies", ...PAGE_TYPES];
export const TYPE_LABELS = {
  cookies: "Cookies",
  localStorage: "Local Storage",
  sessionStorage: "Session Storage",
  indexedDB: "IndexedDB",
  cacheStorage: "Cache Storage",
  serviceWorkers: "Service Workers",
};

async function cleanCookies(site, scope, protectedCookies, storeId = null) {
  const { cookies, error, permissionNeeded } = await listCookies(site, scope, { storeId });
  if (permissionNeeded) {
    return {
      status: "unsupported", deleted: 0, skippedProtected: 0,
      message: "Host permission for this site is required to list cookies.",
    };
  }
  const deletable = cookies.filter((c) => !isProtectedCookie(c, protectedCookies));
  const skippedProtected = cookies.length - deletable.length;
  if (error) {
    return { status: "error", message: error };
  }
  if (cookies.length === 0) {
    return { status: "ok", deleted: 0, note: "No cookies matched this scope." };
  }
  if (deletable.length === 0) {
    return { status: "ok", deleted: 0, skippedProtected, note: "All cookies in scope are protected. Nothing was deleted." };
  }
  const r = await deleteCookies(deletable);
  return r.failed.length === 0
    ? { status: "ok", deleted: r.deleted, skippedProtected }
    : { status: "partial", deleted: r.deleted, skippedProtected, failed: r.failed.map((f) => `${f.name}: ${f.message}`) };
}

/**
 * @param {object} args
 * @param {{id:number}} args.tab
 * @param {object} args.site   parseSiteUrl() result
 * @param {{mode:string, domain?:string}} args.scope
 * @param {Set<string>|string[]} args.types  selected storage types
 * @param {boolean} [args.recordHistory=true]
 * @returns structured result; never throws for per-type failures.
 */
export async function cleanSite({ tab, site, scope, types, protectedCookies = [], recordHistory = true }) {
  const selected = new Set(types);
  const startedAt = Date.now();

  // Cookie deletion (extension-side IPC) and page-storage clears
  // (injected scripts) are independent operations in different
  // browser subsystems. Running them concurrently overlaps their
  // latencies instead of summing them. The browser serializes work
  // inside one tab where it must; we simply stop adding our own
  // serialization on top.
  // Each job is individually guarded: one subsystem throwing must
  // report as that type's error, never reject the whole clean or
  // take the other results down with it.
  const jobs = [];
  if (selected.has("cookies")) {
    jobs.push(cleanCookies(site, scope, protectedCookies, tab?.cookieStoreId ?? null)
      .then((r) => ["cookies", r])
      .catch(() => ["cookies", { status: "error", message: "Cookie cleanup could not finish." }]));
  }
  for (const type of PAGE_TYPES) {
    if (!selected.has(type)) continue;
    if (!tab || typeof tab.id !== "number") {
      jobs.push(Promise.resolve([type, { status: "unsupported", message: "No active tab to run page cleanup in." }]));
    } else {
      jobs.push(clearPageStorageType(tab.id, type)
        .then((r) => [type, r])
        .catch(() => [type, { type, status: "error", message: "Page cleanup could not finish." }]));
    }
  }
  const pairs = await Promise.all(jobs);
  // Reassemble in canonical STORAGE_TYPES order for deterministic UI.
  const byType = Object.fromEntries(pairs);
  const results = {};
  for (const t of STORAGE_TYPES) if (t in byType) results[t] = byType[t];

  const summary = {
    at: new Date().toISOString(),
    scopeLabel: describeScope(site, scope),
    host: site.hostname,
    types: [...selected],
    // Honestly named: this is the verified deleted count, not a
    // pre-clean count (cookieCountBefore kept for older history rows).
    cookiesDeleted: results.cookies?.deleted ?? null,
    cookieCountBefore: results.cookies?.deleted ?? null,
    skippedProtected: results.cookies?.skippedProtected ?? 0,
    statuses: Object.fromEntries(Object.entries(results).map(([k, v]) => [k, v.status])),
    durationMs: Date.now() - startedAt,
  };
  if (recordHistory) {
    try { await recordLastCleanup(summary); } catch { /* history is best-effort */ }
  }
  return { results, summary };
}

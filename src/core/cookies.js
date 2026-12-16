// Cookie enumeration and deletion via the WebExtension cookies API.
// Values are read only when the caller explicitly asks (settings opt-in);
// by default callers receive metadata with values stripped.
import { B } from "../shared/browser-api.js";
import { buildCookieRemoveUrl, cookieInScope, stripHostBrackets, stripLeadingDot, suggestRegistrableDomain } from "../shared/domain.js";
// NOTE: a Rust/WASM bulk filter exists (rust/crumboff-core, wasm/bridge.js)
// but benchmarks (docs/BENCHMARKS.md) show the JS mirror is faster at every
// realistic size, so production filtering stays in JS. Do not re-enable
// without new measurements beating: JS 20k domains = 2.1ms vs WASM 5.9ms.

/**
 * List cookies visible to the extension for a site/scope.
 * Returns metadata only (value:null) unless includeValues is true.
 * Partitioned cookies are included when the browser exposes them
 * (cookie.partitionKey, Chrome 120+); otherwise they simply don't appear -
 * we never pretend otherwise.
 */
export async function listCookies(site, scope, { includeValues = false } = {}) {
  const queryDomain = scope.mode === "domain"
    ? stripHostBrackets(scope.domain || suggestRegistrableDomain(site.hostname))
    : stripHostBrackets(site.hostname);
  // Normalized scope for exact client-side filtering (hostname always set).
  const effectiveScope = {
    mode: scope.mode,
    hostname: site.hostname,
    domain: scope.mode === "domain" ? queryDomain : undefined,
  };
  let all;
  try {
    all = await B.cookiesGetAll({ domain: queryDomain });
  } catch (e) {
    return { cookies: [], error: e?.message || "Could not read cookies.", supported: false };
  }
  // Some browsers ignore the domain filter breadth; always re-filter exactly.
  const matched = all.filter((c) => cookieInScope(c, effectiveScope));
  const cookies = matched.map((c) => ({
    name: c.name,
    value: includeValues ? c.value : null,
    domain: c.domain,
    hostOnlyDomain: stripLeadingDot(c.domain || ""),
    path: c.path || "/",
    secure: !!c.secure,
    httpOnly: !!c.httpOnly,
    session: !!c.session,
    expirationDate: typeof c.expirationDate === "number" ? c.expirationDate : null,
    sameSite: c.sameSite || "unspecified",
    storeId: c.storeId ?? null,
    partitionKey: c.partitionKey ?? null,
  }));
  cookies.sort((a, b) => a.name.localeCompare(b.name) || a.domain.localeCompare(b.domain));
  return { cookies, error: null, supported: true };
}

/**
 * Delete one cookie known to the extension. Verifies removal afterwards -
 * a silent no-op remove is reported as failure, never as success.
 * @returns {Promise<{ok:boolean, name:string, message?:string}>}
 */
export async function deleteCookie(cookie) {
  let removed;
  try {
    const details = { url: buildCookieRemoveUrl(cookie), name: cookie.name };
    if (cookie.storeId) details.storeId = cookie.storeId;
    // Partitioned (CHIPS) cookies must be removed with their partitionKey.
    if (cookie.partitionKey && typeof cookie.partitionKey === "object") {
      details.partitionKey = cookie.partitionKey;
    }
    removed = await B.cookiesRemove(details);
  } catch (e) {
    return { ok: false, name: cookie.name, message: e?.message || "cookies.remove failed." };
  }
  // Chrome resolves null (Firefox false) when nothing was removed. That
  // is a failure even if the verification re-read below also fails:
  // never let a failed verify turn a known non-removal into success.
  if (removed === null || removed === false) {
    return { ok: false, name: cookie.name, message: "The browser did not remove this cookie." };
  }
  // Verify: re-read this exact cookie.
  try {
    const verifyDomain = stripHostBrackets(cookie.hostOnlyDomain || stripLeadingDot(cookie.domain || ""));
    const after = await B.cookiesGetAll({ domain: verifyDomain });
    const stillThere = after.some((c) =>
      c.name === cookie.name &&
      (c.path || "/") === (cookie.path || "/") &&
      stripHostBrackets(stripLeadingDot(c.domain || "")).toLowerCase() === verifyDomain.toLowerCase() &&
      samePartition(c.partitionKey ?? null, cookie.partitionKey ?? null));
    if (stillThere) {
      return { ok: false, name: cookie.name, message: "The browser did not remove this cookie (it may be partitioned or protected by the site)." };
    }
  } catch { /* verification read failed; report the remove result as-is */ }
  return { ok: true, name: cookie.name };
}

function samePartition(a, b) {
  if (a === null && b === null) return true;
  if (!a || !b) return false;
  return (a.topLevelSite ?? "") === (b.topLevelSite ?? "") &&
    !!a.hasCrossSiteAncestor === !!b.hasCrossSiteAncestor;
}

function partitionKeyPart(pk) {
  return pk && typeof pk === "object"
    ? `${pk.topLevelSite ?? ""}|${pk.hasCrossSiteAncestor ? 1 : 0}`
    : "";
}

const BATCH_VERIFY_THRESHOLD = 25;

/**
 * Delete cookies. Small lists get per-cookie verification (remove +
 * re-read). Large lists use one shared verification pass: every remove
 * result is checked, then a single getAll confirms no survivors remain;
 * any survivor is reported as failed by name. Same honesty, O(1)
 * verification reads instead of O(n).
 */
/**
 * Order-preserving concurrent map with a worker pool. Cookie removes
 * are independent IPC round-trips; running them one-at-a-time made a
 * 200-cookie site pay 200 serialized latencies. A bounded pool keeps
 * the browser from being flooded while overlapping the waits.
 */
async function mapConcurrent(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }
  const workers = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: workers }, () => worker()));
  return out;
}

const SMALL_CONCURRENCY = 8;
const BATCH_CONCURRENCY = 16;

export async function deleteCookies(cookies) {
  if (cookies.length <= BATCH_VERIFY_THRESHOLD) {
    const results = await mapConcurrent(cookies, SMALL_CONCURRENCY, async (cookie) => {
      const r = await deleteCookie(cookie);
      return { ok: r.ok, name: r.name, message: r.message ?? null };
    });
    return {
      deleted: results.filter((r) => r.ok).length,
      failed: results.filter((r) => !r.ok),
      results,
    };
  }
  // Uniform result shape {ok, name, message} for every entry: stable
  // hidden classes for the hot loop (web.dev V8 guidance), no fields
  // added or deleted after creation.
  const results = [];
  const resultByKey = new Map();
  // Identity must include store and partition: the same name/domain/path
  // can legitimately exist twice (two containers/stores, or a CHIPS
  // partitioned cookie next to an unpartitioned one). Keying on less
  // made one survivor flip only the last entry and overcount deletions.
  const keyOf = (c) => `${c.name}|${stripHostBrackets(stripLeadingDot(c.domain || "")).toLowerCase()}|${c.path || "/"}|${c.storeId || ""}|${partitionKeyPart(c.partitionKey ?? null)}`;
  const entries = await mapConcurrent(cookies, BATCH_CONCURRENCY, async (cookie) => {
    try {
      const details = { url: buildCookieRemoveUrl(cookie), name: cookie.name };
      if (cookie.storeId) details.storeId = cookie.storeId;
      if (cookie.partitionKey && typeof cookie.partitionKey === "object") details.partitionKey = cookie.partitionKey;
      const removed = await B.cookiesRemove(details);
      return removed
        ? { ok: true, name: cookie.name, message: null }
        : { ok: false, name: cookie.name, message: "The browser did not remove this cookie." };
    } catch (e) {
      return { ok: false, name: cookie.name, message: e?.message || "cookies.remove failed." };
    }
  });
  entries.forEach((entry, i) => {
    results.push(entry);
    resultByKey.set(keyOf(cookies[i]), entry);
  });
  // One verification pass over the affected domains (Map lookup, O(n));
  // the per-domain reads themselves are independent, so overlap them.
  try {
    const domains = [...new Set(cookies.map((c) => stripHostBrackets(c.hostOnlyDomain || stripLeadingDot(c.domain || ""))))];
    const remainingByDomain = await Promise.all(domains.map(async (domain) => {
      try { return await B.cookiesGetAll({ domain }); } catch { return []; }
    }));
    for (const remaining of remainingByDomain) {
      for (const c of remaining) {
        const entry = resultByKey.get(keyOf(c));
        if (entry && entry.ok) {
          entry.ok = false;
          entry.message = "The browser did not remove this cookie (it may be partitioned or protected by the site).";
        }
      }
    }
  } catch { /* verification read failed; remove results stand */ }
  return {
    deleted: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok),
    results,
  };
}

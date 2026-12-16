// JS <-> Rust/WASM bridge, contract version 1 (see rust/crumboff-core/src/lib.rs).
//
// Rules enforced here:
//  * Lazy singleton instantiation; the module is compiled at most once.
//  * Contract version checked before any use; mismatch => JS fallback.
//  * Every allocation is freed in a finally block (deterministic cleanup).
//  * Hard input cap (16 MiB, mirroring the Rust side); oversize => JS fallback.
//  * Any bridge error returns null; callers MUST fall back to the JS mirror
//    in src/shared/domain.js. WASM is never on the correctness-critical path
//    for small inputs — cookies.js only consults it for large lists.
import { B } from "../src/shared/browser-api.js";

export const BRIDGE_VERSION = 1;
export const MAX_BRIDGE_BYTES = 16 * 1024 * 1024;
/** Only bother crossing the boundary for bulk work above this many cookies. */
export const WASM_COOKIE_THRESHOLD = 1000;

let bridgePromise = null;

async function instantiate(bytes) {
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const ex = instance.exports;
  if (typeof ex.crumboff_bridge_version !== "function" || ex.crumboff_bridge_version() !== BRIDGE_VERSION) {
    return null;
  }
  return { ex, enc: new TextEncoder(), dec: new TextDecoder() };
}

/** Load for benchmarks/tests from raw bytes (not used by the extension UI). */
export async function loadBridgeFromBytes(bytes) {
  return instantiate(bytes);
}

function loadBridge() {
  if (!bridgePromise) {
    bridgePromise = (async () => {
      try {
        const url = B.extensionUrl("wasm/crumboff_core.wasm");
        const res = await fetch(url);
        if (!res.ok) return null;
        return await instantiate(await res.arrayBuffer());
      } catch {
        return null;
      }
    })();
    // Don't cache a failed load forever in a long-lived context: popup
    // contexts are short-lived, but options pages are not.
    bridgePromise.then((b) => { if (!b) bridgePromise = null; });
  }
  return bridgePromise;
}

function writeString(bridge, str) {
  const bytes = bridge.enc.encode(str);
  if (bytes.length === 0) return { ptr: 0, len: 0, owned: null };
  if (bytes.length > MAX_BRIDGE_BYTES) return null;
  const ptr = bridge.ex.crumboff_alloc(bytes.length);
  if (!ptr) return null;
  new Uint8Array(bridge.ex.memory.buffer, ptr, bytes.length).set(bytes);
  return { ptr, len: bytes.length, owned: bytes };
}

function freeAll(bridge, parts) {
  for (const p of parts) {
    if (p && p.owned) {
      try { bridge.ex.crumboff_dealloc(p.ptr, p.len); } catch { /* already invalid */ }
    }
  }
}

/**
 * Filter cookie domains by scope in one boundary crossing.
 * @returns {Promise<number[]|null>} matching indices into cookieDomains,
 *   or null when WASM is unavailable/failed (caller falls back to JS).
 */
export async function filterCookieIndicesWasm({ hostname, domain = "", mode, cookieDomains }) {
  const bridge = await loadBridge();
  if (!bridge) return null;
  const listText = cookieDomains.join("\n");
  if (bridge.enc.encode(listText).length > MAX_BRIDGE_BYTES) return null;

  const parts = [];
  try {
    const host = writeString(bridge, hostname); parts.push(host);
    const dom = writeString(bridge, domain ?? ""); parts.push(dom);
    const list = writeString(bridge, listText); parts.push(list);
    if (!host || !dom || !list) return null;

    let outCap = Math.max(64, cookieDomains.length * 2);
    for (let attempt = 0; attempt < 2; attempt++) {
      const thisCap = outCap;
      const outPtr = bridge.ex.crumboff_alloc(thisCap);
      if (!outPtr) return null;
      try {
        const n = bridge.ex.crumboff_filter_cookie_domains(
          host.ptr, host.len, dom.ptr, dom.len,
          mode === "domain" ? 1 : 0,
          list.ptr, list.len, outPtr, thisCap,
        );
        if (n === -2) { outCap = Math.max(thisCap * 4, list.len + 16); continue; }
        if (n < 0) return null;
        const text = bridge.dec.decode(new Uint8Array(bridge.ex.memory.buffer, outPtr, n));
        if (!text) return [];
        const idx = text.split(",").map((s) => Number.parseInt(s, 10)).filter(Number.isFinite);
        return idx;
      } finally {
        // Pair with THIS attempt's allocation size: outCap may already
        // have grown for the retry, and dealloc needs the original len.
        try { bridge.ex.crumboff_dealloc(outPtr, thisCap); } catch { /* ignore */ }
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    freeAll(bridge, parts);
  }
}

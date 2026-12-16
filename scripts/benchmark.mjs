#!/usr/bin/env node
// CrumbOff benchmarks. Everything here is measured on this machine at run
// time — no fabricated numbers. JS vs Rust/WASM run identical workloads.
// Real-browser timings (popup startup, cleanup) come from tests/e2e/run.mjs.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cookieInScope, suggestRegistrableDomain } from "../src/shared/domain.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const now = () => performance.now();
function bench(label, fn, reps = 5) {
  fn(); // warmup
  let best = Infinity;
  for (let i = 0; i < reps; i++) {
    const t0 = now(); fn(); const dt = now() - t0;
    if (dt < best) best = dt;
  }
  console.log(`${label}: ${best.toFixed(2)} ms (best of ${reps})`);
  return best;
}

function dirSize(dir) {
  if (!existsSync(dir)) return null;
  let total = 0;
  const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); const s = statSync(p); s.isDirectory() ? walk(p) : (total += s.size); } };
  walk(dir);
  return total;
}

console.log("== package sizes ==");
for (const t of ["chrome", "firefox"]) {
  const s = dirSize(join(root, "dist", t));
  console.log(`dist/${t}: ${s === null ? "not built" : (s / 1024).toFixed(1) + " KiB"}`);
}
const wasmPath = join(root, "wasm", "crumboff_core.wasm");
const hasWasm = existsSync(wasmPath);
console.log(`wasm/crumboff_core.wasm: ${hasWasm ? (statSync(wasmPath).size / 1024).toFixed(1) + " KiB" : "not built"}`);

const DOMAINS = [];
for (let i = 0; i < 20000; i++) {
  DOMAINS.push(i % 10 === 0 ? `.example.com` : i % 10 === 1 ? `sub${i}.example.com` : `host${i}.unrelated-${i % 97}.test`);
}
const scope = { mode: "domain", hostname: "shop.example.com", domain: "example.com" };
const HOSTS = Array.from({ length: 20000 }, (_, i) => `www${i}.shop${i % 50}.example.co.uk`);

let wasm = null;
if (hasWasm) {
  const t0 = now();
  const { instance } = await WebAssembly.instantiate(readFileSync(wasmPath), {});
  wasm = instance.exports;
  console.log(`\nWASM instantiate (cold): ${(now() - t0).toFixed(2)} ms; bridge version=${wasm.crumboff_bridge_version()}`);
}

console.log("\n== bulk cookie-domain filter over 20,000 domains ==");
bench("JS cookieInScope loop", () => {
  let c = 0;
  for (const d of DOMAINS) if (cookieInScope({ domain: d }, scope)) c++;
  return c;
});
if (wasm) {
  const enc = new TextEncoder();
  const listBuf = enc.encode(DOMAINS.join("\n"));
  const hostBuf = enc.encode(scope.hostname);
  const domBuf = enc.encode(scope.domain);
  const wr = (buf) => { const p = wasm.crumboff_alloc(buf.length); new Uint8Array(wasm.memory.buffer, p, buf.length).set(buf); return [p, buf.length]; };
  const [hp, hl] = wr(hostBuf); const [dp, dl] = wr(domBuf); const [lp, ll] = wr(listBuf);
  const outCap = 1 << 20;
  const op = wasm.crumboff_alloc(outCap);
  bench("WASM bulk filter (1 crossing, buffers pre-written)", () => {
    const n = wasm.crumboff_filter_cookie_domains(hp, hl, dp, dl, 1, lp, ll, op, outCap);
    return n;
  });
  // Full realistic cost incl. encode+alloc per call:
  bench("WASM bulk filter (encode+alloc+call+free each time)", () => {
    const list2 = enc.encode(DOMAINS.join("\n"));
    const [a, b] = wr(hostBuf); const [c2, d2] = wr(domBuf); const [e, f] = wr(list2);
    const o = wasm.crumboff_alloc(outCap);
    const n = wasm.crumboff_filter_cookie_domains(a, b, c2, d2, 1, e, f, o, outCap);
    wasm.crumboff_dealloc(o, outCap); wasm.crumboff_dealloc(a, b); wasm.crumboff_dealloc(c2, d2); wasm.crumboff_dealloc(e, f);
    return n;
  });
  wasm.crumboff_dealloc(op, outCap); wasm.crumboff_dealloc(hp, hl); wasm.crumboff_dealloc(dp, dl); wasm.crumboff_dealloc(lp, ll);
}

console.log("\n== suggestRegistrableDomain over 20,000 hosts ==");
bench("JS suggestRegistrableDomain", () => HOSTS.map((h) => suggestRegistrableDomain(h)).length);
if (wasm) {
  const enc = new TextEncoder();
  bench("WASM suggest per-host (20,000 crossings)", () => {
    let total = 0;
    for (const h of HOSTS) {
      const buf = enc.encode(h);
      const p = wasm.crumboff_alloc(buf.length);
      new Uint8Array(wasm.memory.buffer, p, buf.length).set(buf);
      const o = wasm.crumboff_alloc(64);
      total += wasm.crumboff_suggest_registrable(p, buf.length, o, 64);
      wasm.crumboff_dealloc(o, 64); wasm.crumboff_dealloc(p, buf.length);
    }
    return total;
  });
}

console.log("\n== small-list cost (typical site: 5 cookies) ==");
const SMALL = DOMAINS.slice(0, 5);
bench("JS filter 5 cookies", () => SMALL.filter((d) => cookieInScope({ domain: d }, scope)).length, 200);
console.log("(WASM intentionally not consulted below threshold — instantiation alone costs more than the JS loop.)");
console.log("\n== simulated API-call counts (fake browser, labelled simulated) ==");
{
  const { createFakeBrowser, makePageEnv, installFakeBrowser } = await import("../tests/fake-browser.mjs");
  const jar = [];
  for (let i = 0; i < 200; i++) jar.push({ name: `c${i}`, value: "v", domain: "shop.example.com", path: "/", secure: true, storeId: "0" });
  const pages = new Map([["https://shop.example.com", makePageEnv("https://shop.example.com")]]);
  const fake = createFakeBrowser({ cookies: jar, pages, tabs: [{ id: 1, url: "https://shop.example.com/", _active: true }], granted: true });
  let calls = 0;
  for (const m of ["getAll", "remove"]) {
    const orig = fake.cookies[m].bind(fake.cookies);
    fake.cookies[m] = (...a) => { calls++; return orig(...a); };
  }
  await installFakeBrowser(fake);
  const { deleteCookies } = await import("../src/core/cookies.js");
  const targets = jar.map((c) => ({ name: c.name, domain: c.domain, hostOnlyDomain: c.domain, path: "/", secure: true, storeId: "0", partitionKey: null }));
  const t0 = now();
  const r = await deleteCookies(targets);
  console.log(`delete 200 cookies (batch verify): ${calls} cookie-API calls, ${(now() - t0).toFixed(1)} ms simulated, deleted=${r.deleted} failed=${r.failed.length}`);
  console.log("(before batching: 200 removes + 200 verification reads = 400 calls)");
}

console.log("\n== simulated page-inspect cost (fake page env, labelled simulated) ==");
{
  const { makePageEnv, runInPageEnv } = await import("../tests/fake-browser.mjs");
  const { pageInspectCombined } = await import("../src/core/page-storage.js");
  const ls = {};
  for (let i = 0; i < 1000; i++) ls[`key-${i}`] = "x".repeat(1000);
  const env = makePageEnv("https://shop.example.com", { localStorage: ls });
  // Counts-only opens (the popup main view) must not read 1000 values;
  // the keys view pays the reads only when the user opens it.
  for (const includeKeys of [false, true]) {
    let best = Infinity;
    for (let rep = 0; rep < 5; rep++) {
      const t0 = now();
      await runInPageEnv(env, pageInspectCombined, [{ includeKeys }]);
      best = Math.min(best, now() - t0);
    }
    console.log(`inspect 1000 keys x 1KB (includeKeys=${includeKeys}): ${best.toFixed(2)} ms simulated (best of 5)`);
  }
}

console.log("\nNote: popup startup + real cleanup timings are measured in Chromium by tests/e2e/run.mjs.");

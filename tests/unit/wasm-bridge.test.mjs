import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadBridgeFromBytes, BRIDGE_VERSION } from "../../wasm/bridge.js";
import { cookieInScope } from "../../src/shared/domain.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const wasmPath = join(root, "wasm", "crumboff_core.wasm");

test("WASM bridge contract: version + bulk filter agrees with JS mirror", { skip: !existsSync(wasmPath) && "wasm not built (run scripts/build-wasm.sh)" }, async (t) => {
  if (!existsSync(wasmPath)) { t.skip("wasm not built"); return; }
  const bytes = readFileSync(wasmPath);
  assert.ok(bytes.length > 1000 && bytes.length < 200_000, `wasm size sane: ${bytes.length}`);
  const bridge = await loadBridgeFromBytes(bytes);
  assert.ok(bridge, "bridge instantiated");
  assert.equal(bridge.ex.crumboff_bridge_version(), BRIDGE_VERSION);

  // Exercise the raw contract directly (same calls bridge.js makes).
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const domains = ["shop.example.com", ".example.com", "blog.example.com", "other.test", "evilexample.com", "deep.blog.example.com"];
  const list = enc.encode(domains.join("\n"));
  const host = enc.encode("shop.example.com");
  const dom = enc.encode("example.com");
  const alloc = (buf) => { const p = bridge.ex.crumboff_alloc(buf.length); new Uint8Array(bridge.ex.memory.buffer, p, buf.length).set(buf); return [p, buf.length]; };
  const [hp, hl] = alloc(host); const [dp, dl] = alloc(dom); const [lp, ll] = alloc(list);
  const outCap = 64;
  const op = bridge.ex.crumboff_alloc(outCap);
  const n = bridge.ex.crumboff_filter_cookie_domains(hp, hl, dp, dl, 1, lp, ll, op, outCap);
  assert.ok(n >= 0, `filter returned ${n}`);
  const text = dec.decode(new Uint8Array(bridge.ex.memory.buffer, op, n));
  const indices = text ? text.split(",").map(Number) : [];
  bridge.ex.crumboff_dealloc(op, outCap);
  bridge.ex.crumboff_dealloc(hp, hl); bridge.ex.crumboff_dealloc(dp, dl); bridge.ex.crumboff_dealloc(lp, ll);

  const scope = { mode: "domain", hostname: "shop.example.com", domain: "example.com" };
  const jsIndices = domains.map((d, i) => (cookieInScope({ domain: d }, scope) ? i : -1)).filter((i) => i >= 0);
  assert.deepEqual(indices, jsIndices);
  assert.deepEqual(indices, [0, 1, 2, 5]);

  // suggest_registrable via raw ABI
  const h2 = enc.encode("www.shop.example.co.uk");
  const [h2p, h2l] = alloc(h2);
  const op2 = bridge.ex.crumboff_alloc(64);
  const n2 = bridge.ex.crumboff_suggest_registrable(h2p, h2l, op2, 64);
  const sug = dec.decode(new Uint8Array(bridge.ex.memory.buffer, op2, n2));
  assert.equal(sug, "example.co.uk");
  bridge.ex.crumboff_dealloc(op2, 64); bridge.ex.crumboff_dealloc(h2p, h2l);

  // Shared-hosting mirror case (JS/Rust must agree).
  const h3 = enc.encode("www.alice.github.io");
  const [h3p, h3l] = alloc(h3);
  const op3 = bridge.ex.crumboff_alloc(64);
  const n3 = bridge.ex.crumboff_suggest_registrable(h3p, h3l, op3, 64);
  const sug3 = dec.decode(new Uint8Array(bridge.ex.memory.buffer, op3, n3));
  assert.equal(sug3, "alice.github.io");
  bridge.ex.crumboff_dealloc(op3, 64); bridge.ex.crumboff_dealloc(h3p, h3l);
});

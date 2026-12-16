# Benchmarks (measured, this machine, 2026-12-16)

Reproduce: `npm run build && node scripts/benchmark.mjs` and
`npm run test:e2e`. Numbers below are from an actual run in this
environment (Linux VPS, Node 22, Playwright Chromium). GitHub CI may
differ slightly; the *conclusions* are what matter and are re-derivable.

## Package sizes

| Build | Unpacked size |
|---|---|
| dist/chrome | 131.4 KiB |
| dist/firefox | 131.7 KiB |
| Optional WASM module (not shipped) | 33.9 KiB |

Growth since the 77.9 KiB first build is the RC feature set (cookie
protection, presets, auto-clean background, history, options sections)
plus larger rendered icons. Budget gate remains 200 KiB.

Gate: `scripts/lint.mjs` fails the build if either target exceeds
200 KiB unpacked.

## JS vs Rust/WASM (identical workloads, best of 5)

| Workload | JavaScript | Rust/WASM | Winner |
|---|---|---|---|
| Bulk cookie-domain filter, 20,000 domains (buffers pre-written) | 2.90 ms | 5.78 ms | JS |
| Bulk filter incl. encode+alloc+call+free per run | 2.90 ms | 6.82 ms | JS |
| suggestRegistrableDomain, 20,000 hosts (WASM: per-host crossings) | 11.15 ms | 16.59 ms | JS |
| Filter 5 cookies (typical site) | ~0.00 ms | not consulted | JS |

WASM cold instantiate: 0.37 ms. Bridge contract v1 verified by
`tests/unit/wasm-bridge.test.mjs` (WASM results == JS mirror on shared
vectors, incl. registrable-domain cases).

**Decision:** WASM is not shipped. Boundary-crossing costs (joining
20k domains into one buffer, parsing index output) exceed the trivial
per-cookie string comparisons; V8 JIT closes the rest. The crate and
bridge remain in-repo, tested, and can be re-enabled with
`CRUMBOFF_SHIP_WASM=1 npm run build` if future workloads (e.g. 100k+
cookies) change the calculus. Re-measure before re-enabling.

## Real-browser timings (Chromium E2E, 2026-12-16)

From `node tests/e2e/run.mjs` (Playwright Chromium, built extension):

- Popup DOMContentLoaded + CrumbOff render: **33 ms** (Chromium; 31 to 40 ms across runs/browsers).
- cleanSite, all six storage types on a seeded origin: **16 ms**
  (24 ms wall including harness setup; cookie and page operations
  now overlap, and counts-only inspection reads no stored values).
- Edge 159 E2E popup ready: 40 ms. Brave 159 E2E popup ready: 36 ms.
- Blocked IndexedDB path: error reported after the 3 s page-side
  timeout, by design (no hang).

Simulated-API timings from Node integration tests are labelled as such
wherever quoted; they are not browser numbers.

## Simulated API-call counts (fake browser, labelled simulated)

Deleting 200 cookies through `deleteCookies` (threshold over 25 uses one
shared verification pass):

- Before batching: 200 removes + 200 verification reads = 400 calls.
- After batching: 201 calls (200 removes + 1 verification read),
  survivors still detected and reported (integration test). Simulated
  wall time is not a browser number; the call count is the metric.

Simulated page-inspect cost (fake page env, 1,000 keys x 1 KB):
counts-only inspection 0.01 ms vs keys inspection 2.69 ms (best
of 5). The structural guarantee behind it is spy-tested: a
counts-only inspect performs zero Local Storage value reads.

## Resource posture (by construction, verified by inspection + E2E load)

- Idle CPU: no timers or intervals anywhere in `src/` (grep-verified);
  the background script is purely event-driven (install seeding,
  tab-close auto-clean). MV3 suspends the worker when idle.
- Idle RAM: no persistent extension process beyond the browser-managed
  service worker, which Chromium terminates when idle.
- Startup: popup parses ~77 KB of JS (popup + core + shared,
  unminified) and makes two API calls; no WASM, no network, no fonts.

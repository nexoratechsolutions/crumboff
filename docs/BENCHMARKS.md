# Benchmarks

Measured on this machine unless marked simulated. Reproduce with:

```bash
npm run build
npm run perf                    # node --expose-gc scripts/perf-bench.mjs
npm run benchmark               # JS vs Rust/WASM workloads
npm run test:e2e                # real Chromium E2E + popup interactions
npm run test:e2e:firefox        # real Firefox desktop E2E
npm run verify                  # lint + manifest validation + Node tests
```

Numbers can vary with machine load. Call counts and storage-operation counts
are exact in the simulated harness; wall-clock timings are indicative.
Simulated timings are never presented as real-browser timings.

## Package sizes (2026-12-20 build)

| Build | Unpacked size |
|---|---|
| dist/chrome | 195.5 KiB |
| dist/firefox | 195.7 KiB |
| Optional WASM module (not shipped) | 33.9 KiB |

The RC feature set (cookie protection, presets, auto-clean, history, options)
and the UI pass (ZIP export, per-item Copy, 384px responsive layout) account
for the growth from the original 77.9 KiB build. `scripts/lint.mjs` fails the
build above 200 KiB unpacked, per target. Runtime dependencies: zero.

## Performance-first pass (2026-12-20, simulated)

Method: `scripts/perf-bench.mjs` drives the production modules against a
faithful in-memory WebExtension API fake with a fixed 1 ms delay on browser
callbacks where timing is quoted. Each section runs in a fresh Node process,
so module caches and fake storage start empty, matching one extension context
per measurement. API and storage call counts are exact.

| Scenario | Before | After | Main change |
|---|---|---|---|
| listCookies, 10k cookies (metadata) | 18.01 ms, 1 getAll/call | 17.9 to 24.9 ms across runs (best 17.88), 1 getAll/call | unchanged hot path |
| deleteCookies, 10 cookies | 4.92 ms, 10 remove, 10 verification getAll | 3.5 to 4.4 ms, 10 remove, 1 verification getAll (20 to 11 total cookie API calls) | shared verification for all list sizes |
| deleteCookies, 200 cookies | 19.75 ms, 200 remove, 1 verification getAll | 19.4 to 20.4 ms, 200 remove, 1 verification getAll | already batched; no regression |
| cleanSite, all 6 types (9 cookies + seeded page storage) | 11.19 ms, getAll 10, remove 9, executeScript 5, permContains 1, storageGet 1, storageSet 1 | 14.5 to 19.7 ms simulated (noisy; no speed claim), getAll 3, remove 9, executeScript 5, permContains 1, storageGet 1, storageSet 1 | 1 list read + 2 domain-group verification reads (`shop.example.com` and `.example.com`) instead of 1 list + 9 per-cookie reads |
| cleanSite repeated 20x (history recorded) | historyLen 20, getAll 40, remove 20, executeScript 20, storageGet 21, storageSet 20 | historyLen 20, getAll 40, remove 20, executeScript 20, storageGet 1, storageSet 20 | in-memory history cache per context |
| saveSettings, 20 unchanged saves | 20 storage writes, 1 settings read | 0 writes, 1 read | value-equality check skips no-op writes |
| saveSettings, 20 changed saves | 20 storage writes | 20 storage writes | required persistence; still 1 read |
| background wake, no auto-clean rules (10 URL updates + tab close) | localGet 2, localSet 0, sessionGet 1, sessionSet 11, tabsQuery 0, cookie calls 0 | localGet 1, localSet 0, sessionGet 0, sessionSet 0, tabsQuery 0, cookie calls 0 | lazy rule-gated host tracking + cached settings |
| background auto-clean, 50 cookies (1 ms/call simulated) | 76.0 ms, getAll 1, remove 50, localGet 3, localSet 1, sessionGet 1, sessionSet 2, tabsQuery 1 | 16.5 to 18.8 ms, getAll 2, remove 50, localGet 2, localSet 1, sessionGet 1, sessionSet 2, tabsQuery 1 | bounded concurrency (8 removes in flight) + one post-remove verification read (added survivor detection) + cached settings/history |
| 200 cleanup history records | len 50, storageGet 201, storageSet 200 | len 50, storageGet 1, storageSet 200 | history cache; storage writes are still required to persist metadata |

`cleanSite` single-run simulated wall time did not improve reliably (noise on
this host); the verified effect is fewer browser API/storage calls and bounded
concurrency. Auto-clean wall time improved while also adding verification.

### Disk I/O effects

`storage.local` is disk-backed. Measured operation-count reductions:

- Unchanged settings saves: 20 writes avoided out of 20 (zero writes).
- Repeated cleanups in one context: history storage reads 21 to 1 for 20
  cleanups; 201 to 1 for 200 history records. Writes are unchanged because
  each actual cleanup/settings change must persist.
- Background without rules: tab-host `storage.session` reads 1 to 0 and writes
  11 to 0; `storage.local` settings reads 2 to 1. `storage.session` is
  memory-backed in current Chrome and Firefox; the fallback to `storage.local`
  on older engines still exists. Auto-clean with rules keeps session host
  state, now coalesced into bounded writes.
- Real bytes written to disk were not measured: browsers do not expose a
  portable per-extension I/O counter. These are exact API/storage operation
  counts, not byte measurements.

### Memory

- Simulated Node heap delta for 200 history records: 25.8 KiB before vs
  45.8 KiB after. The extra memory is the bounded 50-entry history cache held
  in memory to avoid repeated reads; it is released when the popup/context
  closes. The history array stays capped at 50 (verified after 200, 2,000 and
  10,000 synthetic record calls; the cache array length remained 50).
- Node heap deltas are not real-browser RAM. In a longer synthetic loop the
  Node heap delta moved from about 51 KiB at 200 records to about 109 KiB at
  10,000 records (V8/JIT and allocator effects), so this is not a leak claim
  either way. No unbounded arrays, timers, polling loops or accumulating
  listeners exist in `src/`.
- Background host map is bounded by open tabs; entries are removed on tab
  close and the map is cleared when auto-clean rules are turned off.
- Real idle RAM, peak RAM and idle CPU were not measured accurately here.
  Headless browser automation cannot isolate a single extension's process
  memory or idle CPU. Chrome MV3 service workers are stopped by the browser
  when idle; Firefox uses an event page. Both are event-driven with no timers.
- Real memory-leak testing (repeated popup open/close in a long-lived browser
  session) remains a manual check.

## Real-browser E2E (2026-12-20)

- **Chromium (Playwright Chromium, built extension)**:
  `npm run test:e2e` passed `run.mjs` (19/19 checks) and
  `popup-interactions.mjs` (all checks). `cleanSite` on the seeded origin:
  25 ms (wall 51 ms including harness setup). Popup ready: 61 ms in this run
  (previous runs were 31 to 40 ms; one cold run on a busy host).
  All six types verified empty by re-inspection; other origin intact.
- **Firefox 162.0.1 desktop** (`tests/e2e/firefox_e2e.py`): ALL PASS.
  Temporary test copy installs, real popup renders, production `cleanSite`
  returns `ok` for all six types and real page re-inspection is empty.
  Background auto-clean removed 2 exact-host cookies in 19 ms and recorded
  history after a rule was enabled through `storage.local` while the tab was
  open. The test copy pre-grants `host_permissions` (never shipped);
  permission-prompt flow is not automated.
- **Firefox Android**: no physical device or emulator available. Responsive
  and coarse-pointer checks passed at 320, 360 and 390 px widths in headless
  Chromium (23/23); Firefox Android support is by design, not device-verified.

## Historical real-browser timings (2026-12-16)

From earlier runs, kept for context (not re-measured this pass):

- Chromium popup ready: 30 to 39 ms; cleanSite all types: 16 to 25 ms.
- Edge 159 popup ready: 40 ms. Brave 159 popup ready: 36 ms.
- Blocked IndexedDB path reports an error after the 3 s page-side timeout,
  by design (no hang).

## JS vs Rust/WASM (identical workloads, best of 5)

| Workload | JavaScript | Rust/WASM | Winner |
|---|---|---|---|
| Bulk cookie-domain filter, 20,000 domains (buffers pre-written) | 2.90 ms | 5.78 ms | JS |
| Bulk filter incl. encode+alloc+call+free per run | 2.90 ms | 6.82 ms | JS |
| suggestRegistrableDomain, 20,000 hosts (WASM: per-host crossings) | 11.15 ms | 16.59 ms | JS |
| Filter 5 cookies (typical site) | ~0.00 ms | not consulted | JS |

WASM cold instantiate: 0.37 ms. Bridge contract v1 verified by
`tests/unit/wasm-bridge.test.mjs` when the optional binary is built.

**Decision:** WASM is not shipped. Boundary-crossing costs dominate trivial
per-cookie string comparisons. The crate and bridge remain in-repo, tested,
and can be re-enabled with `CRUMBOFF_SHIP_WASM=1 npm run build` if future
workloads change the calculus. Re-measure before re-enabling.

## Simulated page-inspect cost (fake page env, 1,000 keys x 1 KB)

Counts-only inspection 0.01 ms vs keys inspection 2.69 ms (best of 5). The
structural guarantee is spy-tested: a counts-only inspect performs zero Local
Storage value reads. Failed page injection now returns after one
`executeScript` error instead of retrying a legacy fallback; fallback calls
only run for a malformed success and are time-boxed.

## Resource posture

- No `setInterval`, alarms, polling or permanent content scripts in `src/`.
- Background is event-driven: install defaults, opt-in auto-clean on tab
  close, and `storage.onChanged` settings refresh. With no rules, a wake
  reads settings at most once and skips host tracking.
- Popup work happens on demand; in-memory caches live only for the context.
- Package budget gate: 200 KiB unpacked per target; current 195.5 and 195.7 KiB.

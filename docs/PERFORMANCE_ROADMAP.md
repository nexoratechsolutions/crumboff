# Performance roadmap

Measured findings, implemented optimizations, and remaining
opportunities. All numbers are from rerunnable commands
(`node scripts/benchmark.mjs`, `npm run test:e2e`,
`tests/e2e/branded-gui.mjs` under Xvfb). No fabricated figures.

## Baselines (2026-12-15, this VPS)

- Popup DOMContentLoaded + render (Chromium E2E): 30 to 39 ms across
  runs (34 ms latest).
- Full six-type cleanSite (seeded origin, Chromium): 25 ms.
- Bulk cookie-domain filter, 20,000 domains: JS 2.11 ms vs WASM
  6.10 ms (full encode/alloc/call/free path).
- Registrable-domain suggestion, 20,000 hosts: JS 9.26 ms vs WASM
  16.26 ms (per-host crossings).
- Package: Chrome 107.1 KiB, Firefox 107.4 KiB unpacked (200 KiB gate);
  zips about 37 to 45 KB depending on build.
- WASM cold instantiate: 0.41 ms (module itself not shipped).

## Bottleneck findings

1. **Storage inspect round-trips.** Inspect performed two
   `scripting.executeScript` calls (sync + async counts). Fixed:
   single combined injected call with a 10 s time-box and two-step
   fallback. Expected saving: one IPC round-trip per popup open and
   per refresh (popup opens are the hot path).
2. **Initial render left controls disabled.** Rows rendered during the
   initial busy state kept disabled Clear buttons after load (found in
   branded Chrome GUI testing; dimmed buttons in screenshots). Fixed
   by re-rendering rows when busy clears. Correctness fix discovered
   through GUI verification, not a benchmark.
3. **Port-bearing permission patterns silently returned zero cookies**
   (found in branded Chrome). Not a speed issue but a correctness one:
   pattern builder now drops ports; unit-tested.
4. **Large cookie lists.** Rendering thousands of rows costs DOM time
   and scroll jank. Mitigated with search/filter + 150-row render cap
   plus count label. Deletion itself stays O(n) verified removals
   (correctness first; per-cookie verification is not optional).
5. **Blocked IndexedDB deletes hung the popup** (found via Chromium
   E2E). Fixed with 3 s per-database page-side timeout + 15 s
   extension-side race. Worst-case cleanup latency is now bounded.

## Implemented optimizations (with before/after where measured)

| Change | Before | After |
|---|---|---|
| Combined storage inspect | 2 executeScript round-trips | 1 (+ fallback) |
| Cookie render cap | unbounded DOM rows | max 150 rows + search |
| Portless permission pattern | 0 cookies read (non-standard ports) | correct reads; no perf change |
| Busy-end re-render | disabled row buttons after load | enabled correctly |
| Zip rebuild hygiene | stale WASM entries persisted in release zip | 24-file clean zips (script deletes archives first) |

## Investigated and rejected

- Rust/WASM bulk filtering: slower at 20k and 50k-scale inputs because
  joining/parsing across the boundary dominates trivial string work.
  Crate retained, opt-in only (`CRUMBOFF_SHIP_WASM=1`).
- Caching counts between popup opens: rejected (stale counts violate
  the honesty rule; API reads are already fast relative to rendering).
- Parallel per-cookie deletion: rejected (verification ordering and
  API rate behavior favor sequential; measured cleanSite is 25 ms).

## V8/web guidance applied (2026-12-16)

Sources read for this pass: web.dev "Performance tips for JavaScript in
V8" (hidden classes, monomorphism, deoptimization), web.dev "Optimize
JavaScript execution" (batched DOM work, rAF/microtask timing), and
github.com/davidmarkclements/v8-perf (data structures first, Maps/Sets,
polymorphism costs). Applied only where relevant to this codebase:

- Uniform result-object shapes in cookie deletion (`{ok, name, message}`
  always, same field order, no fields added/deleted): stable hidden
  classes in hot loops.
- Map-based survivor lookup in batch verification (was nested `find`
  scans, O(n squared) on top of O(n) API calls).
- DocumentFragment batching for cookie/Local Storage list rendering
  (single DOM insertion instead of per-row appends).
- Cheap string signature instead of `JSON.stringify` allocations in
  the row-render memo check.
- In-memory caches for settings and last-cleanup reads (one storage
  read per context).
- No speculative micro-optimizations beyond these: popup startup is
  already about 34 ms end-to-end, and remaining hot paths are bounded
  by browser API latency, not JS execution.

## Remaining opportunities (ranked)

1. Popup startup breakdown by module (parse/execute vs first API
   response). Current end-to-end number is healthy (about 34 ms);
   split only if it regresses.
2. Large-jar deletion throughput: sequential verified removes are
   about 0.1 ms per cookie locally; a 5,000-cookie domain clean is
   roughly 0.5 s of API calls. Acceptable, but worth a benchmark if
   field reports appear.
3. IndexedDB-heavy sites: databases() count is O(1)-ish; deletion of
   many databases is sequential with 3 s worst-case timeouts each.
   A global deadline across databases (instead of per-database) would
   bound worst-case latency better; candidate refinement.
4. Options page: lists (history/protected/rules) re-render fully;
   fine at capped sizes (50 history max).
5. Memory: popup contexts are short-lived; no retention found.
   Background holds only a tabId-to-host map when auto-clean rules
   exist (bounded by open tabs; cleared on close).

## Regression concerns discovered

- `width: min(384px, 100vw)` on popup body shrank the desktop popup
  (viewport feedback loop in Chrome popups). Replaced with fixed
  384px + a fixed-360px rule under 383px viewport. Verified in
  branded Chrome screenshots before/after.
- Release zips once contained the opt-in WASM files due to in-place
  zip updates. Build script now deletes archives before zipping;
  zip contents asserted (24 files).

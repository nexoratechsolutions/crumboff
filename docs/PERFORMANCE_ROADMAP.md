# Performance roadmap

Measured findings, implemented optimizations, and remaining opportunities.
All numbers come from rerunnable commands (`npm run perf`,
`npm run benchmark`, `npm run test:e2e`, `npm run test:e2e:firefox`, and
preview/responsive checks) or are explicitly marked simulated. No fabricated
figures.

## Baselines and results (2026-12-15 to 2026-12-20)

- Package: Chrome 195.5 KiB, Firefox 195.7 KiB unpacked on 2026-12-20 (200 KiB
  gate); zero runtime dependencies. Earlier 2026-12-15 baseline was 107.1 KiB;
  growth is UI/feature work (export, copy, settings, protection, history).
- Popup DOMContentLoaded + render (Chromium E2E): historical 30 to 39 ms;
  61 ms in the 2026-12-20 single cold run on a busy host.
- Full six-type cleanSite (seeded origin): 25 ms real Chromium on 2026-12-20
  (16 to 25 ms historically); simulated single-run wall time before/after
  this pass was 11.19 vs 14.5 to 19.7 ms (noisy; no speed claim).
- 10k cookie listing: 18.01 ms simulated baseline, 17.9 to 24.9 ms after,
  always 1 getAll per call.
- Simulated call counts in this pass are the reliable evidence; see
  [BENCHMARKS.md](BENCHMARKS.md) for the full before/after table.

## Implemented optimizations

### Earlier passes (2026-12-16)

| Change | Before | After |
|---|---|---|
| Combined storage inspect | 2 executeScript round-trips | 1 combined call (+ time-boxed fallback for malformed success) |
| Cookie render cap | unbounded DOM rows | max 150 rows + search |
| Portless permission pattern | 0 cookies read on non-standard ports | correct reads; no perf change |
| Busy-end re-render | disabled row buttons after load | enabled correctly |
| Zip rebuild hygiene | stale WASM entries persisted in release zip | clean zips (build deletes archives first) |
| Cookie delete batching (>25) | 200 removes + 200 verify reads | 200 removes + 1 shared verify read |

### Performance-first pass (2026-12-20)

1. **Shared cookie verification for all list sizes.** Small deletions (<=25)
   used one `cookies.getAll` per cookie. Now every list uses one shared
   verification read per affected `(domain, store)` group; 10 cookies drop
   from 10 verification reads to 1 (total cookie calls 20 to 11). Correctness
   is preserved for stores, paths, duplicate names and partitioned cookies.
2. **Bounded-concurrency cookie removes.** Deletes now overlap up to 16
   independent `cookies.remove` calls (background auto-clean uses 8) instead
   of strictly sequential removes. No unbounded `Promise.all`.
3. **Lazy, rule-gated background.** With no auto-clean rules the worker reads
   settings once per wake (cold loads deduped), never reads/writes tab-host
   state (sessionGet 1->0, sessionSet 11->0), and skips tab tracking. Settings
   are cached per worker lifetime and refreshed through `storage.onChanged`.
   Enabling auto-clean seeds already-open tabs; disabling clears host state.
   Host persistence is coalesced to at most one in-flight write plus one
   queued write, and non-http navigations remove stale tab hosts.
4. **Faster, verified auto-clean.** Bounded 8-way remove concurrency plus one
   post-remove host verification read. Simulated 50-cookie auto-clean dropped
   from 76.0 ms to 16.5 to 18.8 ms while newly detecting silent survivors
   (status becomes `partial`). Auto-clean history is cached per worker.
5. **No-op settings writes skipped.** Value/array-equality comparison skips
   unchanged `saveSettings` writes: 20 unchanged saves write 0 times instead
   of 20 times. Changed saves still write.
6. **History cache.** `recordCleanup` reads storage once per context, then
   uses the bounded 50-entry cache: 20 cleanups do 1 storage read instead of
   21; 200 history records do 1 instead of 201. Persisted writes stay 20/200.
7. **Page inspect fail-fast.** A rejected injected script returns after one
   `executeScript` call with an honest unsupported/error result; legacy
   fallback runs only for malformed success and each fallback call is
   time-boxed (10 s). Cache Storage and service-worker clears use bounded
   8-way concurrency.
8. **Popup refresh/copy.** Local Storage clear flows use one page inspection
   instead of two; final cleanup-footer refresh overlaps; Copy uses the
   cookie `name` query to avoid transferring the whole jar; selected count is
   O(1) from a Set.
9. **Firefox desktop verification added.** `tests/e2e/firefox_e2e.py` drives
   real Firefox 162: install, real popup render, production `cleanSite` all
   six types verified empty, and real background auto-clean after a rule
   change. Firefox Android remains device-unverified.

## Investigated and rejected

- **`browsingData` API**: adds a broad `browsingData` permission/warning and
  offers less precise per-origin verification than the current APIs.
- **Rust/WASM bulk filtering**: slower at 20k and 50k-scale inputs because
  boundary join/parse costs dominate trivial string work. Crate retained,
  opt-in only (`CRUMBOFF_SHIP_WASM=1`).
- **Caching counts between popup opens**: rejected (stale counts violate the
  honesty rule; browser reads are O(1) queries and fast relative to rendering).
- **Optimistic deletion without verification**: rejected. Measured call-count
  savings are achieved by batching verification, not by dropping it.
- **IndexedDB or a persistent tracking database**: rejected; settings/history
  fit in `storage.local`, and tab hosts belong in memory-backed session storage.
- **`downloads` / `clipboardWrite` permissions**: rejected; export uses an
  anchor download and Copy uses async clipboard with fallback.
- **Unbounded parallel deletion**: rejected; worker pools cap concurrency.

## Remaining opportunities

1. **Large-jar deletion throughput**: 200 cookies use 200 removes + 1 verify
   read; 5,000 cookies means 5,000 remove calls. Bounded concurrency hides
   latency but cannot avoid per-cookie removal IPC. Native bulk removal is
   not available without `browsingData`, which is intentionally rejected.
2. **Real-browser memory and CPU profiling**: Node heap deltas and simulated
   timings do not replace profiling the extension process in Chrome and
   Firefox. A manual long-session leak check (open/close popup many times,
   repeat auto-clean) is still worthwhile.
3. **Firefox Android device testing**: no device/emulator run is available
   here. Best available validation is manifest validation, shared code paths,
   and responsive/coarse-pointer checks at 320, 360 and 390 px in headless
   Chromium. Do not claim device-verified Android support.
4. **Large Local Storage rendering**: list rendering is capped at 150 rows +
   search; if field reports show larger lists needing more, virtualize rather
   than raising the DOM cap.
5. **IndexedDB-heavy sites**: per-database delete already shares a global
   page-side deadline; keeping it bounded is preferred over adding complexity.

## Regression concerns discovered

- `width: min(384px, 100vw)` on popup body shrank the desktop popup
  (viewport feedback loop in Chrome popups). Replaced with fixed 384px + a
  fixed-360px rule under 383px viewport.
- Release zips once contained opt-in WASM files due to in-place zip updates.
  Build script deletes archives before zipping.
- Firefox snap's `/usr/bin/firefox` is a wrapper; geckodriver needs the real
  binary path (`FIREFOX_BIN` override supported).
- Shared verification must include `partitionKey: {}` and `storeId`, otherwise
  partitioned/container survivors would be missed; tests cover both.

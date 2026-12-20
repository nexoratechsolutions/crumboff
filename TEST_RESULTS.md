# Test results

Last performance-first run: 2026-12-20. Reproduce with the commands in
[docs/TESTING.md](docs/TESTING.md).

## Gates (`npm run build && npm run verify`): PASS

- Build: dist/chrome 195.5 KiB, dist/firefox 195.7 KiB (200 KiB budget each);
  zips built.
- Lint/security scan: 11 files OK, no forbidden patterns.
- Manifest validation: Chrome and Firefox valid.
- Node unit + integration: **70 pass, 0 fail, 1 skipped**
  (71 tests; skipped test is optional WASM module not built).
  Coverage includes domain/scope logic, page functions, cleaner integration,
  background auto-clean (lazy no-rule wake, settings `onChanged` seeding and
  clearing, restart persistence, bounded concurrency + survivor verification),
  cookie shared verification, small-list verification reads, `name` Copy
  query, no-op settings writes, history cache reads, fail-fast page inspect,
  bounded Cache Storage concurrency, blocked IndexedDB timeout/deadline.

## Simulated performance benchmark (`npm run perf`)

Each section runs in a fresh Node process against the fake WebExtension API
with exact call counts. Key after results (baseline in docs/BENCHMARKS.md):

- delete 10 cookies: 1 verification getAll (was 10); total cookie calls 11
  (was 20); simulated wall 3.5 to 4.4 ms.
- delete 200 cookies: 1 verification getAll + 200 removes; unchanged call count.
- cleanSite all six types: getAll 3 (was 10), remove 9, executeScript 5,
  storageGet 1, storageSet 1; simulated wall noisy (14.5 to 19.7 ms vs 11.19
  baseline; no speed claim).
- repeated cleanSite 20x: storageGet 1 (was 21); set 20; 40 getAll; 20 removes.
- settings saves: unchanged 20 -> 0 writes; changed 20 -> 20 writes; reads 1.
- background no rules: localGet 1 (was 2), sessionGet 0 (was 1), sessionSet 0
  (was 11), localSet 0, tabsQuery 0, cookie calls 0.
- background auto-clean 50 cookies: 16.5 to 18.8 ms (was 76.0 ms), getAll 2
  (added post-remove verification), remove 50, sessionSet 2.
- history 200 records: stored length 50, storageGet 1 (was 201), storageSet 200.
- Memory: Node heap delta for 200 history records 45.8 KiB vs 25.8 KiB
  baseline (bounded 50-entry history cache); history length capped at 50 after
  10,000 synthetic calls. Not a real-browser memory measurement.

## UI preview / responsive checks (headless Chrome, preview mock)

- Preview smoke: **30/30 PASS** (main, cookies, local storage, permissions,
  restricted/empty/blocked states, settings).
- Feature checks: **25/25 PASS** (copy cookie full value, copy local key,
  export dialog, ZIP downloads, permissions, subset export, options controls,
  quick preset).
- Responsive checks: **23/23 PASS** at 320, 360 and 390 px (no horizontal
  overflow, 40px+ coarse targets, export modal fits).

## Real Chromium E2E (`npm run test:e2e`): ALL PASS

- `tests/e2e/run.mjs`: 19/19 checks; cleanSite all six types verified empty by
  re-inspection; second origin intact; Secure/HttpOnly cookie removed; blocked
  IndexedDB reports error at ~3 s then clears after release; popup loads with
  no JS errors. cleanSite duration 25 ms (wall 51 ms incl. setup); popup ready
  61 ms in this run (cold/busy host; earlier runs 31 to 40 ms).
- `tests/e2e/popup-interactions.mjs`: ALL PASS (selection survives search,
  selected delete exact, Escape/backdrop cancel, confirmed clean empties
  origin and cookies, no page errors).

## Real Firefox 162.0.1 desktop E2E (`npm run test:e2e:firefox`): ALL PASS

- Test-copy extension installs with id `crumboff@nexoratech.solutions`.
- Real popup page renders CrumbOff.
- Production `cleanSite` returns `ok` for all six storage types; real page
  re-inspection shows cookies, Local/Session Storage, IndexedDB, Cache Storage
  and service workers all removed; second origin (`localhost`) cookie was
  seeded and isolated.
- Real background auto-clean: rule enabled in `storage.local` while a seeded
  tab was open, tab closed, 2 exact-host cookies removed, history entry
  `statuses.cookies = "ok"`, `automatic: true`, duration 19 ms.
- Harness limitation: test copy pre-grants `host_permissions` (never shipped);
  permission prompt itself is not automated.

## Browser availability and limits

- Google Chrome 159 branded, Microsoft Edge 159, Brave 159 were verified in
  the earlier 2026-12-16 pass (see docs/BROWSER_COMPATIBILITY.md); not rerun
  this pass. Opera not installed/tested.
- Firefox for Android: **not device/emulator tested**. Supported by design
  (manifest `gecko_android` 142+, responsive/coarse-pointer checks in headless
  Chromium only). Do not claim device-verified Android support.
- Rust/WASM suite: 6/6 pass was recorded on 2026-12-16; not rerun in this
  pass (WASM remains opt-in, not shipped).
- Real idle/peak RAM, idle CPU, real disk bytes and long-session leak testing
  were not measured in this environment.

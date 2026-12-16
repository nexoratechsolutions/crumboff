# Engineering log

Chronological record of significant findings, fixes, and measured
decisions. Newest first. Numbers are from this machine at the time.

## 2026-12-15: Release-candidate verification + competitive features

- Branded Chrome 159 does not honor `--load-extension` (removed
  upstream). Verified via Developer Mode GUI automation under Xvfb:
  real toolbar popup, real permission prompt, selective and full
  cleans, preset click, auto-clean on tab close. Screenshots kept.
- Edge 159 and Brave 159: full Chromium E2E passes unmodified.
- Defect: port-bearing host-permission patterns appeared granted yet
  exposed zero cookies in branded Chrome. `buildScopePattern` now
  emits portless patterns; unit-tested; re-verified in Chrome GUI
  (3 cookies read correctly after grant).
- Defect: popup rows rendered during the initial busy state kept
  disabled Clear buttons after load. `setBusy(false)` now re-renders.
- Defect: `width: min(384px, 100vw)` shrank the desktop popup
  (viewport feedback). Fixed to fixed 384px + fixed 360px under a
  383px viewport media query.
- Defect: release zips retained stale entries (in-place zip update).
  Build now deletes archives before zipping; zips verified (24 files).
  Exact-zip artifact re-tested end-to-end in Chromium: PASS.
- Firefox: popup page executes and renders correctly in Firefox 162
  (address-bar navigation screenshot). Toolbar click-through cleaning
  remains unverified: Marionette refuses script execution in
  privileged extension pages, and synthetic panel clicks proved
  unreliable in this environment. Recorded as a gap, not a pass.
- Features from competitive research (Cookie AutoDelete whitelist and
  tab-close patterns, per-site one-click demand): cookie Keep list
  with bulk-skip reporting, opt-in auto-clean cookies on tab close
  (optional tabs permission asked in context), cleanup presets,
  cookie search + 150-row render cap, bounded metadata-only history
  with clear, combined single-roundtrip storage inspect, responsive
  coarse-pointer UI, `gecko_android` declaration (web-ext lint clean).
- Clean-checkout clone reproduces build and tests.

## 2026-12-15: v1.0.0 production build

- Built the full extension: popup, cookie manager, Local Storage
  inspector, settings, Chrome/Firefox manifests. No runtime deps.
- **Bug (tests):** `listCookies` passed a scope without `hostname` to
  `cookieInScope`, crashing on undefined. Fix: normalize the effective
  scope at the `listCookies` boundary (`src/core/cookies.js`).
- **Bug (robustness):** the browser adapter bound `chrome.*`/`browser.*`
  once at module load; tests installing a fresh fake per test hit a
  stale binding (6 cascading failures). Fix: lazy resolution per call in
  `src/shared/browser-api.js`; popup now uses adapter helpers instead of
  a captured `api` object.
- **Bug (major, real Chromium):** IndexedDB cleanup hung forever when
  the page held an open connection (`deleteDatabase` blocks). The UI
  would have frozen. Fix: 3 s per-database timeout in the injected
  function plus a 15 s extension-side race; blocked databases report
  `error` honestly. Reproduced and verified in Chromium E2E (error in
  3002 ms, clears after release) and a unit test.
- **Bug (test design):** initial E2E used two ports on 127.0.0.1 as
  separate "sites"; cookies ignore ports, so one cookie space is shared.
  Fixed by using distinct hostnames (site-a.test/site-b.test) over HTTPS
  (secure context for Cache Storage/service workers).
- **Permission prompt in headless:** `permissions.request` from
  `evaluate` hangs awaiting a browser-UI gesture. E2E copy pre-grants
  host permissions (documented test-copy patch); request flow covered
  by integration tests. Production popup requests on real clicks.
- **JS vs WASM decision:** bulk filter 20k domains JS 2.10 ms vs WASM
  5.92 ms (incl. encode/alloc/free); suggest JS 9.48 ms vs WASM 16.45 ms.
  WASM excluded from shipped builds (`CRUMBOFF_SHIP_WASM=1` opt-in).
  Crate + bridge remain tested (cargo 6/6, bridge agreement test).
- **Firefox:** `web-ext lint` 0 errors/warnings/notices after declaring
  `data_collection_permissions: ["none"]` (AMO requirement). Real
  Firefox 162: temporary install OK, background seeding runs. Popup
  navigation is Marionette-blocked; recorded as a test gap, not a pass.
- **Brand:** original SVG identity (cookie with bite, dissolving crumbs,
  sparkle) in `assets/branding/`; PNG icons rendered from the master SVG
  in Chromium; popup/options use the symbol.
- Sizes: Chrome build 77.9 KiB, Firefox 78.0 KiB unpacked. Popup ready
  30 ms in Chromium E2E; full six-type cleanSite 25 ms.

## Earlier phases (same day)

- Phase 1: API capability research, compatibility matrix.
- Phase 2: cross-browser adapter, least-privilege permissions
  (optional per-site host grants).
- Phase 3: cookie manager with verified deletion.
- Phase 4: page-storage injection + inspector.
- Phase 5: premium popup/options UI.
- Phase 6: Rust/WASM experiment, benchmarked and rejected for shipping.
- Phases 7-9: tests, benchmarks, packaging, docs.

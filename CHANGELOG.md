# Changelog

All notable changes are recorded here. Dates are UTC.

## [1.0.2] - 2026-12-20

### New

- **Copy any item.** Cookie rows and Local Storage rows now have a Copy
  button. It copies the item name and value, even when the value is hidden
  in the list.
- **Export to ZIP.** Open Export from the popup header to choose Cookies,
  Local Storage, Session Storage, IndexedDB, Cache Storage, or service
  workers. Cookie values are optional. The ZIP file is saved to your device.
- **Clearer, smaller popup.** The desktop popup is now a fixed 384 pixels
  wide with compact rows and clearer labels. It also fits phone screens
  down to 320 pixels wide.
- **Simpler Settings.** Related options are grouped together, with clearer
  defaults for exports, scope, and cookie value display.

### Faster and lighter

- Cookie cleanup now needs fewer browser calls. Each cookie is still
  checked after deletion, but large and small lists share one check per
  domain instead of one check per cookie.
- Cookie deletion now runs in small parallel batches, so large cleanups
  finish faster without flooding the browser.
- Auto-clean on tab close now removes cookies in parallel and checks the
  result. If a cookie survives, you now see a partial result instead of a
  false success.
- Background work is now lazy. If auto-clean is off, CrumbOff reads your
  settings once and does no tab tracking. If auto-clean is on, it tracks
  only open tabs and saves state less often.
- Settings changes that do not change any value no longer write to disk.
- Repeated cleanups read history from memory after the first load. History
  stays limited to the last 50 entries.
- Restricted pages now show a clear error after one failed attempt, and
  older fallback checks have a time limit.
- Clearing Cache Storage and service workers now limits parallel work.

### Fixed

- Auto-clean now clears saved tab tracking when you turn auto-clean off,
  and forgets a tab when it navigates away from a normal website.
- Copy now reads only the cookie you selected.
- Local Storage clearing refreshes counts with one page check instead of two.
- The Firefox add-on ID is now `crumboff@nexoratech.solutions`.
- Firefox desktop is now verified end to end: install, popup, full cleanup,
  and background auto-clean all pass in real Firefox.

Permissions are unchanged. CrumbOff still runs only on your device and
sends no data anywhere.

## [1.0.1] - 2026-12-16

### Fixed

- Firefox showed no cookies ("None in scope") while Local Storage
  worked. The popup awaited a permission check before requesting host
  access, which consumed the Firefox user-input gesture and made the
  request reject; without the grant, `cookies.getAll` silently
  returns an empty list. Permission is now requested synchronously
  from the click handler, and a missing grant shows an honest
  "Permission needed" state instead of a fake zero.
- Origin scope queried by hostname, which structurally missed
  parent-domain cookies (`Domain=.example.com` sent to a subdomain
  page — what Cookie-Editor shows). Origin scope now queries the tab
  URL, returning exactly the cookies the page sends, parent-domain
  included; domain scope is unchanged.
- Partitioned (CHIPS) cookies were neither listed nor caught by
  deletion verification. Listing and verification now request all
  partitions (`partitionKey: {}`), and the tab's cookie store is
  honoured.
- Background auto-clean on tab close silently no-oped without host
  access; it now checks permission, records an honest `unsupported`
  status, and the popup toggle requests tabs + host access together.
- Firefox First-Party Isolation (FPI) made `cookies.getAll` reject
  without `firstPartyDomain`. Listing, deletion verification, and
  background auto-clean now retry once with `firstPartyDomain: null`
  (bounded error-path retry only; no cost on success).
- Minimum Chrome version raised to 119 (required for `partitionKey`
  in the cookies API); removed the old partition-property fallback
  from listing and background auto-clean.

### Changed

- Toolbar/address-bar icons redesigned: transparent orange-cookie
  glyphs instead of the black tile, with a simplified bold variant
  at 16px; favicon and site icon match, and `render-brand.mjs`
  renders the new transparent variants.

### Performance

- One indexed cookies query per popup refresh (zero when permission
  is missing), O(n) filtering with identity dedupe, batch deletion
  verification retained; fake-browser and integration tests now
  model Firefox/Chrome permission, gesture, partitioning and
  query-breadth semantics.

### Light buttons and hardening pass

- Lighter buttons throughout: row Clear, presets, Keep/Delete and
  options Remove are now ghost text buttons with tinted hovers; only
  the primary Clean/Grant actions are filled. Row selection uses a
  slim accent edge instead of a full border swap; badges lost their
  borders; entity lists get thin scrollbars.
- Hardening: per-job error guards in the concurrent cleaner,
  malformed cookie fields can no longer throw, popup save/delete
  handlers report failures instead of failing silently.
- Performance: cookie identity/search strings cached per load
  (no per-keystroke rebuilds), batch verification reads overlap,
  background tab seeding gated on auto-clean rules existing.

### Polish and performance pass

- Compact popup: single-line storage rows with right-aligned counts,
  tighter spacing everywhere, presets on one line, shorter clean
  button label. The main view now fits the 600px desktop popup
  height without scrolling.
- Clicking a storage row toggles its selection; opening the cookie
  manager focuses search; Enter applies the domain field; scope
  switch uses correct aria-pressed semantics.
- Performance: counts-only page inspection reads zero Local Storage
  values; async storage counts and IndexedDB/cache/service-worker
  clears run concurrently; cookie deletes use a bounded concurrency
  pool (order preserved); cleaner overlaps cookie and page work;
  popup startup overlaps settings and active-tab reads.
- Tests: 45 Node tests (zero-read inspect spy, deletion concurrency
  proof) plus the real-Chromium popup interaction suite.

### Bugfix pass

Each item was reproduced first, then fixed with a regression test
(43 Node tests, real-Chromium popup interaction E2E added).

- Settings: concurrent saves no longer lose patches; returned
  settings no longer share mutable arrays with the cache.
- Cookies: batch verification distinguishes cookies across stores
  and partitions; a null/false remove is never reported as success.
- Page inspect no longer fails when the page mutates Local Storage
  during iteration; deleting an already-absent key reports success.
- IPv6 hosts work in scope matching, remove URLs, and permission
  patterns; IP-literal domain scope degrades to origin scope.
- Registrable-domain suggestion no longer defaults to shared-hosting
  parents (github.io, netlify.app, vercel.app, etc.).
- Background auto-clean survives service-worker restarts (tab hosts
  persisted in session storage, seeded from open tabs) and records
  honest partial status and real duration.
- Popup: Escape/backdrop click properly cancel confirmations,
  cookie selections survive search re-renders, actions cannot overlap
  during post-clean refresh, domain input validation is stricter.
- WASM bridge: output-buffer retry frees the correct allocation
  size; Rust mirror aligned with JS (co.il, shared-hosting, IPv6).

## [1.0.0] - 2026-12-15

Initial production build.

- Popup: current-site detection, storage counts for cookies, Local
  Storage, Session Storage, IndexedDB, Cache Storage, service workers.
- Selective per-type cleaning with verification and structured results
  (ok / partial / error / unsupported).
- Cookie manager: list by name/domain/path/expiry/flags, individual and
  bulk deletion, partitioned-cookie handling where the browser exposes it.
- Local Storage inspector with per-key deletion.
- Origin and entire-domain cookie scopes with explicit confirmation.
- Settings: default scope, confirmation toggle, cookie-value visibility,
  accent color.
- Chrome MV3 and Firefox MV3 builds; per-site optional host permissions.
- Rust core crate with unit tests and an optional WASM bridge, benchmarked
  against JavaScript and excluded from shipped builds (JavaScript was
  faster at every measured workload size).
- Test suites: Node unit/integration tests, Rust tests, real-Chromium E2E,
  Firefox install check, Mozilla web-ext lint (0 findings).

Not yet done: store submission (packages prepared in docs/STORE.md),
Firefox popup-render automation, Microsoft Edge/Brave/Opera device labs.

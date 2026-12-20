# Browser compatibility

Evidence levels: **Verified** = exercised in that real browser by this
repo's automation or GUI verification. **Installed/rendered** = real
browser accepted the extension and rendered its popup page.
**Supported (design)** = built for it via feature detection, not yet run
there. **Inferred** = same engine family, no direct test. No claim
exceeds its evidence.

| Browser | Manifest | Cookies | Page storage (LS/SS/IDB/cache/SW) | Evidence |
|---|---|---|---|---|
| Chromium (Playwright build, 2026-12-20) | MV3 | Verified incl. HttpOnly, domain/subdomain, selective, protected-skip logic (integration) | Verified all types incl. blocked-IndexedDB timeout | `npm run test:e2e`: `tests/e2e/run.mjs` 19/19 + `popup-interactions.mjs` ALL PASS |
| Google Chrome 159.0.8154.58 (2026-12-16) | Same MV3 build, loaded via Developer Mode UI (branded builds dropped `--load-extension`) | Verified (counts after portless-pattern fix) | Verified full clean + selective LS + auto-clean via real toolbar popup | `tests/e2e/branded-gui2.mjs` + screenshots |
| Microsoft Edge 159.0.4402.55 (2026-12-16) | Same MV3 build | Verified (E2E) | Verified (E2E) | `CRUMBOFF_BROWSER_BIN=/usr/bin/microsoft-edge node tests/e2e/run.mjs` |
| Brave 159.1.101.63 (2026-12-16) | Same MV3 build | Verified (E2E) | Verified (E2E) | `CRUMBOFF_BROWSER_BIN=/usr/bin/brave-browser node tests/e2e/run.mjs` |
| Mozilla Firefox 162.0.1 desktop (2026-12-20) | MV3, background page, gecko + gecko_android settings, id `crumboff@nexoratech.solutions` | Verified: production `cleanSite` removed cookies on the fixture origin; background auto-clean deleted exact-host cookies and recorded history | Verified all six types cleared and re-inspected empty; real popup renders | `tests/e2e/firefox_e2e.py` ALL PASS (test copy pre-grants host permissions; permission prompt not automated) |
| Firefox for Android 142+ | Same Firefox build (`gecko_android`) | Supported (design): responsive popup, coarse-pointer targets | Supported (design) | No device/emulator run; responsive checks at 320/360/390 px in headless Chromium only (23/23). Not device-verified. |
| Opera | Same MV3 build | Inferred (Chromium) | Inferred | Not installed in test env |

## Firefox for Android status

- No physical Android device or emulator is available in this environment.
  Do not claim Firefox Android compatibility from desktop Firefox tests.
- Automated validation performed: manifest validation with `gecko_android`
  (`strict_min_version` 142+), no desktop-only assumptions in required flows,
  320/360/390 px responsive and coarse-pointer checks (23/23 in headless
  Chromium), and the shared production modules verified in real Firefox
  desktop and Chromium.
- Desktop-only note: the `commands` keyboard shortcut manifest entry is a
  desktop convenience; all required cleaning actions work through the popup
  UI. `tabs` remains optional and host access is requested per site.
- Best remaining validation: install `dist/crumboff-firefox.zip` on a real
  Android device or emulator, open the popup, grant a site, clean all six
  types and verify, then test opt-in auto-clean and settings.

## API differences handled

- **Promise vs callback style**: adapter accepts both, resolved lazily.
- **Background**: Chrome MV3 service worker vs Firefox MV3 background page;
  one classic script, no imports. Listeners are registered unconditionally at
  top level; with no auto-clean rules the worker reads settings at most once
  and performs no host tracking. Settings cache is refreshed through
  `storage.onChanged`; enabling rules seeds already-open tabs; disabling clears
  host state. Chrome worker termination is covered by persisted tab hosts and
  a restart test in the background integration suite.
- **`storage.session`**: memory-backed in current Chrome/Edge/Firefox; used
  for tab-host state only while auto-clean rules exist. Falls back to
  `storage.local` when unavailable, with coalesced writes and removal of the
  host key when rules are disabled.
- **Host permission for cookies**: patterns are portless host patterns
  (`buildScopePattern`). Verified defect: port-bearing patterns appear
  granted in Chrome yet expose zero cookies.
- **`scripting.executeScript({func})`**: Firefox 142+ declared minimum and
  verified in real Firefox 162; unavailable engines degrade to honest
  unsupported rows. A rejected injection fails fast (no fallback retry); the
  legacy fallback for malformed success is time-boxed.
- **Partitioned (CHIPS) cookies**: `partitionKey: {}` on reads/verification
  includes partitioned cookies; removal forwards `partitionKey`. Requires
  Chrome 119+ and works on Firefox 94+ per current docs; verified via fake-API
  tests and Chromium/Firefox E2E coverage of normal cookies.
- **Firefox First-Party Isolation (FPI)**: when enabled, `cookies.getAll`
  rejects without `firstPartyDomain`; listing, deletion verification and
  background auto-clean retry once with `firstPartyDomain: null` (MDN
  extension-context value). Covered by integration tests with a strict fake.
- **`indexedDB.databases()`**: absent in some engines; row reports
  unsupported instead of a fabricated count.
- **Branded Chrome `--load-extension` removal**: test harnesses must use
  Developer Mode GUI loading on branded builds; end users install from the
  store, unaffected.

## Minimum versions and identity

Chrome-family minimum: 119 (`partitionKey` in the cookies API). Firefox
desktop and Android: 142 (`strict_min_version` in both gecko blocks).
Firefox manifest declares `data_collection_permissions: ["none"]` (AMO
requirement for new submissions) and add-on id
`crumboff@nexoratech.solutions`. The ID is the Firefox add-on identity used
for signing, updates and AMO listing association; it is not an email or
contact address. If an add-on is already listed on AMO, keep its published ID
for updates; a different ID is a new add-on listing.

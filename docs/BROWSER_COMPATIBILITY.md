# Browser compatibility

Evidence levels: **Verified** = exercised in that real browser by this
repo's automation or GUI verification. **Installed/rendered** = real
browser accepted the extension and rendered its popup page.
**Supported (design)** = built for it via feature detection, not yet run
there. **Inferred** = same engine family, no direct test. No claim
exceeds its evidence.

| Browser | Manifest | Cookies | Page storage (LS/SS/IDB/cache/SW) | Evidence |
|---|---|---|---|---|
| Chromium (Playwright build) | MV3 | Verified incl. HttpOnly, domain/subdomain, selective, protected-skip logic (integration) | Verified all types incl. blocked-IndexedDB timeout | `tests/e2e/run.mjs` 19/19 |
| Google Chrome 159.0.8154.58 | Same MV3 build, loaded via Developer Mode UI (branded builds dropped `--load-extension`) | Verified (counts after portless-pattern fix) | Verified full clean + selective LS via real toolbar popup | `tests/e2e/branded-gui2.mjs` + screenshots |
| Microsoft Edge 159.0.4402.55 | Same MV3 build | Verified (E2E) | Verified (E2E) | `CRUMBOFF_BROWSER_BIN=/usr/bin/microsoft-edge node tests/e2e/run.mjs` |
| Brave 159.1.101.63 | Same MV3 build | Verified (E2E) | Verified (E2E) | `CRUMBOFF_BROWSER_BIN=/usr/bin/brave-browser node tests/e2e/run.mjs` |
| Mozilla Firefox 162.0.1 (desktop) | MV3, background page, gecko + gecko_android settings | Installed; popup page executes and renders in Firefox; toolbar click-through cleaning not automated (Marionette privileged-scope limits + synthetic-click unreliability) | Seeding verified; cleaning not driven in Firefox yet | `tests/e2e/firefox_check.py`, `firefox_gui_check.py`, `firefox_popup_probe2.py`; web-ext lint 0/0/0 |
| Firefox for Android 142+ | Same Firefox build (`gecko_android`) | Supported (design): responsive popup, coarse-pointer targets | Supported (design) | No device/emulator run yet |
| Opera | Same MV3 build | Inferred (Chromium) | Inferred | Not installed in test env |

## API differences handled

- **Promise vs callback style**: adapter accepts both, resolved lazily.
- **Background**: Chrome MV3 service worker vs Firefox MV3 background
  page; one classic script, no imports. Auto-clean listeners are
  registered unconditionally but only act on opt-in rules.
- **Host permission for cookies**: patterns are portless host patterns
  (`buildScopePattern`). Verified defect: port-bearing patterns appear
  granted in Chrome yet expose zero cookies.
- **`scripting.executeScript({func})`**: Firefox 142+ declared minimum;
  unavailable engines degrade to honest unsupported rows.
- **Partitioned (CHIPS) cookies**: `partitionKey` in the cookies API
  requires Chrome 119+; verified via fake-API tests; Firefox handling varies.
- **Firefox First-Party Isolation (FPI)**: when FPI is enabled,
  `cookies.getAll` rejects without `firstPartyDomain`; listing, deletion
  verification and background auto-clean retry once with
  `firstPartyDomain: null` (MDN extension-context value).
- **`indexedDB.databases()`**: absent in some engines; row reports
  unsupported instead of a fabricated count.
- **Branded Chrome `--load-extension` removal**: test harnesses must
  use Developer Mode GUI loading on branded builds (documented in
  testing docs); end users install from the store, unaffected.

## Minimum versions

Chrome-family: 119 (`partitionKey` in the cookies API). Firefox
desktop and Android: 142 (`strict_min_version` in both gecko blocks).
Firefox manifest declares `data_collection_permissions: ["none"]`
(AMO requirement for new submissions) and id `crumboff@crumboff.dev`.

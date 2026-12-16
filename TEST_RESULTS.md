# Test results

Last full run: 2026-12-16 (bugfix pass). Reproduce
with the commands in [docs/TESTING.md](docs/TESTING.md).

## Node unit + integration: 47/47 PASS

`tests/unit/` (domain logic, scope patterns incl. port-dropping,
protected-cookie matching, IPv6 hosts, shared-hosting suffixes, page
functions incl. blocked-IndexedDB timeout, combined inspect, and
mid-iteration Local Storage mutation) + `tests/integration/` (cleaner
vs fake WebExtension API: origin/domain isolation, permission denial
without fake success, partitioned cookies, selective cleaning,
protected-cookie skipping, bounded metadata-only history, background
auto-clean handler via vm-context stub incl. worker-restart
persistence, batch-delete store/partition identity, null-remove
handling, concurrent settings saves).

Bugfix pass (2026-12-16), each item reproduced before fixing:
settings lost-update race and cache mutation leak; batch cookie
verification conflating same-name cookies across stores/partitions;
deleteCookie reporting success on a null remove when verification
also failed; page inspect failing wholesale when the page mutates
Local Storage mid-iteration; IPv6 scope/remove-URL handling;
shared-hosting registrable-domain suggestion (github.io class);
background tab-host map lost on service-worker restart; popup modal
Escape leaking its promise; cookie selections lost on search
re-render; overlapping actions during post-clean refresh; WASM
bridge dealloc size mismatch on output-buffer retry; Rust/JS mirror
divergence (co.il).

Polish/perf pass (2026-12-16): compact single-line popup rows and
tighter spacing (main view fits the 600px desktop popup height);
counts-only page inspection reads zero Local Storage values
(spy-tested), async counts and IndexedDB/cache/service-worker
clears run concurrently, cookie deletes use a bounded concurrency
pool, cleaner overlaps cookie and page operations, popup startup
reads settings and the active tab in parallel. Real-Chromium
cleanSite measured 16-18 ms across runs after the change.

Light-buttons/hardening pass (same day): ghost-style buttons
(bordered pills removed; only the primary Clean/Grant buttons are
filled), slim accent-edge row selection, borderless badges, thin
scrollbars; per-job error guards in the concurrent cleaner so one
throwing subsystem cannot reject the whole clean; malformed cookie
fields can no longer throw; cookie identity/search strings cached
per load instead of rebuilt per keystroke; background tab seeding
gated on auto-clean rules existing.

## Rust: 6/6 PASS, clippy clean, fmt clean

WASM release build OK (33.9 KiB, excluded from shipped builds by
default; JS measured faster, see BENCHMARKS.md).

## Chromium E2E (Playwright Chromium): 19/19 PASS

Real built extension on seeded origins: all six storage types clean
with `ok` statuses, re-inspection empty, HttpOnly Secure cookies
removed, other origin preserved, selective clean, blocked IndexedDB
errors in about 3 s then clears, origin vs domain modes, HTTPS origin,
popup loads error-free (31 ms). Also re-run against the exact release
zip artifact (unzipped): PASS.

Popup interactions (`tests/e2e/popup-interactions.mjs`, real
Chromium): cookie selection survives search typing/clearing, selected
cookie deletion is exact, Escape and backdrop click cancel the
confirmation modal without deleting, and a subsequent confirmed clean
still empties the origin; no page errors. PASS (2026-12-16).

## Microsoft Edge 159.0.4402.55: E2E ALL PASS

Same runner with `CRUMBOFF_BROWSER_BIN=/usr/bin/microsoft-edge`.
Edge honors `--load-extension`; popup ready 39 ms.

## Brave 159.1.101.63: E2E ALL PASS

Same runner with `CRUMBOFF_BROWSER_BIN=/usr/bin/brave-browser`.
Popup ready 36 ms.

## Google Chrome 159.0.8154.58 (branded): GUI verification PASS

Branded Chrome no longer honors `--load-extension` (removed upstream
for security), so verification used the real Developer Mode UI under
Xvfb (`tests/e2e/branded-gui2.mjs`): toggled Developer mode, loaded
unpacked build through the GTK file chooser, opened the real toolbar
popup, granted the per-site permission through Chrome's real prompt,
and verified live: counts read correctly (3 cookies after grant),
preset selection works, Local Storage row clear emptied storage
(selective), full clean emptied all six types with the success toast,
and opt-in auto-clean removed cookies when the tab closed. Screenshots
in `tests/e2e/screenshots/chrome-*.png`.

Defects found and fixed during this verification:

1. Port-bearing permission patterns (`http://host:port/*`) silently
   exposed zero cookies in branded Chrome while appearing granted.
   Fixed with portless host patterns (`buildScopePattern`), unit tests.
2. Row Clear buttons stayed disabled after initial load (rendered
   during busy state). Fixed by re-rendering when busy clears.
3. Release zips retained stale entries (in-place zip updates).
   Build now deletes archives first; zips verified at 24 files.

## Firefox 162.0.1 (real binary): install + rendering verified

- Temporary install via Selenium/Marionette: OK (id
  `crumboff@crumboff.dev`); background seeding runs.
- Extensions panel lists CrumbOff with its icon
  (`tests/e2e/screenshots/firefox-ext-menu.png`).
- Popup page executes in Firefox: opened as a tab via the address bar,
  it renders brand and the correct cannot-clean state for its own tab
  (`tests/e2e/screenshots/firefox-probe2-after-type.png`).
- Mozilla `web-ext lint` on the Firefox build: 0 errors, 0 warnings,
  0 notices (including `gecko_android` declaration).
- NOT verified by automation: toolbar click-through cleaning in
  Firefox. Marionette in FF162 refuses script execution in privileged
  (extension) pages, and synthetic X11 clicks on the extensions panel
  proved unreliable in this environment. The identical modules are
  verified end-to-end in four Chromium-family browsers; residual risk
  is concentrated in Firefox-specific API surface (scripting `func`),
  mitigated by feature detection and honest unsupported states.

## Firefox for Android

Manifest declares `gecko_android` (128+); popup/options use responsive
layouts and coarse-pointer targets (mobile screenshots:
`tests/e2e/screenshots/mobile-*.png`, Chromium device viewport).
No Android device/emulator run yet: supported by design, not verified.

## Gates

`npm run verify` PASS (lint + security scan + manifest validation +
47/47 Node tests; earlier passes were 30, 35 (performance pass),
43 (bugfix pass), 45 (polish pass)). Clean-checkout clone: build + tests pass (WASM
bridge test skips by design when the optional binary is absent, full
pass after `scripts/build-wasm.sh`).

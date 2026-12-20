# Testing

Five layers, all runnable from a checkout. Exact commands:

```bash
npm run build
npm run verify        # lint gates + manifest validation + Node tests
npm run test:e2e      # real Chromium: run.mjs + popup-interactions.mjs
                      # (needs: playwright-core; see tests/e2e/package.json)
npm run test:e2e:firefox   # real Firefox desktop E2E (needs geckodriver + Firefox 142+)
npm run perf          # simulated API-call/storage benchmark
npm run benchmark     # JS vs Rust/WASM workloads
cargo test --manifest-path rust/crumboff-core/Cargo.toml
cargo clippy --manifest-path rust/crumboff-core/Cargo.toml --release -- -D warnings
```

Optional legacy checks: `python3 tests/e2e/firefox_check.py` (Selenium),
`npx web-ext lint --source-dir dist/firefox`.

## 1. Unit tests (`tests/unit/`)

- `domain.test.mjs`: URL parsing (ports, non-http schemes), registrable
  domain heuristic (co.uk etc.), scope matching incl. look-alike domains
  (`evilexample.com`), remove-URL building (Secure/`__Host-` prefixes),
  IPv6 hosts.
- `page-storage.test.mjs`: the exact injected functions, run against
  per-origin fake page environments: counts, key truncation, clearing,
  blocked-IndexedDB timeout and deadline, bounded Cache Storage concurrency.
- `wasm-bridge.test.mjs`: loads the built WASM, checks contract version,
  and asserts WASM results equal the JS mirror (skips if not built).

## 2. Integration tests (`tests/integration/`)

`tests/integration/cleaner.test.mjs` drives the production cleaner against a
faithful in-memory WebExtension fake (`tests/fake-browser.mjs`): host-permission
gated cookie reads, partitionKey-aware removal, First-Party-Isolation
`firstPartyDomain` retry, serialized page functions scoped per origin.

Also covered:

- `cookies.test.mjs`: origin/domain scoping, store/partition identity,
  small-list and large-list shared verification, silent survivor detection,
  Copy `name` query, fail-fast inspect.
- `background.test.mjs`: no-rule wake performs no host reads/writes and reads
  settings once; lazy rule-gated tracking; enabling rules seeds open tabs
  via `storage.onChanged`; disabling removes host state; restart persistence;
  bounded concurrent auto-clean with survivor verification; protected cookies.
- `perf.test.mjs`: 10k-cookie single `getAll`; no-op settings saves make zero
  writes; history cache uses one storage read per context; 10k rendering cap.
- `cleaner.test.mjs`: origin/domain isolation, permission denial (no fake
  success), selective cleaning, re-inspection after cleaning, inaccessible
  tabs, value stripping by default, history metadata only.

## 3. Real Chromium E2E (`npm run test:e2e`)

`tests/e2e/run.mjs` loads the built extension in Playwright Chromium, seeds
two HTTPS origins plus HTTP subdomain origins and an HTTPS origin with a
Secure/HttpOnly cookie, runs the production cleaner core in the extension
context and verifies by re-inspection:

- all six storage types clean on the selected origin,
- other origins' cookies and storage intact,
- selective cleaning removes only the chosen type,
- blocked IndexedDB (open page connection) errors in ~3 s, then clears after
  release,
- origin mode removes host-only + parent-domain cookies sent to the tab;
  domain mode removes domain + subdomain cookies but preserves unrelated domains,
- the real popup page loads with zero JS errors.

`tests/e2e/popup-interactions.mjs` covers selection surviving search, exact
selected deletion, Escape/backdrop cancels, and confirmed clean.

Harness limitation: headless browsers cannot answer a real
`permissions.request` prompt, so E2E copies pre-grant host permissions in a
test-only manifest patch. The request flow is covered by integration tests.

## 4. Real Firefox desktop E2E (`npm run test:e2e:firefox`)

`tests/e2e/firefox_e2e.py` uses Python stdlib + geckodriver (no pip
dependencies) to install a temporary test copy of `dist/firefox` in real
Firefox 142+ (verified on 162.0.1) and checks:

- extension installs and its real popup page renders (`CrumbOff`),
- production `cleanSite()` runs all six storage types with `ok` status,
  and re-inspecting the real page shows cookies, Local/Session Storage,
  IndexedDB, Cache Storage and service workers all removed,
- a second origin (`localhost`) keeps its cookie,
- real background auto-clean: enabling a rule in `storage.local` while a
  seeded tab is open, then closing the tab, deletes exact-host cookies and
  records an automatic history entry.

The test copy pre-grants `host_permissions: ["*://*/*"]` (never in shipped
builds). Snap Firefox needs the real binary via `FIREFOX_BIN` (for example
`/snap/firefox/current/usr/lib/firefox/firefox`); the script auto-detects
common paths. `MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1` is used to resolve the
extension UUID through privileged chrome context. Older Selenium-based
`firefox_check.py`/`firefox_gui_check.py` remain available for manual GUI
toolbar checks.

## 5. Firefox Android and performance checks

- Firefox Android: no device or emulator run is available. Validate with
  manifest validation (`gecko_android` 142+), shared Firefox/Chromium code
  paths, and responsive/coarse-pointer checks at 320/360/390 px (23/23 in
  headless Chromium). Do not claim device-verified Android support.
- `npm run perf`: simulated fake API with exact API/storage call counts,
  each section in a fresh Node process. Not a real-browser timing.
- `npm run verify`: lint/security scan, manifest validation, all Node tests.

## Fixtures

`tests/fixtures/test-site.html` seeds Local/Session Storage, a cookie,
IndexedDB (connection closed after seeding; `__holdIdb`/`__releaseIdb`
helpers reproduce the blocked-delete case), Cache Storage, and a
service worker (`sw.js`). Guarded for insecure contexts.

## Manual checklist (release builds, real Chrome + Firefox)

1. Load unpacked/zipped build; open any site; popup shows correct host.
2. Grant access; counts appear; deny access on second site; banner and
   honest empty state appear.
3. Clean cookies only: site logged out, other site still logged in.
4. Clean Local Storage only via manager: single key delete works;
   other origin keys intact.
5. Domain mode: subdomain cookies removed, shared domain cookie
   removed, unrelated domain intact; confirm dialog text correct.
6. chrome:// page: honest cannot-clean state.
7. Private window: behavior matches browser extension policy; no fake
   success.
8. Auto-clean: enable for a site, close its tab, confirm cookies removed,
   history entry added; disable and confirm no host tracking remains.

# Testing

Four layers, all runnable from a fresh checkout. Exact commands:

```bash
npm run build
npm run verify        # lint gates + manifest validation + node tests
cargo test --manifest-path rust/crumboff-core/Cargo.toml
cargo clippy --manifest-path rust/crumboff-core/Cargo.toml --release -- -D warnings
npm run test:e2e      # real Chromium: run.mjs + popup-interactions.mjs (needs: npx playwright-core install chromium)
python3 tests/e2e/firefox_check.py   # real Firefox (needs: pip selenium, Firefox binary)
node scripts/benchmark.mjs
npx web-ext lint --source-dir dist/firefox
```

## 1. Unit tests (`tests/unit/`)

- `domain.test.mjs`: URL parsing (ports, non-http schemes), registrable
  domain heuristic (co.uk etc.), scope matching incl. look-alike domains
  (`evilexample.com`), remove-URL building (Secure/`__Host-` prefixes).
- `page-storage.test.mjs`: the exact injected functions, run against
  per-origin fake page environments: counts, key truncation, clearing,
  and the blocked-IndexedDB timeout.
- `wasm-bridge.test.mjs`: loads the built WASM, checks contract version,
  and asserts WASM results equal the JS mirror (skips if not built).

## 2. Integration tests (`tests/integration/`)

`cleaner.test.mjs` drives the production cleaner against a faithful
in-memory WebExtension fake (`tests/fake-browser.mjs`): host-permission
gated cookie reads, partitionKey-aware removal, First-Party-Isolation
`firstPartyDomain` retry, serialized page functions scoped per origin. Scenarios: origin vs domain cookie
deletion, unrelated-site preservation, permission denial (no fake
success), selective combinations, re-inspection after cleaning
("reopen the site" check), inaccessible tabs, value stripping by
default.

## 3. Real-browser E2E (`tests/e2e/run.mjs`)

Loads the **built** extension in Playwright Chromium, seeds two HTTPS
origins plus HTTP subdomain origins (host-resolver-rules) and an HTTPS
origin with a Secure/HttpOnly cookie, then runs the production cleaner
core in the extension context and verifies by re-inspection:

- all six storage types clean on the selected origin,
- other origins' cookies and storage byte-for-byte intact,
- selective cleaning removes only the chosen type,
- blocked IndexedDB (open page connection) errors in ~3 s, then clears
  after release,
- origin mode removes host-only + parent-domain cookies sent to the tab;
  domain mode removes domain + subdomain cookies but preserves unrelated domains,
- the real popup page loads with zero JS errors (30 ms to ready).

Honest limitation of the harness: headless Chromium cannot answer a
real `permissions.request` prompt, so the E2E copy of the extension
pre-grants host permissions (test-copy manifest patch, documented in
the runner). The request flow itself is covered by integration tests.
The popup screenshot note: opening `popup.html` as a tab makes the
extension page the active tab, so that screenshot shows the honest
"this page cannot be cleaned" state.

## 4. Real Firefox check (`tests/e2e/firefox_check.py`)

Installs `dist/crumboff-firefox.zip` into real Firefox (162) via
Selenium/Marionette temporary install, seeds the fixture site, and
attempts popup rendering. Proven: install succeeds, background
storage seeding runs (profile storage dir created). Not automatable
today: Marionette blocks navigation to `moz-extension://` pages and
Playwright's Firefox build has no extension support, so Firefox popup
rendering/cleaning is verified by web-ext lint + shared code paths +
the manual checklist below, not by automation. Evidence levels are
stated in BROWSER_COMPATIBILITY.md.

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

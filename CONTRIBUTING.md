# Contributing to CrumbOff

Welcome. CrumbOff is a small, dependency-free browser extension with one
non-negotiable rule: **a cleanup for one site must never touch another
site.** Everything in this guide supports that rule, plus privacy
(nothing leaves the device) and verified results (never claim success
the browser did not confirm).

By participating you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).
Security issues go through [SECURITY.md](SECURITY.md), not public issues.

## Philosophy in one paragraph

Boring technology wins: vanilla ES modules, no framework, no bundler, no
runtime dependencies. Work happens on demand when the popup opens; the
background does nothing in steady state. Rust exists only where
benchmarks prove it faster than JavaScript (currently: nowhere in the
shipped build, and that is a measured result, not a preference). Read
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) before restructuring.

## Repository structure

```
src/popup        User interface (popup.html/css/js)
src/options      Settings page
src/background   Install-time defaults seeding only
src/core         cookies.js, page-storage.js, cleaner.js (orchestration)
src/shared       browser-api.js (adapter), domain.js (pure logic), settings.js
wasm/bridge.js   Optional Rust/WASM bridge (not shipped by default)
rust/crumboff-core/  Rust mirror of domain.js + WASM crate
manifests/       chrome.json / firefox.json (sources of truth)
scripts/         build, build-wasm, lint gates, benchmarks, brand rendering
tests/unit       Node unit tests (node:test, zero dependencies)
tests/integration  Cleaner vs a faithful fake WebExtension API
tests/e2e        Real Chromium (Playwright) + real Firefox checks
tests/fixtures   Seeded test-site page + service worker
assets/branding  Logo/icon SVGs (masters) and rendered PNGs
docs/            Architecture, compatibility, testing, performance, releases
```

## Prerequisites

- Node.js 22+ (`node --version`)
- Rust stable with `wasm32-unknown-unknown` target (only for the optional
  WASM crate): `rustup target add wasm32-unknown-unknown`
- Chromium for E2E: `npx playwright-core install chromium` (from
  `tests/e2e`, or use the root `playwright-core` dev dependency)
- Firefox binary for the Firefox check: see `tests/e2e/firefox_check.py`

Works on Linux, macOS, and Windows; the documented dev loop was built on
a Linux VPS.

## Setup (Linux VPS or desktop)

```bash
git clone <repo> crumboff && cd crumboff
npm install            # dev only: playwright-core for scripts/E2E helpers
npm run build          # dist/chrome + dist/firefox (+ zips)
npm run verify         # lint gates + manifest validation + Node tests
cargo test --manifest-path rust/crumboff-core/Cargo.toml
npm run test:e2e       # real Chromium end-to-end (needs the browser download)
```

Load unpacked builds:

- Chrome family: `chrome://extensions` → Developer mode → Load unpacked →
  `dist/chrome`
- Firefox: `about:debugging` → This Firefox → Load Temporary Add-on →
  `dist/firefox/manifest.json`

## Tests

| Suite | Command | What it proves |
|---|---|---|
| Unit | `npm test` (includes integration) | Pure logic, page functions, WASM/JS agreement, cleaner vs fake API incl. cross-site isolation |
| Rust | `cargo test` in `rust/crumboff-core` | Rust mirror logic + bridge contract |
| Chromium E2E | `npm run test:e2e` | Real extension, real APIs: deletion + preservation verified by re-inspection on seeded origins (HTTP+HTTPS, subdomains, blocked IndexedDB) |
| Firefox check | `python3 tests/e2e/firefox_check.py` | Real Firefox install + seeding (popup-render automation is blocked by Marionette limits; see docs/TESTING.md) |
| Mozilla lint | `npx web-ext lint --source-dir dist/firefox` | AMO manifest/code validation |
| Benchmarks | `node scripts/benchmark.mjs` | JS vs WASM, package sizes |

Every meaningful change must keep these green. A red E2E is a stop sign,
not a suggestion to raise timeouts: reproduce, fix, rerun.

## Formatting, linting, static analysis

- JavaScript: `npm run lint` (syntax check of shipped files, security
  scan forbidding `eval`/`new Function`/`fetch` to remote URLs/
  `innerHTML`, package-size budget). Two-space indent, semicolons,
  ES modules. No formatter is enforced; match the surrounding style.
- Rust: `cargo fmt` and `cargo clippy -- -D warnings` must be clean.
- Manifests: `npm run lint:manifests` (least-privilege permissions,
  version sync with `package.json`, referenced files exist).

CI (`.github/workflows/ci.yml`) runs all of the above on every PR.

## Coding standards

### JavaScript / browser APIs

- All browser API access goes through `src/shared/browser-api.js`.
  Feature-detect capabilities; never branch on browser name.
- Pure logic (domain matching, URL building) lives in
  `src/shared/domain.js` with zero browser/DOM imports so Node tests and
  the Rust mirror can share it.
- Injected page functions in `page-storage.js` must be fully
  self-contained: they are serialized into the page. No closures, no
  imports, no shared helpers. They run in the page, so they can only
  ever affect that origin. Keep them that way.
- Render untrusted strings with `textContent` only. Never `innerHTML`.
- Every destructive operation reports what the browser confirmed.
  Verify by re-reading (see `deleteCookie`).

### The JS/WASM boundary

- JavaScript owns: extension APIs, permissions, lifecycle, UI.
- Rust owns (optionally): pure bulk filtering. The contract is versioned
  (`wasm/bridge.js`, `BRIDGE_VERSION`), allocations are freed in
  `finally`, input sizes are capped, and any bridge failure falls back
  to the JS mirror.
- Do not ship WASM unless a benchmark on identical workloads beats JS.
  Current measurements: `docs/BENCHMARKS.md`. Re-measure before arguing.
- One boundary crossing per bulk operation. Never per-item calls.

### Security and privacy (hard requirements)

- No network calls in shipped code. No analytics/telemetry/ads.
- No new permissions without a written justification in
  `docs/PRIVACY.md` and a least-privilege review. Host access stays
  optional and per-site.
- Never log or persist cookie values or storage contents. Settings and
  last-cleanup metadata are the only persisted data.
- Validate every hostname/domain string before using it in a deletion.

### Performance

- No timers, polling, alarms, or permanent content scripts. Ever.
- Popup startup target: tens of milliseconds; no WASM load, no network.
- Cache only non-sensitive metadata. Debounce expensive refreshes.
- Record before/after numbers in `docs/BENCHMARKS.md` for perf changes
  (see `ENGINEERING_LOG.md` for the format).

## Pull requests

1. Branch from `main`. Keep changes focused; small PRs merge faster.
2. Add or update tests for behavior changes (unit at minimum; E2E for
   browser-visible changes).
3. Run `npm run verify`, `cargo test` + clippy, and E2E if you touched
   cleaning paths. Paste the summary in the PR.
4. Update docs (`ARCHITECTURE`, `COMPATIBILITY`, `BENCHMARKS`,
   `CHANGELOG`) when behavior, support, or numbers change.
5. Describe the change, the risk, and how you verified no cross-site
   deletion is possible.

Commit messages: imperative mood, short summary line, body explains
*why*. Example: `Verify cookie deletion by re-reading after remove`.

## Reporting issues

Include: browser + version, OS, CrumbOff version/commit, steps to
reproduce, expected vs actual, and whether data of another site was
affected (say so immediately if yes; that is our highest-severity bug
class). For storage bugs, include the fixture-like repro from
`tests/fixtures/` if possible. Never attach real cookie values or
storage contents to an issue.

## Proposing features

Open an issue first for anything touching scopes, permissions, or new
storage types. State: the user problem, the exact browser APIs involved,
what happens on browsers without those APIs, and the isolation argument
(why another site's data cannot be affected). Features that cannot
argue isolation will not be merged.

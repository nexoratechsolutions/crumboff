# Architecture

CrumbOff is deliberately boring technology: vanilla ES modules, no
framework, no bundler, no dependencies in the shipped code. Everything
runs on demand when the popup opens; the background script is event-driven
and does no work in steady state unless opt-in auto-clean is enabled.

## Layout

```
src/
  popup/        popup.html/css/js: the only UI surface in normal use
  options/      settings page (open_in_tab)
  background/   background.js: MV3 SW (Chrome) / event page (Firefox);
                seeds defaults on install, opt-in lazy auto-clean on tab
                close, refreshes cached settings via storage.onChanged
  core/
    cookies.js        list/delete cookies (cookies API), verify deletes
    page-storage.js   injected page functions + executeScript runner
    cleaner.js        orchestration across storage types, structured results
  shared/
    browser-api.js    promisified chrome.*/browser.* adapter, lazy binding
    domain.js         PURE logic: URL parsing, registrable-domain heuristic,
                      cookie scope matching, remove-URL building
    settings.js       settings + last-cleanup metadata (storage.local)
wasm/bridge.js        OPTIONAL Rust/WASM bridge (not shipped by default)
rust/crumboff-core/   Rust mirror of domain.js pure logic + raw-ABI bridge
manifests/            chrome.json / firefox.json (single source; build copies)
scripts/              build, lint/gates, benchmarks, manifest validation
tests/
  unit/               domain logic, page functions, WASM bridge agreement
  integration/        cleaner vs faithful fake WebExtension API
  e2e/                real Chromium (Playwright): seeded origins, real APIs
  fixtures/           test site page + service worker
```

## Data flow (one cleanup)

1. Popup opens → `tabs.query({active})` (via `activeTab`) → `parseSiteUrl`.
2. Counts: ONE `cookies.getAll` per refresh (`{url}` for origin mode,
   including parent-domain cookies the page sends; `{domain}` for domain
   mode), O(n) client-side scope filter + identity dedupe; missing host
   permission returns an explicit permission-needed state with zero
   getAll calls. Page counts via one injected combined call in the active tab
   (legacy two-step fallback only for a malformed success).
3. Host permission for the site/domain is optional per-site and requested
   synchronously from the user's click (gesture-safe; no awaited contains
   first). The optional grant is the site's root wildcard because Chrome
   filters cookies by cookie-host permission.
4. Cleaning: cookies deleted with bounded concurrency and verified by one
   shared post-delete read per affected (domain, store), catching partitioned
   survivors; page storage cleared by injected functions that can only touch
   the tab's own origin (browser-enforced isolation).
5. Results are structured per type (`ok|partial|error|unsupported`);
   the popup reports exactly that, and records non-sensitive metadata
   (time, scope label, statuses) as "last cleanup".

## Scope semantics (important)

- **Origin mode**: cookies the active page sends — host-only cookies for
  the tab hostname plus parent-domain cookies (`Domain=.example.com` on
  `shop.example.com`); sibling subdomain cookies never match. Page
  storage: always this exact origin.
- **Domain mode**: cookies whose stripped domain is the chosen domain or
  a subdomain of it (dot-bounded, so `evilexample.com` never matches
  `example.com`), plus the tab must be inside that domain. Page storage
  **stays origin-scoped**: browsers isolate it per origin and no
  extension API can clear another origin's storage. The UI says this
  explicitly before any domain-wide action.
- The registrable-domain suggestion is a heuristic (small built-in suffix
  list); the domain field is user-editable and shown before confirming.

## JS/Rust split

JavaScript owns all browser APIs, permissions, lifecycle and UI. Rust
mirrors the pure domain logic (`rust/crumboff-core`) behind a versioned
raw-ABI bridge (`wasm/bridge.js`, contract v1 in the crate docs). The
bridge is **not in the shipped builds**: measured benchmarks
(docs/BENCHMARKS.md) show JS faster at every realistic workload size, so
per the engineering rule "keep JS where JS wins", production filtering
is pure JS. Re-enabling requires new measurements beating JS 20k-domain
filter = 2.1 ms vs WASM 5.9 ms (encode+alloc+call+free).

## Performance invariants

- No polling, intervals, alarms, or permanent content scripts.
- Background is event-driven with no timers: no-rule wakes read settings at
  most once (cold reads deduped) and skip all tab-host tracking. Settings are
  cached per worker and refreshed by `storage.onChanged`; host tracking uses
  `storage.session` only while auto-clean rules exist, coalesced and cleared
  when rules are removed.
- Popup startup = parse small modules + 2 API round-trips (cookies,
  page inspect). No network. No WASM load.
- Package: ~196 KiB unpacked per browser (200 KiB gate), zero runtime
  dependencies. Settings/history caches are bounded per context (history max
  50); disk writes skip unchanged settings values; history reads use the cache.

## Security invariants

- No `eval`/`new Function`/`innerHTML` in shipped code (enforced by
  `scripts/lint.mjs`); all DOM text via `textContent`.
- Injected page functions are self-contained and origin-bound by
  construction; they return counts/status, never cookie values.
- Cookie values are stripped in the core unless Settings explicitly
  opts in; storage.local never holds names/values of site data.
- Deletion is verified (re-read): silent API no-ops report failure.

## Manifests

`manifests/chrome.json` (MV3 service worker) and
`manifests/firefox.json` (MV3 background page + gecko settings) are the
sources of truth; `npm run build` copies them into `dist/<browser>/`.
Version is single-sourced from `package.json` (enforced in validation).

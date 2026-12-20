<p align="center">
  <img src="assets/branding/crumboff-logo-light.svg" alt="CrumbOff logo" width="420">
</p>

<h1 align="center">CrumbOff</h1>

<p align="center"><strong>Leave no crumbs. Clear every trace.</strong></p>

<p align="center">
  A tiny, private browser extension that deletes cookies and site data for
  <em>one website only</em>, without touching any other site.
</p>

<p align="center">
  <a href="https://addons.mozilla.org/en-US/firefox/addon/crumboff-leave-no-crumbs/">
    <img src="site/assets/logos/firefox.svg" alt="Firefox logo" width="28" height="28">
    &nbsp;<strong>Get CrumbOff on Firefox Add-ons</strong> &rarr;
  </a>
</p>

<p align="center">
  <img src="assets/branding/social-preview.png" alt="CrumbOff social preview" width="720">
</p>

---

## Why CrumbOff?

Every website you visit leaves crumbs: cookies, Local Storage entries,
IndexedDB databases, cached assets, service workers. Browser settings
make you hunt through per-site menus, and "clear all data" nukes
everything, including sites you wanted to keep.

CrumbOff fixes that with one popup:

1. Open any tab.
2. See exactly what that site has stored.
3. Tick what you want gone. Press **Clean this site**.
4. Done. Every other website is untouched, and each deletion is verified.

## Features

- **Current-site overview**: domain, favicon, and counts for cookies,
  Local Storage, Session Storage, IndexedDB, Cache Storage, and service
  workers. Counts are real (read from the browser), never invented.
- **Selective cleaning**: clean everything, or pick individual storage
  types. Each row also has its own Clear button.
- **Cookie manager**: browse cookies by name, domain, path, expiry and
  Secure/HttpOnly/SameSite flags, with search. Copy any cookie as
  `name=value`, then Delete one, some, or all in scope. Cookie values stay
  hidden unless you turn them on in Settings.
- **Keep what matters**: mark cookies to protect (for example your login
  session). Bulk cleanup skips them and tells you how many were kept.
- **Optional auto-clean**: per site, clean cookies automatically when a
  tab on that site closes. Off by default, asked in context, cookies only.
- **Presets and history**: one-tap Cookies only / Quick / Everything
  selections, plus a local, clearable cleanup history (metadata only).
- **Local Storage inspector**: list keys (and truncated values) for the
  origin, copy a key as `key=value`, delete keys one by one.
- **ZIP export**: from the popup header, pick cookies, Local Storage,
  Session Storage, IndexedDB, Cache Storage or service workers and
  download a ZIP. Cookie values are optional. Exports stay on your device.
- **Two scopes, always labelled**: *This origin only*, or *Entire
  domain* for cookies across subdomains. Domain-wide actions explain
  the scope and ask first. Page storage is always origin-scoped,
  because that is how browsers isolate it.
- **Honest results**: every operation reports `ok`, `partial`, `error`,
  or `unsupported` based on what the browser actually did. Blocked
  databases, protected pages, and missing permissions are reported,
  never hidden.

![CrumbOff popup in branded Google Chrome](tests/e2e/screenshots/crumboff-popup.png)

*Screenshot: the real toolbar popup in Google Chrome 159, after a verified clean (captured via GUI automation), cropped to the popup.*

![CrumbOff settings page](tests/e2e/screenshots/crumboff-options.png)

*Screenshot: the real settings page, captured from Chromium during E2E tests, cropped to the settings cards.*

## How CrumbOff compares

Researched from current store listings and repos (full matrix with
sources: [docs/COMPETITIVE_ANALYSIS.md](docs/COMPETITIVE_ANALYSIS.md)).
Legend: Yes = documented, Partial = limited or global form, No = not
offered, hollow = not documented.

| Product | Clean one site | Beyond cookies | Keep / protect | Auto on tab close | Edit cookies |
|---|---|---|---|---|---|
| **CrumbOff** | Yes: all 6 types, verified | Yes: Local/Session Storage, IndexedDB, Cache, service workers | Yes: Keep list, counted skips | Yes: cookies, opt-in | No (deliberate) |
| Cookie AutoDelete | Partial: cookies | No | Yes: whitelist | Yes | No |
| Cookie-Editor | Yes: cookies | No | Not documented | No | Yes: edit/create/import/export |
| EditThisCookie V3 | Yes: cookies | No | Yes: protect/block | No | Yes |
| Cookie Editor Pro | Yes: cookies | No | Yes | Not documented | Yes + partitioned |
| Click&Clean | No: global | Partial: global cache/storage | Not documented | Partial: browser close | No |
| Clear Cache | No: global | Partial: global cache | No | No | No |
| Site Data Cleaner | Yes: one-click | Yes (listing) | Not documented | No | No |
| Clear Site Data | Yes: current or all | Partial | Not documented | No | No |
| Forget Me Not | Partial: rules | Partial: local storage by rules | Yes: keep rules | Partial: rules | No |
| Cookie Guardian | Partial: tab cookies | No | Yes: whitelist | Yes | Not documented |

Measured CrumbOff performance (competitor performance was not measured
and is intentionally not charted):

![CrumbOff benchmarks](assets/branding/benchmark.svg)

Reproduce with `npm run perf`, `npm run benchmark`, `npm run test:e2e` and
`npm run test:e2e:firefox`.
Numbers and method: [docs/BENCHMARKS.md](docs/BENCHMARKS.md).

## Privacy first

- **100% local.** No analytics, no telemetry, no ads, no network
  requests, no remote code. There is no server.
- **Least-privilege permissions.** Host access is asked per site, only
  when you use the feature, never at install time.
- **No idle background work.** No timers, no polling, no content scripts
  on any page. The background script only seeds defaults on install and
  handles opt-in auto-clean when enabled; otherwise it stays idle.
- **Small.** About 196 KiB unpacked, zero runtime dependencies.

Details: [Privacy](docs/PRIVACY.md) · [Security](SECURITY.md)

## Supported browsers

| Browser | Status |
|---|---|
| Google Chrome 159 (119+ supported) | Verified through the real toolbar popup (Developer Mode load; branded Chrome dropped `--load-extension`) |
| Microsoft Edge 159 | Verified end-to-end (Playwright E2E) |
| Brave 159 | Verified end-to-end (Playwright E2E) |
| Opera | Same Chromium MV3 package; not yet run |
| Mozilla Firefox 162 (142+ supported) | Verified end-to-end in real Firefox: temporary install, real popup render, production cleanSite for all six storage types re-inspected empty, and background auto-clean ([test](tests/e2e/firefox_e2e.py), [compatibility](docs/BROWSER_COMPATIBILITY.md)) |
| Firefox for Android 142+ | Declared in manifest; responsive/coarse-pointer checks passed at 320/360/390 px in headless Chromium. No device/emulator run yet: supported by design, not device-verified |

Not every browser exposes every capability. Where a browser cannot do
something, CrumbOff says so in the popup instead of pretending.

## What can be cleaned?

| Data type | How |
|---|---|
| Cookies | Cookies API; host-only, domain, Secure, HttpOnly and partitioned cookies (Chrome 119+) handled |
| Local Storage / Session Storage | Page script in the active tab (origin-bound by the browser) |
| IndexedDB | `indexedDB.databases()` + `deleteDatabase`; databases held open by the page are reported, not hidden |
| Cache Storage | `caches.keys()` + `caches.delete()` |
| Service workers | `getRegistrations()` + `unregister()` for the active origin |

Known limits (browser-internal pages, private windows, partitioned
cookies on some engines) are listed in
[KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md).

## How it works

![CrumbOff architecture diagram](assets/branding/architecture-diagram.svg)

The popup resolves the active tab, applies pure scope rules, reads
cookies through the cookies API, and inspects/cleans page storage with
a script injected into the active tab only. Every deletion is verified
by re-reading browser state. Full detail:
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## <img src="site/assets/icon.svg" width="24" alt=""> Install without the extension stores

Firefox users can install directly from [Firefox Add-ons](https://addons.mozilla.org/en-US/firefox/addon/crumboff-leave-no-crumbs/). For Chrome and other Chromium browsers, download the latest release zip from GitHub Releases, unzip it, and load it into your browser. No store account or source build needed.

### <img src="site/assets/logos/chrome.svg" width="24" alt="Chrome logo"> Chrome / Chromium

Works in Chrome, Brave, Edge and other Chromium browsers (Developer
mode required). Nothing is installed automatically: you load the
unpacked folder yourself in the steps below.

```bash
curl -L https://github.com/nexoratechsolutions/crumboff/releases/latest/download/crumboff-chrome.zip -o crumboff-chrome.zip && rm -rf crumboff-chrome && unzip -q crumboff-chrome.zip -d crumboff-chrome
```

1. Run the command above (or download the zip from the link below and
   unzip it into a folder you keep).
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the unzipped `crumboff-chrome`
   folder.

Download: [crumboff-chrome.zip](https://github.com/nexoratechsolutions/crumboff/releases/latest/download/crumboff-chrome.zip)

---

### <img src="site/assets/logos/firefox.svg" width="24" alt="Firefox logo"> Firefox

Works in Firefox 142+. Install from Firefox Add-ons above for automatic updates, or load the release zip as a temporary add-on. Temporary add-ons are removed when Firefox restarts: you load it yourself in the steps below.

```bash
curl -L https://github.com/nexoratechsolutions/crumboff/releases/latest/download/crumboff-firefox.zip -o crumboff-firefox.zip && rm -rf crumboff-firefox && unzip -q crumboff-firefox.zip -d crumboff-firefox
```

1. Run the command above (or download the zip from the link below and
   unzip it into a folder you keep).
2. Open `about:debugging` → **This Firefox** → **Load Temporary Add-on…**.
3. Select `manifest.json` inside the unzipped `crumboff-firefox` folder.

Download: [crumboff-firefox.zip](https://github.com/nexoratechsolutions/crumboff/releases/latest/download/crumboff-firefox.zip)

On Windows, use the download links and unzip with Explorer: no command
needed.

## Install (developer build)

```bash
npm install
npm run build
```

Then load the unpacked build:

- **Chrome / Edge / Brave / Opera**: open `chrome://extensions`
  (or the equivalent), enable Developer mode, choose
  **Load unpacked**, select `dist/chrome`.
- **Firefox**: open `about:debugging`, choose **This Firefox**,
  **Load Temporary Add-on…**, select `dist/firefox/manifest.json`.

Firefox is available on Firefox Add-ons. Chrome uses the manual install steps above; see [docs/STORE.md](docs/STORE.md).

## Usage

1. Click the CrumbOff toolbar icon on the site you want to clean.
2. If asked, grant access for that site (needed to read its cookies;
   access stays on your device).
3. Choose scope (this origin, or the entire domain for cookies).
4. Tick the storage types to remove, or use a row's **Clear** button.
   Use the manager views (the `>` buttons) for individual cookies/keys.
5. Confirm. Read the per-type result. Counts refresh immediately.

## FAQ

Short answers live in [docs/FAQ.md](docs/FAQ.md). The short version:
CrumbOff never sends data anywhere, never touches other websites, and
will tell you when a browser limitation stops a cleanup.

## Project status

- Implemented: full popup UI, cookie manager, storage inspector,
  settings, Chrome/Firefox builds.
- Tested: 47 Node unit/integration tests, Rust tests (6), and real-browser
  suites on Chromium, branded Chrome (GUI), Edge, and Brave, plus Firefox
  install/render checks. See the compatibility doc for exact boundaries.
- Benchmarks: JS beat the optional Rust/WASM filter at every measured
  size, so production filtering is pure JavaScript. Numbers and method:
  [docs/BENCHMARKS.md](docs/BENCHMARKS.md) and
  [docs/PERFORMANCE.md](docs/PERFORMANCE.md).

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Browser compatibility](docs/BROWSER_COMPATIBILITY.md)
- [Testing](docs/TESTING.md)
- [Performance](docs/PERFORMANCE.md)
- [Releasing / store submission](docs/RELEASING.md)
- [Engineering log](ENGINEERING_LOG.md) · [Test results](TEST_RESULTS.md)

## Contributing

Start with [CONTRIBUTING.md](CONTRIBUTING.md). Please report security
issues privately per [SECURITY.md](SECURITY.md).

## License

MIT. See [LICENSE](LICENSE).

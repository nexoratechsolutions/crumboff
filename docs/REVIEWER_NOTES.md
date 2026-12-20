# Reviewer notes (Chrome Web Store + Firefox AMO)

Paste-ready test instructions for store reviewers. Full permission
justifications are in `docs/STORE.md`; the privacy policy is live at
https://nexoratechsolutions.github.io/crumboff/privacy.html
(source: `docs/PRIVACY.md`).

## No account or setup needed

CrumbOff needs no login, no server and no configuration. It runs 100%
locally and makes no network requests. To test it:

1. Install the extension from the submitted package.
2. Create test data on any website you control or a public test page,
   e.g. on `https://example.com` run in the page console:
   `localStorage.setItem('crumboff-test','1'); indexedDB.open('crumboff-test');`
   and set a cookie for the site if you can.
3. Click the CrumbOff toolbar icon. The popup shows the current site
   with per-type counts (cookies, Local Storage, IndexedDB, Cache
   Storage, service workers).
4. If prompted, grant host access for the current site only — this is
   the optional per-site permission, requested at the moment of use,
   never at install time. In domain scope CrumbOff asks for the domain
   and warns first; page storage always stays origin-scoped.
5. Select a data type (e.g. Local Storage), press **Clean this site**,
   and confirm if asked. The counts drop to zero and the result status
   is shown (ok / partial / error). Reload the page: the test key is gone.
6. Open a different website and repeat — the other site's data is
   untouched. This one-site-only behaviour is the extension's purpose.
7. Optional: open the Cookie manager from the popup to list cookies by
   name/domain/path/expiry/flags and delete individually or in bulk.
   Cookie *values* stay hidden unless "show cookie values" is enabled
   in Settings (off by default), and are never transmitted anywhere.
8. Options page: default scope, confirmation toggle and accent colour.
   Settings and last-cleanup metadata (timestamps/scopes/statuses only,
   never site-data contents) persist in `storage.local` on-device.

## Build / source notes (for AMO source review)

- Submitted package: `dist/crumboff-firefox.zip` (Firefox) /
  `dist/crumboff-chrome.zip` (Chrome), built by `npm run build`
  (`scripts/build.mjs`, plain Node, no bundler).
- The build copies `src/` as-is (no transpilation, minification or
  obfuscation) and adds `manifests/chrome.json` or
  `manifests/firefox.json` as `manifest.json`. All JavaScript in the
  package ships in the package; there is no remote code, no `eval`.
- To reproduce from this source archive: `npm ci && npm run build`
  (Node >= 18; `npm run verify` runs lint, manifest validation and the
  Node test suite). Dev-only dependency: `playwright-core` for E2E tests.
- The optional Rust/WASM core (`rust/`, `wasm/bridge.js`) is an
  experiment excluded from shipped builds (see `docs/BENCHMARKS.md`);
  the submitted packages are pure JavaScript.
- Firefox: MV3, `browser_specific_settings.gecko.id` is
  `crumboff@nexoratech.solutions`, `strict_min_version` 142.0,
  `data_collection_permissions: ["none"]` — no data is collected or
  transmitted, ever.

## Contact

Nexoratech Solutions — https://github.com/nexoratechsolutions/crumboff/issues

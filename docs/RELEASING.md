# Releasing

## Versioning

Single source of truth: `version` in `package.json`. Manifest versions
are validated against it by `npm run lint:manifests`. Bump the version,
add a `CHANGELOG.md` entry, then build. SemVer: features/minor for new
capabilities, patch for fixes, major only for breaking scope changes.

## Build

```bash
npm run build            # dist/chrome, dist/firefox, both zips
npm run verify           # gates: lint, manifests, node tests
cargo test --manifest-path rust/crumboff-core/Cargo.toml
npm run test:e2e
npx web-ext lint --source-dir dist/firefox
```

Optional WASM (not shipped by default; see BENCHMARKS.md):
`bash scripts/build-wasm.sh` then `CRUMBOFF_SHIP_WASM=1 npm run build`.

Brand assets: `node scripts/render-brand.mjs` regenerates the PNG icons
(16px from `assets/branding/crumboff-toolbar-small.svg`, 32/48/128 from
`assets/branding/crumboff-toolbar.svg`, on a transparent background) and
the social preview from `assets/branding/*.svg` (needs the root
`playwright-core` dev dependency and a Chromium build).

## Store submission

Use the pack in [STORE.md](STORE.md): listing copy, permission
justifications, privacy policy text (hosted live at
https://nexoratechsolutions.github.io/crumboff/privacy.html; source of
truth `docs/PRIVACY.md`), screenshots in `tests/e2e/screenshots/`.

- Chrome Web Store: upload `dist/crumboff-chrome.zip`.
- Microsoft Edge Add-ons: same Chrome zip.
- Firefox AMO: upload `dist/crumboff-firefox.zip` (source zip = repo
  archive for review; builds are reproducible from `npm run build`).
- Brave/Opera: reuse the Chromium package per their processes.

CrumbOff has not been submitted yet; do not claim approval anywhere.

## Post-release

1. Tag `v<version>` and attach both zips plus `docs/BENCHMARKS.md`
   numbers to the release notes.
2. Smoke-test the zipped builds in clean Chrome and Firefox profiles
   using the manual checklist in TESTING.md.
3. Watch initial reviews/issues for browser-version surprises; record
   findings in ENGINEERING_LOG.md and BROWSER_COMPATIBILITY.md.

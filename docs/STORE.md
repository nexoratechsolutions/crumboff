# Store submission pack

Everything needed to submit CrumbOff to the Chrome Web Store, Microsoft
Edge Add-ons, and Firefox AMO. CrumbOff has **not** been submitted yet -
this document is the ready-to-submit pack, not a claim of approval.

## Packages

| Store | Artifact | Notes |
|---|---|---|
| Chrome Web Store | `dist/crumboff-chrome.zip` (`npm run build`) | MV3; 195.5 KiB unpacked (200 KiB gate) |
| Microsoft Edge Add-ons | same Chrome zip | Edge accepts Chromium MV3 packages |
| Firefox AMO | `dist/crumboff-firefox.zip` | MV3 + `browser_specific_settings.gecko` (id `crumboff@nexoratech.solutions`, min FF 142) |
| Brave | Chrome zip via "load unpacked"/store as Chromium build | Brave inherits Chrome Web Store builds where enabled |

Icons: 16/32/48/128 PNG in `src/assets/` (transparent glyphs rendered by
`scripts/render-brand.mjs` from `assets/branding/crumboff-toolbar-small.svg`
for 16px and `assets/branding/crumboff-toolbar.svg` for 32/48/128).
Store screenshots: `tests/e2e/screenshots/`
(popup.png, options.png from the Chromium E2E run; retake at store
resolution if the store asks for larger images).

## Listing copy

**Name:** CrumbOff: Leave no crumbs

**Short description (≤132 chars):**
Delete cookies, Local Storage, IndexedDB and cache data for ONE website: without touching any other site.

**Detailed description:**

> CrumbOff cleans one website at a time: exactly the way you asked.
>
> Open any tab and CrumbOff shows what's stored for that site: cookies,
> Local Storage, Session Storage, IndexedDB databases, Cache Storage and
> service workers. Tick what you want gone and press "Clean this site".
> Nothing else is touched.
>
> • This-site mode cleans the cookies the active tab's page sends (its host
>   plus parent-domain cookies, e.g. Domain=.example.com on shop.example.com).
> • Entire-domain mode also removes cookies set by subdomains (with a
>   clear warning first). Page storage stays origin-scoped: that's how
>   browsers isolate it, and CrumbOff tells you so.
> • Cookie manager: list cookies with domain, path, expiry and flags;
>   delete individually or in bulk. Cookie values are hidden unless you
>   turn them on in Settings.
> • Every deletion is verified against the browser. If something can't
>   be removed (blocked database, unsupported page), CrumbOff says so
>   instead of pretending.
>
> Private by design: no analytics, no telemetry, no ads, no network
> requests, no remote code. CrumbOff runs 100% locally and asks for host
> permission only for the site you're cleaning, only when you ask.
> 78 KB. No background polling. No accounts.

## Permission justifications (store review answers)

- **`cookies`**: core function: list and delete cookies for the
  user-selected site/scope; deletions are verified by re-reading.
  Cookie *values* are read only when the user enables "show cookie
  values" in Settings (default off) and are never transmitted.
- **`activeTab`**: identify the tab the user invoked the extension
  from; access is limited to that invocation.
- **`scripting`**: clear the active origin's Local Storage, Session
  Storage, IndexedDB, Cache Storage and service workers, which is only
  possible via page script on the user's active tab.
- **`storage`**: persist settings and last-cleanup metadata
  (timestamps/scopes/statuses only; never site data contents).
- **Optional host permissions (`*://*/*`)**: not requested at install.
  Chrome requires a host grant before the cookies API exposes a site's
  cookies; CrumbOff requests a grant for the current site (or domain in
  domain mode) at the moment the user uses the feature.

No remote code: all JS ships in the package; no `eval`, no `fetch` to
remote URLs (the optional WASM experiment is excluded from shipped
builds). Data handling: nothing leaves the device; see `docs/PRIVACY.md`,
hosted at https://nexoratechsolutions.github.io/crumboff/privacy.html.

## Pre-submit checklist

- [ ] `npm run verify` green (lint + manifests + tests)
- [ ] `cargo test` + `cargo clippy -- -D warnings` green (rust/, if changed)
- [ ] `npm run test:e2e` green in Chromium
- [ ] `npx web-ext lint --source-dir dist/firefox` clean (Firefox)
- [ ] Version bumped in `package.json` only (manifests validated against it)
- [x] Screenshots retaken if needed; privacy policy URL live: https://nexoratechsolutions.github.io/crumboff/privacy.html
- [ ] Test in a *release* Chrome + Firefox profile by loading unpacked/zips

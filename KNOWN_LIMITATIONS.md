# Known limitations

Honest list of what CrumbOff cannot do, and what it does instead.
Nothing here is hidden behind fake success.

## Browser limitations (affect every extension)

- **Browser-internal pages** (`chrome://`, `about:`, extension pages,
  Chrome Web Store, PDF viewer) cannot be scripted by any extension.
  CrumbOff shows a cannot-clean state with the reason.
- **Page storage is per-origin.** Local Storage, IndexedDB, caches,
  and service workers for *other* origins cannot be cleared by an
  extension. Domain mode therefore cleans cookies domain-wide and page
  storage for the active origin only; the UI says this explicitly.
- **Private/incognito windows** follow each browser's extension policy
  for private mode. Where page access is blocked, CrumbOff reports
  unsupported instead of failing silently.
- **Partitioned (CHIPS) cookies**: removal with `partitionKey` works
  where the browser exposes it (Chrome 120+). Other engines vary;
  unverifiable removals report failure after re-reading.

## Data-specific limitations

- **Open IndexedDB connections block deletion.** If the page keeps a
  database connection open, deletion times out after 3 s per database
  and reports an error. Reload the page and retry.
- **HttpOnly cookies** cannot be read or set from page JavaScript
  (by design, in every browser). CrumbOff manages them through the
  cookies API only, which is the supported path.
- **Expired/session cookies** may disappear on their own schedule;
  counts always reflect a fresh read.
- **Registrable-domain suggestion is a heuristic** (small built-in
  suffix list, not the full Public Suffix List). It recognises common
  multi-label suffixes and well-known shared-hosting parents
  (github.io, netlify.app, vercel.app, and similar), but an unlisted
  shared parent can still be suggested too broadly. The domain field
  is editable and shown in the confirmation before any domain-wide
  action, so check it there.
- **IP-literal hosts** (127.0.0.1, [::1]) have no subdomains: domain
  scope behaves exactly like origin scope for them.
- **Cookie values** are hidden unless enabled in Settings; even then
  they are truncated for display.

## Testing limitations

- **Firefox toolbar click-through**: Marionette in Firefox 162 refuses
  script execution in privileged (extension) pages, and synthetic X11
  clicks on the extensions panel proved unreliable without a window
  manager. Proven in Firefox instead: install, panel listing with icon,
  popup page execution/rendering (address-bar navigation screenshot),
  fixture seeding, Mozilla linter clean. The identical cleaner modules
  are verified end-to-end in Chromium, Chrome, Edge, and Brave.
- **Firefox for Android**: manifest (`gecko_android`) and responsive UI
  are shipped and lint-clean, but no device/emulator run has been done
  yet. Treat as supported by design, not verified.
- **Headless permission prompts**: Chromium E2E pre-grants host
  permissions in the test copy because a real prompt needs browser-UI
  interaction. The request flow was additionally verified manually via
  GUI in branded Chrome (real prompt, grant, counts appeared).
- **Branded Chrome automation**: `--load-extension` was removed from
  branded builds upstream; verification uses Developer Mode GUI loading
  under Xvfb (`tests/e2e/branded-gui2.mjs`).
- **Opera**: not installed in the test environment; same Chromium MV3
  package as verified browsers, listed as inferred only.
- **Screenshots**: genuine captures. Toolbar popup shots come from
  branded Chrome GUI runs (`chrome-*.png`); the tab-opened popup shots
  (`popup.png`) show the cannot-clean state because a popup opened as a
  tab is its own active tab.

## Not planned

- Cleaning other origins' page storage (impossible for extensions).
- Syncing settings across devices (would require a server; contradicts
  the privacy model).
- Browsing/editing cookie values by default (privacy choice).

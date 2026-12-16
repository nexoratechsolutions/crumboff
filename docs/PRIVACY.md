# CrumbOff privacy policy

CrumbOff is a local-only browser extension. This policy describes exactly
what the code does: it is also the disclosure text to reuse in store
listings.

Canonical hosted URL (for store listings):
https://nexoratechsolutions.github.io/crumboff/privacy.html

## What CrumbOff accesses

Only when you open its popup on a tab:

- The active tab's URL/host (to know which site you asked to clean).
- Cookies for that site/scope via the `cookies` API (names/domains/paths/
  flags/expiry; **values only if you explicitly enable "show cookie
  values" in Settings**).
- Page storage of the active origin (Local Storage keys/values when you
  open the Local Storage inspector; IndexedDB/cache/service-worker
  *counts* otherwise) via injected page script in that tab only.

## What CrumbOff stores

In `storage.local` (on your device only):

- Settings (default scope, confirm toggle, accent).
- Last-cleanup metadata: timestamp, scope label, host, selected types,
  per-type status. **Never** cookie names/values or storage keys/values.

## What CrumbOff never does

- No network requests of any kind (the only `fetch` in the codebase loads
  the extension's own optional WASM module from the extension origin;
  the shipped builds don't include it: see docs/BENCHMARKS.md).
- No analytics, telemetry, advertising, fingerprinting, or remote code.
- No transmission of cookie values or storage values anywhere.
- No background polling, timers, or content scripts on any page.

## Permissions (least privilege)

| Permission | Required? | Why |
|---|---|---|
| `cookies` | yes | List/delete the selected site's cookies; verify deletion. |
| `activeTab` | yes | Know which tab you invoked CrumbOff from. |
| `scripting` | yes | Run CrumbOff's cleanup code in the active tab (the only extension mechanism for per-origin page storage). |
| `storage` | yes | Settings + last-cleanup metadata. |
| Host access `*://*/*` | **optional**, per-site | Chrome requires a host grant to read a site's cookies. CrumbOff asks only for the current site/domain and only when you use the feature. No host permission is requested at install time. |

## Data retention

Settings and last-cleanup metadata persist until you clear extension data
or uninstall. Uninstalling removes everything.

## Contact

Privacy questions: use the issue tracker / support address declared in
the store listing. There is no server to contact data to: by design.

# Feature roadmap

Prioritization evidence and status. Implemented items were verified in
real browsers where the harness allows (see TEST_RESULTS.md).

## High priority: implemented and verified

| Feature | Evidence | Status |
|---|---|---|
| Cookie protection (Keep list, bulk-skip with count) | Cookie AutoDelete whitelist behavior; r/firefox threads on keeping only the login cookie | Implemented (popup + options + cleaner), unit/integration tests, branded Chrome GUI spot-check pending re-run after final build |
| Auto-clean cookies on tab close (opt-in per host) | Flagship Cookie AutoDelete feature; PrivacyGuides request | Implemented (background events, optional tabs permission asked in context), vm integration tests. Real-browser tab-close verification: pending a GUI run; logic covered by tests |
| Cleanup presets (Cookies only / Quick / Everything) | One-click cleaners' appeal; reduces popup interaction cost | Implemented; verified in branded Chrome GUI (selection narrowed live) |
| Cookie search/filter + capped rendering | Cookie-Editor search praise; large-jar rendering cost | Implemented (150-row render cap + search); logic in popup, covered by E2E load |
| Cleanup history (bounded 50, metadata only, clearable) | Transparency expectations; cheap to provide locally | Implemented (options list + clear); integration test asserts no values stored |
| Firefox Android support | Mozilla Android catalog scarcity (launch posts); MDN gecko_android | Implemented manifest declaration + responsive/coarse UI; web-ext lint clean; no device/emulator verification yet (see KNOWN_LIMITATIONS) |
| Portless host-permission patterns | Found in branded Chrome (cookies silently invisible with port grants) | Fixed, unit-tested, re-verified in branded Chrome (3 cookies read after grant) |
| Row-button enable bug fix | Found in branded Chrome (buttons rendered disabled after initial busy render) | Fixed (re-render on busy end), verified via GUI modal opening |

## Medium priority: useful, deferred with reasons

| Idea | Why deferred |
|---|---|
| Auto-clean page storage on tab close | Page is gone at close time; would need speculative pre-close hooks that browsers do not reliably offer. Cookies-only now, honestly labelled. Revisit if a reliable pre-unload path appears. |
| Storage-usage trends over time | Requires repeated background measurement (privacy + battery cost). On-demand sizes already shown. Could add opt-in snapshots later from popup visits only. |
| Per-site cleanup profiles beyond presets | Presets cover the common intents; named custom profiles add sync/storage complexity. Revisit after preset usage is proven. |
| Bulk multi-site cleaning | Needs visited-site inventory (history/tabs permissions + tracking). Conflicts with the privacy model; rejected unless a permission-light source appears (user-pinned site list is a possible middle ground). |
| Largest-consumer highlighting in IndexedDB | `indexedDB.databases()` gives names, not sizes; per-database size needs opening each DB (expensive, invasive). Local Storage sorted-by-size already shipped. |
| Keyboard shortcuts (custom commands) | MV3 commands API is cheap (`_execute_action`); candidate next step. Popup-internal Escape/back handling already added. |

## Experimental

| Idea | Note |
|---|---|
| WASM bulk filtering for very large jars | Benchmarked slower at 20k domains (JS 2.11 ms vs WASM 6.10 ms full-path). Revisit only if field data shows 100k-plus cookie jars. |
| Pre-close page-storage snapshot warnings | Warn in popup when a database is held open (already reported as error). A dedicated "reload first" hint is included in error text. |

## Rejected

| Idea | Reason |
|---|---|
| Cookie value editing / import / export | Developer-tool surface; accident and privacy risk in a consumer cleaner. Cookie-Editor serves this well. |
| Global clear-all-data modes | Violates the one-site promise; browsers already offer global clearing. |
| Cloud sync, accounts, analytics | Contradicts the local-only privacy model. |
| Background usage monitoring/trends by default | CPU/battery/privacy cost without user pull. |
| Undo promises | Deleted data cannot be restored; guidance text instead of fake undo. |

## Evidence notes

Demand signals come from the sources in COMPETITIVE_ANALYSIS.md (repos,
store listings, PrivacyGuides, Reddit threads). No invented statistics.
Priorities weigh user benefit against isolation risk: anything that
could silently widen deletion scope (auto rules, bulk modes) requires
opt-in, per-host scoping, and a visible off switch, which is how the
implemented auto-clean and protection features are built.

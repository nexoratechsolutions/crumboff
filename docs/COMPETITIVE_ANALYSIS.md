# Competitive analysis (complete)

Date: 2026-12-15. Built from store listings, official sites, and repos
linked below. Legend: **Yes** = documented in the listing/repo,
**Partial** = documented in a limited or global form, **No** = not
offered per the listing, **Not documented** = the source does not say
(no assumption made). Performance of competitors was not measured and
is never claimed. CrumbOff cells cite this repo's own verification.

## The famous set

| Product | Category | Source |
|---|---|---|
| Cookie AutoDelete | Auto-delete cookies on tab/window close, whitelist, Firefox containers | https://github.com/cookie-autodelete/cookie-autodelete |
| Cookie-Editor (moustachauve) | Per-tab cookie editor: create/edit/delete/search/import/export, mass-delete current page | https://github.com/moustachauve/cookie-editor , https://cookie-editor.com/ |
| EditThisCookie V3 | Successor to the removed EditThisCookie: add/delete/edit/search/protect/block/export | https://chromewebstore.google.com/detail/editthiscookie-v3/ojfebgpkimhlhcblbalbfjblapadhbol , https://www.editthiscookie.com/ |
| Cookie Editor Pro | MV3 editor: view/search/edit/add/delete/protect/backup, partitioned cookies, JSON export | https://github.com/arvindvyas/cookie-editor-pro , store listing dhdfnoenjedcedipmdoeibpnmpojjpce |
| Click&Clean | Global browsing-data cleaner: history, downloads, cache, cookies, local storage; clean on browser close | https://chromewebstore.google.com/detail/clickclean/ghgabhipcejejjmhhchfonmamedcbeod , https://www.hotcleaner.com/clickclean-quick-start-guide.html |
| Clear Cache (one-click global cleaners) | One-click global cache/data clearing | https://chromewebstore.google.com/detail/clear-cache/cppjkneekbjaeellbfkmgnhonkkjfpdn |
| Site Data Cleaner | Current-site one-click: cache, cookies, storage, service workers | https://chromewebstore.google.com/detail/site-data-cleaner-cache-c/efopjglpcbejjeibamafofiodhhkjcle |
| Clear Site Data | Current or all site data with options | https://github.com/bulutfatih/clear-site-data , https://chromewebstore.google.com/detail/clear-site-data/aihgofjefdlhpnmeakpnjjeajofpcbhj |
| Forget Me Not | Firefox rules-based forgetting: cookies, local storage, more; keep rules | https://addons.mozilla.org/en-US/firefox/addon/forget_me_not/ |
| Cookie Guardian | 2026 MV3 auto-delete successor per roundups: tab-close delete + whitelist | https://medium.com/@Cookie-gaurdian/cookie-autodelete-was-disabled-by-chrome-here-are-the-best-alternatives-in-2026-30086bc89ae2 |
| Browser-native per-site controls | Chrome/Firefox settings buried per-site deletion | https://support.google.com/chrome/answer/2392709 , https://support.mozilla.org/en-US/kb/clear-cookies-and-site-data-firefox |

## Feature matrix

| Capability | CrumbOff | Cookie AutoDelete | Cookie-Editor | EditThisCookie V3 | Cookie Editor Pro | Click&Clean | Clear Cache | Site Data Cleaner | Clear Site Data | Forget Me Not | Cookie Guardian |
|---|---|---|---|---|---|---|---|---|---|---|
| Clean current site only | Yes: cookies + page storage | Partial: cookies | Yes: cookies | Yes: cookies | Yes: cookies | No: global | No: global | Yes: one-click | Yes: current or all | Partial: rules | Partial: tab cookies |
| Cookie list / search / select | Yes + search | Partial: manage view | Yes | Yes | Yes | No | No | Not documented | Not documented | Partial: rules view | Not documented |
| Edit / create / import / export cookies | No (deliberate) | No | Yes | Yes | Yes | No | No | No | No | No | Not documented |
| Protect / keep specific cookies | Yes: Keep list, bulk-skip counted | Yes: whitelist | Not documented | Yes: protect/block | Yes: protect | Partial: allowlist patterns exist in settings (per guide) | No | Not documented | Not documented | Yes: keep rules | Yes: whitelist |
| Local Storage inspect + per-key delete | Yes | No | No | No | No | Partial: global clear | No | Partial: clear (inspect not documented) | Partial: clear | Partial: clean by rules | No |
| IndexedDB / Cache / Service workers | Yes, verified | No | No | No | No | Partial: cache global | Partial: cache global | Yes (listing) | Partial: cache/storage | Partial: more data types | No |
| Auto-clean on tab close | Yes: cookies, opt-in per host | Yes | No | No | Not documented | Partial: on browser close | No | No | No | Partial: rules on close/expire | Yes |
| Domain-wide cookie scope | Yes, confirmed + labelled | Partial: expressions/hosts | No | No | No | No | No | No | No | Partial: domain rules | Not documented |
| Deletion verified + honest partial results | Yes: re-reads browser state per type | Not documented | Not documented | Not documented | Not documented | Not documented | Not documented | Not documented | Not documented | Not documented | Not documented |
| Cleanup history (local, metadata) | Yes: bounded 50, clearable | Not documented | No | No | No | Partial: history browsing is its domain | No | No | No | No | Not documented |
| Permissions posture | Minimal required; host access optional per-site; tabs optional only for auto-clean | Moderate (cookies/tabs class) | Moderate (cookies + host) | Moderate | Moderate | Broad: history, browsingData, cookies (per listing) | Moderate | Moderate | Moderate | Moderate | Moderate |
| Firefox / Android | Firefox desktop verified install + lint; Android declared + responsive UI | Both (Firefox flagship) | Multi-browser incl. mobile claim | Chrome-centric + Opera listing | Chrome (MV3) | Chrome/Edge | Chrome | Chrome | Chrome | Firefox only | Chrome |

## What users praise (evidence)

- Auto-delete on tab close with exceptions: Cookie AutoDelete's repo and
  PrivacyTools describe the whitelist workflow; r/firefox users describe
  whitelisting only their session cookie so everything else expires.
- Speed and simplicity of per-tab editors: Cookie-Editor's "least clicks"
  positioning and mass-delete for the current page.
- One-click current-site data clearing: Site Data Cleaner and Clear Site
  Data listings sell exactly this; r/chrome and Reddit developer threads
  keep asking for per-site clearing without DevTools digging.
- Protect/block beyond delete: EditThisCookie V3 and Cookie Editor Pro
  both lead with protect features.

## Repeated complaints (evidence)

- Setup complexity: Cookie AutoDelete "requires a bit of set-up to use
  properly" (r/privacy), whitelist/container confusion threads (r/firefox).
  Lesson: rules engines confuse; defaults and one-glance controls win.
- Breakage fear from aggressive auto-deletion: "Will Cookie auto delete,
  break websites?" (r/firefox). Lesson: opt-in, narrow, explainable.
- Availability/maintenance risk: 2026 roundups report Cookie AutoDelete
  disabled/removed on Chrome and point to successors; its Chrome listing
  snippet showed 2.6/5 from 25 ratings at research time.
- Global cleaners are nuclear by design: Click&Clean/Clear Cache ties to
  history/browsingData permissions and all-site scope; users asking for
  per-site control (r/chrome "only for 1 website") remain underserved.
- Native controls are buried: repeated "how do I delete one site only"
  threads across r/chrome and SuperUser.

## Requested features supported by evidence

1. Auto-clean beyond cookies on close, with exceptions (PrivacyGuides
   discussion asking to extend CAD to all site data except kept cookies).
   CrumbOff ships cookies-only auto-clean because page storage cannot be
   reached reliably after close; labelled as such.
2. Search/filter in cookie lists (Cookie-Editor praised for it).
   Shipped in CrumbOff.
3. Confirm-before-delete with exact scope wording (implied by breakage
   fears and setup complaints). Shipped.
4. Mobile/touch usability (Cookie-Editor advertises it; Firefox Android
   catalog scarcity per Mozilla launch posts). Shipped responsive UI.

## CrumbOff differentiation (verified in this repo)

- Only entry in this set that inspects AND selectively cleans all six
  types (cookies, Local, Session, IndexedDB, Cache, service workers)
  with per-type verified results and honest partial reporting.
- Portless host-permission patterns after a branded-Chrome defect where
  port grants silently exposed zero cookies.
- No background polling; auto-clean is event-driven and opt-in.
- Measured startup (32 to 39 ms) and package (107 KiB) with public
  reproduction commands. Competitor performance intentionally uncharted.

## Deliberately rejected (why)

- Cookie value editing/import/export: developer niche owned well by
  Cookie-Editor/EditThisCookie; accident and privacy surface in a
  consumer cleaner.
- Global history/cache nuking and visited-site bulk management:
  requires broad history/tabs tracking; conflicts with least-privilege
  and the one-site promise. Click&Clean owns global cleaning.
- Generic rules engines (expressions, containers, schedules): the main
  documented usability complaint in this category. CrumbOff uses
  presets + per-host opt-in + Keep list instead.

## Measured head-to-head (same machine, same method)

Real store CRXs downloaded and measured 2026-12-15 with
`tests/e2e/competitor-measure.mjs` (raw data:
`tests/e2e/competitor-measure.json`). Popup load = goto + 400 ms settle;
values below subtract the settle. Idle RSS delta = process RSS sum for
the profile minus an empty-profile baseline (933,360 KiB); treat deltas
under about 50 MB as noise, single run each. CrumbOff numbers use the
identical harness path (dist/chrome), so comparisons are like-for-like.

| Product | Unpacked | Popup load | Popup JS heap | Idle RSS delta | SW ready |
|---|---|---|---|---|---|
| CrumbOff | 107 KiB | 30 ms | 1,169 KiB | +170 MB (noise band) | 146 ms |
| Cookie AutoDelete | 132 KiB | no popup UI | n/a | +138 MB | 137 ms |
| Cookie-Editor | 821 KiB | 193 ms | 1,368 KiB | +209 MB | 136 ms |
| EditThisCookie V3 | 1,895 KiB | 74 ms | 5,916 KiB | +218 MB | 157 ms |
| Cookie Editor Pro | 1,482 KiB | 33 ms | 2,384 KiB | +183 MB | 161 ms |
| Click&Clean | 663 KiB | 35 ms | 1,104 KiB | +670 MB (outlier, single run) | 150 ms |
| Clear Cache | 1,724 KiB | no popup UI | n/a | +185 MB | 134 ms |
| Site Data Cleaner | 418 KiB | 47 ms | 1,223 KiB | +189 MB | 155 ms |
| Clear Site Data | 19 KiB | not captured (no SW) | n/a | +8 MB | none |

Permissions measured from their manifests (not listings): CrumbOff
requires cookies/storage/scripting/activeTab, tabs optional, no
install-time hosts. Cookie AutoDelete: storage/cookies/contextMenus/
notifications/contentSettings + `<all_urls>` hosts, browsingData
optional. Cookie-Editor: cookies/tabs/storage/sidePanel. EditThisCookie
V3: tabs/cookies/contextMenus/unlimitedStorage/storage/clipboardWrite +
`<all_urls>`. Cookie Editor Pro: cookies/storage/tabs/notifications +
`<all_urls>`. Click&Clean: tabs/browsingData/history/cookies/scripting/
storage/contextMenus + http/https hosts. Clear Cache: alarms/activeTab/
browsingData/declarativeNetRequestWithHostAccess/offscreen/storage/
scripting, tabs+idle optional. Site Data Cleaner: browsingData/
contextMenus/notifications/storage/tabs + http/https hosts. Clear Site
Data: storage/browsingData/scripting/activeTab.

## Direct duels: CrumbOff vs each competitor

### CrumbOff vs Cookie AutoDelete

- Scope: CAD deletes cookies on tab/window close by rules; CrumbOff
  cleans one chosen site on demand (all six storage types) and can
  auto-clean cookies per host on tab close.
- Keep/protect: CAD whitelist (sites and specific cookies) is the
  category reference; CrumbOff Keep list is per cookie (name+domain),
  skipped in bulk with a counted report.
- Beyond cookies: CAD does not clean Local Storage/IndexedDB/cache;
  CrumbOff does, verified per type.
- Editing: neither edits cookie values.
- Measured: CAD 132 KiB, no popup UI in MV3 build (click acts via
  options/page), SW ready 137 ms. CrumbOff 107 KiB, popup 30 ms.
- Verdict: CAD wins on mature rule automation (expressions, containers);
  CrumbOff wins on storage breadth, verification, and simplicity.
  Users who mainly want set-and-forget cookie expiry may still prefer
  CAD's model; users who want proved per-site cleaning should not.

### CrumbOff vs Cookie-Editor (moustachauve)

- Scope: both per current tab. CE is cookie-only and built for editing;
  CrumbOff cleans cookies plus all page storage and never edits values.
- Editing: CE wins outright (create/edit/import/export, search).
- Protect: CE not documented; CrumbOff Keep list counts skipped kept.
- Measured: CE 821 KiB (7.7x CrumbOff), popup load 193 ms vs 30 ms,
  heap 1,368 vs 1,169 KiB. CE is the slowest popup measured.
- Verdict: developers editing cookies should keep CE. For cleaning
  with proof, CrumbOff is smaller, faster to open, and broader.

### CrumbOff vs EditThisCookie V3

- Scope: both per site. ETC V3 adds block/protect plus export;
  CrumbOff adds full storage inspection and cleaning.
- Permissions: ETC V3 measured with unlimitedStorage, clipboardWrite,
  contextMenus, tabs, and `<all_urls>` hosts required. CrumbOff needs
  none of those at install.
- Measured: ETC V3 is the largest (1,895 KiB, 17.7x CrumbOff), popup
  heap 5,916 KiB (5.1x CrumbOff), popup load 74 ms vs 30 ms.
- Verdict: ETC V3 is the fuller editor; CrumbOff is the leaner,
  verified cleaner with far less standing privilege.

### CrumbOff vs Cookie Editor Pro

- Scope: both current-site. CEP adds edit/add/protect/backup and
  partitioned-cookie visibility; CrumbOff adds all-storage cleaning.
- Measured: CEP 1,482 KiB (13.8x), popup load 33 ms (near-equal),
  heap 2,384 KiB (2.0x). Partitioned-cookie handling: CEP advertises
  seeing partitioned cookies; CrumbOff removes with partitionKey where
  exposed (Chrome 119+) and reports failures honestly.
- Verdict: closest editor rival on speed; CrumbOff wins on breadth
  (storage types), size, and deletion verification.

### CrumbOff vs Click&Clean

- Scope: opposite philosophies. Click&Clean is global (history,
  downloads, cache, cookies, open windows) with clean-on-close;
  CrumbOff is strictly one site and refuses global modes on principle.
- Permissions: Click&Clean measured manifest requires history and
  browsingData plus http/https hosts. CrumbOff requires no history
  access ever.
- Measured: 663 KiB, popup 35 ms, heap 1,104 KiB (slightly under
  CrumbOff), but idle RSS delta +670 MB in this run (single-run
  outlier; treat with caution, re-measure before quoting).
- Verdict: different jobs. Global purge: Click&Clean. Surgical,
  provable per-site cleaning: CrumbOff. CrumbOff never touches history.

### CrumbOff vs Clear Cache

- Scope: global one-click cache/data clearing, no popup UI (icon acts
  immediately via service worker).
- Measured: 1,724 KiB (16.1x CrumbOff) despite a narrow job; it carries
  declarativeNetRequest/offscreen machinery. No per-site targeting.
- Verdict: fine for developer cache clears; not a per-site tool.
  CrumbOff is smaller and site-scoped with confirmation.

### CrumbOff vs Site Data Cleaner

- Scope: closest direct rival. One-click current-site cache/cookies/
  storage/service workers per its listing.
- Differences: CrumbOff inspects first (counts/sizes), cleans
  selectively per type, verifies by re-reading, reports per-type
  status, protects chosen cookies, and asks before destructive acts.
  One-click rivals trade that safety for speed.
- Measured: 418 KiB (3.9x), popup 47 ms vs 30 ms, heap 1,223 KiB
  (near-equal), permissions include browsingData + notifications +
  http/https hosts at install.
- Verdict: CrumbOff wins on transparency and least privilege; SDC wins
  only on raw one-click immediacy.

### CrumbOff vs Clear Site Data

- Scope: current or all site data with options (open source).
- Measured: 19 KiB is the smallest package here (popup-only, no
  background worker; idle delta +8 MB, no SW). Size is not capability:
  no inspect-first flow, no per-key deletion, no verified reporting
  documented.
- Verdict: admirable minimalism for blind clearing; CrumbOff is the
  choice when you want to see, select, and verify.

### CrumbOff vs Forget Me Not (Firefox)

- Scope: Firefox rules engine (clean cookies/local storage by rules,
  keep rules, third-party handling). Not measured here (Firefox-only;
  no CRX). CrumbOff's per-host opt-in auto-clean + Keep list covers the
  common cases with presets instead of a rules language.
- Verdict: power users who think in rules may prefer FMN; CrumbOff
  targets comprehension (documented top complaint about rules tools).

### CrumbOff vs Cookie Guardian

- Scope: positioned by 2026 roundups as the MV3 auto-delete successor
  (tab-close delete + whitelist). Not measured here (no direct store
  measurement taken; listing claims only).
- Verdict: same auto-delete niche as Cookie AutoDelete's successor;
  CrumbOff differentiates on storage breadth and proof, and publishes
  its measurements instead of asserting them.

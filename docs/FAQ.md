# FAQ

**Is CrumbOff free / does it have ads or accounts?**
Free (MIT), no ads, no accounts, no server. Everything runs locally.

**Will it delete another site's data?**
No. Origin mode matches the cookies the active page actually sends: its
own host plus parent-domain cookies (e.g. `Domain=.example.com` on
`shop.example.com`). Domain mode matches only the domain you
typed/confirmed and its subdomains (dot-bounded, so look-alike domains
like `evilexample.com` never match `example.com`). Page storage
(Local Storage, IndexedDB, caches) can only be cleared for the active
origin; browsers enforce that isolation.

**Why does it ask for permission for the site I am cleaning?**
Chrome requires a host grant before any extension may read a site's
cookies. CrumbOff asks only for the current site (or domain), only when
you open the popup/grants access, and never at install time.

**Why are cookie values hidden?**
Privacy by default. The cookie manager shows names, domains, paths,
expiry and flags. Values appear only if you enable "show cookie values"
in Settings, and they never leave your device either way.

**A cleanup said "partial" or "error". What happened?**
Something could not be completed and CrumbOff told you instead of
pretending: for example a database still open in the page (reload the
page and retry), a protected browser page, or missing permission.
Reopen the popup after fixing the cause; counts show what remains.

**Can it clean chrome:// pages, the Web Store, or PDFs?**
No browser allows extensions to script those pages. CrumbOff detects
them and explains instead of showing fake controls.

**Does domain mode clear Local Storage for subdomains?**
No, and no extension can: page storage is isolated per origin by the
browser. Domain mode cleans cookies domain-wide; page storage is
cleaned for the active origin only. The popup says this before you
confirm.

**Incognito / private windows?**
Follow your browser's rules for extensions in private mode (`about:
config`/extension settings). If the browser blocks page access there,
CrumbOff reports it honestly. See KNOWN_LIMITATIONS.md.

**Should I keep CrumbOff installed all the time?**
It costs nothing idle: no background timers, no polling, no content
scripts. The popup does all work on demand.

**Is Firefox fully tested?**
Firefox build passes Mozilla's linter with zero findings and installs
and seeds correctly in real Firefox 162. Full popup cleaning in Firefox
is not yet automated (Marionette cannot drive extension pages); the same
code paths are verified end-to-end in Chromium and by the fake-API
suite. See BROWSER_COMPATIBILITY.md for the precise evidence level.

# Security policy

## Reporting a vulnerability

Please report security issues privately to the project owner through the
repository's private vulnerability reporting (GitHub Security Advisories)
or, if unavailable, a private issue to the maintainer. Do **not** open a
public issue for an undisclosed vulnerability.

Include: affected version/commit, browser and version, steps to
reproduce, impact, and any suggested fix. You will get an acknowledgement
as soon as practical. Do not test against third-party websites or other
users' browsers; use local fixture sites (see docs/TESTING.md).

## Security model (what we protect)

CrumbOff handles sensitive per-site data (cookie metadata, storage keys).
The invariants that security reports are judged against:

1. **Site isolation**: a cleanup for site A must never delete site B
   data. Cross-site deletion is a critical defect.
2. **No exfiltration**: no code path transmits cookie/storage data off
   the device. There are no network calls in shipped code.
3. **Least privilege**: no install-time host permissions; per-site
   grants only, requested in context.
4. **No remote code**: no `eval`, `new Function`, or remote scripts;
   enforced by `scripts/lint.mjs` in CI.
5. **Verified deletion**: success is reported only after re-reading
   browser state.
6. **Injection safety**: page/cookie-derived strings are rendered with
   `textContent`, never inserted as HTML.

## Supported versions

Only the latest release is security-supported. Fixes land on the main
branch and in the next release build.

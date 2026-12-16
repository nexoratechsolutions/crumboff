// Pure, environment-agnostic domain/cookie logic.
// Used identically by the extension popup, the cleaner core, Node tests,
// and mirrored by the Rust crate in rust/crumboff-core (see docs/ARCHITECTURE.md).
// NOTE: this file must not import browser APIs or touch the DOM.

/**
 * Two-label public suffixes we recognise heuristically. This is NOT a full
 * Public Suffix List; the registrable-domain suggestion is always editable
 * by the user before any domain-wide action.
 */
const MULTI_LABEL_SUFFIXES = new Set([
  "co.uk","org.uk","ac.uk","gov.uk","com.au","net.au","org.au","co.jp","or.jp",
  "com.br","com.cn","com.tw","co.nz","co.kr","com.sg","com.hk","co.in","com.mx",
  "com.ar","com.co","co.za","com.pl","com.tr","com.sa","co.il",
  // Well-known shared-hosting suffixes: the registrable domain is the
  // tenant label (alice.github.io), never the shared parent (github.io),
  // so a domain-wide clean can never default to every tenant at once.
  "github.io","gitlab.io","netlify.app","vercel.app","pages.dev","workers.dev",
  "herokuapp.com","firebaseapp.com","web.app","azurewebsites.net",
]);

export function stripLeadingDot(domain) {
  return typeof domain === "string" && domain.startsWith(".") ? domain.slice(1) : domain;
}

/** URL.hostname keeps IPv6 brackets ("[::1]"); cookie domains do not. */
export function stripHostBrackets(host) {
  const m = typeof host === "string" ? host.match(/^\[(.*)\]$/) : null;
  return m ? m[1] : host;
}

/**
 * Parse a tab URL into a site descriptor.
 * @returns {{ok:true, url:URL, protocol:string, host:string, hostname:string, port:string,
 *            origin:string, isHttp:boolean} | {ok:false, reason:string}}
 */
export function parseSiteUrl(urlString) {
  if (typeof urlString !== "string" || urlString.length === 0) {
    return { ok: false, reason: "No URL for the active tab." };
  }
  let url;
  try { url = new URL(urlString); } catch {
    return { ok: false, reason: "The active tab URL could not be parsed." };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, reason: `CrumbOff can't clean browser pages (${url.protocol}//). Open a normal http(s) website first.` };
  }
  if (!url.hostname) return { ok: false, reason: "The active tab has no host name." };
  return {
    ok: true,
    url,
    protocol: url.protocol,
    host: url.host,               // hostname[:port]
    hostname: url.hostname,       // hostname only
    port: url.port,               // "" when default
    origin: url.origin,           // scheme://host[:port]
    isHttp: url.protocol === "http:",
  };
}

/** localhost / IP hosts are their own registrable domain. */
export function isIpOrLocalhost(hostname) {
  return hostname === "localhost" ||
    /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) ||
    hostname.includes(":") || // IPv6 literal (URL.hostname keeps brackets off)
    hostname.endsWith(".local");
}

/**
 * Suggest the registrable ("root") domain for a host, e.g.
 * www.shop.example.co.uk -> example.co.uk. Heuristic, user-editable.
 */
export function suggestRegistrableDomain(hostname) {
  if (!hostname) return hostname;
  const bare = stripHostBrackets(hostname);
  if (isIpOrLocalhost(bare)) return bare;
  const labels = bare.split(".").filter(Boolean);
  if (labels.length <= 2) return bare;
  const last2 = labels.slice(-2).join(".");
  if (MULTI_LABEL_SUFFIXES.has(last2) && labels.length >= 3) {
    return labels.slice(-3).join(".");
  }
  return last2;
}

/**
 * Does a cookie (as returned by the cookies API: {name, domain, path, ...})
 * belong to the selected scope?
 * scope: { mode: "origin"|"domain", hostname: string, domain?: string }
 * - origin mode: cookies the active page actually sends — a host-only
 *   cookie for the tab hostname, or a parent-domain cookie (Domain=.example.com
 *   on shop.example.com). Sibling/subdomain cookies and look-alikes never match.
 * - domain mode: tab hostname is the domain or a subdomain of `domain`,
 *   and the cookie's stripped domain is `domain` or a subdomain of it,
 *   bounded by a dot so look-alikes (evilexample.com) never match.
 */
export function cookieInScope(cookie, scope) {
  if (!cookie || typeof cookie.domain !== "string" || !scope) return false;
  const cookieDomain = stripHostBrackets(stripLeadingDot(cookie.domain)).toLowerCase();
  const hostname = stripHostBrackets(scope.hostname || "").toLowerCase();
  if (!hostname || !cookieDomain) return false;
  if (scope.mode === "origin") {
    // Exact host (host-only cookie) or a parent domain the host is under
    // (Domain=.example.com cookie is sent to sub.example.com). The dot
    // boundary prevents look-alike domains from matching.
    return cookieDomain === hostname || hostname.endsWith("." + cookieDomain);
  }
  const domain = (scope.domain || suggestRegistrableDomain(hostname)).toLowerCase();
  const underDomain = (h) => h === domain || h.endsWith("." + domain);
  return underDomain(hostname) && (cookieDomain === domain || cookieDomain.endsWith("." + domain));
}

/**
 * Build the URL argument required by cookies.remove() for a cookie.
 * Chrome/Firefox require a URL whose host+path the cookie belongs to.
 * Domain cookies (leading dot) are removed via their parent domain host.
 * Secure / __Secure- / __Host- cookies are removed over https.
 */
export function buildCookieRemoveUrl(cookie) {
  const bare = stripHostBrackets(stripLeadingDot(String(cookie.domain || ""))).toLowerCase();
  // IPv6 literals need brackets in a URL host, the bare form is invalid.
  const host = bare.includes(":") ? `[${bare}]` : bare;
  const path = typeof cookie.path === "string" && cookie.path.startsWith("/") ? cookie.path : "/";
  const name = typeof cookie.name === "string" ? cookie.name : "";
  const secure = cookie.secure === true || name.startsWith("__Secure-") || name.startsWith("__Host-");
  const scheme = secure ? "https" : "http";
  return `${scheme}://${host}${path}`;
}

/** Approximate UTF-16 byte size (JS strings are UTF-16). Returns bytes. */
export function approxStringBytes(str) {
  return typeof str === "string" ? str.length * 2 : 0;
}

export function formatBytes(bytes) {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) return "-";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let v = bytes / 1024, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v >= 10 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}

export function formatCount(n) {
  if (typeof n !== "number" || !Number.isFinite(n)) return "-";
  return new Intl.NumberFormat().format(n);
}

/**
 * Build the host-permission match pattern for a scope.
 * IMPORTANT: match patterns have no port component, and the cookies API
 * only honors host grants without ports (verified in branded Chrome:
 * a port-bearing grant does not expose cookies, a port-less host grant
 * for the same host does). Cookies are host-scoped, not port-scoped,
 * so dropping the port is both correct and minimal.
 */
export function buildScopePattern(site, scope) {
  const originPattern = () => {
    const bare = stripHostBrackets(site.hostname);
    const host = bare.includes(":") ? `[${bare}]` : bare;
    // Scheme wildcard: an http-only grant cannot read Secure/https cookies
    // sent by the same host, and the cookies API lists both schemes.
    // Subdomain hosts: Chrome filters cookies.getAll by the cookie's host
    // permission, so parent-domain cookies (Domain=.example.com on
    // shop.example.com) are only readable with permission covering that
    // parent. One wildcard root-domain pattern covers the tab host and all
    // of its parent-domain cookies in both Chrome and Firefox, while staying
    // an optional per-site grant (never install-time <all_urls>).
    const root = suggestRegistrableDomain(bare);
    if (root && !isIpOrLocalhost(bare) && root.toLowerCase() !== bare.toLowerCase()) {
      return `*://*.${root}/*`;
    }
    return `*://${host}/*`;
  };
  if (scope.mode === "domain") {
    const domain = stripHostBrackets(scope.domain || suggestRegistrableDomain(site.hostname));
    // IP literals have no subdomains; "*://*.127.0.0.1/*" is also an
    // invalid match pattern. Domain scope on an IP is exactly origin scope.
    const isIpLiteral = domain.includes(":") || /^\d{1,3}(\.\d{1,3}){3}$/.test(domain);
    if (!isIpLiteral && domain) return `*://*.${domain}/*`;
  }
  return originPattern();
}

/**
 * Is this cookie on the user's protection list? Protected cookies are
 * skipped by bulk cleaning (never silently: callers report the count).
 * Match is exact on name plus dot-stripped domain. We never guess that a
 * cookie is "essential" from its name; only the user's list protects it.
 */
export function isProtectedCookie(cookie, protectedCookies) {
  if (!Array.isArray(protectedCookies) || protectedCookies.length === 0) return false;
  const norm = (d) => stripHostBrackets(stripLeadingDot(d || "")).toLowerCase();
  const domain = norm(cookie.domain || cookie.hostOnlyDomain || "");
  return protectedCookies.some((p) =>
    p && p.name === cookie.name && norm(p.domain) === domain);
}

/** Human label for a scope, used in confirmations so scope is never ambiguous. */
export function describeScope(site, scope) {
  if (scope.mode === "origin") return `cookies this site sends (${site.hostname} + parent-domain cookies)`;
  const d = scope.domain || suggestRegistrableDomain(site.hostname);
  return `the entire domain ${d} and all of its subdomains (tab: ${site.origin})`;
}

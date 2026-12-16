import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseSiteUrl, suggestRegistrableDomain, cookieInScope, buildCookieRemoveUrl,
  formatBytes, buildScopePattern, isProtectedCookie,
} from "../../src/shared/domain.js";

test("parseSiteUrl: https with port", () => {
  const r = parseSiteUrl("https://shop.example.com:8443/path?q=1");
  assert.equal(r.ok, true);
  assert.equal(r.hostname, "shop.example.com");
  assert.equal(r.port, "8443");
  assert.equal(r.origin, "https://shop.example.com:8443");
});

test("parseSiteUrl: rejects non-http(s) and junk", () => {
  for (const u of ["chrome://settings", "about:blank", "chrome-extension://abc/popup.html", "", "not a url"]) {
    assert.equal(parseSiteUrl(u).ok, false, u);
  }
  assert.match(parseSiteUrl("chrome://settings").reason, /can't clean/i);
});

test("suggestRegistrableDomain", () => {
  assert.equal(suggestRegistrableDomain("www.example.com"), "example.com");
  assert.equal(suggestRegistrableDomain("a.b.example.com"), "example.com");
  assert.equal(suggestRegistrableDomain("example.com"), "example.com");
  assert.equal(suggestRegistrableDomain("shop.example.co.uk"), "example.co.uk");
  assert.equal(suggestRegistrableDomain("www.example.com.au"), "example.com.au");
  assert.equal(suggestRegistrableDomain("localhost"), "localhost");
  assert.equal(suggestRegistrableDomain("127.0.0.1"), "127.0.0.1");
  // Shared-hosting tenants: registrable domain is the tenant, never the shared parent.
  assert.equal(suggestRegistrableDomain("www.alice.github.io"), "alice.github.io");
  assert.equal(suggestRegistrableDomain("alice.netlify.app"), "alice.netlify.app");
  assert.equal(suggestRegistrableDomain("[::1]"), "::1");
});

test("cookieInScope origin mode includes host-only and parent-domain cookies, never siblings/look-alikes", () => {
  const scope = { mode: "origin", hostname: "shop.example.com" };
  assert.equal(cookieInScope({ domain: "shop.example.com" }, scope), true);
  assert.equal(cookieInScope({ domain: "shop.example.com", hostOnly: true }, scope), true);
  // Parent-domain cookie (Domain=.example.com) is sent to shop.example.com.
  assert.equal(cookieInScope({ domain: ".example.com" }, scope), true);
  assert.equal(cookieInScope({ domain: "example.com" }, scope), true);
  // Sibling/subdomain and look-alike cookies are not sent to this host.
  assert.equal(cookieInScope({ domain: "blog.example.com" }, scope), false);
  assert.equal(cookieInScope({ domain: ".deep.shop.example.com" }, scope), false);
  assert.equal(cookieInScope({ domain: "other.example.com" }, scope), false);
  assert.equal(cookieInScope({ domain: "evilexample.com" }, scope), false);
});

test("cookieInScope domain mode matches subdomains, never look-alikes", () => {
  const scope = { mode: "domain", hostname: "shop.example.com", domain: "example.com" };
  assert.equal(cookieInScope({ domain: ".example.com" }, scope), true);
  assert.equal(cookieInScope({ domain: "blog.example.com" }, scope), true);
  assert.equal(cookieInScope({ domain: "deep.blog.example.com" }, scope), true);
  assert.equal(cookieInScope({ domain: "evilexample.com" }, scope), false);
  assert.equal(cookieInScope({ domain: "example.com.evil.com" }, scope), false);
  assert.equal(cookieInScope({ domain: "other.test" }, scope), false);
});

test("IPv6 hosts: scope matching and remove URLs use bracket rules correctly", () => {
  const site = parseSiteUrl("http://[::1]:8080/page");
  assert.equal(site.ok, true);
  assert.equal(cookieInScope({ domain: "::1" }, { mode: "origin", hostname: site.hostname }), true);
  assert.equal(cookieInScope({ domain: "::2" }, { mode: "origin", hostname: site.hostname }), false);
  assert.equal(buildCookieRemoveUrl({ domain: "::1", path: "/", name: "a" }), "http://[::1]/");
  // Domain scope on IP literals degrades to the origin pattern (no subdomains).
  assert.equal(buildScopePattern(site, { mode: "domain", domain: "::1" }), "*://[::1]/*");
  assert.equal(buildScopePattern(site, { mode: "origin" }), "*://[::1]/*");
  const v4 = parseSiteUrl("http://127.0.0.1:3000/");
  assert.equal(buildScopePattern(v4, { mode: "domain", domain: "127.0.0.1" }), "*://127.0.0.1/*");
  assert.equal(buildScopePattern(v4, { mode: "origin" }), "*://127.0.0.1/*");
});

test("buildCookieRemoveUrl tolerates non-string fields without throwing", () => {
  assert.equal(buildCookieRemoveUrl({ domain: 123, path: 42, name: 7 }), "http://123/");
  assert.equal(buildCookieRemoveUrl({ domain: null, path: null, name: null }), "http:///");
});

test("buildCookieRemoveUrl", () => {
  assert.equal(buildCookieRemoveUrl({ domain: ".example.com", path: "/shop", name: "sid", secure: true }),
    "https://example.com/shop");
  assert.equal(buildCookieRemoveUrl({ domain: "shop.example.com", path: "/", name: "__Host-token", secure: false }),
    "https://shop.example.com/"); // __Host- forces https
  assert.equal(buildCookieRemoveUrl({ domain: "example.com", path: "", name: "a" }), "http://example.com/");
});

test("buildScopePattern drops ports (cookies API requires port-less host patterns)", () => {
  const withPort = parseSiteUrl("http://127.0.0.1:5543/page");
  // Scheme wildcard: http-only grants cannot read Secure cookies on https.
  assert.equal(buildScopePattern(withPort, { mode: "origin" }), "*://127.0.0.1/*");
  const subdomain = parseSiteUrl("https://shop.example.com:8443/cart");
  // Subdomain origin scope covers parent-domain cookies too (Chrome filters
  // cookies.getAll by the cookie host's permission; Firefox allows url-grant).
  assert.equal(buildScopePattern(subdomain, { mode: "origin" }), "*://*.example.com/*");
  assert.equal(buildScopePattern(parseSiteUrl("https://example.com/"), { mode: "origin" }), "*://example.com/*");
  assert.equal(buildScopePattern(subdomain, { mode: "domain", domain: "example.com" }), "*://*.example.com/*");
  assert.equal(buildScopePattern(subdomain, { mode: "domain" }), "*://*.example.com/*");
  const ipv6 = parseSiteUrl("http://[::1]:8080/");
  assert.equal(buildScopePattern(ipv6, { mode: "origin" }), "*://[::1]/*");
});

test("isProtectedCookie matches exact name + stripped domain only", () => {
  const list = [{ name: "session", domain: "shop.example.com" }];
  assert.equal(isProtectedCookie({ name: "session", domain: "shop.example.com" }, list), true);
  assert.equal(isProtectedCookie({ name: "session", domain: ".shop.example.com" }, list), true);
  assert.equal(isProtectedCookie({ name: "session", domain: "blog.example.com" }, list), false);
  assert.equal(isProtectedCookie({ name: "other", domain: "shop.example.com" }, list), false);
  assert.equal(isProtectedCookie({ name: "session", domain: "shop.example.com" }, []), false);
  assert.equal(isProtectedCookie({ name: "session", domain: "shop.example.com" }, null), false);
});

test("formatBytes", () => {
  assert.equal(formatBytes(0), "0 B");
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(2048), "2.0 KB");
  assert.equal(formatBytes(-1), "-");
  assert.equal(formatBytes(NaN), "-");
});

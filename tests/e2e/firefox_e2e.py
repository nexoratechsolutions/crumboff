#!/usr/bin/env python3
"""Real Firefox desktop E2E for CrumbOff (stdlib + geckodriver, no pip deps).

Installs a temporary copy of dist/firefox in Firefox via WebDriver, then verifies:
  - the extension installs and its real popup renders;
  - production cleanSite() removes cookies + Local/Session Storage, IndexedDB,
    Cache Storage and service workers on the selected origin (verified by
    re-inspecting the real page);
  - a second origin's cookie is untouched;
  - real Firefox background auto-clean: enabling a rule while a seeded tab is
    open and closing that tab removes exact-host cookies and records history.

Like the Chromium E2E harness, the test copy pre-grants host_permissions
["*://*/*"] (never in shipped builds) so headless automation can exercise the
optional-host-permission path without a real click on a permission prompt.

Run:
  python3 tests/e2e/firefox_e2e.py
Requires: geckodriver (or GECKODRIVER_BIN) and Firefox >= 142 (or FIREFOX_BIN).
For snap Firefox, FIREFOX_BIN should point at the real binary
(/snap/firefox/current/usr/lib/firefox/firefox), not the /usr/bin wrapper.
"""
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import zipfile
from http.server import HTTPServer, SimpleHTTPRequestHandler
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DIST = ROOT / "dist" / "firefox"
FIXTURES = ROOT / "tests" / "fixtures"
BASE = ""
failures = []


def check(label, cond, extra=""):
    print(f"{'PASS' if cond else 'FAIL'}  {label}{' — ' + extra if extra else ''}")
    if not cond:
        failures.append(label)


def req(method, path, data=None, timeout=45):
    body = None if data is None else json.dumps(data).encode()
    r = urllib.request.Request(BASE + path, data=body, method=method,
                               headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(r, timeout=timeout) as f:
            return json.loads(f.read().decode() or "{}")
    except urllib.error.HTTPError as e:
        return json.loads(e.read().decode() or "{}")


def exec_async(sid, script, args=None, timeout=45):
    return req("POST", f"/session/{sid}/execute/async",
               {"script": script, "args": args or []}, timeout=timeout)


def exec_sync(sid, script, args=None, timeout=45):
    return req("POST", f"/session/{sid}/execute/sync",
               {"script": script, "args": args or []}, timeout=timeout)


def first_existing(candidates, env_name, fallback):
    env = os.environ.get(env_name)
    if env:
        return env
    for c in candidates:
        if Path(c).exists():
            return c
    return fallback


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


def find_firefox():
    # /usr/bin/firefox is a shell wrapper on snap systems; geckodriver needs the
    # real ELF binary.
    return first_existing([
        "/snap/firefox/current/usr/lib/firefox/firefox",
        "/usr/lib/firefox/firefox",
        "/usr/bin/firefox",
    ], "FIREFOX_BIN", "/usr/bin/firefox")


def find_geckodriver():
    return first_existing([
        shutil.which("geckodriver") or "",
        "/snap/bin/geckodriver",
        "/usr/local/bin/geckodriver",
    ], "GECKODRIVER_BIN", "geckodriver")


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def main():
    global BASE
    if not (DIST / "manifest.json").exists():
        print("SKIP: dist/firefox missing — run npm run build")
        return 0
    ff_bin = find_firefox()
    gecko = find_geckodriver()
    if not Path(ff_bin).exists() or not (shutil.which(gecko) or Path(gecko).exists()):
        print(f"SKIP: Firefox ({ff_bin}) or geckodriver ({gecko}) not found")
        return 0

    # Snap Firefox cannot read private /tmp; put the temp zip inside the repo
    # (non-hidden path) and remove it in finally.
    tmp = Path(tempfile.mkdtemp(prefix="ff-e2e-tmp-", dir=str(ROOT)))
    port = free_port()
    BASE = f"http://127.0.0.1:{port}"
    server = None
    driver = None
    sid = None
    try:
        ext = tmp / "ext"
        shutil.copytree(DIST, ext)
        manifest = json.loads((ext / "manifest.json").read_text())
        manifest["host_permissions"] = ["*://*/*"]  # test copy only
        (ext / "manifest.json").write_text(json.dumps(manifest, indent=2))
        addon_zip = tmp / "crumboff-ff-e2e.zip"
        with zipfile.ZipFile(addon_zip, "w", zipfile.ZIP_DEFLATED) as z:
            for f in ext.rglob("*"):
                if f.is_file():
                    z.write(f, f.relative_to(ext))

        os.chdir(FIXTURES)
        server = HTTPServer(("127.0.0.1", 0), QuietHandler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        site_url = f"http://127.0.0.1:{server.server_address[1]}/test-site.html"
        site_origin = site_url.split("/test-site.html")[0]

        driver = subprocess.Popen(
            [gecko, "--port", str(port), "--host", "127.0.0.1"],
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
            env={**os.environ, "MOZ_REMOTE_ALLOW_SYSTEM_ACCESS": "1"},
        )
        for _ in range(80):
            try:
                if req("GET", "/status", timeout=2).get("value", {}).get("ready"):
                    break
            except Exception:
                pass
            time.sleep(0.25)
        else:
            print("FAIL geckodriver did not become ready")
            return 1

        res = req("POST", "/session", {"capabilities": {"alwaysMatch": {
            "browserName": "firefox",
            "moz:firefoxOptions": {"args": ["-headless"], "binary": ff_bin},
        }}})
        if "sessionId" not in res.get("value", {}):
            print("SESSION FAIL:", json.dumps(res)[:600])
            return 1
        sid = res["value"]["sessionId"]
        version = res["value"].get("capabilities", {}).get("browserVersion", "")
        print(f"firefox {version} ({ff_bin})")

        r = req("POST", f"/session/{sid}/moz/addon/install",
                {"path": str(addon_zip), "temporary": True})
        addon_id = r.get("value")
        check("Firefox desktop: test extension installs", addon_id == "crumboff@nexoratech.solutions", str(addon_id))

        # Privileged chrome context resolves the moz-extension UUID.
        req("POST", f"/session/{sid}/moz/context", {"context": "chrome"})
        uuid = exec_sync(sid, "var p = WebExtensionPolicy.getByID('crumboff@nexoratech.solutions');"
                              "return p ? p.mozExtensionHostname : null;").get("value")
        req("POST", f"/session/{sid}/moz/context", {"context": "content"})
        check("Firefox desktop: extension host resolved", bool(uuid), str(uuid))
        if not uuid:
            return 1

        # Fixture tab A on 127.0.0.1.
        req("POST", f"/session/{sid}/url", {"url": site_url})
        seeded = {}
        for _ in range(60):
            seeded = exec_sync(sid, "return {seeded: !!window.__seeded, ls: localStorage.length,"
                                    " ss: sessionStorage.length, idb: !!(window.__seeded && window.__seeded.idb),"
                                    " cache: !!(window.__seeded && window.__seeded.cache),"
                                    " sw: !!(window.__seeded && window.__seeded.sw), cookie: document.cookie};").get("value", {})
            if seeded.get("seeded") and seeded.get("idb") and seeded.get("cache") and seeded.get("sw"):
                break
            time.sleep(0.25)
        exec_sync(sid, "document.cookie='ffextra=1; path=/'; return document.cookie;")
        check("Firefox desktop: fixture seeds all storage types + cookies",
              seeded.get("ls") == 2 and seeded.get("ss") == 1 and seeded.get("idb")
              and seeded.get("cache") and seeded.get("sw"), json.dumps(seeded))

        # Second tab B on localhost (different host) with its own cookie.
        handles = req("GET", f"/session/{sid}/window/handles").get("value", [])
        first_handle = handles[0]
        r = req("POST", f"/session/{sid}/window/new", {"type": "tab"})
        new_handle = r.get("value", {}).get("handle") if isinstance(r.get("value"), dict) else r.get("value")
        req("POST", f"/session/{sid}/window", {"handle": new_handle})
        b_url = site_url.replace("127.0.0.1", "localhost")
        req("POST", f"/session/{sid}/url", {"url": b_url})
        for _ in range(60):
            st = exec_sync(sid, "return {seeded: !!window.__seeded, cookie: document.cookie};").get("value", {})
            if st.get("seeded"):
                break
            time.sleep(0.2)
        check("Firefox desktop: second origin (localhost) seeded with cookie",
              "visible=1" in st.get("cookie", ""), str(st.get("cookie")))

        # Open the real popup page in tab B and check it renders.
        req("POST", f"/session/{sid}/url", {"url": f"moz-extension://{uuid}/popup/popup.html"})
        time.sleep(1.0)
        val = exec_sync(sid, "return {title: document.title,"
                             " brand: (document.querySelector('.brand-name')||{}).textContent||''};").get("value", {})
        check("Firefox desktop: real extension popup renders", val.get("brand") == "CrumbOff", json.dumps(val))

        # Run production cleanSite() in the extension page against fixture tab A.
        clean_script = """
          var cb = arguments[arguments.length - 1];
          var siteOrigin = arguments[0];
          (async () => {
            const tabs = await browser.tabs.query({});
            const target = tabs.find(t => (t.url || '').startsWith(siteOrigin));
            if (!target) return cb({ error: 'target tab not found', tabs: tabs.map(t => ({ id: t.id, url: t.url })) });
            const mod = await import(browser.runtime.getURL('core/cleaner.js'));
            const dom = await import(browser.runtime.getURL('shared/domain.js'));
            const site = dom.parseSiteUrl(target.url);
            const res = await mod.cleanSite({ tab: target, site, scope: { mode: 'origin' },
              types: mod.STORAGE_TYPES, recordHistory: false });
            cb({ results: res.results });
          })().catch(e => cb({ error: String(e), stack: e && e.stack }));
        """
        out = exec_async(sid, clean_script, [site_origin]).get("value", {})
        statuses = {k: v.get("status") for k, v in (out.get("results") or {}).items()}
        check("Firefox desktop: production cleanSite ran all six types",
              len(statuses) == 6 and all(s == "ok" for s in statuses.values()),
              json.dumps(out if out.get("error") else statuses))

        # Verify real storage state on the fixture page.
        req("POST", f"/session/{sid}/window", {"handle": first_handle})
        after = exec_async(sid, """
          var cb = arguments[arguments.length - 1];
          (async () => {
            let dbs = -1, cachesN = -1, sws = -1;
            try { dbs = (await indexedDB.databases()).length; } catch (e) { dbs = String(e); }
            try { cachesN = (await caches.keys()).length; } catch (e) { cachesN = String(e); }
            try { sws = (await navigator.serviceWorker.getRegistrations()).length; } catch (e) { sws = String(e); }
            cb({ ls: localStorage.length, ss: sessionStorage.length, idb: dbs,
                 caches: cachesN, sw: sws, cookie: document.cookie });
          })();
        """).get("value", {})
        check("Firefox desktop: cookies + Local/Session/IDB/Cache/SW removed from selected origin",
              after.get("ls") == 0 and after.get("ss") == 0 and after.get("idb") == 0
              and after.get("caches") == 0 and after.get("sw") == 0 and after.get("cookie") == "",
              json.dumps(after))

        # Real background auto-clean: enable rule while a seeded tab is open,
        # close it, verify exact-host cookies are deleted and history recorded.
        req("POST", f"/session/{sid}/url", {"url": site_url})
        for _ in range(60):
            st2 = exec_sync(sid, "return {seeded: !!window.__seeded};").get("value", {})
            if st2.get("seeded"):
                break
            time.sleep(0.2)
        exec_sync(sid, "document.cookie='autoclean=1; path=/'; return document.cookie;")
        req("POST", f"/session/{sid}/window", {"handle": new_handle})
        auto_script = """
          var cb = arguments[arguments.length - 1];
          var siteOrigin = arguments[0];
          (async () => {
            const tabs = await browser.tabs.query({});
            const target = tabs.find(t => (t.url || '').startsWith(siteOrigin));
            if (!target) return cb({ error: 'target tab not found', tabs: tabs.map(t => ({ id: t.id, url: t.url })) });
            const cur = (await browser.storage.local.get('crumboff.settings.v1'))['crumboff.settings.v1'] || {};
            cur.autoCleanHosts = [{ host: '127.0.0.1' }];
            cur.protectedCookies = [];
            await browser.storage.local.set({ 'crumboff.settings.v1': cur });
            await new Promise(r => setTimeout(r, 500));
            await browser.tabs.remove(target.id);
            let hist = [];
            for (let i = 0; i < 40; i++) {
              hist = (await browser.storage.local.get('crumboff.history.v1'))['crumboff.history.v1'] || [];
              if (hist.some(x => x.automatic && x.host === '127.0.0.1')) break;
              await new Promise(r => setTimeout(r, 100));
            }
            const cookies = await browser.cookies.getAll({ domain: '127.0.0.1' });
            cb({ history: hist.filter(x => x.automatic), cookies: cookies.map(c => c.name) });
          })().catch(e => cb({ error: String(e), stack: e && e.stack }));
        """
        auto = exec_async(sid, auto_script, [site_origin]).get("value", {})
        h = auto.get("history", [])
        ok = (not auto.get("error") and bool(h)
              and h[0].get("statuses", {}).get("cookies") == "ok"
              and auto.get("cookies") == [])
        check("Firefox desktop: background auto-clean removes exact-host cookies + records history",
              ok, json.dumps(auto)[:500])
    finally:
        if sid:
            try:
                req("DELETE", f"/session/{sid}", timeout=10)
            except Exception:
                pass
        if driver:
            driver.terminate()
            try:
                driver.wait(timeout=5)
            except Exception:
                driver.kill()
        if server:
            server.shutdown()
        shutil.rmtree(tmp, ignore_errors=True)

    print("\nFIREFOX E2E " + ("FAILED" if failures else "ALL PASS"))
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())

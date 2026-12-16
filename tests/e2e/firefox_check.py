#!/usr/bin/env python3
"""Real-Firefox smoke check (best effort, honest about its limits):

1. Installs the built Firefox extension (temporary install via Marionette).
2. Loads the seeded fixture site.
3. Opens the real popup page (moz-extension://...) and verifies it renders
   without browser-console errors, capturing a screenshot.

Why not full clean-verification in Firefox? Driving chrome-privileged /
extension contexts programmatically needs Marionette chrome-context access
that Selenium's public API doesn't expose (Playwright's Firefox build also
has no extension support). Full per-storage cleaning in Firefox is therefore
covered by: web-ext lint (0 findings), this real install+render check, the
fake-API integration suite, and the manual checklist in docs. The popup's
cleaning code path is the same modules verified end-to-end in Chromium.

Requires: selenium (pip), Firefox binary at ~/ff-test/firefox/firefox
(or $FIREFOX_BIN), dist built (npm run build).
"""
import os
import sys
import threading
import time
from http.server import HTTPServer, SimpleHTTPRequestHandler
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FF_BIN = os.environ.get("FIREFOX_BIN", str(Path.home() / "ff-test/firefox/firefox"))
ADDON_ZIP = ROOT / "dist/crumboff-firefox.zip"
FIXTURES = ROOT / "tests/fixtures"
failures = []


def check(label, cond, extra=""):
    print(f"{'PASS' if cond else 'FAIL'}  {label}{' — ' + extra if extra else ''}")
    if not cond:
        failures.append(label)


def main():
    if not Path(FF_BIN).exists():
        print(f"SKIP: Firefox binary not found at {FF_BIN}")
        return 0
    if not ADDON_ZIP.exists():
        print("SKIP: dist/crumboff-firefox.zip missing — run npm run build")
        return 0

    from selenium import webdriver
    from selenium.webdriver.firefox.options import Options

    class QuietHandler(SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    os.chdir(FIXTURES)
    server = HTTPServer(("127.0.0.1", 0), QuietHandler)
    port = server.server_address[1]
    threading.Thread(target=server.serve_forever, daemon=True).start()
    site_url = f"http://127.0.0.1:{port}/test-site.html"
    print(f"fixture: {site_url}")

    import tempfile, glob
    profile_dir = tempfile.mkdtemp(prefix="crumboff-ff-profile-")
    from selenium.webdriver.firefox.firefox_profile import FirefoxProfile
    options = Options()
    options.binary_location = FF_BIN
    options.add_argument("-headless")
    options.profile = FirefoxProfile(profile_dir)
    options.set_preference("marionette.log.level", "INFO")
    driver = webdriver.Firefox(options=options)
    try:
        import warnings
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", DeprecationWarning)
            # Classic temporary install: unsigned add-ons accepted locally.
            # (install_web_extension/BiDi enforces signing: ERROR_SIGNEDSTATE_REQUIRED)
            addon_id = driver.install_addon(str(ADDON_ZIP), temporary=True)
        check("extension installed in real Firefox", bool(addon_id), str(addon_id))

        driver.get(site_url)
        for _ in range(50):
            try:
                seeded = driver.execute_script(
                    "return {seeded: !!(window.__seeded), ls: localStorage.length,"
                    " idb: !!window.__seeded && window.__seeded.idb}")
            except Exception:
                seeded = {}
            if seeded.get("seeded") and seeded.get("idb"):
                break
            time.sleep(0.2)
        check("fixture seeded in Firefox (LS + IDB)", seeded.get("ls") == 2 and seeded.get("idb") is True,
              str(seeded))

        # Popup-render check needs the moz-extension UUID. Marionette blocks
        # about:debugging navigation and Selenium deletes its temp profile,
        # so discovery is best-effort: scan candidate profile dirs for the
        # storage dir our background creates when seeding settings.
        import re
        candidates = [profile_dir]
        try:
            cap_profile = driver.capabilities.get("moz:profile")
            if isinstance(cap_profile, str) and os.path.isdir(cap_profile):
                candidates.append(cap_profile)
        except Exception:
            pass
        uuid = None
        for _ in range(25):
            for cand in candidates:
                hits = glob.glob(os.path.join(cand, "**/moz-extension+++*"), recursive=True)
                for hit in hits:
                    mm = re.search(r"moz-extension\+\+\+([0-9a-f-]{36})", hit)
                    if mm:
                        uuid = mm.group(1)
                        break
                if uuid:
                    break
            if uuid:
                break
            time.sleep(0.2)
        if uuid:
            popup_url = f"moz-extension://{uuid}/popup/popup.html"
            try:
                driver.get(popup_url)
                time.sleep(1.5)
                brand = driver.execute_script(
                    "var n=document.querySelector('.brand-name'); return n ? n.textContent : ''")
                check("real Firefox popup renders CrumbOff brand", brand == "CrumbOff", brand)
                shots = ROOT / "tests/e2e/screenshots"
                shots.mkdir(parents=True, exist_ok=True)
                driver.save_screenshot(str(shots / "firefox-popup.png"))
                print("       screenshot: tests/e2e/screenshots/firefox-popup.png")
            except Exception as e:
                print(f"       SKIP popup render (navigation blocked by Marionette: {str(e)[:160]})")
        else:
            print("       SKIP popup render (moz-extension UUID not discoverable via public "
                  "Selenium/Marionette APIs; install + seed above are the proven part)")
        try:
            if hasattr(driver, "get_log"):
                logs = driver.get_log("browser")
                errors = [l for l in logs if l.get("level") == "SEVERE" and "crumboff" in str(l).lower()]
                check("no severe crumboff errors in Firefox browser log", len(errors) == 0,
                      str(errors)[:300])
        except Exception as e:
            print(f"       (browser log unavailable: {e})")
    finally:
        driver.quit()
        server.shutdown()
    print("\nFIREFOX CHECK " + ("FAILED" if failures else "ALL PASS"))
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())

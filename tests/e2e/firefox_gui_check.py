#!/usr/bin/env python3
"""Firefox manual-checklist automation (headed under Xvfb).

Installs the built Firefox extension (temporary install, proven path),
seeds the fixture site, clicks the REAL toolbar button with xdotool,
grants permission if prompted, clicks through the real popup UI, then
verifies storage state in the page via Marionette content scripts.
Screenshots land in tests/e2e/screenshots/firefox-*.png.

Coordinates are env-tunable (FF_ICON_X/Y etc.) and were tuned from
screenshots at 1280x800. Run:
  xvfb-run -a -s "-screen 0 1280x800x24" python3 tests/e2e/firefox_gui_check.py
"""
import os
import subprocess
import sys
import threading
import time
import warnings
from http.server import HTTPServer, SimpleHTTPRequestHandler
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FF_BIN = os.environ.get("FIREFOX_BIN", str(Path.home() / "ff-test/firefox/firefox"))
ADDON_ZIP = ROOT / "dist/crumboff-firefox.zip"
FIXTURES = ROOT / "tests/fixtures"
SHOTS = ROOT / "tests/e2e/screenshots"
failures = []


def check(label, cond, extra=""):
    print(f"{'PASS' if cond else 'FAIL'}  {label}{' — ' + extra if extra else ''}")
    if not cond:
        failures.append(label)


def xshot(name):
    subprocess.run(["scrot", "-o", str(SHOTS / name)], check=False)
    print(f"screenshot: {name}")


def click(x, y):
    subprocess.run(["xdotool", "mousemove", "--sync", str(x), str(y), "click", "--delay", "120", "1"], check=False)


def env_int(name, default):
    return int(os.environ.get(name, default))


def main():
    SHOTS.mkdir(parents=True, exist_ok=True)
    from selenium import webdriver
    from selenium.webdriver.firefox.options import Options

    class Quiet(SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    os.chdir(FIXTURES)
    server = HTTPServer(("127.0.0.1", 0), Quiet)
    port = server.server_address[1]
    threading.Thread(target=server.serve_forever, daemon=True).start()
    site_url = f"http://127.0.0.1:{port}/test-site.html"
    print("fixture:", site_url)

    options = Options()
    options.binary_location = FF_BIN
    # Headed under Xvfb: NO -headless (toolbar UI does not exist headless).
    options.set_preference("marionette.log.level", "INFO")
    if os.environ.get("FF_CLASSIC"):
        options.set_capability("moz:firefoxOptions", {"useBiDi": False})
    driver = webdriver.Firefox(options=options)
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", DeprecationWarning)
            addon_id = driver.install_addon(str(ADDON_ZIP), temporary=True)
        check("extension installed in Firefox", bool(addon_id), str(addon_id))

        driver.get(site_url)
        seeded = {}
        for _ in range(60):
            try:
                seeded = driver.execute_script(
                    "return {seeded: !!window.__seeded, ls: localStorage.length,"
                    " ss: sessionStorage.length, idb: !!window.__seeded && window.__seeded.idb,"
                    " cache: !!window.__seeded && window.__seeded.cache}")
            except Exception:
                seeded = {}
            if seeded.get("seeded") and seeded.get("idb"):
                break
            time.sleep(0.25)
        check("fixture seeded (LS/SS/IDB)", seeded.get("ls") == 2 and seeded.get("ss") == 1 and seeded.get("idb") is True,
              str(seeded))
        driver.execute_script("document.cookie = 'ffvisible=1; path=/'")
        time.sleep(0.8)
        xshot("firefox-toolbar-before.png")

        # Toolbar button: Firefox may hide the action icon in the puzzle
        # menu (unpinned). Env-tunable coords, tuned from screenshots.
        if os.environ.get("FF_PUZZLE_X"):
            click(env_int("FF_PUZZLE_X", 1097), env_int("FF_PUZZLE_Y", 83))
            time.sleep(2.5)
            xshot("firefox-ext-menu.png")
        if os.environ.get("FF_PIN_X"):
            click(env_int("FF_PIN_X", 0), env_int("FF_PIN_Y", 0))
            time.sleep(float(os.environ.get("FF_PIN_WAIT", "1.2")))
            xshot("firefox-pin-menu.png")
            if os.environ.get("FF_PINITEM_X"):
                click(env_int("FF_PINITEM_X", 0), env_int("FF_PINITEM_Y", 0))
                time.sleep(1.2)
                xshot("firefox-pinned.png")
        if env_int("FF_ICON_X", 1145) >= 0:
            click(env_int("FF_ICON_X", 1145), env_int("FF_ICON_Y", 92))
        time.sleep(float(os.environ.get("FF_POPUP_WAIT", "2")))
        xshot("firefox-popup-open.png")
        try:
            if hasattr(driver, "get_log"):
                for entry in driver.get_log("browser")[-15:]:
                    print("BROWSERLOG:", entry.get("level"), str(entry.get("message"))[:300])
        except Exception as e:
            print("browser log unavailable:", e)

        # Permission grant (doorhanger) if present.
        if os.environ.get("FF_GRANT_X"):
            click(env_int("FF_GRANT_X", 0), env_int("FF_GRANT_Y", 300))
            time.sleep(2.5)
            xshot("firefox-permission.png")
            if os.environ.get("FF_ALLOW_X"):
                click(env_int("FF_ALLOW_X", 0), env_int("FF_ALLOW_Y", 300))
                time.sleep(1.8)
            # Chrome closes popup for prompt; FF doorhanger may not. Reopen if needed.
            click(env_int("FF_ICON_X", 1145), env_int("FF_ICON_Y", 92))
            time.sleep(1.8)
            xshot("firefox-popup-granted.png")

        # Clean everything button (bottom of popup), then confirm.
        if os.environ.get("FF_CLEAN_X"):
            click(env_int("FF_CLEAN_X", 0), env_int("FF_CLEAN_Y", 650))
            time.sleep(1.4)
            xshot("firefox-popup-confirm.png")
            if os.environ.get("FF_CONFIRM_X"):
                click(env_int("FF_CONFIRM_X", 0), env_int("FF_CONFIRM_Y", 650))
                time.sleep(3)
            xshot("firefox-popup-after.png")

        after = driver.execute_script(
            "return (async () => ({"
            " ls: localStorage.length, ss: sessionStorage.length,"
            " idb: (await indexedDB.databases()).length,"
            " caches: (await caches.keys()).length,"
            " sw: (await navigator.serviceWorker.getRegistrations()).length,"
            " cookieText: document.cookie }))()")
        print("after:", after)
        if os.environ.get("FF_CLEAN_X"):
            check("Firefox GUI clean emptied LS/SS/IDB/cache/SW",
                  after.get("ls") == 0 and after.get("ss") == 0 and after.get("idb") == 0
                  and after.get("caches") == 0 and after.get("sw") == 0, str(after))
            check("Firefox GUI clean removed visible cookie",
                  "ffvisible" not in str(after.get("cookieText", "")), str(after.get("cookieText")))
    finally:
        driver.quit()
        server.shutdown()
    print("\nFIREFOX GUI CHECK " + ("FAILED" if failures else "ALL PASS"))
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())

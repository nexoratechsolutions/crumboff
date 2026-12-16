#!/usr/bin/env node
// Stage-wise branded GUI driver. Usage:
//   xvfb-run node branded-gui2.mjs <bin> <extDir> <label> <stage> [profileDir]
// Stages: toggle | load | verify
// Reuses profileDir across stages so state persists between runs.
import { chromium } from "playwright-core";
import { execSync } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const [bin, extDir, label, stage, givenProfile] = process.argv.slice(2);
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const shots = join(here, "screenshots");
mkdirSync(shots, { recursive: true });
const profileDir = givenProfile || mkdtempSync(join(tmpdir(), "crumboff-branded-profile-"));
const xshot = (name) => { execSync(`scrot -o ${join(shots, name)}`); console.log(`screenshot: ${name}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const click = (x, y) => execSync(`xdotool mousemove --sync ${x} ${y} click --delay 120 1`);

console.log(`profile: ${profileDir}\nstage: ${stage}`);
const ctx = await chromium.launchPersistentContext(profileDir, {
  executablePath: bin,
  headless: false,
  ignoreDefaultArgs: ["--disable-extensions"],
  viewport: { width: 1280, height: 800 },
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--window-size=1280,800", "--no-first-run"],
});
const page = ctx.pages()[0] || (await ctx.newPage());

if (stage === "toggle") {
  await page.goto("chrome://extensions");
  await sleep(1500);
  click(640, 400); // focus renderer
  await sleep(300);
  click(1264, 180); // Developer mode switch (measured from screenshot pixels)
  await sleep(1200);
  xshot(`${label}-stage-toggle.png`);
} else if (stage === "load") {
  await page.goto("chrome://extensions");
  await sleep(1500);
  xshot(`${label}-stage-pres-load.png`);
  // Load unpacked coordinates passed via env LOAD_X, LOAD_Y (screen coords).
  const lx = Number(process.env.LOAD_X || 420), ly = Number(process.env.LOAD_Y || 232);
  click(lx, ly);
  await sleep(1800);
  // Chooser window may overflow the 800px screen: find it and fit it.
  try {
    const names = execSync('xdotool search --onlyvisible --name ".*" getwindowname 2>/dev/null').toString();
    console.log("visible windows:\n" + names);
    const winIds = execSync('xdotool search --onlyvisible --name ".*" 2>/dev/null').toString().trim().split("\n").filter(Boolean);
    for (const id of winIds) {
      const name = execSync(`xdotool getwindowname ${id}`).toString().trim();
      if (name === "Select the extension directory.") {
        execSync(`xdotool windowmove ${id} 0 0 windowsize ${id} 1150 740 windowraise ${id}`);
        console.log(`resized+raised chooser window ${id}`);
      }
    }
  } catch (e) { console.log("chooser resize failed:", e.message); }
  await sleep(600);
  xshot(`${label}-stage-filechooser.png`);
  // Navigate chooser: sidebar bookmark "crumboff" -> dist -> chrome -> Select Folder.
  click(65, 135);
  await sleep(1200);
  xshot(`${label}-stage-chooser-crumboff.png`);
  const dbl = (x, y) => execSync(`xdotool mousemove --sync ${x} ${y} click --repeat 2 --delay 120 1`);
  dbl(Number(process.env.DIST_X || 250), Number(process.env.DIST_Y || 80));
  await sleep(1200);
  xshot(`${label}-stage-chooser-dist.png`);
  dbl(Number(process.env.CHROME_X || 250), Number(process.env.CHROME_Y || 80));
  await sleep(1200);
  xshot(`${label}-stage-chooser-chrome.png`);
  // Go up to dist, single-click the chrome row to select it, then confirm.
  click(385, 22);
  await sleep(1000);
  click(Number(process.env.CHROME_X || 200), Number(process.env.CHROME_Y || 82));
  await sleep(700);
  xshot(`${label}-stage-chooser-selected.png`);
  click(Number(process.env.SELECT_X || 1095), Number(process.env.SELECT_Y || 715));
  await sleep(3000);
  xshot(`${label}-stage-loaded.png`);
} else if (stage === "interact") {
  const { createServer } = await import("node:http");
  const { readFileSync } = await import("node:fs");
  const html = readFileSync(join(root, "tests", "fixtures", "test-site.html"));
  const sw = readFileSync(join(root, "tests", "fixtures", "sw.js"));
  const server = createServer((req, res) => {
    if (req.url === "/sw.js") { res.writeHead(200, { "content-type": "text/javascript" }); res.end(sw); }
    else { res.writeHead(200, { "content-type": "text/html" }); res.end(html); }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  console.log("fixture origin:", origin);
  await ctx.addCookies([
    { name: "sid", value: "branded-secret", url: origin + "/", httpOnly: true },
    { name: "prefs", value: "dark", url: origin + "/" },
  ]).catch((e) => console.log("addCookies:", e.message));
  await page.goto(origin + "/");
  await page.waitForFunction(() => window.__seeded && window.__seeded.idb, null, { timeout: 10000 });
  const seeded = await page.evaluate(async () => ({
    ls: localStorage.length,
    idb: (await indexedDB.databases()).length,
  }));
  console.log("seeded:", JSON.stringify(seeded));
  await sleep(800);
  xshot(`${label}-toolbar-before.png`);
  // Click the extensions puzzle button (toolbar), then screenshot the menu.
  const puzzleX = Number(process.env.PUZZLE_X || 1148), puzzleY = Number(process.env.PUZZLE_Y || 95);
  click(puzzleX, puzzleY);
  await sleep(1200);
  xshot(`${label}-toolbar-menu.png`);
  // Click CrumbOff in the menu / toolbar (env coords from screenshot review).
  if (Number(process.env.ICON_X || 1148) >= 0) {
    click(Number(process.env.ICON_X), Number(process.env.ICON_Y || 95));
    await sleep(1800);
  }
  xshot(`${label}-popup-open.png`);
  // Grant access if banner present (env coords).
  if (process.env.GRANT_X) {
    click(Number(process.env.GRANT_X), Number(process.env.GRANT_Y || 300));
    await sleep(1500);
    xshot(`${label}-permission-prompt.png`);
    if (process.env.ALLOW_X) {
      click(Number(process.env.ALLOW_X), Number(process.env.ALLOW_Y || 300));
      await sleep(1800);
    }
    xshot(`${label}-popup-granted.png`);
  }
  // Chrome closes the popup for the permission prompt; reopen it.
  if (process.env.ALLOW_X) {
    click(Number(process.env.PUZZLE_X || 1138), Number(process.env.PUZZLE_Y || 63));
    await sleep(1800);
    xshot(`${label}-popup-reopened.png`);
  }
  if (process.env.EXTRA_CLICK_X) {
    click(Number(process.env.EXTRA_CLICK_X), Number(process.env.EXTRA_CLICK_Y || 300));
    await sleep(1600);
    xshot(`${label}-popup-extra.png`);
  }
  if (process.env.SCROLL) {
    execSync("xdotool mousemove --sync 955 400");
    for (let i = 0; i < 4; i++) execSync("xdotool click 5");
    await sleep(900);
    xshot(`${label}-popup-scrolled.png`);
  }
  if (process.env.AUTOCLEAN_X) {
    click(Number(process.env.AUTOCLEAN_X), Number(process.env.AUTOCLEAN_Y || 600));
    await sleep(1500);
    xshot(`${label}-autoclean-prompt.png`);
    if (process.env.ALLOW_X) {
      click(Number(process.env.ALLOW_X), Number(process.env.ALLOW_Y || 255));
      await sleep(1200);
    }
    xshot(`${label}-autoclean-enabled.png`);
    await page.close();
    await sleep(2500);
    const jarAfter = await ctx.cookies(origin).catch(() => []);
    console.log("cookies after tab close:", JSON.stringify(jarAfter.map((c) => c.name)));
    xshot(`${label}-autoclean-closed.png`);
  }
  // Confirm modal + Clean (env coords).
  if (process.env.CLEAN_X) {
    click(Number(process.env.CLEAN_X), Number(process.env.CLEAN_Y || 600));
    await sleep(1200);
    xshot(`${label}-popup-confirm.png`);
    if (process.env.CONFIRM_X) {
      click(Number(process.env.CONFIRM_X), Number(process.env.CONFIRM_Y || 600));
      await sleep(2500);
    }
    xshot(`${label}-popup-after-clean.png`);
  }
  const after = await page.evaluate(async () => ({
    ls: localStorage.length,
    idb: (await indexedDB.databases()).length,
    caches: (await caches.keys()).length,
  })).catch((e) => ({ error: e.message }));
  console.log("after:", JSON.stringify(after));
  const jar = await ctx.cookies(origin).catch(() => []);
  console.log("cookies after:", JSON.stringify(jar.map((c) => c.name)));
  server.close();
} else if (stage === "verify") {
  await page.goto("chrome://extensions");
  await sleep(1500);
} else {
  await page.goto("chrome://extensions");
  await sleep(1200);
}
xshot(`${label}-stage-${stage}-final.png`);
console.log("serviceWorkers:", ctx.serviceWorkers().map((w) => w.url()));
console.log("backgroundPages:", ctx.backgroundPages().map((p) => p.url()));
console.log("PROFILE_DIR=" + profileDir);
await ctx.close();

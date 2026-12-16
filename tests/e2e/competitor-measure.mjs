#!/usr/bin/env node
// Head-to-head MEASUREMENT of famous competitor extensions vs CrumbOff.
// Downloads the real CRX packages from Google's update service, extracts
// them, and measures each under identical conditions in Chromium:
//   - unpacked package size (KiB)
//   - manifest permissions
//   - idle RSS delta vs an empty-profile baseline (sum of VmRSS for
//     processes whose cmdline contains the profile dir, after 4 s idle)
//   - popup page load time (extension popup opened as a page; MV3
//     service-worker start is reported when observable)
// CrumbOff itself is measured first with the identical method, from
// dist/chrome. Anything that fails to download/load is recorded as
// "not measured" with the reason. No numbers are invented.
// Output: JSON to stdout (also written to competitor-measure.json).
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const COMPETITORS = [
  { name: "Cookie AutoDelete", id: "kceglpglilklghkgofolieongaolnaob" },
  { name: "Cookie-Editor (moustachauve)", id: "hlkenndednhfkekhgcdicdfddnkalmdm" },
  { name: "EditThisCookie V3", id: "ojfebgpkimhlhcblbalbfjblapadhbol" },
  { name: "Cookie Editor Pro", id: "dhdfnoenjedcedipmdoeibpnmpojjpce" },
  { name: "Click&Clean", id: "ghgabhipcejejjmhhchfonmamedcbeod" },
  { name: "Clear Cache", id: "cppjkneekbjaeellbfkmgnhonkkjfpdn" },
  { name: "Site Data Cleaner", id: "efopjglpcbejjeibamafofiodhhkjcle" },
  { name: "Clear Site Data", id: "aihgofjefdlhpnmeakpnjjeajofpcbhj" },
];

function dirSize(dir) {
  let total = 0;
  const walk = (d) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      const s = statSync(p);
      if (s.isDirectory()) walk(p); else total += s.size;
    }
  };
  walk(dir);
  return total;
}

function downloadCrx(id, dest) {
  const url = `https://clients2.google.com/service/update2/crx?response=redirect&prodversion=159&acceptformat=crx3&x=id%3D${id}%26installsource%3Dondemand%26uc`;
  execFileSync("curl", ["-sL", "-o", dest, url], { timeout: 120000 });
  const buf = readFileSync(dest);
  const magic = buf.subarray(0, 4).toString();
  if (magic !== "Cr24" && magic !== "CrxA") throw new Error(`not a CRX file (magic ${JSON.stringify(magic)})`);
  const zipStart = buf.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  if (zipStart < 0) throw new Error("no zip payload in CRX");
  const zipPath = dest + ".zip";
  writeFileSync(zipPath, buf.subarray(zipStart));
  return zipPath;
}

function extract(zipPath, destDir) {
  mkdirSync(destDir, { recursive: true });
  execFileSync("unzip", ["-o", "-q", zipPath, "-d", destDir], { timeout: 60000 });
}

function rssForProfile(profileDir) {
  let totalKb = 0;
  for (const name of readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const cmdline = readFileSync(`/proc/${name}/cmdline`, "utf8");
      if (!cmdline.includes(profileDir)) continue;
      const status = readFileSync(`/proc/${name}/status`, "utf8");
      const m = status.match(/^VmRSS:\s+(\d+) kB/m);
      if (m) totalKb += Number(m[1]);
    } catch { /* process exited */ }
  }
  return totalKb;
}

async function measureOne(label, extDir) {
  const profileDir = mkdtempSync(join(tmpdir(), `crumboff-comp-${label.replace(/\W+/g, "-")}-`));
  const args = ["--no-sandbox", "--disable-dev-shm-usage"];
  if (extDir) args.push(`--load-extension=${extDir}`, `--disable-extensions-except=${extDir}`);
  const t0 = Date.now();
  const ctx = await chromium.launchPersistentContext(profileDir, {
    channel: "chromium",
    headless: true,
    args,
  });
  let swReadyMs = null;
  let extId = null;
  let popupMs = null;
  let popupError = null;
  let entryHeap = null;
  try {
    if (extDir) {
      const sw = await ctx.waitForEvent("serviceworker", { timeout: 8000 }).catch(() => null);
      if (sw) {
        swReadyMs = Date.now() - t0;
        extId = new URL(sw.url()).host;
      }
      // Popup path from manifest.
      let popupPath = null;
      try {
        const manifest = JSON.parse(readFileSync(join(extDir, "manifest.json"), "utf8"));
        popupPath = manifest.action?.default_popup || manifest.browser_action?.default_popup || null;
      } catch { /* ignore */ }
      if (extId && popupPath) {
        const page = await ctx.newPage();
        const p0 = Date.now();
        await page.goto(`chrome-extension://${extId}/${popupPath}`, { timeout: 15000 }).catch((e) => { popupError = String(e.message).slice(0, 160); });
        await page.waitForTimeout(400);
        popupMs = Date.now() - p0;
        try {
          entryHeap = await page.evaluate(() => (performance && performance.memory)
            ? Math.round(performance.memory.usedJSHeapSize / 1024) : null);
        } catch { entryHeap = null; }
        await page.close().catch(() => {});
      }
    } else {
      await sleep(500);
    }
    await sleep(6000);
    const rssKb = rssForProfile(profileDir);
    return { label, extId, swReadyMs, popupMs, popupError, popupHeapKiB: entryHeap, idleRssKb: rssKb, profileDir };
  } finally {
    await ctx.close().catch(() => {});
  }
}

const workDir = mkdtempSync(join(tmpdir(), "crumboff-competitors-"));
console.log("workdir:", workDir);
const results = [];

// Baseline: empty profile, no extension.
const baseline = await measureOne("baseline-empty", null);
console.log(`baseline idle RSS: ${baseline.idleRssKb} KiB`);

// CrumbOff first, identical method.
{
  const extDir = join(root, "dist", "chrome");
  const manifest = JSON.parse(readFileSync(join(extDir, "manifest.json"), "utf8"));
  const r = await measureOne("CrumbOff", extDir);
  results.push({
    name: "CrumbOff (this project)",
    source: "dist/chrome (local build)",
    unpackedKiB: Math.round(dirSize(extDir) / 1024),
    manifestVersion: manifest.manifest_version,
    permissions: manifest.permissions || [],
    optionalPermissions: manifest.optional_permissions || [],
    hostPermissions: manifest.host_permissions || [],
    idleRssDeltaKiB: r.idleRssKb - baseline.idleRssKb,
    idleRssKiB: r.idleRssKb,
    popupHeapKiB: r.popupHeapKiB,
    swReadyMs: r.swReadyMs,
    popupMs: r.popupMs,
    popupError: r.popupError,
  });
  console.log(JSON.stringify(results[results.length - 1]));
}

for (const comp of COMPETITORS) {
  const entry = { name: comp.name, id: comp.id, source: "Chrome Web Store CRX (clients2.google.com)" };
  try {
    const crxPath = join(workDir, comp.id + ".crx");
    const zipPath = downloadCrx(comp.id, crxPath);
    const extDir = join(workDir, comp.id + "-ext");
    extract(zipPath, extDir);
    const manifest = JSON.parse(readFileSync(join(extDir, "manifest.json"), "utf8"));
    entry.unpackedKiB = Math.round(dirSize(extDir) / 1024);
    entry.manifestVersion = manifest.manifest_version;
    entry.permissions = manifest.permissions || [];
    entry.optionalPermissions = manifest.optional_permissions || [];
    entry.hostPermissions = manifest.host_permissions || [];
    const r = await measureOne(comp.name, extDir);
    entry.idleRssDeltaKiB = r.idleRssKb - baseline.idleRssKb;
    entry.idleRssKiB = r.idleRssKb;
    entry.popupHeapKiB = r.popupHeapKiB;
    entry.swReadyMs = r.swReadyMs;
    entry.popupMs = r.popupMs;
    entry.popupError = r.popupError;
    entry.measured = true;
  } catch (e) {
    entry.measured = false;
    entry.error = String(e.message).slice(0, 300);
  }
  results.push(entry);
  console.log(JSON.stringify(entry));
}

const out = {
  measuredAt: new Date().toISOString(),
  method: "Same Chromium (Playwright build), same VPS, sequential runs. Idle RSS = sum VmRSS of processes with this profile in cmdline after 4s idle, minus empty-profile baseline. Popup time = goto chrome-extension popup to settled (+400ms).",
  baselineIdleRssKiB: baseline.idleRssKb,
  results,
};
writeFileSync(join(here, "competitor-measure.json"), JSON.stringify(out, null, 2));
console.log("\nsummary:");
for (const r of results) {
  console.log(`- ${r.name}: ${r.measured === false ? "NOT MEASURED (" + r.error + ")" : `${r.unpackedKiB} KiB, idle delta ${r.idleRssDeltaKiB} KiB, popup ${r.popupMs} ms (heap ${r.popupHeapKiB} KiB), sw ${r.swReadyMs} ms`}`);
}

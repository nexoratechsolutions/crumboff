#!/usr/bin/env node
// Lightweight MV3 manifest validation (no deps): required keys, permissions
// least-privilege check, referenced files exist in a fresh build.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;
const fail = (m) => { failures++; console.error("FAIL:", m); };
const ok = (m) => console.log("ok:", m);

const ALLOWED_PERMISSIONS = new Set(["cookies", "storage", "scripting", "activeTab"]);
const FORBIDDEN = ["<all_urls> in permissions", "tabs", "webRequest", "history", "bookmarks", "downloads"];

function check(name, manifestPath, distDir) {
  const m = JSON.parse(readFileSync(manifestPath, "utf8"));
  if (m.manifest_version !== 3) fail(`${name}: manifest_version must be 3`);
  if (!m.action?.default_popup) fail(`${name}: missing action.default_popup`);
  if (!m.icons?.["128"]) fail(`${name}: missing 128 icon`);
  for (const p of m.permissions ?? []) {
    if (!ALLOWED_PERMISSIONS.has(p)) fail(`${name}: unexpected permission "${p}" (least-privilege violation)`);
  }
  if (JSON.stringify(m.permissions ?? []).includes("<all_urls>")) fail(`${name}: <all_urls> must not be a required permission`);
  if ((m.host_permissions ?? []).length > 0) fail(`${name}: host_permissions must be optional-only`);
  if (!(m.optional_host_permissions ?? []).includes("*://*/*")) fail(`${name}: optional_host_permissions should offer per-site grants`);
  const popup = m.action.default_popup;
  if (!existsSync(join(distDir, popup))) fail(`${name}: popup file missing in build: ${popup}`);
  else ok(`${name}: manifest valid, popup present (${popup})`);
  if (m.background?.service_worker && !existsSync(join(distDir, m.background.service_worker))) fail(`${name}: service worker missing`);
  if (m.background?.scripts && !m.background.scripts.every((s) => existsSync(join(distDir, s)))) fail(`${name}: background scripts missing`);
  for (const [size, icon] of Object.entries(m.icons ?? {})) {
    if (!existsSync(join(distDir, icon))) fail(`${name}: icon ${size} missing (${icon})`);
  }
  return m;
}

const pkgVersion = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
for (const name of ["chrome", "firefox"]) {
  const m = JSON.parse(readFileSync(join(root, `manifests/${name}.json`), "utf8"));
  if (m.version !== pkgVersion) fail(`${name}: manifest version ${m.version} != package.json ${pkgVersion} (single version source)`);
}

check("chrome", join(root, "manifests/chrome.json"), join(root, "dist/chrome"));
const ff = check("firefox", join(root, "manifests/firefox.json"), join(root, "dist/firefox"));
if (!ff.browser_specific_settings?.gecko?.id) fail("firefox: missing browser_specific_settings.gecko.id");
if (!ff.browser_specific_settings?.gecko_android?.strict_min_version) fail("firefox: missing browser_specific_settings.gecko_android.strict_min_version (Android build would be excluded)");
for (const name of ["chrome", "firefox"]) {
  const m = JSON.parse(readFileSync(join(root, `manifests/${name}.json`), "utf8"));
  if (!(m.optional_permissions || []).includes("tabs")) fail(`${name}: optional tabs permission required for auto-clean-on-close`);
  if ((m.permissions || []).includes("tabs")) fail(`${name}: tabs must stay optional, never required at install`);
}
if (ff.background?.service_worker) fail("firefox: MV3 Firefox must use background.scripts, not service_worker");
if (failures) { console.error(`\n${failures} manifest problem(s). Run npm run build first.`); process.exit(1); }
console.log("\nAll manifest checks passed.");

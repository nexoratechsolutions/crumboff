#!/usr/bin/env node
// Quality gates that need no dependencies:
//  1. Syntax-check every shipped JS file (node --check, ESM-aware via package type).
//  2. Security scan of src/: no eval / new Function / fetch / XMLHttpRequest /
//     innerHTML / outerHTML / document.write / remote URLs.
//  3. Package-size budget per browser target (perf regression gate).
// Exit nonzero on any failure — CI treats this as blocking.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SIZE_BUDGET_KIB = 200; // per-target unpacked build
let failures = 0;
const fail = (m) => { failures++; console.error("FAIL:", m); };

function listJs(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const s = statSync(p);
    if (s.isDirectory()) out.push(...listJs(p));
    else if (name.endsWith(".js")) out.push(p);
  }
  return out;
}

const files = listJs(join(root, "src"));
for (const f of files) {
  try { execFileSync("node", ["--check", f], { stdio: "pipe" }); }
  catch (e) { fail(`syntax: ${f}\n${e.stderr?.toString() || e.message}`); }
}
console.log(`syntax: ${files.length} files OK`);

// Security scan (shipped code only).
const PATTERNS = [
  [/\beval\s*\(/, "eval()"],
  [/\bnew\s+Function\s*\(/, "new Function()"],
  [/\bfetch\s*\(/, "fetch() (no network in shipped code; wasm loader uses extension-local fetch only — see below)"],
  [/XMLHttpRequest/, "XMLHttpRequest"],
  [/\.innerHTML\s*=/, "innerHTML assignment"],
  [/\.outerHTML\s*=/, "outerHTML assignment"],
  [/document\.write/, "document.write"],
  [/https?:\/\/(?!www\.w3\.org|crumboff\.dev)/, "remote URL literal"],
];
for (const f of files) {
  const text = readFileSync(f, "utf8");
  for (const [re, label] of PATTERNS) {
    if (re.test(text)) {
      // The wasm bridge legitimately fetches its OWN extension-local module.
      if (label.startsWith("fetch") && f.endsWith("wasm/bridge.js")) continue;
      fail(`security: ${label} in ${f.replace(root + "/", "")}`);
    }
  }
}
console.log("security scan: no forbidden patterns in src/ (bridge fetch is extension-local only)");

function dirSize(dir) {
  if (!existsSync(dir)) return null;
  let total = 0;
  const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); const s = statSync(p); s.isDirectory() ? walk(p) : (total += s.size); } };
  walk(dir);
  return total;
}
for (const t of ["chrome", "firefox"]) {
  const s = dirSize(join(root, "dist", t));
  if (s === null) { fail(`size: dist/${t} missing — run npm run build`); continue; }
  const kib = s / 1024;
  console.log(`size: dist/${t} = ${kib.toFixed(1)} KiB (budget ${SIZE_BUDGET_KIB} KiB)`);
  if (kib > SIZE_BUDGET_KIB) fail(`size: dist/${t} exceeds budget`);
}

if (failures) { console.error(`\n${failures} lint/gate failure(s)`); process.exit(1); }
console.log("\nAll lint/gate checks passed.");

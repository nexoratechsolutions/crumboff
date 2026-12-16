#!/usr/bin/env node
// Assemble dist/chrome and dist/firefox from src/ + manifests/.
// No bundler, no dependencies: the extension ships ES modules as-is.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "src");
const dist = join(root, "dist");

function copyTree(from, to) {
  mkdirSync(to, { recursive: true });
  cpSync(from, to, { recursive: true, filter: (p) => !p.endsWith(".map") });
}

function dirSize(dir) {
  let total = 0;
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      const st = statSync(p);
      if (st.isDirectory()) walk(p); else total += st.size;
    }
  };
  walk(dir);
  return total;
}

const targets = [
  { name: "chrome", manifest: "chrome.json" },
  { name: "firefox", manifest: "firefox.json" },
];

for (const t of targets) {
  const out = join(dist, t.name);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  copyTree(src, out);
  const manifest = JSON.parse(readFileSync(join(root, "manifests", t.manifest), "utf8"));
  writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  // Optional WASM module: benchmarked SLOWER than JS (docs/BENCHMARKS.md),
  // so it ships only when explicitly requested with CRUMBOFF_SHIP_WASM=1.
  const wasm = join(root, "wasm", "crumboff_core.wasm");
  if (process.env.CRUMBOFF_SHIP_WASM === "1" && existsSync(wasm)) {
    mkdirSync(join(out, "wasm"), { recursive: true });
    cpSync(wasm, join(out, "wasm", "crumboff_core.wasm"));
    cpSync(join(root, "wasm", "bridge.js"), join(out, "wasm", "bridge.js"));
  }
  console.log(`${t.name}: ${out} (${(dirSize(out) / 1024).toFixed(1)} KiB)`);
}

// Zip packages when `zip` is available. Delete first: `zip` updates
// archives in place and would keep stale entries from previous builds.
for (const z of ["crumboff-chrome.zip", "crumboff-firefox.zip"]) {
  rmSync(join(dist, z), { force: true });
}
try {
  execFileSync("zip", ["-qr", join(dist, "crumboff-chrome.zip"), "."], { cwd: join(dist, "chrome") });
  execFileSync("zip", ["-qr", join(dist, "crumboff-firefox.zip"), "."], { cwd: join(dist, "firefox") });
  console.log("zips: dist/crumboff-chrome.zip, dist/crumboff-firefox.zip");
} catch {
  console.log("(zip not available — unpacked builds in dist/ are ready to load)");
}

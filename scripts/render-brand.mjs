#!/usr/bin/env node
// Render brand SVGs in real Chromium (served over a local HTTP server so
// top-level SVG documents render exactly):
//  - extension PNG icons (16/32/48/128) from assets/branding/crumboff-toolbar-small.svg (16px)
//    and assets/branding/crumboff-toolbar.svg (32/48/128), on a transparent background
//  - social-preview.png (1200x630)
//  - QA renders of every variant into a temp dir for visual inspection
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const brand = join(root, "assets", "branding");
const qaDir = join(tmpdir(), "crumboff-brand-qa");
mkdirSync(qaDir, { recursive: true });

const MIME = { ".svg": "image/svg+xml", ".png": "image/png" };
const server = createServer((req, res) => {
  const path = join(root, decodeURIComponent(req.url.split("?")[0]));
  if (!path.startsWith(root) || !existsSync(path) || statSync(path).isDirectory()) {
    res.writeHead(404); res.end(); return;
  }
  res.writeHead(200, { "content-type": MIME[extname(path)] || "application/octet-stream" });
  res.end(readFileSync(path));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ channel: "chromium", headless: true, args: ["--no-sandbox"] });

async function renderSvg(svgRelPath, width, height, outPath, { transparent = false } = {}) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.goto(`${base}/${svgRelPath}`);
  await page.waitForTimeout(150);
  await page.screenshot({ path: outPath, clip: { x: 0, y: 0, width, height }, omitBackground: transparent });
  await page.close();
  console.log(`rendered ${outPath} (${width}x${height})`);
}

for (const size of [16, 32, 48, 128]) {
  const svg = size === 16 ? "assets/branding/crumboff-toolbar-small.svg" : "assets/branding/crumboff-toolbar.svg";
  await renderSvg(svg, size, size, join(root, "src", "assets", `icon${size}.png`), { transparent: true });
}
await renderSvg("assets/branding/social-preview.svg", 1200, 630, join(brand, "social-preview.png"));
await renderSvg("assets/branding/crumboff-logo.svg", 640, 170, join(qaDir, "logo-dark.png"));
await renderSvg("assets/branding/crumboff-logo-light.svg", 640, 170, join(qaDir, "logo-light.png"));
await renderSvg("assets/branding/crumboff-symbol.svg", 256, 256, join(qaDir, "symbol.png"));
await renderSvg("assets/branding/crumboff-symbol-mono.svg", 256, 256, join(qaDir, "symbol-mono.png"));
await renderSvg("assets/branding/crumboff-icon.svg", 256, 256, join(qaDir, "icon.png"));
await renderSvg("assets/branding/favicon.svg", 64, 64, join(qaDir, "favicon.png"));
await renderSvg("assets/branding/architecture-diagram.svg", 980, 300, join(qaDir, "architecture-diagram.png"));
await renderSvg("assets/branding/benchmark.svg", 1200, 1210, join(brand, "benchmark.png"));
await renderSvg("assets/branding/benchmark.svg", 1200, 1210, join(qaDir, "benchmark.png"));

await browser.close();
server.close();
console.log(`QA renders in ${qaDir}`);

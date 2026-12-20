#!/usr/bin/env node
// Local UI preview server for CrumbOff.
// Serves the REAL popup and options pages from src/ with a mock WebExtension
// API injected at request time (never written into src/ or shipped builds).
// Usage: npm run preview  ->  http://localhost:4173/preview/
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { dirname, extname, join, normalize, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const host = process.env.HOST || "0.0.0.0";
const port = Number(process.env.PORT || 4173);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
};

const MOCK_TAG = `<script src="/preview/mock-api.js"></script>`;

function injectMock(html) {
  if (html.includes("/preview/mock-api.js")) return html;
  // Put the classic mock script before the module so `chrome` exists before popup.js/options.js runs.
  return html.replace(/<script\s+type="module"/i, `${MOCK_TAG}\n  <script type="module"`);
}

function isBlockedPath(rel) {
  const first = rel.split("/")[0];
  return first === ".git" || first === "node_modules" || first === ".freebuff";
}

async function readIfFile(file) {
  try {
    const st = await stat(file);
    if (!st.isFile()) return null;
    return await readFile(file);
  } catch {
    return null;
  }
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    let pathname;
    try { pathname = decodeURIComponent(url.pathname); } catch {
      res.writeHead(400); res.end("Bad request"); return;
    }
    if (pathname === "/" ) {
      res.writeHead(302, { Location: "/preview/" }); res.end(); return;
    }
    if (pathname === "/preview" || pathname === "/preview/") {
      pathname = "/preview/index.html";
    } else if (pathname === "/preview/popup" || pathname === "/preview/popup/") {
      pathname = "/src/popup/popup.html";
    } else if (pathname === "/preview/options") {
      pathname = "/src/options/options.html";
    }

    const filePath = normalize(join(root, pathname));
    const rel = relative(root, filePath);
    if (!rel || rel.startsWith("..") || rel.includes(`..${sep}`) || isBlockedPath(rel.split(sep).join("/"))) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Forbidden");
      return;
    }

    let data = await readIfFile(filePath);
    if (!data) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }

    const ext = extname(filePath).toLowerCase();
    const relPosix = rel.split(sep).join("/");
    const isPreviewedPage = relPosix === "src/popup/popup.html" || relPosix === "src/options/options.html";
    let body = data;
    if (isPreviewedPage) {
      body = Buffer.from(injectMock(data.toString("utf8")), "utf8");
    }

    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(body);
  } catch (err) {
    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Preview server error: " + (err && err.message ? err.message : String(err)));
  }
});

server.listen(port, host, () => {
  console.log(`CrumbOff UI preview: http://localhost:${port}/preview/`);
  console.log(`Popup directly:     http://localhost:${port}/src/popup/popup.html?scenario=main`);
  console.log(`Options directly:   http://localhost:${port}/src/options/options.html`);
});

// Local site-data export: collects readable data for the active site and
// packages it into a plain ZIP (stored entries, no compression, no deps).
// Nothing leaves the device: callers turn the returned bytes into a local
// Blob download.
import { listCookies } from "./cookies.js";
import { exportPageStorageType, EXPORT_PAGE_TYPES } from "./page-storage.js";
import { describeScope, isProtectedCookie } from "../shared/domain.js";

export const EXPORT_KINDS = ["cookies", ...EXPORT_PAGE_TYPES];
export const EXPORT_LABELS = {
  cookies: "Cookies",
  localStorage: "Local Storage",
  sessionStorage: "Session Storage",
  indexedDB: "IndexedDB",
  cacheStorage: "Cache Storage",
  serviceWorkers: "Service workers",
};

/* ---------- ZIP writer (store method, UTF-8 names) ---------- */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function dosDateTime(date) {
  const year = Math.max(1980, date.getFullYear());
  return {
    time: ((date.getHours() & 31) << 11) | ((date.getMinutes() & 63) << 5) | ((Math.floor(date.getSeconds() / 2)) & 31),
    date: (((year - 1980) & 127) << 9) | (((date.getMonth() + 1) & 15) << 5) | (date.getDate() & 31),
  };
}

/**
 * Build a ZIP archive from [{name, text|bytes}]. Uses STORE (no compression):
 * data is JSON/text and archive size is small, so no zlib dependency is needed.
 * @returns {Uint8Array}
 */
export function createZip(files, date = new Date()) {
  const encoder = new TextEncoder();
  const entries = files.map((f) => {
    const nameBytes = encoder.encode(String(f.name || "file.txt"));
    const data = f.bytes instanceof Uint8Array ? f.bytes : encoder.encode(String(f.text ?? ""));
    return { nameBytes, data, crc: crc32(data), offset: 0 };
  });
  const { time, date: day } = dosDateTime(date);
  let localSize = 0;
  let centralSize = 0;
  for (const e of entries) {
    localSize += 30 + e.nameBytes.length + e.data.length;
    centralSize += 46 + e.nameBytes.length;
  }
  const out = new Uint8Array(localSize + centralSize + 22);
  const view = new DataView(out.buffer);
  let off = 0;

  for (const e of entries) {
    e.offset = off;
    view.setUint32(off, 0x04034B50, true); off += 4;
    view.setUint16(off, 20, true); off += 2;
    view.setUint16(off, 0x0800, true); off += 2; // UTF-8 file names
    view.setUint16(off, 0, true); off += 2; // stored
    view.setUint16(off, time, true); off += 2;
    view.setUint16(off, day, true); off += 2;
    view.setUint32(off, e.crc, true); off += 4;
    view.setUint32(off, e.data.length, true); off += 4;
    view.setUint32(off, e.data.length, true); off += 4;
    view.setUint16(off, e.nameBytes.length, true); off += 2;
    view.setUint16(off, 0, true); off += 2;
    out.set(e.nameBytes, off); off += e.nameBytes.length;
    out.set(e.data, off); off += e.data.length;
  }

  const centralStart = off;
  for (const e of entries) {
    view.setUint32(off, 0x02014B50, true); off += 4;
    view.setUint16(off, 20, true); off += 2; // made by
    view.setUint16(off, 20, true); off += 2; // needed
    view.setUint16(off, 0x0800, true); off += 2;
    view.setUint16(off, 0, true); off += 2;
    view.setUint16(off, time, true); off += 2;
    view.setUint16(off, day, true); off += 2;
    view.setUint32(off, e.crc, true); off += 4;
    view.setUint32(off, e.data.length, true); off += 4;
    view.setUint32(off, e.data.length, true); off += 4;
    view.setUint16(off, e.nameBytes.length, true); off += 2;
    view.setUint16(off, 0, true); off += 2; // extra
    view.setUint16(off, 0, true); off += 2; // comment
    view.setUint16(off, 0, true); off += 2; // disk
    view.setUint16(off, 0, true); off += 2; // internal attrs
    view.setUint32(off, 0, true); off += 4; // external attrs
    view.setUint32(off, e.offset, true); off += 4;
    out.set(e.nameBytes, off); off += e.nameBytes.length;
  }
  const centralEnd = off;

  view.setUint32(off, 0x06054B50, true); off += 4;
  view.setUint16(off, 0, true); off += 2;
  view.setUint16(off, 0, true); off += 2;
  view.setUint16(off, entries.length, true); off += 2;
  view.setUint16(off, entries.length, true); off += 2;
  view.setUint32(off, centralEnd - centralStart, true); off += 4;
  view.setUint32(off, centralStart, true); off += 4;
  view.setUint16(off, 0, true); off += 2;
  return out;
}

function pad2(n) { return String(n).padStart(2, "0"); }

function exportStamp(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}_${pad2(date.getHours())}-${pad2(date.getMinutes())}`;
}

function safeHostName(host) {
  return String(host || "site").toLowerCase().replace(/[^a-z0-9.-]+/g, "-").replace(/^-+|-+$/g, "") || "site";
}

/**
 * Collect the selected data types for one site and build the ZIP bytes.
 * Missing permissions or unavailable page data become warnings rather than
 * fake empty files. Returns { ok, filename, bytes, files, counts, warnings }.
 */
export async function collectSiteExport({
  tab, site, scope, types, includeCookieValues = false,
  protectedCookies = [], appVersion = "", now = new Date(),
}) {
  const selected = new Set(types);
  const exportedAt = now.toISOString();
  const files = [];
  const warnings = [];
  const counts = {};

  if (selected.has("cookies")) {
    const r = await listCookies(site, scope, {
      includeValues: !!includeCookieValues,
      storeId: tab?.cookieStoreId ?? null,
    });
    if (r.permissionNeeded) {
      warnings.push("Cookies need site access, so they were skipped.");
    } else if (r.error) {
      warnings.push(`Cookies could not be read: ${r.error}`);
    } else {
      const cookies = r.cookies.map((c) => ({
        name: c.name,
        value: includeCookieValues ? c.value : null,
        domain: c.domain,
        path: c.path,
        secure: c.secure,
        httpOnly: c.httpOnly,
        sameSite: c.sameSite,
        session: c.session,
        expirationDate: c.expirationDate
          ? new Date(c.expirationDate * 1000).toISOString()
          : null,
        storeId: c.storeId,
        partitionKey: c.partitionKey,
        protected: isProtectedCookie(c, protectedCookies),
      }));
      files.push({
        name: "cookies.json",
        text: JSON.stringify({
          exportedAt,
          site: site.origin,
          scope: describeScope(site, scope),
          valuesIncluded: !!includeCookieValues,
          cookies,
        }, null, 2) + "\n",
      });
      counts.cookies = cookies.length;
    }
  }

  if (!tab || typeof tab.id !== "number") {
    if (EXPORT_PAGE_TYPES.some((t) => selected.has(t))) {
      warnings.push("Page storage was skipped because there is no active site tab.");
    }
  } else {
    for (const type of EXPORT_PAGE_TYPES) {
      if (!selected.has(type)) continue;
      const r = await exportPageStorageType(tab.id, type);
      if (!r.ok) {
        warnings.push(`${EXPORT_LABELS[type]} was skipped: ${r.message || "Unavailable"}`);
        continue;
      }
      let payload;
      if (type === "localStorage" || type === "sessionStorage") {
        const entries = Array.isArray(r.data.entries) ? r.data.entries : [];
        payload = { exportedAt, origin: site.origin, totalBytes: r.data.totalBytes || 0, entries };
        counts[type] = entries.length;
      } else if (type === "indexedDB") {
        const databases = Array.isArray(r.data.databases) ? r.data.databases : [];
        payload = {
          exportedAt, origin: site.origin, databases,
          note: "Database names and versions only. Record contents are not exported.",
        };
        counts[type] = databases.length;
      } else if (type === "cacheStorage") {
        const caches = Array.isArray(r.data.caches) ? r.data.caches : [];
        payload = { exportedAt, origin: site.origin, caches };
        counts[type] = caches.length;
      } else if (type === "serviceWorkers") {
        const registrations = Array.isArray(r.data.registrations) ? r.data.registrations : [];
        payload = { exportedAt, origin: site.origin, registrations };
        counts[type] = registrations.length;
      }
      if (payload) files.push({ name: `${type}.json`, text: JSON.stringify(payload, null, 2) + "\n" });
    }
  }

  if (!files.length) return { ok: false, warnings, filename: "", bytes: null, files: [], counts };

  const manifest = {
    app: "CrumbOff",
    version: appVersion,
    exportedAt,
    site: {
      host: site.host,
      hostname: site.hostname,
      origin: site.origin,
      url: typeof site.url?.href === "string" ? site.url.href : null,
    },
    scope: {
      mode: scope.mode,
      domain: scope.mode === "domain" ? (scope.domain || "") : null,
      label: describeScope(site, scope),
    },
    cookieValuesIncluded: !!includeCookieValues,
    files: files.map((f) => f.name),
    counts,
    warnings,
  };
  const ordered = [
    { name: "manifest.json", text: JSON.stringify(manifest, null, 2) + "\n" },
    ...files,
  ];
  const bytes = createZip(ordered, now);
  const filename = `crumboff-${safeHostName(site.hostname)}-${exportStamp(now)}.zip`;
  return { ok: true, filename, bytes, files: ordered.map((f) => f.name), counts, warnings, manifest };
}

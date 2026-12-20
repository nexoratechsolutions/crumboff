// CrumbOff popup controller. All rendering uses textContent (never innerHTML
// with page/cookie data) to avoid markup injection from hostile sites.
import { B } from "../shared/browser-api.js";
import { parseSiteUrl, suggestRegistrableDomain, formatBytes, formatCount, describeScope, buildScopePattern, isProtectedCookie, stripHostBrackets } from "../shared/domain.js";
import { listCookies, deleteCookie, deleteCookies } from "../core/cookies.js";
import { inspectPageStorage, clearPageStorageType, deleteLocalStorageKey, readLocalStorageValue } from "../core/page-storage.js";
import { cleanSite, STORAGE_TYPES, TYPE_LABELS } from "../core/cleaner.js";
import { collectSiteExport } from "../core/export.js";
import { loadSettings, loadLastCleanup, saveSettings } from "../shared/settings.js";
import { requestScopePermission as requestSitePermission } from "../core/permissions.js";

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

const state = {
  settings: null,
  tab: null,
  site: null,            // parseSiteUrl result (ok:true) or null
  scope: { mode: "origin", domain: "" },
  selected: new Set(STORAGE_TYPES),
  cookies: [],           // metadata list for current scope
  cookieSelection: new Set(), // cookieKeys checked in the cookie manager
  cookiesError: null,
  permissionNeeded: false,
  page: null,            // inspectPageStorage result or null
  pageError: null,
  localEntries: null,
  busy: false,
};

const ROW_DEFS = [
  { type: "cookies", label: "Cookies", detail: "cookies" },
  { type: "localStorage", label: "Local Storage", detail: "local" },
  { type: "sessionStorage", label: "Session Storage" },
  { type: "indexedDB", label: "IndexedDB" },
  { type: "cacheStorage", label: "Cache Storage" },
  { type: "serviceWorkers", label: "Service Workers" },
];

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

/** Storage types selected by a preset name (also used for the saved default). */
function typesForPreset(preset) {
  if (preset === "none") return [];
  if (preset === "cookies") return ["cookies"];
  if (preset === "quick") return ["cookies", "localStorage"];
  return [...STORAGE_TYPES];
}

/** Turn raw browser error text into a short, understandable message. */
function friendlyMessage(msg) {
  const m = String(msg || "");
  if (/cannot access|cannot script|manifest must request|no tab with id|discarded/i.test(m)) {
    return "This page does not allow CrumbOff to access it. Open a normal website tab and try again.";
  }
  if (/timed out/i.test(m)) return "The page took too long to respond. Reload the page and try again.";
  if (m.length > 140) return m.slice(0, 137).trimEnd() + "...";
  return m;
}

function toast(message, kind = "ok") {
  const box = $("#toasts");
  while (box.children.length >= 3) box.firstElementChild?.remove();
  const t = el("div", `toast ${kind === "ok" ? "" : kind}`.trim(), message);
  box.appendChild(t);
  setTimeout(() => { t.style.opacity = "0"; setTimeout(() => t.remove(), 250); }, 4200);
}

async function copyToClipboard(text) {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* fall back to execCommand below */ }
  try {
    const ta = document.createElement("textarea");
    ta.className = "clipboard-helper";
    ta.value = text;
    ta.setAttribute("readonly", "");
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch { return false; }
}

function downloadBytes(filename, bytes, mime = "application/octet-stream") {
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => { try { URL.revokeObjectURL(url); } catch { /* already gone */ } }, 60000);
}

function setBusy(on, text = "Working…") {
  state.busy = on;
  $("#busyBar").hidden = !on;
  if (on) $("#busyText").textContent = text;
  $("#cleanBtn").disabled = on;
  // Controls that must not start overlapping work while busy get the
  // disabled treatment too (handlers also guard, this is the visual
  // half): scope switch, domain field, presets, auto-clean toggle,
  // and any rendered entity buttons.
  $("#scopeOrigin").disabled = on;
  $("#scopeDomain").disabled = on;
  $("#domainInput").disabled = on;
  $$(".preset-btn").forEach((b) => { b.disabled = on; });
  const ac = $("#autoCleanToggle");
  if (ac) ac.disabled = on;
  const clearAllLocal = $("#clearAllLocalBtn");
  if (clearAllLocal) clearAllLocal.disabled = on || !!state.pageError;
  const exportBtn = $("#exportBtn");
  if (exportBtn) exportBtn.disabled = on || !state.site;
  $$(".entity-clear,.entity-keep,.entity-copy").forEach((b) => { b.disabled = on; });
  // Cookie/list checkboxes rendered during a busy phase stay disabled until
  // the next full re-render; sync them here so deletion never leaves the
  // remaining rows impossible to select.
  $$("#cookieList input[type=checkbox]").forEach((cb) => { cb.disabled = on; });
  syncCookieButtons();
  // Rows render with disabled Clear buttons while busy; re-render on
  // completion so controls become enabled again (previously they stayed
  // disabled after the initial load render).
  if (!on && state.site) renderRows();
}

/* ---------- permission ---------- */

function neededOriginPattern() {
  if (!state.site) return null;
  return buildScopePattern(state.site, state.scope);
}

function updatePermissionBanner() {
  const banner = $("#permBanner");
  if (!state.site || !B.hasPermissions()) { banner.hidden = true; return; }
  const needed = !!state.permissionNeeded;
  banner.hidden = !needed;
  if (needed) {
    const target = state.scope.mode === "domain"
      ? (state.scope.domain || suggestRegistrableDomain(state.site.hostname))
      : state.site.hostname;
    banner.querySelector("p").textContent =
      `CrumbOff needs permission to read cookies for ${target}. Access stays on this device.`;
  }
}

async function ensurePermission() {
  if (!state.site || !B.hasPermissions()) return true;
  try { return await requestSitePermission(state.site, state.scope); }
  catch { return false; }
}

/* ---------- loading data ---------- */

async function refreshCookies() {
  if (!state.site) return;
  // listCookies performs the single permission check for this refresh and
  // returns permissionNeeded instead of a silent empty list.
  const { cookies, error, permissionNeeded } = await listCookies(state.site, state.scope, {
    includeValues: !!state.settings?.showCookieValues,
    storeId: state.tab?.cookieStoreId ?? null,
  });
  state.cookies = cookies;
  state.cookiesError = error;
  state.permissionNeeded = !!permissionNeeded;
  // Precompute identity/search strings once per load: search typing
  // and selection syncs otherwise rebuild them for every cookie on
  // every keystroke (visible lag on sites with thousands of cookies).
  for (const c of cookies) {
    c._key = cookieKey(c);
    c._search = `${c.name || ""} ${c.domain || ""}`.toLowerCase();
  }
  // Drop checked keys that no longer exist (deleted or out of scope).
  const alive = new Set(cookies.map(cookieKey));
  state.cookieSelection = new Set([...state.cookieSelection].filter((k) => alive.has(k)));
}

/**
 * Stable identity for a cookie row. Name/domain/path alone collide for
 * CHIPS partitioned cookies and multi-store cookies, so store and
 * partition are part of the key (keeps selections exact).
 */
function cookieKey(c) {
  if (c._key) return c._key;
  const pk = c.partitionKey && typeof c.partitionKey === "object"
    ? `${c.partitionKey.topLevelSite ?? ""}|${c.partitionKey.hasCrossSiteAncestor ? 1 : 0}`
    : "";
  return `${c.domain || ""}|${c.path || "/"}|${c.name || ""}|${c.storeId || ""}|${pk}`;
}

async function refreshPage(includeKeys = false) {
  state.page = null; state.pageError = null;
  if (!state.site || !state.tab || typeof state.tab.id !== "number") return;
  if (state.tab.discarded) { state.pageError = "This tab is discarded (unloaded). Reload the page to inspect its storage."; return; }
  const r = await inspectPageStorage(state.tab.id, { includeKeys });
  if (r.ok) {
    state.page = r;
    if (includeKeys) state.localEntries = r.localEntries;
  } else {
    state.pageError = r.message;
  }
}

async function refreshLastCleanup() {
  const last = await loadLastCleanup();
  const node = $("#lastCleanup");
  const footer = $("#mainFooter");
  if (!last) {
    node.textContent = "";
    if (footer) footer.hidden = true;
    return;
  }
  const when = new Date(last.at);
  const time = Number.isNaN(when.getTime()) ? "" : when.toLocaleString();
  const shortScope = last.host || last.scopeLabel || "";
  node.textContent = `Last cleaned ${time} · ${shortScope}`;
  node.title = `Last cleaned ${time}: ${last.scopeLabel || last.host || ""}`;
  if (footer) footer.hidden = false;
}

/* ---------- rendering: main ---------- */

function cookieSubText() {
  if (state.cookiesError) return "Unavailable: see permission notice";
  if (state.permissionNeeded) return "Permission needed";
  const n = state.cookies.length;
  return n === 0 ? "None in scope" : `${formatCount(n)} cookie${n === 1 ? "" : "s"}`;
}

function pageSubText(type) {
  if (state.pageError) return "Unavailable on this page";
  if (!state.page) return "…";
  if (!state.page.supported[type]) return "Not supported here";
  const c = state.page.counts[type];
  if (c === null || c === undefined) return "-";
  switch (type) {
    case "localStorage": {
      const bytes = state.page.localBytesApprox || 0;
      // Counts-only inspections skip value reads (perf), so bytes are
      // only shown when a keys inspection actually measured them.
      return `${formatCount(c)} key${c === 1 ? "" : "s"}${bytes > 0 ? ` · ~${formatBytes(bytes)}` : ""}`;
    }
    case "sessionStorage": return `${formatCount(c)} key${c === 1 ? "" : "s"}`;
    case "indexedDB": return `${formatCount(c)} database${c === 1 ? "" : "s"}`;
    case "cacheStorage": return `${formatCount(c)} cache${c === 1 ? "" : "s"}`;
    case "serviceWorkers": return c === 0 ? "None registered" : `${formatCount(c)} registered`;
    default: return formatCount(c);
  }
}

function isRowUnavailable(type) {
  if (type === "cookies") return !!state.cookiesError || !!state.permissionNeeded;
  if (state.pageError) return true;
  if (!state.page) return true;
  return !state.page.supported[type];
}

function totalSummary() {
  const parts = [];
  if (!state.cookiesError && !state.permissionNeeded && state.cookies.length) parts.push(`${state.cookies.length} cookies`);
  if (state.page && !state.pageError) {
    const c = state.page.counts;
    if (typeof c.localStorage === "number" && c.localStorage) parts.push(`${formatCount(c.localStorage)} LS keys`);
    if (typeof c.indexedDB === "number" && c.indexedDB) parts.push(`${formatCount(c.indexedDB)} IDB`);
    if (typeof c.cacheStorage === "number" && c.cacheStorage) parts.push(`${formatCount(c.cacheStorage)} caches`);
  }
  return parts.join(" · ");
}

let lastRowsSignature = null;

function renderRows() {
  // Skip redundant rebuilds (setBusy(false) re-renders often; DOM churn
  // for six rows is cheap but pointless when nothing visible changed).
  const counts = state.page ? state.page.counts : null;
  const sup = state.page?.supported;
  const signature = [...state.selected].sort().join(",")
    + "|" + state.scope.mode + "|" + (state.scope.domain || "")
    + "|" + state.cookies.length + "|" + (state.cookiesError || "")
    + "|" + (state.permissionNeeded ? "perm-needed" : "")
    + "|" + (counts ? [counts.localStorage, counts.sessionStorage, counts.indexedDB, counts.cacheStorage, counts.serviceWorkers].join("/") : "-")
    + "|" + (sup ? [sup.localStorage, sup.sessionStorage, sup.indexedDB, sup.cacheStorage, sup.serviceWorkers].map(Boolean).join("/") : "-")
    + "|" + (state.page?.localBytesApprox || 0)
    + "|" + (state.pageError || "") + "|" + state.busy;
  if (signature === lastRowsSignature && $("#storageRows").children.length > 0) return;
  lastRowsSignature = signature;
  const ul = $("#storageRows");
  ul.replaceChildren();
  for (const def of ROW_DEFS) {
    const li = el("li", `row${state.selected.has(def.type) ? " selected" : ""}`);

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = state.selected.has(def.type);
    cb.disabled = state.busy;
    cb.setAttribute("aria-label", `Include ${def.label} in “Clean this site”`);
    cb.addEventListener("change", () => {
      if (cb.checked) state.selected.add(def.type); else state.selected.delete(def.type);
      li.classList.toggle("selected", cb.checked);
      syncCleanButton();
    });

    const main = el("div", "row-main");
    // Clicking the row body toggles selection (the checkbox is the
    // keyboard/touch control; buttons stay separate targets).
    main.addEventListener("click", () => {
      if (state.busy) return;
      cb.checked = !cb.checked;
      cb.dispatchEvent(new Event("change"));
    });
    const label = el("div", "row-label", def.label);
    if (state.scope.mode === "domain" && def.type !== "cookies") {
      const badge = el("span", "badge", "this origin");
      badge.title = "Page storage is isolated per origin by the browser; only cookies can be cleaned domain-wide.";
      label.append(badge);
    }
    if (isRowUnavailable(def.type)) {
      const badge = el("span", "badge na", "n/a");
      label.append(badge);
    }
    const sub = el("div", "row-sub", def.type === "cookies" ? cookieSubText() : pageSubText(def.type));
    main.append(label, sub);

    const clearBtn = el("button", "row-clear", "Clear");
    clearBtn.disabled = isRowUnavailable(def.type) || state.busy;
    clearBtn.addEventListener("click", () => clearOneType(def.type, li));

    li.append(cb, main, clearBtn);

    if (def.detail) {
      const detail = el("button", "row-detail", "›");
      detail.setAttribute("aria-label", `Manage ${def.label}`);
      detail.disabled = isRowUnavailable(def.type) || state.busy;
      detail.addEventListener("click", () => showView(def.detail));
      li.appendChild(detail);
    }
    ul.appendChild(li);
  }
  $("#siteTotal").textContent = totalSummary();
  $("#siteTotal").title = $("#siteTotal").textContent;
  const note = $("#rowsNote");
  note.textContent = state.pageError ? `Page storage: ${friendlyMessage(state.pageError)}` :
    (state.scope.mode === "domain" ? "Cookies: entire domain. Other storage: this origin only." : "");
  syncCleanButton();
}

function syncCleanButton() {
  const btn = $("#cleanBtn");
  btn.disabled = state.busy || !state.site || state.selected.size === 0;
  const n = state.selected.size;
  const labels = STORAGE_TYPES.filter((t) => state.selected.has(t)).map((t) => TYPE_LABELS[t]);
  // Compact label (the full list lives in the tooltip and the
  // confirmation dialog): listing every type made the button wrap
  // to two tall lines for partial selections.
  btn.textContent = n === STORAGE_TYPES.length ? "Clean everything on this site" :
    n === 0 ? "Select at least one type" : `Clean selected (${n})`;
  btn.title = labels.length ? `Includes: ${labels.join(", ")}` : "";
}

/* ---------- confirmation ---------- */

function confirmAction(title, body, confirmLabel = "Clean") {
  return new Promise((resolve) => {
    const backdrop = $("#modalBackdrop");
    const prevFocus = document.activeElement;
    $("#modalTitle").textContent = title;
    $("#modalBody").textContent = body;
    const confirmBtn = $("#modalConfirm");
    confirmBtn.textContent = confirmLabel;
    backdrop.hidden = false;
    const finish = (v) => {
      backdrop.hidden = true;
      confirmBtn.onclick = null; $("#modalCancel").onclick = null; backdrop.onclick = null;
      resolve(v);
      try { prevFocus?.focus?.(); } catch { /* element may be detached after re-render */ }
    };
    confirmBtn.onclick = () => finish(true);
    $("#modalCancel").onclick = () => finish(false);
    // Clicking outside the dialog is a cancel, same as the Cancel button.
    backdrop.onclick = (ev) => { if (ev.target === backdrop) finish(false); };
    // Focus the safe action: a stray Enter/Space must not confirm a
    // destructive clean. Tab reaches Confirm for keyboard users.
    $("#modalCancel").focus();
  });
}

async function maybeConfirm(title, body, label) {
  if (state.settings && state.settings.confirmBeforeClean === false) return true;
  return confirmAction(title, body, label);
}

/* ---------- export ---------- */

function exportTypeInfo(type) {
  if (type === "cookies") {
    if (state.cookiesError) return { available: false, note: "Unavailable" };
    if (state.permissionNeeded) return { available: true, note: "Needs access" };
    const n = state.cookies.length;
    return { available: true, note: `${formatCount(n)} cookie${n === 1 ? "" : "s"}` };
  }
  if (state.pageError) return { available: false, note: "Unavailable" };
  if (!state.page) return { available: false, note: "Checking" };
  if (!state.page.supported || !state.page.supported[type]) return { available: false, note: "Not available" };
  const c = state.page.counts?.[type];
  const n = c === null || c === undefined ? "-" : formatCount(c);
  if (type === "localStorage" || type === "sessionStorage") return { available: true, note: `${n} key${c === 1 ? "" : "s"}` };
  if (type === "indexedDB") return { available: true, note: `${n} database${c === 1 ? "" : "s"}` };
  if (type === "cacheStorage") return { available: true, note: `${n} cache${c === 1 ? "" : "s"}` };
  if (type === "serviceWorkers") return { available: true, note: c === 0 ? "None registered" : `${n} registered` };
  return { available: true, note: n };
}

function syncExportValuesRow() {
  const cookiesBox = $('#exportBackdrop input[data-export-type="cookies"]');
  const row = $("#exportValuesRow");
  const valuesBox = $("#exportCookieValues");
  const on = !!cookiesBox && cookiesBox.checked && !cookiesBox.disabled;
  if (row) {
    row.hidden = !on;
    row.classList.toggle("disabled", !on);
  }
  if (valuesBox) valuesBox.disabled = !on;
}

function openExportModal() {
  if (!state.site || state.busy) return;
  const exportDomain = state.scope.domain || suggestRegistrableDomain(state.site.hostname);
  $("#exportSubtitle").textContent = state.scope.mode === "domain"
    ? `${state.site.host} · cookies for ${exportDomain} and subdomains`
    : `${state.site.host} · this site only`;
  let anyAvailable = false;
  for (const cb of $$('#exportBackdrop input[data-export-type]')) {
    const type = cb.dataset.exportType;
    const info = exportTypeInfo(type);
    cb.disabled = !info.available || state.busy;
    cb.checked = info.available;
    if (info.available) anyAvailable = true;
    cb.closest(".export-opt")?.classList.toggle("disabled", !info.available);
    const note = $(`[data-export-note="${type}"]`);
    if (note) note.textContent = info.note;
  }
  const valuesBox = $("#exportCookieValues");
  if (valuesBox) valuesBox.checked = !!state.settings?.exportIncludeCookieValues;
  syncExportValuesRow();
  $("#exportConfirm").disabled = !anyAvailable;
  $("#exportBackdrop").hidden = false;
  const first = $$('#exportBackdrop input[data-export-type]').find((cb) => !cb.disabled);
  try { (first || $("#exportCancel"))?.focus(); } catch { /* focus is optional */ }
}

function closeExportModal() {
  $("#exportBackdrop").hidden = true;
}

async function exportSelected() {
  if (!state.site || state.busy) return;
  const boxes = $$('#exportBackdrop input[data-export-type]');
  const types = boxes.filter((cb) => cb.checked && !cb.disabled).map((cb) => cb.dataset.exportType);
  const includeValues = !!($("#exportCookieValues").checked && types.includes("cookies"));
  if (!types.length) { toast("Choose at least one item to export.", "warn"); return; }
  closeExportModal();
  setBusy(true, "Preparing ZIP…");
  const notes = [];
  try {
    const runTypes = new Set(types);
    if (runTypes.has("cookies") && B.hasPermissions()) {
      // Gesture-safe: permission request is the first async browser call here.
      let granted = false;
      try { granted = await requestSitePermission(state.site, state.scope); } catch { granted = false; }
      if (!granted) {
        runTypes.delete("cookies");
        notes.push("Cookie access was not granted, so cookies were skipped.");
      } else if (state.permissionNeeded) {
        try { await refreshCookies(); } catch { /* export reads cookies directly */ }
      }
    }
    if (!runTypes.size) { toast(notes[0] || "Nothing was exported.", "warn"); return; }
    const result = await collectSiteExport({
      tab: state.tab, site: state.site, scope: state.scope, types: [...runTypes],
      includeCookieValues: includeValues,
      protectedCookies: state.settings?.protectedCookies || [],
      appVersion: B.manifestVersion(),
    });
    const allNotes = [...notes, ...(result.warnings || [])];
    if (!result.ok) {
      toast(`Nothing was exported. ${allNotes.join(" ")}`.trim(), "error");
      return;
    }
    downloadBytes(result.filename, result.bytes, "application/zip");
    toast(allNotes.length ? `Exported ${result.filename}. Notes: ${allNotes.join(" ")}` : `Exported ${result.filename}.`, allNotes.length ? "warn" : "ok");
    try { await refreshAll(); } catch { /* export already succeeded */ }
  } catch {
    toast("Export could not finish.", "error");
  } finally {
    setBusy(false);
  }
}

function scopeWarningText(extraTypes) {
  const scopeDesc = describeScope(state.site, state.scope);
  let text = `This will delete the selected data for ${scopeDesc}.\n\nSelected: ${extraTypes.join(", ")}.`;
  if (state.scope.mode === "domain") {
    text += `\n\nDomain-wide cookie cleanup matches ${state.scope.domain || suggestRegistrableDomain(state.site.hostname)} and all subdomains. Other websites outside this domain are never touched.`;
    text += `\n\nPage storage (Local Storage, IndexedDB, caches, service workers) can only be cleared for this exact origin (${state.site.origin}), because browsers isolate it per origin.`;
  }
  text += "\n\nThis cannot be undone.";
  return text;
}

/* ---------- cleaning actions ---------- */

function reportResults(results) {
  const failures = [];
  const successes = [];
  for (const [type, r] of Object.entries(results)) {
    const label = TYPE_LABELS[type] || type;
    if (r.status === "ok") successes.push(r.deleted !== undefined && type === "cookies"
      ? `${label} (${r.deleted} cookies${r.skippedProtected ? `, kept ${r.skippedProtected} protected` : ""})` : label);
    else if (r.status === "partial") { successes.push(`${label} (partial)`); failures.push(`${label}: ${(r.failed || []).map(friendlyMessage).join("; ")}`); }
    else if (r.status === "unsupported") failures.push(`${label} not available${r.message ? ": " + friendlyMessage(r.message) : ""}`);
    else failures.push(`${label}: ${friendlyMessage(r.message || "failed")}`);
  }
  if (successes.length && !failures.length) toast(`Cleaned: ${successes.join(", ")}.`);
  else if (successes.length) toast(`Partially cleaned (${successes.join(", ")}). Problems: ${failures.join(" ")}`, "warn");
  else toast(`Nothing was cleaned. ${failures.join(" ")}`, "error");
}

async function doClean(types, { cookieAccessGranted = null } = {}) {
  if (state.busy) return;
  setBusy(true, "Cleaning…");
  try {
    const runTypes = new Set(types);
    if (runTypes.has("cookies")) {
      const granted = cookieAccessGranted === null ? await ensurePermission() : cookieAccessGranted;
      if (!granted) {
        runTypes.delete("cookies");
        toast("Cookie access was not granted: cookies were skipped. Page storage cleanup continues where possible.", "warn");
        if (runTypes.size === 0) return;
      }
    }
    const { results } = await cleanSite({
      tab: state.tab, site: state.site, scope: state.scope, types: runTypes,
      protectedCookies: state.settings?.protectedCookies || [],
    });
    reportResults(results);
  } finally {
    // Stay busy until the re-inspection finishes, so controls cannot
    // start a second overlapping cleanup mid-refresh. The footer read is
    // independent of the site refresh, so overlap them.
    try { await Promise.all([refreshAll(), refreshLastCleanup().catch(() => {})]); } catch { /* keep the UI responsive */ }
    setBusy(false);
  }
}

async function clearOneType(type, rowEl) {
  if (!state.site || state.busy) return;
  if (type !== "cookies" && (!state.tab || typeof state.tab.id !== "number")) {
    toast("No active tab to run page cleanup in.", "error");
    return;
  }
  if (type === "cookies" && B.hasPermissions()) {
    // Gesture-safe: permissions.request() is the FIRST async call in this
    // click handler (no awaited contains() before it).
    let granted = false;
    try { granted = await requestSitePermission(state.site, state.scope); } catch { granted = false; }
    if (!granted) { toast("Cookie access was not granted.", "error"); return; }
    if (state.permissionNeeded) {
      try { await refreshCookies(); renderRows(); updatePermissionBanner(); } catch { /* keep UI responsive */ }
    }
  }
  const label = TYPE_LABELS[type];
  const body = type === "cookies"
    ? `Delete cookies for ${describeScope(state.site, state.scope)}?\n\nCurrently detected: ${state.cookies.length}. This cannot be undone.`
    : `Clear ${label} for this exact origin (${state.site.origin})?\n\nThis cannot be undone.`;
  if (!(await maybeConfirm(`Clear ${label}?`, body, "Clear"))) return;
  rowEl?.classList.add("busy");
  setBusy(true, `Clearing ${label}…`);
  try {
    if (type === "cookies") {
      // Permission was requested/verified as the first async call above.
      const r = await cleanSite({ tab: state.tab, site: state.site, scope: state.scope, types: ["cookies"], protectedCookies: state.settings?.protectedCookies || [] });
      reportResults(r.results);
    } else {
      const r = await clearPageStorageType(state.tab.id, type);
      reportResults({ [type]: r });
    }
  } finally {
    rowEl?.classList.remove("busy");
    try {
      // One page inspection handles both counts and Local Storage keys.
      await Promise.all([
        refreshAll({ includeLocalKeys: type === "localStorage" }),
        refreshLastCleanup().catch(() => {}),
      ]);
    } catch { /* keep the UI responsive */ }
    setBusy(false);
  }
}

async function cleanSelected() {
  if (!state.site || state.busy || state.selected.size === 0) return;
  const types = new Set(state.selected);
  let cookieAccessGranted = null;
  if (types.has("cookies") && B.hasPermissions()) {
    // Gesture-safe: permissions.request() is the FIRST async browser call
    // in this click handler, before the confirmation modal awaits.
    try { cookieAccessGranted = await requestSitePermission(state.site, state.scope); }
    catch { cookieAccessGranted = false; }
    if (cookieAccessGranted) {
      try { await refreshCookies(); renderRows(); updatePermissionBanner(); } catch { /* keep UI responsive */ }
    } else {
      types.delete("cookies");
      toast("Cookie access was not granted: cookies will be skipped.", "warn");
      if (types.size === 0) { renderRows(); return; }
    }
  }
  const labels = [...types].map((t) => TYPE_LABELS[t]);
  if (!(await maybeConfirm("Clean this site?", scopeWarningText(labels), "Clean"))) return;
  await doClean(types, { cookieAccessGranted });
}

/* ---------- cookies view ---------- */

const COOKIE_RENDER_LIMIT = 150;

function scopeShortText() {
  if (!state.site) return "";
  if (state.scope.mode === "domain") {
    const d = state.scope.domain || suggestRegistrableDomain(state.site.hostname);
    return `${d} and all subdomains (cookies only)`;
  }
  return `${state.site.hostname} + parent-domain cookies`;
}

function formatCookieExpiry(c) {
  if (!c.expirationDate) return { text: "Session", title: "Session cookie" };
  const d = new Date(c.expirationDate * 1000);
  if (Number.isNaN(d.getTime())) return { text: "Expiry unknown", title: "Expiry unknown" };
  const diff = d.getTime() - Date.now();
  const text = diff > 0 && diff < 86400000
    ? `Expires ${d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
    : `Expires ${d.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })}`;
  return { text, title: `Expires ${d.toLocaleString()}` };
}

function sameSiteLabel(value) {
  const map = { no_restriction: "SameSite=None", none: "SameSite=None", lax: "SameSite=Lax", strict: "SameSite=Strict", unspecified: "SameSite=Unspecified" };
  const key = String(value || "unspecified").toLowerCase();
  return map[key] || `SameSite=${value || "Unspecified"}`;
}

function renderCookiesView() {
  const scopeText = scopeShortText();
  const scopeEl = $("#cookiesScopeLabel");
  scopeEl.textContent = `Scope: ${scopeText}`;
  scopeEl.title = `In scope: ${describeScope(state.site, state.scope)}`;
  const ul = $("#cookieList");
  const empty = $("#cookiesEmpty");
  const count = $("#cookieCountLabel");
  const searchValue = $("#cookieSearch")?.value || "";
  const query = searchValue.trim().toLowerCase();

  // Missing access or a read error must never look like an empty cookie jar.
  if (state.cookiesError || state.permissionNeeded) {
    count.textContent = state.cookiesError ? "Unavailable" : "Permission needed";
    empty.hidden = false;
    empty.textContent = state.cookiesError
      ? `Could not read cookies: ${friendlyMessage(state.cookiesError)}`
      : "Cookie access is needed for this scope. Go back, grant access, then open Cookies again.";
    ul.replaceChildren();
    syncCookieButtons();
    return;
  }

  const filtered = query
    ? state.cookies.filter((c) => (c._search || `${c.name || ""} ${(c.domain || "")}`).toLowerCase().includes(query))
    : state.cookies;
  const shown = filtered.slice(0, COOKIE_RENDER_LIMIT);
  count.textContent = query
    ? `${filtered.length} of ${state.cookies.length} cookies`
    : (filtered.length > COOKIE_RENDER_LIMIT
      ? `showing ${COOKIE_RENDER_LIMIT} of ${filtered.length} (search to narrow)`
      : `${state.cookies.length} cookie${state.cookies.length === 1 ? "" : "s"}`);
  empty.hidden = filtered.length !== 0;
  empty.textContent = query && filtered.length === 0
    ? `No cookies match “${searchValue.trim()}”.`
    : "No cookies in this scope.";
  const frag = document.createDocumentFragment();
  for (const c of shown) {
    const key = cookieKey(c);
    const li = el("li", "entity");
    const cb = document.createElement("input");
    cb.type = "checkbox"; cb.dataset.cookieKey = key;
    cb.disabled = state.busy;
    cb.checked = state.cookieSelection.has(key);
    cb.setAttribute("aria-label", `Select cookie ${c.name}`);
    cb.addEventListener("change", () => {
      if (cb.checked) state.cookieSelection.add(key);
      else state.cookieSelection.delete(key);
      syncCookieButtons();
    });
    const main = el("div", "entity-main");
    main.append(el("div", "entity-name", c.name));

    const meta = el("div", "entity-meta");
    const expiry = formatCookieExpiry(c);
    const expiryEl = el("span", "entity-expiry", expiry.text);
    expiryEl.title = expiry.title;
    meta.append(
      el("span", "entity-domain", c.domain || ""),
      el("span", "sep", "·"),
      el("span", "entity-path", c.path || "/"),
      el("span", "sep", "·"),
      expiryEl,
    );
    main.append(meta);

    if (state.settings?.showCookieValues) {
      const raw = c.value == null ? "" : String(c.value);
      const valueEl = el("div", "entity-value", raw ? `${raw.slice(0, 80)}${raw.length > 80 ? "…" : ""}` : "(empty)");
      valueEl.title = raw.length > 80 ? `${raw.slice(0, 400)}${raw.length > 400 ? "…" : ""}` : raw;
      if (!raw) valueEl.classList.add("is-empty");
      main.append(valueEl);
    }

    const protectedNow = isProtectedCookie(c, state.settings?.protectedCookies || []);
    const footer = el("div", "entity-footer");
    const flags = el("div", "flags");
    if (protectedNow) flags.append(el("span", "badge keep", "Kept"));
    if (c.secure) flags.append(el("span", "badge", "Secure"));
    if (c.httpOnly) flags.append(el("span", "badge", "HttpOnly"));
    flags.append(el("span", "badge", sameSiteLabel(c.sameSite)));
    if (c.partitionKey) flags.append(el("span", "badge", "Partitioned"));

    const actions = el("div", "entity-actions");
    const copyBtn = el("button", "entity-copy", "Copy");
    copyBtn.title = "Copy name and value";
    copyBtn.setAttribute("aria-label", `Copy ${c.name} value`);
    copyBtn.addEventListener("click", async () => {
      if (state.busy) return;
      let value = c.value;
      if (value == null) {
        copyBtn.disabled = true;
        copyBtn.textContent = "Copying…";
        try {
          const r = await listCookies(state.site, state.scope, {
            includeValues: true,
            storeId: state.tab?.cookieStoreId ?? null,
            name: c.name,
          });
          if (r.error || r.permissionNeeded) {
            toast(`Could not read ${c.name}: ${friendlyMessage(r.error || "Permission needed")}`, "error");
            return;
          }
          const match = r.cookies.find((x) => cookieKey(x) === key);
          if (!match) { toast(`Cookie ${c.name} is no longer there.`, "warn"); return; }
          value = match.value ?? "";
        } catch {
          toast(`Could not read ${c.name}.`, "error");
          return;
        } finally {
          copyBtn.disabled = state.busy;
          copyBtn.textContent = "Copy";
        }
      }
      const ok = await copyToClipboard(`${c.name}=${value ?? ""}`);
      toast(ok ? `Copied ${c.name}=value.` : `Could not copy ${c.name}.`, ok ? "ok" : "error");
    });
    const keepBtn = el("button", "entity-keep", protectedNow ? "Unkeep" : "Keep");
    keepBtn.setAttribute("aria-pressed", String(protectedNow));
    keepBtn.title = protectedNow
      ? "Remove protection: bulk cleanup may delete this cookie again"
      : "Protect this cookie from bulk cleanup (individual Delete still works)";
    keepBtn.addEventListener("click", async () => {
      if (state.busy) return;
      const list = state.settings.protectedCookies || [];
      const entry = { name: c.name, domain: c.hostOnlyDomain || c.domain };
      const norm = (d) => (d || "").replace(/^\./, "").toLowerCase();
      const next = protectedNow
        ? list.filter((p) => !(p.name === entry.name && norm(p.domain) === norm(entry.domain)))
        : [...list, entry];
      try {
        state.settings = await saveSettings({ protectedCookies: next });
      } catch {
        toast(`Could not save protection for ${c.name}.`, "error");
        return;
      }
      toast(protectedNow ? `Protection removed for ${c.name}.` : `Keeping ${c.name} from bulk cleanup.`);
      renderCookiesView();
    });
    const del = el("button", "entity-clear", "Delete");
    del.addEventListener("click", async () => {
      if (state.busy) return;
      if (!(await maybeConfirm("Delete this cookie?", `Delete cookie “${c.name}” (${c.domain}${c.path})?`, "Delete"))) return;
      setBusy(true, "Deleting cookie…");
      try {
        const r = await deleteCookie(c);
        toast(r.ok ? `Deleted ${r.name}.` : `Could not delete ${r.name}: ${friendlyMessage(r.message)}`, r.ok ? "ok" : "error");
      } catch {
        toast(`Could not delete ${c.name}.`, "error");
      } finally {
        try { await refreshAll(); } catch { /* keep the UI responsive */ }
        setBusy(false);
        renderCookiesView();
      }
    });
    actions.append(copyBtn, keepBtn, del);
    footer.append(flags, actions);
    main.append(footer);
    li.append(cb, main);
    frag.appendChild(li);
  }
  ul.replaceChildren(frag);
  syncCookieButtons();
}

function selectedCookies() {
  return state.cookies.filter((c) => state.cookieSelection.has(cookieKey(c)));
}

function syncCookieButtons() {
  // state.cookieSelection is pruned to live cookie keys on every refresh,
  // so its size is the selected count without filtering the full jar.
  const selected = state.cookieSelection.size;
  const selectedBtn = $("#deleteSelectedCookies");
  selectedBtn.disabled = selected === 0 || state.busy;
  selectedBtn.textContent = selected > 0 ? `Delete selected (${selected})` : "Delete selected";
  $("#deleteAllCookies").disabled = state.busy || state.cookies.length === 0;
}

async function deleteCookiesAction(list) {
  if (state.busy) return;
  const protectedList = state.settings?.protectedCookies || [];
  const deletable = list.filter((c) => !isProtectedCookie(c, protectedList));
  const skipped = list.length - deletable.length;
  if (!deletable.length) {
    toast(skipped ? `All selected cookies are protected, so nothing was deleted. Use a cookie's Delete button to remove one explicitly.` : "Nothing to delete.", "warn");
    return;
  }
  list = deletable;
  const names = list.slice(0, 6).map((c) => c.name).join(", ") + (list.length > 6 ? `… (+${list.length - 6} more)` : "");
  const keptNote = skipped ? `\n\n${skipped} protected cookie${skipped === 1 ? "" : "s"} will be kept.` : "";
  if (!(await maybeConfirm("Delete cookies?", `Delete ${list.length} cookie${list.length === 1 ? "" : "s"}: ${names}\n\nScope: ${describeScope(state.site, state.scope)}.${keptNote}`, "Delete"))) return;
  // Delete exactly the given list: never more. ("Delete all in scope"
  // passes the full in-scope list.)
  setBusy(true, "Deleting cookies…");
  try {
    // Batch path: per-cookie verification for small lists, one shared
    // verification pass for large ones (same honesty, far fewer calls).
    const r = await deleteCookies(list);
    const failures = r.failed.map((f) => `${f.name}: ${friendlyMessage(f.message)}`);
    const keptSuffix = skipped ? ` Kept ${skipped} protected.` : "";
    toast(failures.length ? `Deleted ${r.deleted}. Failed: ${failures.join(" ")}${keptSuffix}` : `Deleted ${r.deleted} cookie${r.deleted === 1 ? "" : "s"}.${keptSuffix}`, failures.length ? "warn" : "ok");
  } catch {
    toast("Cookie deletion could not finish.", "error");
  } finally {
    try { await refreshAll(); } catch { /* keep the UI responsive */ }
    setBusy(false);
    renderCookiesView();
  }
}

/* ---------- local storage view ---------- */

async function renderLocalView() {
  setBusy(true, "Inspecting Local Storage…");
  try {
    await refreshPage(true);
  } catch { state.pageError = "Could not inspect this page."; }
  renderLocalEntries();
  setBusy(false);
}

function renderLocalEntries() {
  const clearAll = $("#clearAllLocalBtn");
  if (state.pageError) {
    $("#localCountLabel").textContent = "";
    if (clearAll) clearAll.disabled = true;
    $("#localEmpty").hidden = false;
    $("#localEmpty").textContent = `Unavailable: ${friendlyMessage(state.pageError)}`;
    $("#localList").replaceChildren();
    return;
  }
  if (clearAll) clearAll.disabled = state.busy;
  const entries = [...(state.localEntries ?? [])].sort((a, b) => (b.bytes || 0) - (a.bytes || 0));
  $("#localCountLabel").textContent = `${entries.length} key${entries.length === 1 ? "" : "s"} · ~${formatBytes(state.page?.localBytesApprox || 0)}`;
  $("#localEmpty").textContent = "This origin has no Local Storage entries.";
  $("#localEmpty").hidden = entries.length !== 0;
  const ul = $("#localList");
  const frag = document.createDocumentFragment();
  for (const e of entries) {
    const li = el("li", "entity entity-local");
    const main = el("div", "entity-main");
    main.append(el("div", "entity-name", e.key));
    const valueEl = el("div", "entity-value", e.value ? e.value : "(empty)");
    if (!e.value) valueEl.classList.add("is-empty");
    main.append(valueEl);
    const footer = el("div", "entity-footer");
    footer.append(el("span", "entity-size", `~${formatBytes(e.bytes)}${e.truncated ? " · value truncated" : ""}`));
    const actions = el("div", "entity-actions");
    const copyBtn = el("button", "entity-copy", "Copy");
    copyBtn.title = "Copy key and value";
    copyBtn.setAttribute("aria-label", `Copy ${e.key} value`);
    copyBtn.addEventListener("click", async () => {
      if (state.busy) return;
      let value = e.value;
      if (e.truncated) {
        copyBtn.disabled = true;
        copyBtn.textContent = "Copying…";
        try {
          const r = await readLocalStorageValue(state.tab.id, e.key);
          if (!r.ok) { toast(`Could not read ${e.key}${r.message ? `: ${r.message}` : ""}`, "error"); return; }
          if (!r.existed) { toast(`Key ${e.key} is no longer there.`, "warn"); return; }
          value = r.value;
        } catch {
          toast(`Could not read ${e.key}.`, "error");
          return;
        } finally {
          copyBtn.disabled = state.busy;
          copyBtn.textContent = "Copy";
        }
      }
      const ok = await copyToClipboard(`${e.key}=${value ?? ""}`);
      toast(ok ? `Copied ${e.key}=value.` : `Could not copy ${e.key}.`, ok ? "ok" : "error");
    });
    const del = el("button", "entity-clear", "Delete");
    del.addEventListener("click", async () => {
      if (state.busy) return;
      setBusy(true, "Deleting key…");
      try {
        const r = await deleteLocalStorageKey(state.tab.id, e.key);
        toast(r.ok ? (r.existed ? `Deleted key ${e.key}.` : `Key ${e.key} was already gone.`)
          : `Could not delete ${e.key}${r.message ? ": " + r.message : ""}`, r.ok ? "ok" : "error");
      } finally {
        try { await refreshPage(true); } catch { /* keep the recorded entries */ }
        setBusy(false);
        renderLocalEntries();
      }
    });
    actions.append(copyBtn, del);
    footer.append(actions);
    main.append(footer);
    li.append(main);
    frag.appendChild(li);
  }
  ul.replaceChildren(frag);
}

/* ---------- views ---------- */

function showView(name) {
  $("#mainView").hidden = name !== "main";
  $("#cookiesView").hidden = name !== "cookies";
  $("#localView").hidden = name !== "local";
  if (name === "cookies") {
    renderCookiesView();
    $("#cookieSearch")?.focus();
  }
  if (name === "local") renderLocalView();
}

/* ---------- scope ---------- */

function renderScope() {
  const domainMode = state.scope.mode === "domain";
  $("#scopeOrigin").classList.toggle("active", !domainMode);
  $("#scopeDomain").classList.toggle("active", domainMode);
  $("#scopeOrigin").setAttribute("aria-pressed", String(!domainMode));
  $("#scopeDomain").setAttribute("aria-pressed", String(domainMode));
  $("#domainRow").hidden = !domainMode;
}

/* ---------- init ---------- */

async function refreshAll({ includeLocalKeys = false } = {}) {
  await Promise.all([refreshCookies(), refreshPage(includeLocalKeys)]);
  renderRows();
  updatePermissionBanner();
}

function showStateBox(title, body) {
  $("#stateBox").hidden = false;
  $("#stateTitle").textContent = title;
  $("#stateBody").textContent = body;
  $("#siteCard").hidden = true;
  $("#scopeSection").hidden = true;
  $("#rowsSection").hidden = true;
  $("#cleanBtn").hidden = true;
}

async function init() {
  // Settings and the active tab are independent reads: overlap them
  // instead of paying both latencies back to back at popup open.
  const [settings, tab] = await Promise.all([
    loadSettings(),
    B.activeTab().catch(() => null),
  ]);
  state.settings = settings;
  state.selected = new Set(typesForPreset(state.settings.presetOnOpen || "all"));
  document.body.dataset.accent = state.settings.accent || "amber";
  state.tab = tab;
  // Always refresh the footer, including state-box paths (restricted pages).
  refreshLastCleanup().catch(() => {});

  if (!B.supported) {
    showStateBox("CrumbOff APIs unavailable", "This popup needs the WebExtension APIs (tabs, cookies, scripting). Your browser may not support them in this context.");
    return;
  }
  if (!tab) {
    showStateBox("No active tab found", "Open CrumbOff from a normal website tab. It never touches other websites.");
    return;
  }
  const parsed = parseSiteUrl(tab.url || "");
  if (!parsed.ok) {
    showStateBox("This page can't be cleaned", parsed.reason);
    return;
  }
  state.site = parsed;
  const exportBtn = $("#exportBtn");
  if (exportBtn) exportBtn.hidden = false;
  state.scope = { mode: state.settings.defaultScope === "domain" ? "domain" : "origin", domain: suggestRegistrableDomain(parsed.hostname) };
  $("#domainInput").value = state.scope.domain;

  // site card
  $("#siteCard").hidden = false;
  $("#siteHost").textContent = parsed.host;
  $("#siteHost").title = parsed.host;
  $("#siteOrigin").textContent = parsed.origin;
  $("#siteOrigin").title = parsed.origin;
  const fav = $("#siteFavicon"), avatar = $("#siteAvatar");
  if (tab.favIconUrl) {
    fav.hidden = false; avatar.hidden = true;
    fav.src = tab.favIconUrl;
    fav.onerror = () => { fav.hidden = true; avatar.hidden = false; };
  } else {
    const letter = (parsed.hostname.replace(/^www\./, "")[0] || "?").toUpperCase();
    avatar.textContent = letter;
  }

  $("#scopeSection").hidden = false;
  $("#rowsSection").hidden = false;
  $("#cleanBtn").hidden = false;
  renderScope();
  const autoToggle = $("#autoCleanToggle");
  if (autoToggle) {
    autoToggle.checked = (state.settings.autoCleanHosts || []).some((r) => r.host === stripHostBrackets(parsed.hostname));
  }

  setBusy(true, "Inspecting this site…");
  try { await refreshAll(); } finally { setBusy(false); }
}

/* ---------- wiring ---------- */

$("#settingsBtn").addEventListener("click", openSettings);
$("#openSettingsLink")?.addEventListener("click", openSettings);
async function openSettings() {
  try {
    if (await B.openOptionsPage()) return;
  } catch { /* fall through */ }
  window.open(B.extensionUrl("options/options.html"), "_blank");
}

$("#exportBtn")?.addEventListener("click", openExportModal);
$("#exportCancel")?.addEventListener("click", closeExportModal);
$("#exportBackdrop")?.addEventListener("click", (ev) => {
  if (ev.target === $("#exportBackdrop")) closeExportModal();
});
$('#exportBackdrop input[data-export-type="cookies"]')?.addEventListener("change", syncExportValuesRow);
$("#exportConfirm")?.addEventListener("click", exportSelected);

$("#grantBtn").addEventListener("click", async () => {
  if (!state.site) return;
  setBusy(true, "Requesting permission…");
  try {
    // Gesture-safe: requestSitePermission() is the FIRST async browser call
    // here. Awaiting permissions.contains() first would consume the click's
    // user-input handler and Firefox would reject permissions.request().
    let granted = false;
    try { granted = await requestSitePermission(state.site, state.scope); } catch { granted = false; }
    toast(granted ? "Permission granted." : "Permission denied: cookie listing may be limited.", granted ? "ok" : "error");
    if (granted) await refreshAll();
  } finally { setBusy(false); }
});

$("#scopeOrigin").addEventListener("click", async () => { await setScopeMode("origin"); });
$("#scopeDomain").addEventListener("click", async () => { await setScopeMode("domain"); });
async function setScopeMode(mode) {
  if (state.busy || state.scope.mode === mode) return;
  state.scope.mode = mode;
  renderScope();
  setBusy(true, "Updating scope…");
  try { await refreshAll(); } finally { setBusy(false); }
}

$("#domainInput").addEventListener("keydown", (ev) => {
  if (ev.key === "Enter") ev.target.blur(); // blur fires "change", applying the domain
});
$("#domainInput").addEventListener("change", async (ev) => {
  if (state.busy) { ev.target.value = state.scope.domain; return; }
  const v = ev.target.value.trim().toLowerCase().replace(/^\*\./, "").replace(/^\./, "").replace(/\/.*$/, "").replace(/\.$/, "");
  const labels = v.split(".");
  const valid = v === "localhost" || (labels.length >= 2 &&
    labels.every((l) => /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(l)));
  if (!valid) {
    toast(`“${ev.target.value}” doesn't look like a domain. Enter something like example.com.`, "error");
    ev.target.value = state.scope.domain;
    return;
  }
  state.scope.domain = v;
  setBusy(true, "Updating scope…");
  try { await refreshAll(); } finally { setBusy(false); }
});

$("#cleanBtn").addEventListener("click", cleanSelected);
$("#deleteAllCookies").addEventListener("click", () => deleteCookiesAction(state.cookies));
$("#deleteSelectedCookies").addEventListener("click", () => deleteCookiesAction(selectedCookies()));
$("#clearAllLocalBtn").addEventListener("click", async () => {
  if (state.busy || !state.tab || typeof state.tab.id !== "number") return;
  if (!(await maybeConfirm("Clear all Local Storage?", `Remove every Local Storage key for ${state.site?.origin}?`, "Clear all"))) return;
  setBusy(true, "Clearing Local Storage…");
  try {
    const r = await clearPageStorageType(state.tab.id, "localStorage");
    reportResults({ localStorage: r });
  } finally {
    try { await refreshAll({ includeLocalKeys: true }); } catch { /* keep the UI responsive */ }
    setBusy(false);
    renderLocalEntries();
  }
});
$$("[data-back]").forEach((b) => b.addEventListener("click", () => { showView("main"); renderRows(); }));

/* Presets: quick selection shortcuts (still fully adjustable below). */
$$(".preset-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (state.busy) return;
    state.selected = new Set(typesForPreset(btn.dataset.preset));
    renderRows();
  });
});

/* Cookie search (filters the rendered list; deletion scope unchanged). */
$("#cookieSearch")?.addEventListener("input", () => renderCookiesView());

/* Opt-in auto-clean on tab close (cookies only, this exact host). */
$("#autoCleanToggle")?.addEventListener("change", async (ev) => {
  if (!state.site) return;
  const host = stripHostBrackets(state.site.hostname);
  if (state.busy) {
    ev.target.checked = (state.settings?.autoCleanHosts || []).some((r) => r.host === host);
    return;
  }
  const rules = state.settings.autoCleanHosts || [];
  if (ev.target.checked) {
    let granted = false;
    try {
      // Gesture-safe: ONE combined request (tabs + per-site cookie access)
      // as the first async browser call in this change handler.
      granted = await B.permissionsRequest({
        permissions: ["tabs"],
        origins: [buildScopePattern(state.site, { mode: "origin" })],
      });
    } catch { granted = false; }
    if (!granted) {
      ev.target.checked = false;
      toast("Auto-clean needs the tabs permission and cookie access for this site to notice when a tab closes and clean it. Nothing was changed.", "error");
      return;
    }
    try {
      if (!rules.some((r) => r.host === host)) {
        state.settings = await saveSettings({ autoCleanHosts: [...rules, { host }] });
      }
    } catch {
      ev.target.checked = false;
      toast("Auto-clean could not be saved.", "error");
      return;
    }
    toast(`Cookies for ${host} will be cleaned when a tab on this site closes. Turn this off any time here or in Settings.`);
  } else {
    try {
      state.settings = await saveSettings({ autoCleanHosts: rules.filter((r) => r.host !== host) });
    } catch {
      ev.target.checked = true;
      toast("Auto-clean could not be turned off.", "error");
      return;
    }
    toast(`Auto-clean off for ${host}.`);
  }
});

/* Escape closes the modal or goes back a view. "/" focuses cookie search. */
document.addEventListener("keydown", (ev) => {
  const exportOpen = !$("#exportBackdrop").hidden;
  const confirmOpen = !$("#modalBackdrop").hidden;
  if (ev.key === "/" && !$("#cookiesView").hidden && !exportOpen && !confirmOpen && document.activeElement?.tagName !== "INPUT") {
    ev.preventDefault();
    $("#cookieSearch")?.focus();
    return;
  }
  if (ev.key !== "Escape") return;
  // Route through Cancel so the pending confirmAction promise resolves
  // (hiding the backdrop directly would leak it forever).
  if (confirmOpen) { $("#modalCancel").click(); return; }
  if (exportOpen) { closeExportModal(); return; }
  if (!$("#cookiesView").hidden || !$("#localView").hidden) showView("main");
});

init();

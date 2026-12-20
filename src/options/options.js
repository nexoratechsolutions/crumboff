import { loadSettings, saveSettings, loadHistory, clearHistory } from "../shared/settings.js";

const note = document.querySelector("#savedNote");
let timer = null;
function showSaved() {
  note.textContent = "Saved.";
  clearTimeout(timer);
  timer = setTimeout(() => { note.textContent = ""; }, 2000);
}

async function trySave(patch) {
  try { await saveSettings(patch); showSaved(); return true; }
  catch { note.textContent = "Could not save settings."; return false; }
}

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

async function renderLists() {
  const historyPromise = loadHistory(); // independent read: overlap it
  const s = await loadSettings();

  const protectedList = document.querySelector("#protectedList");
  const protectedCookies = s.protectedCookies || [];
  document.querySelector("#protectedEmpty").hidden = protectedCookies.length > 0;
  protectedList.replaceChildren();
  for (const p of protectedCookies) {
    const li = el("li");
    li.append(el("strong", null, `${p.name} `), document.createTextNode(`(${p.domain}) `));
    const btn = el("button", "btnlike", "Remove");
    btn.type = "button";
    btn.addEventListener("click", async () => {
      const norm = (d) => (d || "").replace(/^\./, "").toLowerCase();
      if (await trySave({
        protectedCookies: (s.protectedCookies || []).filter(
          (x) => !(x.name === p.name && norm(x.domain) === norm(p.domain))),
      })) await renderLists();
    });
    li.append(btn);
    protectedList.appendChild(li);
  }

  const autoList = document.querySelector("#autoCleanList");
  const rules = s.autoCleanHosts || [];
  document.querySelector("#autoCleanEmpty").hidden = rules.length > 0;
  autoList.replaceChildren();
  for (const r of rules) {
    const li = el("li");
    li.append(el("strong", null, r.host + " "));
    const btn = el("button", "btnlike", "Remove");
    btn.type = "button";
    btn.addEventListener("click", async () => {
      if (await trySave({ autoCleanHosts: (s.autoCleanHosts || []).filter((x) => x.host !== r.host) })) await renderLists();
    });
    li.append(btn);
    autoList.appendChild(li);
  }

  const history = await historyPromise;
  const historyList = document.querySelector("#historyList");
  document.querySelector("#historyEmpty").hidden = history.length > 0;
  historyList.replaceChildren();
  for (const h of history) {
    const when = new Date(h.at);
    const time = Number.isNaN(when.getTime()) ? "" : when.toLocaleString();
    const statuses = Object.entries(h.statuses || {})
      .map(([k, v]) => `${k}: ${v}`).join(", ");
    historyList.appendChild(el("li", null,
      `${time} - ${h.scopeLabel || h.host || ""} (${(h.types || []).join(", ")}) - ${statuses}`));
  }
}

async function init() {
  const s = await loadSettings();
  document.querySelectorAll('input[name="scope"]').forEach((r) => {
    r.checked = r.value === s.defaultScope;
    r.addEventListener("change", async () => {
      await trySave({ defaultScope: r.value });
    });
  });
  const presetSelect = document.querySelector("#presetSelect");
  const presetValues = ["all", "quick", "cookies", "none"];
  presetSelect.value = presetValues.includes(s.presetOnOpen) ? s.presetOnOpen : "all";
  presetSelect.addEventListener("change", async () => {
    await trySave({ presetOnOpen: presetSelect.value });
  });
  const confirmToggle = document.querySelector("#confirmToggle");
  confirmToggle.checked = s.confirmBeforeClean !== false;
  confirmToggle.addEventListener("change", async () => {
    await trySave({ confirmBeforeClean: confirmToggle.checked });
  });
  const valuesToggle = document.querySelector("#valuesToggle");
  valuesToggle.checked = !!s.showCookieValues;
  valuesToggle.addEventListener("change", async () => {
    await trySave({ showCookieValues: valuesToggle.checked });
  });
  const exportValuesToggle = document.querySelector("#exportValuesToggle");
  exportValuesToggle.checked = !!s.exportIncludeCookieValues;
  exportValuesToggle.addEventListener("change", async () => {
    await trySave({ exportIncludeCookieValues: exportValuesToggle.checked });
  });
  const accent = document.querySelector("#accentSelect");
  accent.value = s.accent || "amber";
  document.body.dataset.accent = accent.value;
  accent.addEventListener("change", async () => {
    document.body.dataset.accent = accent.value;
    await trySave({ accent: accent.value });
  });
  document.querySelector("#clearHistoryBtn")?.addEventListener("click", async () => {
    try { await clearHistory(); } catch { note.textContent = "Could not clear history."; return; }
    showSaved();
    await renderLists();
  });
  await renderLists();
}
init().catch(() => { note.textContent = "Settings could not be loaded."; });

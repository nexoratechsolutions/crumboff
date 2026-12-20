// Preview gallery controller. Drives the real popup/options pages inside an iframe.
const SCENARIOS = [
  { id: "main", label: "Main view", desc: "Normal site with cookies and page storage", title: "Popup · Main view" },
  { id: "cookies", label: "Cookies · list", desc: "Copy, Keep and Delete on every cookie card", title: "Popup · Cookies view" },
  { id: "export", label: "Export dialog", desc: "Pick data types and download a ZIP for this site", title: "Popup · Export site data" },
  { id: "cookies-values", label: "Cookies · values on", desc: "Values enabled in Settings (truncated at 80 chars)", title: "Popup · Cookies view (values on)" },
  { id: "local", label: "Local Storage · list", desc: "Long keys and values, sorted by size", title: "Popup · Local Storage view" },
  { id: "empty", label: "Empty site", desc: "Site with no cookies or storage", title: "Popup · Empty site" },
  { id: "permission", label: "Permission needed", desc: "Host access banner before cookies can be read", title: "Popup · Permission needed" },
  { id: "blocked", label: "Page blocked", desc: "Cookies readable, page storage unavailable", title: "Popup · Page storage blocked" },
  { id: "restricted", label: "Restricted page", desc: "chrome:// page cannot be cleaned", title: "Popup · Restricted page" },
  { id: "options", label: "Settings page", desc: "Full options page opened as a tab", title: "Settings · Options page" },
];

const params = new URLSearchParams(location.search);
const state = {
  scenario: SCENARIOS.some((s) => s.id === params.get("scenario")) ? params.get("scenario") : "main",
  width: [320, 360, 384, 390].includes(Number(params.get("width"))) ? Number(params.get("width")) : 384,
};

const frame = document.getElementById("previewFrame");
const shell = document.getElementById("frameShell");
const scenarioList = document.getElementById("scenarioList");
const stageLabel = document.getElementById("stageLabel");
const frameSize = document.getElementById("frameSize");
const limitFlag = document.getElementById("limitFlag");
const stageOpen = document.getElementById("stageOpen");
const openPopup = document.getElementById("openPopup");

let resizeObserver = null;
let mutationObserver = null;
let fitTimer = null;

function scenarioMeta(id) {
  return SCENARIOS.find((s) => s.id === id) || SCENARIOS[0];
}

function popupUrl(id) {
  return `/src/popup/popup.html?scenario=${encodeURIComponent(id)}`;
}

function iframeUrl() {
  return state.scenario === "options" ? "/src/options/options.html" : popupUrl(state.scenario);
}

function setActiveButtons() {
  for (const btn of scenarioList.querySelectorAll(".scenario-btn")) {
    const active = btn.dataset.scenario === state.scenario;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-current", active ? "page" : "false");
  }
  for (const btn of document.querySelectorAll(".seg-btn")) {
    const active = Number(btn.dataset.width) === state.width;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", String(active));
    btn.disabled = state.scenario === "options";
  }
}

function updateUrl() {
  const next = new URL(location.href);
  next.searchParams.set("scenario", state.scenario);
  if (state.width !== 384) next.searchParams.set("width", String(state.width));
  else next.searchParams.delete("width");
  history.replaceState(null, "", next);
}

function disconnectObservers() {
  if (resizeObserver) { resizeObserver.disconnect(); resizeObserver = null; }
  if (mutationObserver) { mutationObserver.disconnect(); mutationObserver = null; }
  if (fitTimer) { clearTimeout(fitTimer); fitTimer = null; }
}

function fitFrame() {
  let doc;
  try { doc = frame.contentDocument; } catch { return; }
  if (!doc || !doc.body) return;
  const rect = doc.body.getBoundingClientRect();
  // Use body height, not documentElement.scrollHeight: the root element is at
  // least the iframe viewport height and would stop the frame from shrinking.
  const height = Math.max(doc.body.scrollHeight, Math.ceil(rect.height));
  const clamped = Math.max(80, Math.min(height, 2400));
  frame.style.height = `${clamped}px`;
  const width = Math.round(rect.width);
  frameSize.textContent = `${width} × ${Math.round(height)} px`;
  const isPopup = state.scenario !== "options";
  limitFlag.hidden = !(isPopup && height > 600);
}

function bindFrameObservers() {
  disconnectObservers();
  let doc;
  try { doc = frame.contentDocument; } catch { return; }
  if (!doc || !doc.body) return;
  try {
    resizeObserver = new ResizeObserver(fitFrame);
    resizeObserver.observe(doc.body);
    resizeObserver.observe(doc.documentElement);
  } catch { resizeObserver = null; }
  try {
    mutationObserver = new MutationObserver(() => {
      if (fitTimer) clearTimeout(fitTimer);
      fitTimer = setTimeout(fitFrame, 50);
    });
    mutationObserver.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "class", "style"] });
  } catch { mutationObserver = null; }
  // Wait for fonts/layout and the popup's async init + auto-open manager view.
  for (const delay of [60, 180, 420, 800, 1300]) setTimeout(fitFrame, delay);
}

function applyScenario() {
  const meta = scenarioMeta(state.scenario);
  stageLabel.textContent = meta.title;
  setActiveButtons();
  updateUrl();
  const isOptions = state.scenario === "options";
  shell.classList.toggle("is-settings", isOptions);
  if (isOptions) {
    frame.style.width = "";
    frame.style.height = "720px";
    frameSize.textContent = "";
    limitFlag.hidden = true;
  } else {
    frame.style.width = `${state.width}px`;
    frame.style.height = "560px";
    frameSize.textContent = "";
    limitFlag.hidden = true;
  }
  const target = iframeUrl();
  stageOpen.href = target;
  openPopup.href = isOptions ? popupUrl("main") : target;
  frame.src = target;
}

for (const s of SCENARIOS) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "scenario-btn";
  btn.dataset.scenario = s.id;
  const name = document.createElement("span");
  name.className = "name";
  name.textContent = s.label;
  const desc = document.createElement("span");
  desc.className = "desc";
  desc.textContent = s.desc;
  btn.append(name, desc);
  btn.addEventListener("click", () => {
    if (state.scenario === s.id) return;
    state.scenario = s.id;
    applyScenario();
  });
  scenarioList.appendChild(btn);
}

for (const btn of document.querySelectorAll(".seg-btn")) {
  btn.addEventListener("click", () => {
    const w = Number(btn.dataset.width);
    if (!w || w === state.width) return;
    state.width = w;
    if (state.scenario === "options") state.scenario = "main";
    applyScenario();
  });
}

frame.addEventListener("load", bindFrameObservers);
window.addEventListener("resize", fitFrame);
applyScenario();

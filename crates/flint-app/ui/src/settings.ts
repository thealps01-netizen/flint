import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { hotkeyLabel, hotkeyName } from "./hotkey";
import { t, type Key, type Lang } from "./i18n";
import { esc } from "./render";
import { shortcutsHtml } from "./shortcuts";
import { UAC_SVG } from "./uac";

interface Settings {
  hotkey: string;
  launchAtStartup: boolean;
  theme: "system" | "dark" | "light";
  language: Lang;
  useWindowsRecent: boolean;
  extraFolders: string[];
  excludedFolders: string[];
  aiHiddenFolders: string[];
  indexAppData: boolean;
  checkUpdates: boolean;
}
type FolderList = "extraFolders" | "excludedFolders" | "aiHiddenFolders";
interface UpdateInfo {
  version: string;
  notes: string;
}
interface UpdateState {
  supported: boolean;
  version: string;
  found: UpdateInfo | null;
}
interface FieldError {
  field: string;
  message: string;
}
interface Volume {
  drive: string;
  state: string;
  entries: number;
}

const root = document.getElementById("root")!;
// root.innerHTML only receives markup built in this file; every setting,
// folder path, drive name and message goes through esc().
let s: Settings | null = null;
let volumes: Volume[] = [];
/** Which source answers ("service", "userMode", ...; "" until known). */
let mode = "";
/** The outcome of "Turn on/off" full indexing, or its error. */
let fullNote = "";
let fullBusy = false;
let errors: Record<string, string> = {};
let capturing = false;
let note = "";
/** Where the focus goes after the next render when its element is gone
 *  (a removed folder's button). */
let focusNext: string[] = [];
let upd: UpdateState | null = null;
/** A setting that applies at the next start changed (app's answer). */
let restartPending = false;
/** The outcome of "Show welcome again". */
let welcomeNote = "";
/** "Clear history" pressed once: Clear and Cancel show for CONFIRM_MS. */
let clearArmed = false;
let clearTimer = 0;
let clearArmedAt = 0;
const CONFIRM_MS = 5000;
/** Clear ignores presses this soon after arming: the second click of a
 *  double click on "Clear history" can land on the redrawn Clear. */
const CLEAR_GUARD_MS = 500;
/** The launcher shows its first-run screen while this is unset. */
const WELCOMED = "flint.welcomed";
/** The outcome of "Check now" / "Install", shown in the Updates card. */
let updNote = "";
let updBusy = false;

const L = (k: Key, ...a: string[]) => t(s?.language ?? "en", k, ...a);
const X = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
const PLUS = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>';

const err = (field: string) => (errors[field] ? `<p class="err" role="alert">${esc(errors[field])}</p>` : "");

/** A switch; `help`: the id of the line that explains it. */
function sw(id: string, on: boolean, label: Key, help?: string) {
  const desc = help ? ` aria-describedby="${help}"` : "";
  return `<button class="sw" id="${id}" role="switch" aria-checked="${on}" aria-label="${esc(L(label))}"${desc}></button>`;
}

/** A row's label and the help line under it (`id` for aria-describedby). */
const label = (title: Key, help?: Key, id?: string, extra = "") =>
  `<div class="lb"><b>${esc(L(title))}</b>${help ? `<small${id ? ` id="${id}"` : ""}>${esc(L(help))}</small>` : ""}${extra}</div>`;

function seg<T extends string>(id: string, label: Key, value: T, options: [T, string][]) {
  return (
    `<div class="seg" role="radiogroup" id="${id}" aria-label="${esc(L(label))}">` +
    options
      .map(([v, text]) => `<button role="radio" id="${id}-${v}" data-v="${v}" aria-checked="${v === value}" tabindex="${v === value ? 0 : -1}">${esc(text)}</button>`)
      .join("") +
    `</div>`
  );
}

const ADD: Record<FolderList, Key> = { extraFolders: "addExtra", excludedFolders: "addExcluded", aiHiddenFolders: "addAiHidden" };

/** A folder list with its own "Add … folder" button, described by the
 *  row's help line `help`. */
function folders(id: FolderList, list: string[], help: string) {
  const items = list.length
    ? list.map((f, i) => `<li><span title="${esc(f)}">${esc(f)}</span><button class="x" id="rm-${id}-${i}" data-rm="${id}:${i}" aria-label="${esc(L("remove", f))}">${X}</button></li>`).join("")
    : `<li class="none">${esc(L("none"))}</li>`;
  return `<ul class="fl">${items}</ul><button class="btn" id="add-${id}" data-add="${id}" aria-describedby="${help}">${PLUS}${esc(L(ADD[id]))}</button>`;
}

function driveState(v: Volume) {
  const k: Key = v.state === "live" ? "driveLive" : v.state === "basic" ? "driveBasic" : "driveScanning";
  const nf = new Intl.NumberFormat(s?.language === "tr" ? "tr-TR" : "en-US");
  return `<div class="dv"><b>${esc(v.drive)}</b><span class="st ${v.state === "live" ? "live" : ""}">${esc(L(k))}</span><span class="n">${esc(L("filesFolders", nf.format(v.entries)))}</span></div>`;
}

interface Status {
  volumes: Volume[];
  state?: { kind: string };
}

/** Full indexing is on unless the app searches the user's folders only
 *  ("userMode"): its state in words, and the button that changes it
 *  behind Windows' administrator prompt. */
function fullRow() {
  if (!mode) return "";
  const on = mode !== "userMode";
  return (
    `<div class="row"><div class="lb"><b id="full-l">${esc(L("fullIndexing"))}</b><small id="full-h">${esc(L(on ? "fullOnHint" : "fullOffHint"))}</small>` +
    `<small id="full-uac">${esc(L("uacHint"))}</small>` +
    `${fullNote ? `<span class="ok" role="status">${esc(fullNote)}</span>` : ""}${err("full")}</div>` +
    `<span class="state${on ? " on" : ""}" id="full-state">${esc(L(on ? "stateOn" : "stateOff"))}</span>` +
    `<button class="btn" id="full" aria-describedby="full-state full-h full-uac"${fullBusy ? " disabled" : ""}>${UAC_SVG}${esc(L(on ? "turnOff" : "turnOn"))}</button></div>`
  );
}

/** "Clear history", or while armed its Clear and Cancel. Clear ignores
 *  presses in its first CLEAR_GUARD_MS, so a double click never clears. */
function historyRow() {
  const status = clearArmed ? L("clearAsk") : note;
  const buttons = clearArmed
    ? `<button class="btn danger" id="clear-yes" aria-describedby="hist-h">${esc(L("clearYes"))}</button>` +
      `<button class="btn" id="clear-no">${esc(L("cancel"))}</button>`
    : `<button class="btn" id="clear" aria-describedby="hist-h">${esc(L("clearHistory"))}</button>`;
  return (
    `<div class="row">` +
    label("historyLabel", "historyHint", "hist-h", status ? `<span class="${clearArmed ? "ask" : "ok"}" role="status">${esc(status)}</span>` : "") +
    `<div class="bt">${buttons}</div></div>`
  );
}

/** Stops waiting for the second press of "Clear history". */
function disarmClear() {
  clearArmed = false;
  window.clearTimeout(clearTimer);
  clearTimer = 0;
}

async function readRestart() {
  restartPending = await invoke<boolean>("restart_pending").catch(() => false);
}

/** Shown while a setting marked "Applies after Flint restarts" waits. */
function restartBar() {
  if (!restartPending) return "";
  return (
    `<div class="restart" role="status"><span>${esc(L("restartNeeded"))}</span>` +
    `<button class="btn pr" id="restart-app">${esc(L("restartNow"))}</button></div>`
  );
}

function helpCard() {
  if (!s) return "";
  return (
    `<h2>${esc(L("secHelp"))}</h2><div class="card">` +
    `<div class="row col">${label("shortcutsTitle")}${shortcutsHtml(s.hotkey, s.language)}</div>` +
    `<div class="row">${label("welcomeLabel", "welcomeAgainHint", "welcome-h", welcomeNote ? `<span class="ok" role="status">${esc(welcomeNote)}</span>` : "")}` +
    `<button class="btn" id="welcome-again" aria-describedby="welcome-h">${esc(L("welcomeAgain"))}</button></div></div>`
  );
}

async function readStatus() {
  const st = await invoke<Status>("status").catch(() => null);
  if (!st) return false;
  const changed = JSON.stringify(st.volumes) !== JSON.stringify(volumes) || (st.state?.kind ?? "") !== mode;
  volumes = st.volumes;
  mode = st.state?.kind ?? "";
  return changed;
}

async function toggleFull() {
  const off = mode !== "userMode";
  fullBusy = true;
  fullNote = "";
  delete errors.full;
  render();
  try {
    const r = off
      ? await invoke<"done" | "declined">("disable_full_indexing")
      : await invoke<"done" | "declined">("enable_full_indexing", { settings: true });
    fullNote = L(r === "declined" ? "fullUnchanged" : off ? "fullOff" : "fullEnabled");
  } catch (m) {
    errors.full = String(m);
  }
  fullBusy = false;
  await readStatus();
  render();
}

function updatesCard() {
  if (!s || !upd) return "";
  const head =
    `<h2>${esc(L("secUpdates"))}</h2><div class="card">` +
    `<div class="row"><div class="lb"><b>${esc(L("version", upd.version))}</b></div></div>`;
  if (!upd.supported) return head + `<div class="row"><div class="lb"><small>${esc(L("updatesOff"))}</small></div></div></div>`;
  const status = updNote || (upd.found ? L("updateFound", upd.found.version) : "");
  const install = upd.found ? `<button class="btn" id="install-update"${updBusy ? " disabled" : ""}>${esc(L("installUpdate"))}</button>` : "";
  return (
    head +
    `<div class="row">${label("autoUpdate", "autoUpdateHint", "updates-h")}${sw("updates", s.checkUpdates, "autoUpdate", "updates-h")}</div>` +
    `<div class="row"><div class="lb">${status ? `<span class="ok" role="status">${esc(status)}</span>` : ""}</div>` +
    `${install}<button class="btn" id="check-update"${updBusy ? " disabled" : ""}>${esc(L("checkNow"))}</button></div></div>`
  );
}

function render() {
  if (!s) return;
  const focused = document.activeElement?.id;
  document.documentElement.lang = s.language;
  if (s.theme === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = s.theme;
  document.title = L("settingsTitle");
  const shown = hotkeyLabel(s.hotkey, s.language);
  const keys = capturing
    ? esc(L("hotkeyPress"))
    : shown
        .split("+")
        .map((k) => `<span class="k">${esc(k)}</span>`)
        .join("");
  // the caps are drawn; the name is read as "Shortcut: Alt+Space"
  const hkName = capturing ? L("hotkeyPress") : `${L("hotkey")}: ${shown}`;
  root.innerHTML =
    `<h1>${esc(L("settingsTitle"))}</h1>` +
    `<h2>${esc(L("secGeneral"))}</h2><div class="card">` +
    `<div class="row">${label("hotkey", "hotkeyHint", "hk-h", err("hotkey"))}` +
    `<button class="hk${capturing ? " cap" : ""}" id="hk" aria-label="${esc(hkName)}" aria-describedby="hk-h"><span aria-hidden="true">${keys}</span></button></div>` +
    `<div class="row">${label("launchAtStartup", "launchHint", "startup-h", err("launchAtStartup"))}${sw("startup", s.launchAtStartup, "launchAtStartup", "startup-h")}</div>` +
    `<div class="row">${label("theme")}${seg("theme", "theme", s.theme, [
      ["system", L("themeSystem")],
      ["dark", L("themeDark")],
      ["light", L("themeLight")],
    ])}</div>` +
    `<div class="row">${label("language")}${seg("language", "language", s.language, [
      ["en", "English"],
      ["tr", "Türkçe"],
    ])}</div></div>` +
    `<h2>${esc(L("secIndex"))}</h2><div class="card">` +
    fullRow() +
    `<div class="row col">${label("drives")}<div>${volumes.map(driveState).join("") || esc(L("none"))}</div></div>` +
    `<div class="row col">${label("extraFolders", "extraHint", "extra-h")}${folders("extraFolders", s.extraFolders, "extra-h")}</div>` +
    `<div class="row col">${label("excluded", "excludedHint", "excl-h")}${folders("excludedFolders", s.excludedFolders, "excl-h")}</div>` +
    `<div class="row">${label("appData", "appDataHint", "appdata-h")}${sw("appdata", s.indexAppData, "appData", "appdata-h")}</div></div>` +
    `<h2>${esc(L("secPrivacy"))}</h2><div class="card">` +
    `<div class="row col">${label("aiHidden", "aiHiddenHint", "ai-h", `<small class="tech" id="ai-t">${esc(L("aiHiddenTech"))}</small>`)}` +
    `${folders("aiHiddenFolders", s.aiHiddenFolders, "ai-h ai-t")}</div></div>` +
    `<h2>${esc(L("secHistory"))}</h2><div class="card">` +
    `<div class="row">${label("useRecent", "useRecentHint", "recent-h")}${sw("recent", s.useWindowsRecent, "useRecent", "recent-h")}</div>` +
    historyRow() +
    `</div>` +
    updatesCard() +
    helpCard() +
    err("save") +
    restartBar();
  // the focus stays where it was (every control has an id); a removed
  // folder's button hands it to its neighbour
  const target = [focused, ...focusNext].map((id) => id && document.getElementById(id)).find((el) => el);
  focusNext = [];
  if (target) target.focus();
}

/** Saves run one after another, each on the settings the one before it
 *  left: two quick changes both stay. */
let saving: Promise<void> = Promise.resolve();
function save(patch: Partial<Settings>) {
  saving = saving.then(() => saveNow(patch));
  return saving;
}

async function saveNow(patch: Partial<Settings>) {
  if (!s) return;
  errors = {};
  note = "";
  try {
    s = await invoke<Settings>("set_settings", { new: { ...s, ...patch } });
  } catch (e) {
    if (typeof e === "object" && e && "field" in e) {
      const fe = e as FieldError;
      errors[fe.field] = fe.field === "save" ? L("saveFailed", fe.message) : fe.message;
    } else {
      errors.save = L("saveFailed", String(e));
    }
    s = await invoke<Settings>("get_settings");
  }
  await readRestart();
  render();
}

root.addEventListener("click", async (e) => {
  if (!s) return;
  const el = (e.target as HTMLElement).closest<HTMLElement>("button");
  if (!el) return;
  if (el.id === "hk") {
    capturing = !capturing;
    errors = {};
    render();
  } else if (el.id === "startup") void save({ launchAtStartup: !s.launchAtStartup });
  else if (el.id === "recent") void save({ useWindowsRecent: !s.useWindowsRecent });
  else if (el.id === "appdata") void save({ indexAppData: !s.indexAppData });
  else if (el.id === "full" && !fullBusy) void toggleFull();
  else if (el.id === "updates") void save({ checkUpdates: !s.checkUpdates });
  else if (el.id === "check-update" && upd) {
    updBusy = true;
    updNote = L("checking");
    render();
    try {
      upd.found = await invoke<UpdateInfo | null>("check_update");
      updNote = upd.found ? L("updateFound", upd.found.version) : L("upToDate");
    } catch (m) {
      updNote = L("updateFailed", String(m));
    }
    updBusy = false;
    render();
  } else if (el.id === "install-update") {
    updBusy = true;
    updNote = L("installing");
    render();
    try {
      await invoke("install_update"); // Flint exits while the installer runs
    } catch (m) {
      updNote = String(m);
      updBusy = false;
      render();
    }
  }
  else if (el.id === "clear") {
    // the first press only asks; the second (Clear) acts
    note = "";
    clearArmed = true;
    clearArmedAt = Date.now();
    focusNext = ["clear-no"];
    render();
    clearTimer = window.setTimeout(() => {
      disarmClear();
      focusNext = ["clear"];
      render();
    }, CONFIRM_MS);
  } else if (el.id === "clear-no") {
    disarmClear();
    focusNext = ["clear"];
    render();
  } else if (el.id === "clear-yes") {
    if (Date.now() - clearArmedAt < CLEAR_GUARD_MS) return;
    disarmClear();
    focusNext = ["clear"];
    await invoke("clear_history").then(
      () => (note = L("cleared")),
      (m) => (errors = { save: String(m) }),
    );
    render();
  } else if (el.id === "restart-app") {
    await invoke("restart_app").catch((m) => {
      errors = { save: String(m) };
      render();
    });
  } else if (el.id === "welcome-again") {
    localStorage.removeItem(WELCOMED);
    welcomeNote = L("welcomeAgainDone");
    render();
  } else if (el.dataset.v && el.parentElement?.id === "theme") void save({ theme: el.dataset.v as Settings["theme"] });
  else if (el.dataset.v && el.parentElement?.id === "language") void save({ language: el.dataset.v as Lang });
  else if (el.dataset.add) {
    const field = el.dataset.add as FolderList;
    const picked = await open({ directory: true, multiple: false });
    if (typeof picked === "string" && !s[field].some((f) => f.toLowerCase() === picked.toLowerCase())) {
      void save({ [field]: [...s[field], picked] });
    }
  } else if (el.dataset.rm) {
    const [field, i] = el.dataset.rm.split(":") as [FolderList, string];
    const n = Number(i);
    focusNext = [`rm-${field}-${n}`, `rm-${field}-${n - 1}`, `add-${field}`];
    void save({ [field]: s[field].filter((_, j) => j !== n) });
  }
});

document.addEventListener("keydown", (e) => {
  if (capturing) {
    // Tab leaves the capture and moves on, as anywhere else
    if (e.key === "Tab") {
      capturing = false;
      render();
      return;
    }
    e.preventDefault();
    if (e.key === "Escape") {
      capturing = false;
      render();
      return;
    }
    const name = hotkeyName(e);
    if (name === null) return;
    capturing = false;
    if (name === "") {
      errors = { hotkey: L("hotkeyBad") };
      render();
    } else void save({ hotkey: name });
    return;
  }
  // arrow keys move within a segmented control, like radio buttons
  const btn = e.target as HTMLElement;
  const group = btn.closest<HTMLElement>(".seg");
  if (group && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
    e.preventDefault();
    const opts = [...group.querySelectorAll<HTMLElement>("button")];
    const next = opts[(opts.indexOf(btn) + (e.key === "ArrowRight" ? 1 : -1) + opts.length) % opts.length];
    next.focus(); // the focus follows the choice through the re-render
    next.click();
  }
});

async function load() {
  s = await invoke<Settings>("get_settings");
  await readStatus();
  await readRestart();
  upd = await invoke<UpdateState>("update_state").catch(() => null);
  render();
}
listen<Settings>("flint://settings", (e) => {
  s = e.payload;
  render();
});
// drive progress stays current while the window is open
window.setInterval(async () => {
  if ((await readStatus()) && !capturing) render();
}, 3000);
void load();

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { t, type Key, type Lang } from "./i18n";
import { actionFor, cycleFocus, isHelpQuery, pageSize, typesIntoField } from "./keys";
import { detailsHtml, esc, modifiedOf, moreHtml, rowHtml, sizeText, type Details, type Hit } from "./render";
import { formatDate } from "./format";
import { footerHtml, footerItems, type View } from "./footer";
import { failureFor, type Failure } from "./errors";
import { IconLoader } from "./icons";
import { hotkeyLabel } from "./hotkey";
import { shortcutsHtml } from "./shortcuts";
import { UAC_SVG } from "./uac";
import { EmptyView, Sequencer, move } from "./state";

type SourceState =
  | { kind: "service" }
  | { kind: "userMode" }
  | { kind: "serviceLost"; reason: string }
  | { kind: "serviceStarting" }
  | { kind: "versionMismatch"; detail: string };
interface Answer {
  seq: number;
  hits: Hit[];
  total: number;
  elapsedUs: number;
  source: SourceState;
  opened: boolean[];
  iconKeys: string[];
}
/** `recent`: the rows for an empty field, in a search answer's shape. */
type Rows = Pick<Answer, "hits" | "total" | "opened" | "iconKeys">;
interface Volume {
  drive: string;
  state: string;
  entries: number;
}
interface StatusInfo {
  entries: number;
  volumes: Volume[];
  state: SourceState;
}

const LIMIT = 50;
/** A result row's height (app.css .r), before the first row is drawn. */
const ROW_PX = 47;
let lang: Lang = "en";
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const input = $<HTMLInputElement>("q");
const win = $("win");
const list = $("list");
const statusEl = $("status");
const banner = $("banner");
const detailsEl = $("details");
const detailBody = $("detail-body");
const foot = $("foot");
const announcer = $("announce");

interface Settings {
  theme: "system" | "dark" | "light";
  language: Lang;
  hotkey: string;
}
let hotkeyName = "Alt+Space";

/** Theme and language from Settings; the page redraws in the new language. */
function applySettings(s: Settings) {
  if (s.theme === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = s.theme;
  lang = s.language;
  hotkeyName = s.hotkey;
  document.documentElement.lang = lang;
  for (const el of document.querySelectorAll<HTMLElement>("[data-t]")) el.textContent = t(lang, el.dataset.t as Key);
  input.placeholder = t(lang, "searchLabel");
  input.setAttribute("aria-label", t(lang, "searchLabel"));
  list.setAttribute("aria-label", t(lang, "results"));
  nf = new Intl.NumberFormat(lang === "tr" ? "tr-TR" : "en-US");
  nf1 = new Intl.NumberFormat(lang === "tr" ? "tr-TR" : "en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  renderFooter();
  if (input.value) void search();
  else {
    renderBanner(info?.state);
    if (view === "results") hits = []; // the recent rows again, in the new language
    renderEmpty();
    renderStatus();
  }
}

// innerHTML below only ever receives markup built here, with every file
// name, path and message passed through esc() (render.test.ts checks it).
const seq = new Sequencer(Date.now());
const emptyView = new EmptyView();
let hits: Hit[] = [];
let opened: boolean[] = [];
let iconKeys: string[] = [];
let sel = -1;
/** What the list shows, and the shorter search Enter runs on no results. */
let view: View = "hint";
let suggestion: string | null = null;
let last: Answer | null = null;
/** Recent and frequent files for an empty field (`recent`). */
let recentRows: Rows | null = null;
let info: StatusInfo | null = null;
let notice: string | null = null;
let flash: string | null = null;
let flashTimer = 0;
/** An open or copy that failed: stays until the user types or moves. */
let failure: Failure | null = null;
/** Typing pause after which the match count is read out. */
const ANNOUNCE_MS = 500;
let announceTimer = 0;
const detailCache = new Map<string, Details | null>();
/** Typing pause after which sizes and dates are asked for. */
const IDLE_MS = 150;
let detailTimer = 0;
let panelTimer = 0;
let lastRender = 0;
/** Results changed within the typing pause: new icons and sizes wait. */
const typing = () => performance.now() - lastRender < IDLE_MS;
let nf = new Intl.NumberFormat("en-US");
let nf1 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

// ---- status line and banners -------------------------------------------

/** Reads `text` to screen readers after `delay` ms (a newer one replaces it). */
function announce(text: string, delay = 0) {
  clearTimeout(announceTimer);
  announceTimer = window.setTimeout(() => (announcer.textContent = text), delay);
}

const countText = (a: Answer) => (a.total === 1 ? t(lang, "oneMatch") : t(lang, "matches", nf.format(a.total)));

function renderStatus() {
  statusEl.classList.toggle("warn", !!failure);
  if (failure) return; // drawn once by showFailure; refreshes leave it
  if (flash) return void (statusEl.innerHTML = `<span class="ok">${esc(flash)}</span>`);
  const parts: string[] = notice ? [notice] : [];
  if (input.value && last) {
    parts.push(countText(last));
    // the time is for sighted users; screen readers hear the count only
    statusEl.innerHTML =
      esc(parts.join(" · ")) + `<span aria-hidden="true"> · ${esc(t(lang, "ms", nf1.format(last.elapsedUs / 1000)))}</span>`;
    return;
  } else if (info) {
    if (view === "results" && !input.value) parts.push(t(lang, "recentFiles"));
    parts.push(t(lang, "indexed", nf.format(info.entries)));
    const scanning = info.volumes.filter((v) => v.state === "scanning").map((v) => v.drive);
    if (scanning.length) parts.push(`${scanning.join(" ")} ${t(lang, "scanning")}`);
  } else {
    parts.push(t(lang, "starting"));
  }
  statusEl.textContent = parts.join(" · ");
}

function showFlash(text: string, ms = 1600) {
  // a later outcome replaces an earlier failed open or copy
  failure = null;
  flash = text;
  renderStatus();
  announce(text);
  clearTimeout(flashTimer);
  flashTimer = window.setTimeout(() => {
    flash = null;
    renderStatus();
  }, ms);
}

function renderFooter() {
  foot.innerHTML = footerHtml(footerItems(view, lang, suggestion));
}

/** A failed open or copy, in the warning style, with what can be done. */
function showFailure(f: Failure) {
  failure = f;
  statusEl.classList.add("warn");
  statusEl.innerHTML =
    `<span class="er" title="${esc(f.text)}">${esc(f.text)}</span>` +
    (f.folder ? `<button type="button" class="sec" data-fail="folder">${esc(t(lang, "showFolder"))}</button>` : "") +
    `<button type="button" class="sec" data-fail="again">${esc(t(lang, "searchAgain"))}</button>`;
  announce(f.text);
}

function clearFailure() {
  if (!failure) return;
  failure = null;
  renderStatus();
}

const glyph = (id: string, cls = "i") => `<svg class="${cls}" aria-hidden="true"><use href="#${id}"/></svg>`;
/** Windows' administrator shield, on buttons that bring up its prompt. */
const UAC = UAC_SVG;
/** "Not now" on the Basic mode banner: afterwards only no results mention it. */
const BASIC_LATER = "flint.basicDismissed";

/** "Enable full indexing…", with the shield and what will happen. */
const enableFullButton = (hintId: string) =>
  `<button type="button" class="pr" data-enable-full aria-describedby="${hintId}">${UAC}<span>${esc(t(lang, "enableFull"))}</span></button>`;

function renderBanner(state: SourceState | undefined) {
  let html = "";
  let warn = false;
  const msg = (text: string, sub?: string, subId = "") =>
    `<span class="msg">${esc(text)}${sub ? `<span class="sub" id="${subId}">${esc(sub)}</span>` : ""}</span>`;
  switch (state?.kind) {
    case "userMode":
      if (localStorage.getItem(BASIC_LATER) === "1") break;
      html =
        msg(t(lang, "basic"), t(lang, "uacHint"), "bn-uac") +
        enableFullButton("bn-uac") +
        `<button type="button" class="sec" id="basic-later">${esc(t(lang, "notNow"))}</button>`;
      break;
    case "serviceLost":
      warn = true;
      html =
        msg(t(lang, "lost"), t(lang, "uacHint"), "bn-uac") +
        `<button type="button" class="pr" id="restart-indexer" aria-describedby="bn-uac">${UAC}<span>${esc(t(lang, "restartIndexer"))}</span></button>` +
        `<button type="button" class="sec" id="open-logs">${esc(t(lang, "openLogs"))}</button>`;
      break;
    case "serviceStarting":
      html = msg(t(lang, "startingService"));
      break;
    case "versionMismatch":
      warn = true;
      html = msg(t(lang, "restart"));
      break;
  }
  banner.hidden = !html;
  banner.classList.toggle("warn", warn);
  banner.innerHTML = html ? glyph(warn ? "i-warn" : "i-info") + html : "";
}

// ---- list ---------------------------------------------------------------

const icons = new IconLoader();

/** A row's size, and the file's own date (the one the panel shows). */
function fillRow(i: number, d: Details | null) {
  const row = document.getElementById(`opt-${i}`);
  const h = hits[i];
  if (!row || !d || !h) return;
  row.querySelector<HTMLElement>("[data-size]")!.textContent = sizeText(d, lang);
  row.querySelector<HTMLElement>("[data-date]")!.textContent = formatDate(modifiedOf(h, d), Date.now(), lang);
}

async function detailsFor(h: Hit): Promise<Details | null> {
  if (detailCache.has(h.path)) return detailCache.get(h.path)!;
  const d = await invoke<Details | null>("details", { path: h.path }).catch(() => null);
  detailCache.set(h.path, d);
  return d;
}

function renderDetails() {
  const h = hits[sel];
  detailsEl.hidden = !h;
  list.classList.toggle("full", !h);
  if (!h) return;
  const show = (d: Details | null) => {
    detailBody.innerHTML = detailsHtml(h, d, opened[sel] ?? false, lang, iconKeys[sel]);
    icons.load(detailBody, !typing());
    fillRow(sel, d); // the row shows the same date as the panel
  };
  show(detailCache.get(h.path) ?? null);
  const want = h.path;
  clearTimeout(panelTimer);
  panelTimer = window.setTimeout(() => {
    if (hits[sel]?.path !== want) return;
    icons.load(detailBody, true);
    if (detailCache.has(want)) return;
    void detailsFor(h).then((d) => {
      if (hits[sel]?.path === want) show(d);
    });
  }, IDLE_MS);
}

function select(i: number, scroll = true) {
  const prev = document.getElementById(`opt-${sel}`);
  prev?.classList.remove("s");
  prev?.setAttribute("aria-selected", "false");
  sel = i;
  const row = document.getElementById(`opt-${sel}`);
  row?.classList.add("s");
  row?.setAttribute("aria-selected", "true");
  if (row) input.setAttribute("aria-activedescendant", row.id);
  else input.removeAttribute("aria-activedescendant");
  if (scroll) row?.scrollIntoView({ block: "nearest" });
  renderDetails();
}

function renderEmpty() {
  const shows = emptyView.pick(localStorage.getItem("flint.welcomed") === "1", !!recentRows?.hits.length);
  // after the first run: the files opened last and most, the newest
  // selected, so the hotkey and Enter reopen it
  if (shows === "recent" && recentRows) {
    if (hits !== recentRows.hits) {
      renderHits(recentRows);
      announce(t(lang, "recentFiles"), ANNOUNCE_MS);
    }
    return;
  }
  announcer.textContent = "";
  hits = [];
  sel = -1;
  suggestion = null;
  input.setAttribute("aria-expanded", "false");
  input.removeAttribute("aria-activedescendant");
  detailsEl.hidden = true;
  list.classList.add("full");
  const scanning = info?.volumes.filter((v) => v.state === "scanning") ?? [];
  // the first-run panel: later starts show progress in the status line only
  if (shows === "welcome") {
    const drives = (info?.volumes ?? [])
      .map(
        (v) =>
          `<li class="${v.state === "scanning" ? "" : "done"}"><span>${esc(v.drive)}</span><span class="bar"><i></i></span><span>${esc(
            v.state === "scanning"
              ? `${t(lang, "scanning")} · ${t(lang, "foundSoFar", nf.format(v.entries))}`
              : `${v.state === "basic" ? t(lang, "basicState") : t(lang, "live")} · ${t(lang, "filesFolders", nf.format(v.entries))}`,
          )}</span></li>`,
      )
      .join("");
    list.innerHTML = `<div class="msgs"><h2>${esc(t(lang, "welcome"))}</h2><p>${esc(
      t(lang, "welcomeHotkey", hotkeyLabel(hotkeyName, lang)),
    )}</p>${scanning.length ? `<p>${esc(t(lang, "welcomeIndexing"))}</p>` : ""}<ul class="drives">${drives}</ul></div>`;
    if (!scanning.length && info && document.hasFocus()) localStorage.setItem("flint.welcomed", "1");
    view = "welcome";
  } else {
    list.innerHTML = `<div class="hint">${esc(t(lang, "emptyHint"))}</div>`;
    view = "hint";
  }
  renderFooter();
}

/** "?" in the empty field: the keyboard shortcuts, in place of results. */
function renderHelp() {
  hits = [];
  sel = -1;
  suggestion = null;
  view = "help";
  input.setAttribute("aria-expanded", "false");
  input.removeAttribute("aria-activedescendant");
  detailsEl.hidden = true;
  list.classList.add("full");
  list.innerHTML = `<div class="msgs help"><h2>${esc(t(lang, "shortcutsTitle"))}</h2>${shortcutsHtml(hotkeyName, lang)}</div>`;
  renderFooter();
  announce(t(lang, "shortcutsTitle"), ANNOUNCE_MS);
}

/** A shorter query to offer when nothing matched: the last word dropped. */
function shorter(q: string): string | null {
  const words = q.trim().split(/\s+/);
  return words.length > 1 ? words.slice(0, -1).join(" ") : null;
}

function renderNoResults(q: string) {
  hits = [];
  sel = -1;
  detailsEl.hidden = true;
  list.classList.add("full");
  input.setAttribute("aria-expanded", "false");
  input.removeAttribute("aria-activedescendant");
  const s = shorter(q);
  suggestion = s;
  view = "noresults";
  // in Basic mode only the user's own folders were searched: say so, and
  // offer what searches the rest
  const basic = (last?.source ?? info?.state)?.kind === "userMode";
  const scope = (info?.volumes ?? []).map((v) => v.drive).join(", ");
  list.innerHTML =
    `<div class="msgs"><h2>${esc(t(lang, "noResults", q))}</h2>` +
    (basic ? `<p>${esc(t(lang, "searchedOwn"))}</p>` : scope ? `<p>${esc(t(lang, "searched", scope))}</p>` : "") +
    (s
      ? `<button class="try" type="button" data-try="${esc(s)}">${glyph("i-search")}<span>${esc(t(lang, "tryShorter", s))}</span><span class="k">Enter</span></button>`
      : "") +
    (basic ? `<div class="full">${enableFullButton("nr-uac")}<small id="nr-uac">${esc(t(lang, "uacHint"))}</small></div>` : "") +
    `</div>`;
  renderFooter();
}

/** Runs the shorter search offered on no results. */
function trySuggestion(s: string) {
  input.value = s;
  void search();
}

function renderHits(a: Rows) {
  const keep = hits[sel]?.path;
  hits = a.hits;
  opened = a.opened ?? [];
  iconKeys = a.iconKeys ?? [];
  input.setAttribute("aria-expanded", String(hits.length > 0));
  view = "results";
  suggestion = null;
  renderFooter();
  const q = input.value;
  list.innerHTML =
    hits.map((h, i) => rowHtml(h, i, false, opened[i] ?? false, lang, iconKeys[i], q, detailCache.get(h.path))).join("") +
    (a.total > hits.length ? moreHtml(hits.length, a.total, lang) : "");
  lastRender = performance.now();
  // icons seen before show at once; new ones wait for a typing pause
  icons.load(list, false);
  // the selection follows the file it was on when it is still listed
  const again = keep ? hits.findIndex((h) => h.path === keep) : -1;
  sel = -1;
  select(again >= 0 ? again : 0, again < 0);
  if (again < 0) list.scrollTop = 0;
  // sizes for the visible rows once typing pauses, so they never queue
  // in front of the next keystroke's search
  clearTimeout(detailTimer);
  const shown = hits;
  detailTimer = window.setTimeout(() => {
    if (hits === shown) icons.load(list, true);
    shown.slice(0, 14).forEach((h, i) => void detailsFor(h).then((d) => hits[i] === h && fillRow(i, d)));
  }, IDLE_MS);
}

// ---- search -------------------------------------------------------------

/** The newest search still running; actions wait for it. */
let pending: Promise<void> = Promise.resolve();

function search(): Promise<void> {
  pending = runSearch();
  return pending;
}

async function runSearch() {
  const q = input.value;
  const n = seq.next();
  if (!q.trim()) {
    seq.clear();
    last = null;
    clearTimeout(announceTimer);
    renderEmpty();
    renderStatus();
    void loadRecent();
    return;
  }
  if (isHelpQuery(q)) {
    seq.clear();
    last = null;
    renderHelp();
    renderStatus();
    return;
  }
  let a: Answer | null;
  try {
    a = await invoke<Answer | null>("search", { seq: n, text: q, limit: LIMIT });
  } catch {
    a = null; // still starting: the next keystroke or status tick retries
    if (seq.accept(n) && !failure) {
      statusEl.textContent = t(lang, "starting");
    }
    return;
  }
  // an older answer arriving late, or one for text no longer in the field
  if (!a || input.value !== q || !seq.accept(n)) return;
  const answered = performance.now();
  last = a;
  renderBanner(a.source);
  if (a.hits.length) renderHits(a);
  else renderNoResults(q);
  renderStatus();
  announce(a.hits.length ? countText(a) : t(lang, "noResults", q), ANNOUNCE_MS);
  markPaint(answered, a.elapsedUs / 1000);
}

/** Asks for the empty field's rows; shown unless the user typed meanwhile. */
async function loadRecent() {
  const n = seq.next();
  const r = await invoke<Rows>("recent").catch(() => null);
  if (input.value.trim() || !seq.accept(n)) return;
  recentRows = r;
  renderEmpty();
  renderStatus();
}

async function refreshStatus() {
  info = await invoke<StatusInfo>("status").catch(() => null);
  if (!input.value) {
    renderBanner(info?.state);
    renderEmpty();
  }
  renderStatus();
}

// ---- actions ------------------------------------------------------------

let acting = false;

async function act(cmd: "open" | "reveal") {
  if (acting) return; // a double Enter or click opens once
  acting = true;
  try {
    await pending;
    const h = hits[sel];
    if (!h) return;
    try {
      await invoke(cmd, { path: h.path });
      void getCurrentWindow().hide();
    } catch (e) {
      showFailure(failureFor(e, h.name, lang));
      detailCache.delete(h.path);
    }
  } finally {
    acting = false;
  }
}

/** Enter in the field: opens the selected file, or on no results runs
 *  the shorter search offered there. */
async function enter() {
  await pending;
  if (view === "noresults" && suggestion) trySuggestion(suggestion);
  else void act("open");
}

async function copy() {
  const h = hits[sel];
  if (!h) return;
  try {
    await invoke("copy_path", { path: h.path });
    showFlash(t(lang, "copied"));
  } catch (e) {
    showFailure(failureFor(e, h.name, lang, true));
  }
}

input.addEventListener("input", () => {
  if (gate()) typedAt = performance.now();
  clearFailure();
  void search();
});

/** Rows visible in the list now: what Page Up/Down move by. */
function page(): number {
  const cs = getComputedStyle(list);
  const inner = list.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  const row = list.querySelector<HTMLElement>(".r")?.offsetHeight || ROW_PX;
  return pageSize(inner, row);
}

/** What Tab moves through: the field and the visible, enabled buttons. */
function focusables(): HTMLElement[] {
  return [...win.querySelectorAll<HTMLElement>("input, button")].filter(
    (el) => !(el as HTMLButtonElement).disabled && el.getClientRects().length > 0,
  );
}

document.addEventListener("keydown", (e) => {
  const active = document.activeElement as HTMLElement | null;
  const inField = active === input;
  // Tab stays in the window: after the last button comes the field again
  if (e.key === "Tab" && !e.ctrlKey && !e.altKey && !e.metaKey) {
    e.preventDefault();
    cycleFocus(focusables(), active, e.shiftKey)?.focus();
    return;
  }
  // typing while a button has focus goes on in the field
  if (!inField && typesIntoField(e, active?.tagName === "BUTTON")) {
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
    return;
  }
  const textSelected = input.selectionStart !== input.selectionEnd;
  const a = actionFor(e, textSelected, inField);
  if (!a) return;
  e.preventDefault();
  if (e.repeat && (a === "open" || a === "reveal" || a === "copy")) return; // a held key acts once
  switch (a) {
    case "hide":
      void getCurrentWindow().hide();
      break;
    case "down":
    case "up":
    case "pageDown":
    case "pageUp":
    case "first":
    case "last": {
      const n = hits.length;
      const d = { down: 1, up: -1, pageDown: page(), pageUp: -page(), first: -n, last: n }[a];
      clearFailure();
      if (n) select(move(sel, d, n));
      break;
    }
    case "open":
      void enter();
      break;
    case "reveal":
      void act(a);
      break;
    case "copy":
      void copy();
      break;
    case "settings":
      void invoke("open_settings");
      break;
    case "block":
      break;
  }
});
// the WebView's menu offers Reload and Print; only the text field keeps its menu
document.addEventListener("contextmenu", (e) => {
  if (e.target !== input) e.preventDefault();
});

list.addEventListener("mousedown", (e) => e.preventDefault()); // keep the caret in the field
list.addEventListener("click", (e) => {
  const target = e.target as HTMLElement;
  const tryBtn = target.closest<HTMLElement>("[data-try]");
  if (tryBtn) return trySuggestion(tryBtn.dataset.try!);
  const row = target.closest<HTMLElement>(".r");
  if (row) {
    clearFailure();
    select(Number(row.dataset.i), false);
  }
});
list.addEventListener("dblclick", (e) => {
  if ((e.target as HTMLElement).closest(".r")) void act("open");
});
$("act-open").addEventListener("click", () => void act("open"));
$("act-reveal").addEventListener("click", () => void act("reveal"));
$("act-copy").addEventListener("click", () => void copy());
$("close").addEventListener("mousedown", (e) => e.preventDefault()); // keep the caret in the field
$("close").addEventListener("click", () => void getCurrentWindow().hide());
for (const b of detailsEl.querySelectorAll("button")) b.addEventListener("mousedown", (e) => e.preventDefault());

/**
 * "Enable full indexing…" and "Restart indexer": one administrator
 * prompt; the window hides while Windows asks, and shows the outcome when
 * it comes back.
 */
async function elevated(b: HTMLButtonElement, cmd: string, done: Key, declined: Key) {
  b.disabled = true;
  try {
    const r = await invoke<"done" | "declined">(cmd);
    showFlash(t(lang, r === "done" ? done : declined), 4000);
    void refreshStatus();
    if (input.value) void search();
  } catch (err) {
    showFlash(String(err), 8000);
  } finally {
    b.disabled = false;
  }
}

document.addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button");
  if (!b) return;
  if (b.matches("[data-enable-full]")) void elevated(b, "enable_full_indexing", "fullEnabled", "notEnabled");
  else if (b.id === "restart-indexer") void elevated(b, "restart_indexer", "restarted", "notRestarted");
  else if (b.id === "open-logs")
    void invoke("open_logs").then(
      () => getCurrentWindow().hide(),
      (err) => showFlash(String((err as { message?: string })?.message ?? err), 8000),
    );
  else if (b.id === "basic-later") {
    localStorage.setItem(BASIC_LATER, "1");
    renderBanner(last?.source ?? info?.state);
    input.focus();
  }
});
banner.addEventListener("mousedown", (e) => e.preventDefault()); // keep the caret in the field
statusEl.addEventListener("mousedown", (e) => e.preventDefault());
statusEl.addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-fail]");
  if (!b || !failure) return;
  if (b.dataset.fail === "folder" && failure.folder) {
    const folder = failure.folder;
    void invoke("show_folder", { path: folder }).then(
      () => getCurrentWindow().hide(),
      (err) => showFailure(failureFor(err, folder.slice(folder.lastIndexOf("\\") + 1) || folder, lang)),
    );
  } else {
    // the file may be back, or the index caught up: ask again
    clearFailure();
    detailCache.clear();
    input.focus();
    if (input.value.trim()) void search();
    else void loadRecent();
  }
});

// ---- gate timing (tests/gate.mjs sets window.__flintGate) -------------

interface Gate {
  shown: number[];
  paints: number[];
  /** Per paint: [answer arrived, drawn, engine] ms after the keystroke. */
  parts: number[][];
}
const gate = () => (window as unknown as { __flintGate?: Gate }).__flintGate;
let typedAt = 0;
/** After a render: the next frame is when the user sees it. */
function markPaint(answered: number, engineMs: number) {
  const g = gate();
  if (!g || !typedAt) return;
  const t0 = typedAt;
  const drawn = performance.now();
  typedAt = 0;
  requestAnimationFrame(() => {
    g.parts.push([answered - t0, drawn - t0, engineMs]);
    g.paints.push(performance.now() - t0);
  });
}

// ---- window -------------------------------------------------------------

let ticker = 0;
listen<boolean>("flint://shown", (e) => {
  emptyView.shown();
  clearFailure(); // a failure belongs to the opening it happened in
  win.classList.toggle("opaque", !e.payload);
  win.classList.remove("enter");
  void win.offsetWidth; // restart the entrance animation
  win.classList.add("enter");
  input.focus();
  input.select();
  const g = gate();
  if (g) requestAnimationFrame(() => g.shown.push(Date.now()));
  detailCache.clear(); // sizes and dates may have changed while hidden
  void refreshStatus();
  if (input.value) void search();
  else void loadRecent();
  clearInterval(ticker);
  // while visible, the indexing progress and source state stay current
  ticker = window.setInterval(() => {
    if (document.hasFocus()) void refreshStatus();
    else clearInterval(ticker);
  }, 2000);
});

const showNotice = (text: string | null) => {
  notice = text;
  renderStatus();
};
listen<string | null>("flint://notice", (e) => showNotice(e.payload));
// a newer version: said in the status line unless a warning is there
listen<{ version: string }>("flint://update", (e) => {
  if (!notice) showNotice(t(lang, "updateAvailable", e.payload.version));
});
invoke<string | null>("launcher_notice").then(showNotice);
listen<Settings>("flint://settings", (e) => applySettings(e.payload));
renderEmpty();
void invoke<Settings>("get_settings").then(applySettings);
void refreshStatus();
void loadRecent();

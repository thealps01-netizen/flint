import { beforeEach, describe, expect, it, vi } from "vitest";
// the launcher's own page, as shipped (Vite's raw import)
// @ts-expect-error: no module declaration for ?raw imports in this project
import pageHtml from "../index.html?raw";

// The launcher runs against a stand-in for the app: "open" fails, every
// other command succeeds, and app events are delivered by hand.
const handlers = new Map<string, (e: { payload: unknown }) => void>();
let openFails = true;

const hit = { path: "C:\\a\\report.pdf", name: "report.pdf", is_dir: false, typo: false, highlights: [[0, 6]], last_change: 0, score: 1 };

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string, args?: { seq?: number }) => {
    switch (cmd) {
      case "search":
        return { seq: args?.seq, hits: [hit], total: 1, elapsedUs: 900, source: { kind: "service" }, opened: [false], iconKeys: [hit.path] };
      case "open":
        if (openFails) throw { kind: "other", message: "no app", folder: null };
        return null;
      case "status":
        return { entries: 10, volumes: [{ drive: "C:", state: "live", entries: 10 }], state: { kind: "service" } };
      case "recent":
        return { hits: [], total: 0, opened: [], iconKeys: [] };
      case "get_settings":
        return { language: "en", hotkey: "Alt+Space", theme: "dark" };
      default:
        return null;
    }
  }),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, h: (e: { payload: unknown }) => void) => {
    handlers.set(name, h);
    return () => {};
  }),
}));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ hide: vi.fn(async () => {}) }) }));

const $ = (id: string) => document.getElementById(id)!;
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
};
const key = (k: string, mods: KeyboardEventInit = {}) =>
  $("q").dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...mods }));

async function openLauncher() {
  // the project's own markup, not outside input: safe to parse
  const html = pageHtml as string;
  document.body.innerHTML = html.slice(html.indexOf("<body>") + 6, html.indexOf("</body>"));
  vi.resetModules();
  await import("../src/main");
  await flush();
  const q = $("q") as HTMLInputElement;
  q.focus();
  q.value = "report";
  q.dispatchEvent(new Event("input"));
  await flush();
}

async function failOpen() {
  key("Enter");
  await flush();
  expect($("status").textContent).toContain("could not be opened");
}

beforeEach(() => {
  handlers.clear();
  openFails = true;
  localStorage.setItem("flint.welcomed", "1");
  Element.prototype.scrollIntoView = () => {}; // jsdom has no layout
});

describe("an_open_error_gives_way_to_what_happens_next", () => {
  it("a successful copy replaces it with Copied", async () => {
    await openLauncher();
    await failOpen();
    key("c", { ctrlKey: true });
    await flush();
    expect($("status").textContent).toContain("Path copied");
    expect($("status").classList.contains("warn")).toBe(false);
  });

  it("is gone the next time the window opens", async () => {
    await openLauncher();
    await failOpen();
    handlers.get("flint://shown")?.({ payload: true });
    await flush();
    expect($("status").textContent).not.toContain("could not be opened");
    expect($("status").classList.contains("warn")).toBe(false);
  });
});

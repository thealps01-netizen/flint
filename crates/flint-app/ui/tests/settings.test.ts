import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Settings runs against a stand-in for the app: every command it calls is
// answered here and recorded.
const calls: [string, unknown][] = [];
let restartPending = false;
let mode = "service";
const settings = {
  hotkey: "Alt+Space",
  launchAtStartup: false,
  theme: "dark",
  language: "en",
  useWindowsRecent: true,
  extraFolders: [] as string[],
  excludedFolders: ["C:\\Data"],
  aiHiddenFolders: ["C:\\Users\\x\\.ssh"],
  indexAppData: false,
  checkUpdates: true,
};

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string, args?: { new?: typeof settings }) => {
    calls.push([cmd, args]);
    switch (cmd) {
      case "get_settings":
        return { ...settings };
      case "set_settings":
        Object.assign(settings, args?.new);
        restartPending = settings.extraFolders.length > 0 || settings.indexAppData;
        return { ...settings };
      case "status":
        return { volumes: [{ drive: "C:", state: "live", entries: 1234 }], state: { kind: mode } };
      case "restart_pending":
        return restartPending;
      case "update_state":
        return { supported: false, version: "0.1.9", found: null };
      default:
        return null;
    }
  }),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(async () => null) }));

const $ = (id: string) => document.getElementById(id);
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
};
const called = (cmd: string) => calls.filter(([c]) => c === cmd).length;

async function openSettings(lang = "en") {
  settings.language = lang;
  document.body.innerHTML = '<main id="root"></main>';
  vi.resetModules();
  await import("../src/settings");
  await flush();
}

beforeEach(() => {
  calls.length = 0;
  restartPending = false;
  mode = "service";
  settings.extraFolders = [];
  settings.indexAppData = false;
  localStorage.clear();
});
afterEach(() => vi.useRealTimers());

describe("settings_layout", () => {
  it("orders the folder lists and puts the AI list under Privacy", async () => {
    await openSettings();
    const heads = [...document.querySelectorAll("h2")].map((h) => h.textContent);
    expect(heads).toEqual(["General", "Indexing", "Privacy", "History", "Updates", "Keyboard shortcuts & help"]);
    const adds = [...document.querySelectorAll<HTMLElement>("[data-add]")].map((b) => b.textContent);
    expect(adds).toEqual(["Add extra folder…", "Add excluded folder…", "Add folder hidden from AI…"]);
    // the AI list is in the Privacy card
    const privacy = document.querySelectorAll(".card")[2];
    expect(privacy.querySelector("#add-aiHiddenFolders")).not.toBeNull();
  });
  it("links every control to the line that explains it", async () => {
    await openSettings();
    for (const id of ["add-extraFolders", "add-excludedFolders", "add-aiHiddenFolders", "startup", "appdata", "recent", "hk", "clear"]) {
      const desc = $(id)!.getAttribute("aria-describedby");
      expect(desc, id).toBeTruthy();
      for (const d of desc!.split(" ")) expect($(d)?.textContent, `${id} → ${d}`).toBeTruthy();
    }
  });
  it("names the shortcut button as it is read, with Turkish key names", async () => {
    await openSettings();
    expect($("hk")!.getAttribute("aria-label")).toBe("Shortcut: Alt+Space");
    await openSettings("tr");
    expect($("hk")!.getAttribute("aria-label")).toBe("Kısayol: Alt+Boşluk");
    expect($("hk")!.textContent).toBe("AltBoşluk");
  });
  it("says whether full indexing is on, next to a shielded button", async () => {
    await openSettings();
    expect($("full-state")!.textContent).toBe("On");
    expect($("full")!.textContent).toBe("Turn off…");
    expect($("full")!.querySelector("svg.uac")).not.toBeNull();
    mode = "userMode";
    await openSettings("tr");
    expect($("full-state")!.textContent).toBe("Kapalı");
    expect($("full")!.textContent).toBe("Aç…");
  });
});

describe("clear_history_confirm", () => {
  it("asks first, clears on a deliberate second press only", async () => {
    await openSettings();
    vi.useFakeTimers();
    $("clear")!.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(called("clear_history")).toBe(0);
    expect($("clear")).toBeNull();
    expect(document.activeElement?.id).toBe("clear-no");
    await vi.advanceTimersByTimeAsync(600);
    $("clear-yes")!.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(called("clear_history")).toBe(1);
    expect($("clear")).not.toBeNull();
    expect(document.body.textContent).toContain("History cleared");
  });
  it("a double click does not clear: Clear ignores the press that armed it", async () => {
    await openSettings();
    vi.useFakeTimers();
    $("clear")!.click();
    await vi.advanceTimersByTimeAsync(0);
    // the second click of a double click lands on the redrawn row's Clear
    await vi.advanceTimersByTimeAsync(120);
    $("clear-yes")!.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(called("clear_history")).toBe(0);
    expect($("clear-yes")).not.toBeNull();
  });
  it("Cancel and the timeout leave the history alone", async () => {
    await openSettings();
    $("clear")!.click();
    await flush();
    $("clear-no")!.click();
    await flush();
    expect($("clear")).not.toBeNull();
    vi.useFakeTimers();
    $("clear")!.click();
    await vi.advanceTimersByTimeAsync(4000);
    expect($("clear-yes")).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1500);
    expect($("clear-yes")).toBeNull();
    expect(called("clear_history")).toBe(0);
  });
});

describe("restart_notice", () => {
  it("offers Restart now after a setting that applies at the next start", async () => {
    await openSettings();
    expect($("restart-app")).toBeNull();
    $("appdata")!.click();
    await flush();
    expect(document.body.textContent).toContain("Restart Flint to apply these changes.");
    $("restart-app")!.click();
    await flush();
    expect(called("restart_app")).toBe(1);
  });
  it("is not shown for settings that apply at once", async () => {
    await openSettings();
    $("startup")!.click();
    await flush();
    expect(called("set_settings")).toBe(1);
    expect($("restart-app")).toBeNull();
  });
});

describe("help_section", () => {
  it("lists the launcher's keys and brings the welcome screen back", async () => {
    localStorage.setItem("flint.welcomed", "1");
    await openSettings();
    const keys = [...document.querySelectorAll(".sc .k")].map((k) => k.textContent);
    expect(keys).toContain("Ctrl+Enter");
    expect(keys).toContain("?");
    $("welcome-again")!.click();
    await flush();
    expect(localStorage.getItem("flint.welcomed")).toBeNull();
    expect(document.body.textContent).toContain("The welcome screen shows the next time you open Flint.");
  });
});

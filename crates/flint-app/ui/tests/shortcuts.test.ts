import { describe, expect, it } from "vitest";
import { footerItems } from "../src/footer";
import { actionFor, isHelpQuery } from "../src/keys";
import { shortcuts, shortcutsHtml } from "../src/shortcuts";

/** A key cap as the key event it stands for. */
function press(combo: string) {
  const parts = combo.split("+");
  const name = parts.pop() || "+";
  const key = { "↑": "ArrowUp", "↓": "ArrowDown", "Page Up": "PageUp", "Page Down": "PageDown", Esc: "Escape", C: "c" }[name] ?? name;
  return { key, ctrlKey: parts.includes("Ctrl"), shiftKey: false, altKey: false, metaKey: false };
}

describe("shortcut_list", () => {
  it("matches what the launcher's keys do", () => {
    const list = shortcuts("Alt+Space", "en");
    let checked = 0;
    for (const s of list) {
      if (!s.actions) continue;
      s.keys.forEach((k, i) => {
        expect(actionFor(press(k), false, true), k).toBe(s.actions![i]);
        checked++;
      });
    }
    expect(checked).toBe(11);
  });
  it("shows the hotkey with Turkish key names", () => {
    expect(shortcuts("Ctrl+Space", "tr")[0].keys).toEqual(["Ctrl+Boşluk"]);
    const html = shortcutsHtml("Alt+Space", "tr");
    expect(html).toContain("Alt+Boşluk");
    expect(html).toContain("Bu listeyi göster");
  });
});

describe("help_query", () => {
  it("is a lone question mark in the field", () => {
    expect(isHelpQuery("?")).toBe(true);
    expect(isHelpQuery(" ? ")).toBe(true);
    expect(isHelpQuery("rapor?")).toBe(false);
    expect(isHelpQuery("??")).toBe(false);
    expect(isHelpQuery("")).toBe(false);
  });
  it("offers only Settings and Close in the footer", () => {
    expect(footerItems("help", "en").map((x) => x.keys)).toEqual(["Ctrl+,", "Esc"]);
  });
});

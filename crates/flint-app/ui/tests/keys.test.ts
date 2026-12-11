import { describe, expect, it } from "vitest";
import { actionFor, cycleFocus, pageSize, typesIntoField } from "../src/keys";

const k = (key: string, mods: Partial<{ ctrlKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) => ({
  key,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ...mods,
});

describe("keys_map", () => {
  it("maps the launcher keys", () => {
    expect(actionFor(k("Enter"), false)).toBe("open");
    expect(actionFor(k("Enter", { ctrlKey: true }), false)).toBe("reveal");
    expect(actionFor(k("c", { ctrlKey: true }), false)).toBe("copy");
    expect(actionFor(k("C", { ctrlKey: true, shiftKey: true }), false)).toBe(null);
    expect(actionFor(k("Escape"), false)).toBe("hide");
    expect(actionFor(k("ArrowDown"), false)).toBe("down");
    expect(actionFor(k("ArrowUp"), false)).toBe("up");
    expect(actionFor(k("PageDown"), false)).toBe("pageDown");
    expect(actionFor(k(",", { ctrlKey: true }), false)).toBe("settings");
    expect(actionFor(k("a"), false)).toBe(null);
  });
  it("leaves Ctrl+C to the text field when text is selected in it", () => {
    expect(actionFor(k("c", { ctrlKey: true }), true)).toBe(null);
  });
  it("swallows the browser's reload and print keys", () => {
    expect(actionFor(k("F5"), false)).toBe("block");
    expect(actionFor(k("F5", { ctrlKey: true }), false)).toBe("block");
    expect(actionFor(k("r", { ctrlKey: true }), false)).toBe("block");
    expect(actionFor(k("R", { ctrlKey: true, shiftKey: true }), false)).toBe("block");
    expect(actionFor(k("p", { ctrlKey: true }), false)).toBe("block");
    expect(actionFor(k("BrowserRefresh"), false)).toBe("block");
  });
});

describe("keys_by_focus", () => {
  it("acts on the selected file only from the search field", () => {
    // on a focused button, Enter presses the button (the browser's own action)
    expect(actionFor(k("Enter"), false, false)).toBe(null);
    expect(actionFor(k("Enter", { ctrlKey: true }), false, false)).toBe(null);
    expect(actionFor(k("c", { ctrlKey: true }), false, false)).toBe(null);
    // the rest work wherever focus is
    expect(actionFor(k("Escape"), false, false)).toBe("hide");
    expect(actionFor(k("ArrowDown"), false, false)).toBe("down");
    expect(actionFor(k(",", { ctrlKey: true }), false, false)).toBe("settings");
    // from the field: as before
    expect(actionFor(k("Enter"), false, true)).toBe("open");
    expect(actionFor(k("c", { ctrlKey: true }), false, true)).toBe("copy");
  });
  it("jumps to the first and last result with Ctrl+Home and Ctrl+End", () => {
    expect(actionFor(k("Home", { ctrlKey: true }), false)).toBe("first");
    expect(actionFor(k("End", { ctrlKey: true }), false)).toBe("last");
    // plain Home and End move the caret in the field
    expect(actionFor(k("Home"), false)).toBe(null);
    expect(actionFor(k("End"), false)).toBe(null);
    expect(actionFor(k("PageUp"), false)).toBe("pageUp");
  });
  it("sends typed characters to the field, but Space on a button presses it", () => {
    expect(typesIntoField(k("a"), true)).toBe(true);
    expect(typesIntoField(k("Ş"), true)).toBe(true);
    expect(typesIntoField(k(" "), false)).toBe(true);
    expect(typesIntoField(k(" "), true)).toBe(false);
    expect(typesIntoField(k("Enter"), false)).toBe(false);
    expect(typesIntoField(k("ArrowDown"), false)).toBe(false);
    expect(typesIntoField(k("c", { ctrlKey: true }), false)).toBe(false);
  });
});

describe("page_size", () => {
  it("moves by the rows that are visible", () => {
    // the launcher's list: 473 px of rows 47 px tall shows 10
    expect(pageSize(473, 47)).toBe(10);
    expect(pageSize(470, 47)).toBe(10);
    expect(pageSize(469, 47)).toBe(9);
    expect(pageSize(20, 47)).toBe(1);
    expect(pageSize(400, 0)).toBe(1);
  });
});

describe("tab_cycle", () => {
  it("wraps from the last element back to the field, and the other way", () => {
    const items = ["q", "open", "reveal", "copy"];
    expect(cycleFocus(items, "q", false)).toBe("open");
    expect(cycleFocus(items, "copy", false)).toBe("q");
    expect(cycleFocus(items, "q", true)).toBe("copy");
    expect(cycleFocus(items, null, false)).toBe("q");
    expect(cycleFocus(items, "body", true)).toBe("copy");
    expect(cycleFocus([], "q", false)).toBe(undefined);
  });
});

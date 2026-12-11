export type Action =
  | "open"
  | "reveal"
  | "copy"
  | "hide"
  | "up"
  | "down"
  | "pageUp"
  | "pageDown"
  | "first"
  | "last"
  | "settings"
  | "block";

interface Key {
  key: string;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}

/**
 * The launcher action for a key press; `null` leaves it to the focused
 * element. Enter, Ctrl+Enter and Ctrl+C act on the selected file only
 * while the search field has focus (`inField`): on a focused button,
 * Enter and Space press that button.
 */
export function actionFor(e: Key, textSelected: boolean, inField = true): Action | null {
  const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
  const ctrlOnly = e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
  switch (e.key) {
    case "Enter":
      if (!inField) return null;
      return plain ? "open" : ctrlOnly ? "reveal" : null;
    case "Escape":
      return "hide";
    case "ArrowDown":
      return plain ? "down" : null;
    case "ArrowUp":
      return plain ? "up" : null;
    case "PageDown":
      return plain ? "pageDown" : null;
    case "PageUp":
      return plain ? "pageUp" : null;
    // plain Home and End move the caret in the field
    case "Home":
      return ctrlOnly ? "first" : null;
    case "End":
      return ctrlOnly ? "last" : null;
    case ",":
      return ctrlOnly ? "settings" : null;
    // the WebView's own reload and print: a reload would restart the page
    // mid-run, so they do nothing here
    case "F5":
    case "BrowserRefresh":
      return "block";
  }
  const ch = e.key.toLowerCase();
  if (e.ctrlKey && !e.altKey && !e.metaKey && (ch === "r" || ch === "p")) return "block";
  if (ctrlOnly && ch === "c" && !textSelected && inField) return "copy";
  return null;
}

/** Rows that fit in a list `height` px tall: what Page Up/Down move by. */
export function pageSize(height: number, rowHeight: number): number {
  if (!(rowHeight > 0)) return 1;
  return Math.max(1, Math.floor(height / rowHeight));
}

/** The next element for Tab (`back`: Shift+Tab), wrapping at both ends;
 *  from outside the list, the first (or last) one. */
export function cycleFocus<T>(items: T[], current: T | null, back: boolean): T | undefined {
  if (!items.length) return undefined;
  const i = current === null ? -1 : items.indexOf(current);
  if (i < 0) return back ? items[items.length - 1] : items[0];
  return items[(i + (back ? -1 : 1) + items.length) % items.length];
}

/** A key that types a character, pressed while focus is outside the
 *  search field: it goes to the field. Space on a button presses it. */
export function typesIntoField(e: Key, onButton: boolean): boolean {
  if (e.ctrlKey || e.altKey || e.metaKey) return false;
  if ([...e.key].length !== 1) return false;
  return !(onButton && e.key === " ");
}

/** "?" typed into the empty search field shows the keyboard shortcuts
 *  (no Windows file name can contain "?", so it never hides a search). */
export function isHelpQuery(q: string): boolean {
  return q.trim() === "?";
}

import { hotkeyLabel } from "./hotkey";
import { t, type Key, type Lang } from "./i18n";
import type { Action } from "./keys";
import { esc } from "./render";

export interface Shortcut {
  /** Key combinations, as shown on the key caps. */
  keys: string[];
  does: Key;
  /** What keys.ts does for each combination (tests/shortcuts.test.ts
   *  checks the list against it); none for keys handled elsewhere. */
  actions?: Action[];
}

/** The launcher's keys, in the order a new user needs them. `hotkey` is
 *  the show/hide shortcut from Settings. */
export function shortcuts(hotkey: string, lang: Lang): Shortcut[] {
  return [
    { keys: [hotkeyLabel(hotkey, lang)], does: "scToggle" },
    { keys: ["↑", "↓"], does: "scMove", actions: ["up", "down"] },
    { keys: ["Page Up", "Page Down"], does: "scPage", actions: ["pageUp", "pageDown"] },
    { keys: ["Ctrl+Home", "Ctrl+End"], does: "scEnds", actions: ["first", "last"] },
    { keys: ["Enter"], does: "scOpen", actions: ["open"] },
    { keys: ["Ctrl+Enter"], does: "reveal", actions: ["reveal"] },
    { keys: ["Ctrl+C"], does: "copy", actions: ["copy"] },
    { keys: ["Tab"], does: "scTab" },
    { keys: ["Ctrl+,"], does: "settings", actions: ["settings"] },
    { keys: ["Esc"], does: "scHide", actions: ["hide"] },
    { keys: ["?"], does: "scHelp" },
  ];
}

/** The list as markup: key caps, then what they do. */
export function shortcutsHtml(hotkey: string, lang: Lang): string {
  return (
    `<ul class="sc">` +
    shortcuts(hotkey, lang)
      .map(
        (s) =>
          `<li><span class="ks">${s.keys.map((k) => `<span class="k">${esc(k)}</span>`).join("")}</span>` +
          `<span>${esc(t(lang, s.does))}</span></li>`,
      )
      .join("") +
    `</ul>`
  );
}

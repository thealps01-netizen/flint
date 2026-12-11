import { t, type Lang } from "./i18n";
import { esc } from "./render";

/** What the list area shows. */
export type View = "results" | "hint" | "welcome" | "noresults" | "help";

export interface FooterItem {
  keys: string;
  label: string;
}

/**
 * The footer's key hints for what the window shows. With results, the
 * panel's buttons carry Open, Show in folder and Copy path with their
 * keys, so the footer does not repeat them; without results nothing can
 * be opened, and Enter is offered only when it runs the suggested search.
 */
export function footerItems(view: View, lang: Lang, suggestion: string | null = null): FooterItem[] {
  const always = [
    { keys: "Ctrl+,", label: t(lang, "settings") },
    { keys: "Esc", label: t(lang, "close") },
  ];
  if (view === "results") return [{ keys: "↑↓", label: t(lang, "navigate") }, ...always];
  const enter = view === "noresults" && suggestion ? [{ keys: "Enter", label: t(lang, "tryShorter", suggestion) }] : [];
  return [...enter, ...always];
}

export function footerHtml(items: FooterItem[]): string {
  return items.map((x) => `<span><span class="k">${esc(x.keys)}</span><span>${esc(x.label)}</span></span>`).join("");
}

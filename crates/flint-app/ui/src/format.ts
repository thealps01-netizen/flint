import type { Lang } from "./i18n";
import { t } from "./i18n";

const loc = (lang: Lang) => (lang === "tr" ? "tr-TR" : "en-US");

/** Bytes as the sketch shows them: "512 B", "48 KB", "1.2 MB". */
export function formatSize(bytes: number, lang: Lang): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = bytes;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  // bytes and kilobytes whole; larger units keep one decimal under 100
  const digits = u >= 2 && v < 100 ? 1 : 0;
  const n = new Intl.NumberFormat(loc(lang), { maximumFractionDigits: digits }).format(v);
  return `${n} ${units[u]}`;
}

/** A folder's entry count (the app counts up to 10,000). */
export function formatItems(n: number, lang: Lang): string {
  const num = new Intl.NumberFormat(loc(lang)).format(n);
  if (n >= 10000) return t(lang, "itemsMany", num);
  return t(lang, n === 1 ? "item" : "items", num);
}

const cap = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1);

/** In sentence case: "Just now", "2 hours ago", "Yesterday", "3 days ago",
 *  "Oct 14", "2024". */
export function formatDate(unixSecs: number, nowMs: number, lang: Lang): string {
  if (!unixSecs) return "";
  const then = new Date(unixSecs * 1000);
  const now = new Date(nowMs);
  const secs = Math.max(0, Math.floor(nowMs / 1000) - unixSecs);
  // "auto" only for yesterday ("Yesterday", "Dün"): for two days it would
  // say "evvelsi gün" in Turkish, where "2 gün önce" is the plain form
  const rtf = new Intl.RelativeTimeFormat(loc(lang), { numeric: "always" });
  const named = new Intl.RelativeTimeFormat(loc(lang), { numeric: "auto" });
  if (secs < 60) return t(lang, "justNow");
  if (secs < 3600) return cap(rtf.format(-Math.floor(secs / 60), "minute"));
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
  const days = day(now) - day(then);
  if (days <= 0) return cap(rtf.format(-Math.floor(secs / 3600), "hour"));
  if (days === 1) return cap(named.format(-1, "day"));
  if (days < 7) return cap(rtf.format(-days, "day"));
  if (then.getFullYear() === now.getFullYear()) {
    return new Intl.DateTimeFormat(loc(lang), { month: "short", day: "numeric" }).format(then).replace(".", "");
  }
  return String(then.getFullYear());
}

/**
 * A number with the Turkish possessive suffix, as in "1.234 sonuçtan
 * 50'si": the suffix follows how the number is read aloud (elli → 50'si,
 * kırk → 40'ı, üç → 3'ü). `text` is the number as shown.
 */
export function trPossessive(n: number, text = String(n)): string {
  // the word the number ends in, read aloud, decides the vowel
  const ones = ["", "i", "si", "ü", "ü", "i", "sı", "si", "i", "u"];
  const tens = ["", "u", "si", "u", "ı", "si", "ı", "i", "i", "ı"];
  let s: string;
  if (n % 10) s = ones[n % 10];
  else if (n % 100) s = tens[(n % 100) / 10];
  else if (n % 1000) s = "ü"; // yüz
  else if (n % 1e6) s = "i"; // bin
  else if (n % 1e9) s = "u"; // milyon
  else s = "ı"; // milyar, sıfır
  return `${text}'${s}`;
}

import { formatDate, formatItems, formatSize, trPossessive } from "./format";
import { findWords, holds, queryWords, segments, type Segment } from "./highlight";
import { t, type Lang } from "./i18n";

/** One search result as the app sends it (protocol `WireHit`). */
export interface Hit {
  path: string;
  name: string;
  is_dir: boolean;
  typo: boolean;
  highlights: [number, number][];
  last_change: number;
  score: number;
}

export interface Details {
  size: number | null;
  modified: number | null;
  typeName: string;
  items: number | null;
}

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]);

/** The folder part of a full path ("C:\Users\x\a.txt" → "C:\Users\x"). */
export function folderOf(path: string): string {
  const i = path.lastIndexOf("\\");
  if (i < 0) return "";
  return i === 2 && path[1] === ":" ? path.slice(0, 3) : path.slice(0, i);
}

/** Matched parts as markup: bold for a match, a dotted underline for a
 *  close match (a typo the engine forgave). `fmt` escapes plain text. */
function marked(segs: Segment[], typo: boolean, fmt: (s: string) => string = esc): string {
  return segs
    .map((s) => (!s.hit ? fmt(s.text) : typo ? `<span class="ty">${fmt(s.text)}</span>` : `<b>${fmt(s.text)}</b>`))
    .join("");
}

/** `segs` split at UTF-16 offset `at`. */
function splitAt(segs: Segment[], at: number): [Segment[], Segment[]] {
  const a: Segment[] = [];
  const b: Segment[] = [];
  let pos = 0;
  for (const s of segs) {
    const end = pos + s.text.length;
    if (end <= at) a.push(s);
    else if (pos >= at) b.push(s);
    else {
      a.push({ text: s.text.slice(0, at - pos), hit: s.hit });
      b.push({ text: s.text.slice(at - pos), hit: s.hit });
    }
    pos = end;
  }
  return [a, b];
}

/** Where a file's extension starts (its dot); the name's length if none. */
function extStart(name: string, isDir: boolean): number {
  const dot = isDir ? -1 : name.lastIndexOf(".");
  return dot > 0 ? dot : name.length;
}

const MARK = /\p{M}/u;

/**
 * Where a long name is cut for the ellipsis in its middle: the tail after
 * the cut always shows, with the extension and a few letters before it.
 * 0: no tail.
 */
export function tailStart(name: string, isDir: boolean): number {
  const ext = extStart(name, isDir);
  let cut = ext < name.length ? Math.max(ext - 6, name.length - 24) : name.length - 8;
  // never between a letter and its accent, or inside a surrogate pair
  while (cut > 0 && cut < name.length && (MARK.test(name[cut]) || /[\udc00-\udfff]/.test(name[cut]))) cut--;
  return Math.max(0, cut);
}

/** A row's name: a head that ellipsizes and a tail that never does, so a
 *  long name loses its middle and keeps its extension. */
export function nameHtml(h: Hit): string {
  const segs = segments(h.name, h.highlights);
  const cut = tailStart(h.name, h.is_dir);
  if (cut <= 0) return `<span class="nh">${marked(segs, h.typo)}</span>`;
  const [head, tail] = splitAt(segs, cut);
  return `<span class="nh">${marked(head, h.typo)}</span><span class="nt">${marked(tail, h.typo)}</span>`;
}

/** The panel's name: it wraps after _ - and . in the name, never inside
 *  the extension. */
export function panelNameHtml(h: Hit): string {
  const wbr = (s: string) => esc(s).replace(/([_.-])/g, "$1<wbr>");
  const [stem, ext] = splitAt(segments(h.name, h.highlights), extStart(h.name, h.is_dir));
  const e = marked(ext, h.typo);
  return marked(stem, h.typo, wbr) + (e ? `<span class="ext">${e}</span>` : "");
}

/** A row's folder longer than this many characters is shortened. */
export const PATH_BUDGET = 56;

/**
 * A row's folder line: whole when short, else the drive, "…" and the last
 * two folders, plus any folder a query word matched. Each of `words`
 * found in the folder (ignoring case and accents) is highlighted.
 */
export function pathHtml(folder: string, words: string[] = [], budget = PATH_BUDGET): string {
  const ranges = findWords(folder, words);
  const parts = folder.split("\\");
  const starts: number[] = [];
  parts.reduce((at, p) => (starts.push(at), at + p.length + 1), 0);
  const hitIn = (i: number) => ranges.some(([a, b]) => a < starts[i] + parts[i].length && b > starts[i]);
  const keep = (i: number) => folder.length <= budget || i === 0 || i >= parts.length - 2 || hitIn(i);
  const out: string[] = [];
  parts.forEach((p, i) => {
    if (keep(i)) {
      const local = ranges.map(([a, b]) => [a - starts[i], b - starts[i]] as [number, number]);
      out.push(marked(segments(p, local), false));
    } else if (keep(i - 1)) out.push("…");
  });
  return out.join("\\");
}

/** Query words the name does not hold: the folder must have matched them. */
export function folderWords(h: Hit, query: string): string[] {
  return queryWords(query).filter((w) => !holds(h.name, w));
}

export function iconUrl(path: string, isDir: boolean, px: number): string {
  // WebView2 maps a custom scheme to http(s)://<scheme>.localhost
  const scheme = location.protocol === "https:" ? "https" : "http";
  return `${scheme}://flinticon.localhost/${encodeURIComponent(path)}?dir=${isDir ? 1 : 0}&px=${px}`;
}

const GLYPH_FILE =
  '<svg class="i g" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM14 3v5h5"/></svg>';
const GLYPH_DIR =
  '<svg class="i g" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
/** "Opened often": rising bars (how often), not a clock (when). */
const OFTEN =
  '<span class="often" title="{0}"><svg class="i" viewBox="0 0 24 24" data-often role="img" aria-label="{0}"><path d="M6 19v-4M12 19V11M18 19V6"/></svg></span>';

/**
 * The icon box: a neutral glyph that the real shell icon covers once it
 * loads (the box is the same size either way, so rows never shift).
 */
export function iconBox(h: Hit, px: number, key: string = h.path): string {
  return `<div class="t">${h.is_dir ? GLYPH_DIR : GLYPH_FILE}<img alt="" width="${px}" height="${px}" loading="lazy" decoding="async" data-key="${esc(`${key}|${px}`)}" data-src="${esc(iconUrl(h.path, h.is_dir, px))}"></div>`;
}

/** The modified time rows and the panel both show: the file's own once
 *  its details are read, the index's until then. */
export function modifiedOf(h: Hit, d: Details | null | undefined): number {
  return d?.modified || h.last_change || 0;
}

/** A result row. Size (and the file's own date) fill in from `details`. */
export function rowHtml(
  h: Hit,
  i: number,
  selected: boolean,
  often: boolean,
  lang: Lang,
  iconKey?: string,
  query = "",
  d: Details | null = null,
): string {
  const date = formatDate(modifiedOf(h, d), Date.now(), lang);
  const folder = folderOf(h.path);
  const tag = h.typo
    ? `<span class="tag" title="${esc(t(lang, "closeMatchHint"))}">${esc(t(lang, "closeMatch"))}</span>`
    : "";
  return (
    `<div class="r${selected ? " s" : ""}" role="option" id="opt-${i}" aria-selected="${selected}" data-i="${i}">` +
    iconBox(h, 32, iconKey) +
    `<div class="m"><div class="n" title="${esc(h.name)}"><span class="nm">${nameHtml(h)}</span>${
      often ? OFTEN.replaceAll("{0}", esc(t(lang, "openedOften"))) : ""
    }${tag}</div>` +
    `<div class="p" title="${esc(folder)}">${pathHtml(folder, folderWords(h, query))}</div></div>` +
    `<div class="d"><span data-size>${d ? esc(sizeText(d, lang)) : ""}</span><span class="dd" data-date>${esc(date)}</span></div></div>`
  );
}

/** The last line of a list cut at `shown` of `total` matches. */
export function moreHtml(shown: number, total: number, lang: Lang): string {
  const nf = new Intl.NumberFormat(lang === "tr" ? "tr-TR" : "en-US");
  const n = lang === "tr" ? trPossessive(shown, nf.format(shown)) : nf.format(shown);
  return `<div class="more" aria-hidden="true">${esc(t(lang, "showingOf", n, nf.format(total)))}</div>`;
}

/** Size column text for a row from its details. */
export function sizeText(d: Details, lang: Lang): string {
  if (d.items !== null) return formatItems(d.items, lang);
  return d.size === null ? "" : formatSize(d.size, lang);
}

/** A path for a wrapping block: each folder name (with its "\") stays
 *  whole, and lines break only between them. */
const wrapPath = (p: string) =>
  p
    .split("\\")
    .map((s, i, all) => `<span class="ps">${esc(i < all.length - 1 ? `${s}\\` : s)}</span>`)
    .join("<wbr>");

export function detailsHtml(h: Hit, d: Details | null, often: boolean, lang: Lang, iconKey?: string): string {
  const rows: [string, string][] = [];
  if (d?.typeName) rows.push([t(lang, "type"), d.typeName]);
  if (d && d.items !== null) rows.push([t(lang, "contents"), formatItems(d.items, lang)]);
  else if (d && d.size !== null) rows.push([t(lang, "size"), formatSize(d.size, lang)]);
  const modified = modifiedOf(h, d);
  if (modified) rows.push([t(lang, "modified"), formatDate(modified, Date.now(), lang)]);
  if (often) rows.push([t(lang, "usage"), t(lang, "openedOften")]);
  if (h.typo) rows.push([t(lang, "match"), t(lang, "closeMatch")]);
  return (
    `<div class="dh">${iconBox(h, 48, iconKey)}<div><div class="dn">${panelNameHtml(h)}</div><div class="dp">${wrapPath(folderOf(h.path))}</div></div></div>` +
    `<dl>${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>`
  );
}

import { describe, expect, it } from "vitest";
import { detailsHtml, folderOf, moreHtml, pathHtml, rowHtml, tailStart, type Hit } from "../src/render";
import { findWords } from "../src/highlight";
import { trPossessive } from "../src/format";

const hit = (name: string) => ({
  path: "C:\\Users\\x\\" + name,
  name,
  is_dir: false,
  typo: false,
  highlights: [[0, 3]] as [number, number][],
  last_change: 0,
  score: 1,
});

describe("long_name_row_layout", () => {
  it("keeps one row structure whatever the name length", () => {
    const host = document.createElement("div");
    host.innerHTML = rowHtml(hit("a".repeat(400) + ".txt"), 0, false, false, "en");
    const row = host.firstElementChild as HTMLElement;
    expect(row.classList.contains("r")).toBe(true);
    expect(row.getAttribute("role")).toBe("option");
    expect(row.id).toBe("opt-0");
    // name and path are single lines that ellipsize (CSS class .n / .p)
    expect(row.querySelector(".n")).not.toBeNull();
    expect(row.querySelector(".p")!.textContent).toBe("C:\\Users\\x");
    // the icon box is reserved before the icon loads
    expect(row.querySelector(".t img")?.getAttribute("width")).toBe("32");
  });
  it("escapes names", () => {
    const host = document.createElement("div");
    host.innerHTML = detailsHtml(hit("<b>x</b>.txt"), null, false, "en");
    expect(host.querySelector(".dn b b")).toBeNull();
    // the folder wraps only after its separators: each folder name stays
    // whole (no break at a hyphen inside "ABAP-Performans")
    const dp = host.querySelector(".dp")!;
    expect([...dp.querySelectorAll(".ps")].map((s) => s.textContent)).toEqual(["C:\\", "Users\\", "x"]);
    expect(dp.querySelectorAll("wbr").length).toBe(2);
    expect(dp.textContent).toBe("C:\\Users\\x");
  });
  it("escapes names in rows", () => {
    const host = document.createElement("div");
    host.innerHTML = rowHtml(hit("<img src=x onerror=alert(1)>.txt"), 1, true, true, "en");
    expect(host.querySelector(".n img")).toBeNull();
    expect(host.firstElementChild!.getAttribute("aria-selected")).toBe("true");
    expect(host.querySelector("[data-often]")).not.toBeNull();
  });
});

describe("folderOf", () => {
  it("keeps the root of a drive", () => {
    expect(folderOf("C:\\a.txt")).toBe("C:\\");
    expect(folderOf("C:\\Users\\x\\a.txt")).toBe("C:\\Users\\x");
    expect(folderOf("a.txt")).toBe("");
  });
});

describe("icon_keys", () => {
  it("rows and the panel carry the icon key with their size", () => {
    const host = document.createElement("div");
    host.innerHTML = rowHtml(hit("a.pdf"), 0, false, false, "en", ".pdf");
    expect(host.querySelector("img")!.dataset.key).toBe(".pdf|32");
    host.innerHTML = detailsHtml(hit("a.pdf"), null, false, "en", ".pdf");
    expect(host.querySelector("img")!.dataset.key).toBe(".pdf|48");
  });
});

const at = (path: string, over: Partial<Hit> = {}): Hit => {
  const name = path.slice(path.lastIndexOf("\\") + 1);
  return { path, name, is_dir: false, typo: false, highlights: [], last_change: 0, score: 1, ...over };
};
const row = (h: Hit, query = "", lang: "en" | "tr" = "en", d: Parameters<typeof rowHtml>[7] = null) => {
  const host = document.createElement("div");
  host.innerHTML = rowHtml(h, 0, false, false, lang, undefined, query, d);
  return host.firstElementChild as HTMLElement;
};

describe("middle_ellipsis", () => {
  it("keeps the extension in a tail that never ellipsizes", () => {
    const name = "Musteri sunumu ve yillik degerlendirme raporu son hali v12.pptx";
    const r = row(at("C:\\x\\" + name));
    const tail = r.querySelector(".nt")!.textContent!;
    expect(tail.endsWith(".pptx")).toBe(true);
    expect(tail).toBe("li v12.pptx");
    expect(r.querySelector(".nh")!.textContent! + tail).toBe(name);
    // the full name and folder as tooltips
    expect(r.querySelector(".n")!.getAttribute("title")).toBe(name);
    expect(r.querySelector(".p")!.getAttribute("title")).toBe("C:\\x");
  });
  it("never cuts between a letter and its accent, and keeps folders whole", () => {
    expect(tailStart("abcdefgh.txt", false)).toBe(2);
    const n = "abcde\u0301fgh.txt"; // é written as e + combining accent
    expect(n[tailStart(n, false)]).not.toBe("\u0301");
    expect(tailStart("Raporlar_2026_arsivi", true)).toBe(12);
    expect(tailStart("a.b", false)).toBe(0);
  });
});

describe("typo_highlight", () => {
  it("marks a close match with dots and a tag, not in bold", () => {
    const h = at("D:\\Arsiv\\Rapro_eski.txt", { typo: true, highlights: [[0, 5]] });
    const r = row(h, "rapor");
    expect(r.querySelector(".n b")).toBeNull();
    // the name is split for its middle ellipsis: the mark goes on in the tail
    expect([...r.querySelectorAll(".n .ty")].map((x) => x.textContent).join("")).toBe("Rapro");
    expect(r.querySelector(".tag")!.textContent).toBe("Close match");
    expect(row(h, "rapor", "tr").querySelector(".tag")!.textContent).toBe("Yakın eşleşme");
    // an exact match stays bold, with no tag
    const exact = row(at("C:\\Rapor.txt", { highlights: [[0, 5]] }), "rapor");
    expect(exact.querySelector(".n b")!.textContent).toBe("Rapor");
    expect(exact.querySelector(".tag")).toBeNull();
    const host = document.createElement("div");
    host.innerHTML = detailsHtml(h, null, false, "en");
    expect(host.querySelector(".dn .ty")!.textContent).toBe("Rapro");
    expect(host.querySelector("dl")!.textContent).toContain("Close match");
  });
});

describe("folder_match", () => {
  it("highlights the folder a query word matched when the name does not hold it", () => {
    const r = row(at("D:\\Projeler\\Musteri-B\\raporlama\\sunum.key"), "rapor");
    expect(r.querySelector(".p b")!.textContent).toBe("rapor");
    // a word the name holds is not looked for in the folder
    const r2 = row(at("D:\\rapor\\Rapor.txt", { highlights: [[0, 5]] }), "rapor");
    expect(r2.querySelector(".p b")).toBeNull();
  });
  it("matches without case or accents", () => {
    expect(findWords("C:\\Belgeler\\Bütçe", ["butce"])).toEqual([[12, 17]]);
    expect(findWords("ISPARTA", ["ıspa"])).toEqual([[0, 4]]);
    expect(findWords("abc", ["x"])).toEqual([]);
  });
  it("shortens a long folder to the drive and the last two folders, keeping a matched one", () => {
    const f = "C:\\Users\\demo\\Documents\\Projeler 2026\\Musteri-A\\Teklifler\\Onaylanan";
    const text = (html: string) => Object.assign(document.createElement("div"), { innerHTML: html }).textContent;
    expect(text(pathHtml(f))).toBe("C:\\…\\Teklifler\\Onaylanan");
    expect(text(pathHtml(f, ["musteri"]))).toBe("C:\\…\\Musteri-A\\Teklifler\\Onaylanan");
    expect(pathHtml(f, ["musteri"])).toContain("<b>Musteri</b>-A");
    expect(text(pathHtml("C:\\Users\\demo"))).toBe("C:\\Users\\demo");
    expect(text(pathHtml("C:\\"))).toBe("C:\\");
  });
});

describe("panel_name_wrap", () => {
  it("may wrap after _ - . but never inside the extension", () => {
    const host = document.createElement("div");
    host.innerHTML = detailsHtml(at("C:\\Rapor_2026-Q3.final.xlsx"), null, false, "en");
    const dn = host.querySelector(".dn")!;
    expect(dn.querySelector(".ext")!.textContent).toBe(".xlsx");
    expect(dn.querySelector(".ext wbr")).toBeNull();
    expect(dn.querySelectorAll("wbr").length).toBe(3);
    expect(dn.textContent).toBe("Rapor_2026-Q3.final.xlsx");
  });
});

describe("one_modified_date", () => {
  it("row and panel show the same date, the file's own once read", () => {
    const now = Math.floor(Date.now() / 1000);
    const h = at("C:\\a.txt", { last_change: now - 400 * 86400 });
    const d = { size: 10, modified: now - 3 * 86400, typeName: "Text", items: null };
    const host = document.createElement("div");
    host.innerHTML = detailsHtml(h, d, false, "en");
    const panel = [...host.querySelectorAll("dt")].find((x) => x.textContent === "Modified")!.nextElementSibling!.textContent;
    expect(row(h, "", "en", d).querySelector("[data-date]")!.textContent).toBe(panel);
    // before the details arrive both show the index's date
    host.innerHTML = detailsHtml(h, null, false, "en");
    expect(host.querySelector("dd")!.textContent).toBe(row(h).querySelector("[data-date]")!.textContent);
  });
});

describe("cut_list", () => {
  it("says how many of how many are shown", () => {
    const host = document.createElement("div");
    host.innerHTML = moreHtml(50, 1234, "en");
    expect(host.textContent).toBe("Showing 50 of 1,234. Type more to narrow.");
    host.innerHTML = moreHtml(50, 1234, "tr");
    expect(host.textContent).toBe("1.234 sonuçtan 50'si gösteriliyor. Daraltmak için yazmaya devam edin.");
  });
  it("gives Turkish numbers the suffix they are read with", () => {
    const got = [50, 40, 3, 26, 30, 100, 1000, 9, 2_000_000].map((n) => trPossessive(n));
    expect(got).toEqual(["50'si", "40'ı", "3'ü", "26'sı", "30'u", "100'ü", "1000'i", "9'u", "2000000'u"]);
  });
});

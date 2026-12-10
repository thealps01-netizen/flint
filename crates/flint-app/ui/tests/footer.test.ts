import { describe, expect, it } from "vitest";
import { footerHtml, footerItems } from "../src/footer";

const keys = (items: { keys: string }[]) => items.map((x) => x.keys);

describe("footer_state", () => {
  it("leaves the panel's own actions out while results show", () => {
    const items = footerItems("results", "en");
    expect(keys(items)).toEqual(["↑↓", "Ctrl+,", "Esc"]);
    expect(items.map((x) => x.label)).toEqual(["Navigate", "Settings", "Close"]);
    expect(footerItems("results", "tr").map((x) => x.label)).toEqual(["Gezin", "Ayarlar", "Kapat"]);
  });
  it("offers nothing that cannot act when there is nothing to open", () => {
    for (const v of ["hint", "welcome", "noresults"] as const) {
      expect(keys(footerItems(v, "en"))).toEqual(["Ctrl+,", "Esc"]);
    }
  });
  it("offers Enter on no results only when it runs the suggested search", () => {
    const items = footerItems("noresults", "en", "butce 2019");
    expect(keys(items)).toEqual(["Enter", "Ctrl+,", "Esc"]);
    expect(items[0].label).toBe("Search for “butce 2019”");
    // a suggestion left from before does not show outside no results
    expect(keys(footerItems("hint", "en", "x"))).toEqual(["Ctrl+,", "Esc"]);
  });
  it("escapes what it shows", () => {
    const host = document.createElement("div");
    host.innerHTML = footerHtml(footerItems("noresults", "en", "<img src=x>"));
    expect(host.querySelector("img")).toBeNull();
    expect(host.querySelectorAll(".k").length).toBe(3);
  });
});

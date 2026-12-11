import { describe, expect, it } from "vitest";
import { EmptyView } from "../src/state";

describe("welcome_stays_for_the_opening_it_appeared_in", () => {
  it("is not replaced by the recent files that load right after it", () => {
    // "Show welcome again" cleared the flag; the user has history
    const v = new EmptyView();
    v.shown();
    expect(v.pick(false, true)).toBe("welcome");
    // the welcome marks itself seen, then the recent files arrive
    expect(v.pick(true, true)).toBe("welcome");
  });

  it("gives way to the recent files the next time the window opens", () => {
    const v = new EmptyView();
    v.shown();
    v.pick(false, true);
    v.shown();
    expect(v.pick(true, true)).toBe("recent");
  });

  it("shows the hint after the first run when there is no history", () => {
    const v = new EmptyView();
    v.shown();
    expect(v.pick(true, false)).toBe("hint");
  });
});

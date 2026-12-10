import { describe, expect, it } from "vitest";
import { failureFor } from "../src/errors";

describe("open_errors", () => {
  it("says what happened in plain words, by kind", () => {
    const gone = failureFor({ kind: "missing", message: "File no longer exists", folder: "C:\\x" }, "a.txt", "en");
    expect(gone).toEqual({ text: "“a.txt” is no longer there. It may have been moved or deleted.", folder: "C:\\x" });
    const denied = failureFor({ kind: "denied", message: "Access is denied", folder: null }, "a.txt", "tr");
    expect(denied.text).toBe("Windows, “a.txt” öğesine erişmenize izin vermedi.");
    expect(denied.text).not.toContain("Access is denied");
    expect(denied.folder).toBe(null);
  });
  it("keeps Windows' words only when nothing better fits", () => {
    const other = failureFor({ kind: "other", message: "No application is associated", folder: null }, "a.xyz", "en");
    expect(other.text).toBe("“a.xyz” could not be opened: No application is associated");
    // an error that is not structured (a crashed command) still shows
    expect(failureFor("boom", "a.txt", "en")).toEqual({ text: "“a.txt” could not be opened: boom", folder: null });
    expect(failureFor({ kind: "other", message: "busy", folder: null }, "a.txt", "en", true).text).toBe(
      "The path could not be copied: busy",
    );
  });
});

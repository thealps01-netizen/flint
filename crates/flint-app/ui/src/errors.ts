import { t, type Lang } from "./i18n";

/** How open, reveal and copy fail (the app's `ActError`). */
export interface ActError {
  kind: "missing" | "denied" | "other";
  message: string;
  /** The file's folder, when it still exists ("Show folder"). */
  folder: string | null;
}

export interface Failure {
  text: string;
  folder: string | null;
}

/** What the launcher says when acting on `name` failed with `e`: a plain
 *  sentence per kind; Windows' own words only when nothing better fits. */
export function failureFor(e: unknown, name: string, lang: Lang, copying = false): Failure {
  const err: ActError =
    typeof e === "object" && e !== null && "kind" in e
      ? (e as ActError)
      : { kind: "other", message: String(e), folder: null };
  if (copying) return { text: t(lang, "errCopy", err.message), folder: null };
  const text =
    err.kind === "missing"
      ? t(lang, "errMissing", name)
      : err.kind === "denied"
        ? t(lang, "errDenied", name)
        : t(lang, "errOther", name, err.message);
  return { text, folder: err.folder ?? null };
}

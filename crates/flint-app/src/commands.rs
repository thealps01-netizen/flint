//! The commands the launcher page calls. Thin: the work is in `shell`,
//! `history`, `icons` and `sources`.

use crate::history::History;
use crate::shell::ShellError;
use std::sync::Mutex;

/// Why an open, reveal or copy failed, as the launcher shows it: a plain
/// message per kind, and "Show folder" while `folder` still exists.
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActError {
    pub kind: ErrorKind,
    /// Windows' own words, for the log and the `Other` kind.
    pub message: String,
    /// The folder the file was in, when it still exists.
    pub folder: Option<String>,
}

#[derive(Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ErrorKind {
    /// The file is gone (moved or deleted).
    Missing,
    /// Windows did not allow it.
    Denied,
    Other,
}

impl ActError {
    pub fn new(path: &str, e: &ShellError) -> ActError {
        let kind = match e {
            ShellError::Missing => ErrorKind::Missing,
            ShellError::Denied => ErrorKind::Denied,
            ShellError::Failed(_) => ErrorKind::Other,
        };
        let folder = std::path::Path::new(path)
            .parent()
            .filter(|d| !d.as_os_str().is_empty() && d.is_dir())
            .map(|d| d.to_string_lossy().into_owned());
        ActError {
            kind,
            message: e.to_string(),
            folder,
        }
    }

    /// An error with no file behind it (the clipboard, the logs folder).
    pub fn other(message: impl Into<String>) -> ActError {
        ActError {
            kind: ErrorKind::Other,
            message: message.into(),
            folder: None,
        }
    }
}

/// Opens (or reveals) `path`; an open (`record`) is remembered for ranking,
/// a reveal is not. A file that is gone is forgotten and reported. Errors
/// are what the launcher shows.
pub fn act(
    path: &str,
    history: &Mutex<History>,
    run: impl FnOnce(&str) -> Result<(), ShellError>,
    now: u32,
    record: bool,
) -> Result<(), ActError> {
    let r = run(path);
    let Ok(mut h) = history.lock() else {
        return r.map_err(|e| ActError::new(path, &e));
    };
    match &r {
        Ok(()) if record => h.record_open(path, now),
        Ok(()) => return Ok(()),
        Err(ShellError::Missing) => h.forget(path),
        Err(e) => crate::log::line(format!("could not open {path}: {e}")),
    }
    if let Err(e) = h.save() {
        crate::log::line(format!("history not saved: {e}"));
    }
    r.map_err(|e| ActError::new(path, &e))
}

/// The rows for an empty search field: `paths` (best first) that still
/// exist and are not in an excluded folder, at most `max`. Network paths
/// are skipped: looking one up can stall the window for seconds.
pub fn recent_hits(
    paths: impl IntoIterator<Item = String>,
    max: usize,
    excluded: &[String],
) -> Vec<flint_indexer::protocol::WireHit> {
    let mut out = Vec::new();
    for path in paths {
        if out.len() >= max {
            break;
        }
        if path.starts_with(r"\\") || crate::settings::is_excluded(&path, excluded) {
            continue;
        }
        let Ok(meta) = std::fs::metadata(&path) else {
            continue;
        };
        let name = path
            .rsplit('\\')
            .next()
            .filter(|n| !n.is_empty())
            .unwrap_or(&path)
            .to_string();
        let last_change = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map_or(0, |d| d.as_secs() as u32);
        out.push(flint_indexer::protocol::WireHit {
            path,
            name,
            is_dir: meta.is_dir(),
            typo: false,
            highlights: Vec::new(),
            last_change,
            score: 0,
        });
    }
    out
}

/// `flinticon://localhost/<url-encoded path>?dir=1&px=32` → the path, the
/// folder flag and the size.
pub fn parse_icon_uri(path_and_query: &str) -> Option<(String, bool, u32)> {
    let (p, q) = path_and_query
        .split_once('?')
        .unwrap_or((path_and_query, ""));
    let path = percent_decode(p.trim_start_matches('/'))?;
    let mut is_dir = false;
    let mut px = 32;
    for kv in q.split('&') {
        match kv.split_once('=') {
            Some(("dir", v)) => is_dir = v == "1",
            Some(("px", v)) => px = v.parse().ok()?,
            _ => {}
        }
    }
    (!path.is_empty()).then_some((path, is_dir, px))
}

fn percent_decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = std::str::from_utf8(b.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// How "Enable full indexing" or "Turn off full indexing" ended.
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Enable {
    /// The service is installed and started (or stopped and removed).
    Done,
    /// The user said no to the administrator prompt (not an error).
    Declined,
}

/// Whether `dir` lies inside `program_files` (compared without case).
pub fn admin_only(dir: &std::path::Path, program_files: &std::path::Path) -> bool {
    let low = |p: &std::path::Path| p.to_string_lossy().trim_end_matches('\\').to_lowercase();
    low(dir).starts_with(&format!("{}\\", low(program_files)))
}

/// Windows' "The operation was cancelled by the user" (a declined UAC prompt).
pub const ERROR_CANCELLED: i32 = 1223;

/// Installs the FlintIndexer service with `flint-indexer.exe` from the
/// app's own folder, through one administrator prompt. `run_elevated`
/// starts a program as administrator and returns its exit code.
///
/// The program run as administrator (and installed as a LocalSystem
/// service) is whatever sits next to `flint.exe`, so it is run only from
/// inside `program_files`, which only administrators can change (the
/// installer refuses any other folder). Elsewhere (an unzipped copy, a
/// download) any program of the user could swap the file before the
/// prompt. `None` skips the check: debug builds only.
pub fn enable_full_indexing(
    app_exe: &std::path::Path,
    program_files: Option<&std::path::Path>,
    run_elevated: impl FnOnce(&std::path::Path, &str) -> std::io::Result<u32>,
) -> Result<Enable, String> {
    let indexer = admin_indexer(app_exe, program_files, "turned on")?;
    match run_elevated(&indexer, "install-service") {
        Ok(0) => Ok(Enable::Done),
        Ok(code) => Err(format!(
            "The service could not be installed (exit code {code}). Details: %LOCALAPPDATA%\\Flint\\logs"
        )),
        Err(e) if e.raw_os_error() == Some(ERROR_CANCELLED) => Ok(Enable::Declined),
        Err(e) => Err(format!("The service could not be installed: {e}")),
    }
}

/// Stops and removes the FlintIndexer service and its saved index
/// (every account's file names) through one administrator prompt, the
/// same way [`enable_full_indexing`] installs it: Flint goes back to
/// Basic mode.
pub fn disable_full_indexing(
    app_exe: &std::path::Path,
    program_files: Option<&std::path::Path>,
    run_elevated: impl FnOnce(&std::path::Path, &str) -> std::io::Result<u32>,
) -> Result<Enable, String> {
    let indexer = admin_indexer(app_exe, program_files, "turned off")?;
    match run_elevated(&indexer, "uninstall-service") {
        Ok(0) => Ok(Enable::Done),
        Ok(code) => Err(format!(
            "The service could not be removed (exit code {code}). Details: %LOCALAPPDATA%\\Flint\\logs"
        )),
        Err(e) if e.raw_os_error() == Some(ERROR_CANCELLED) => Ok(Enable::Declined),
        Err(e) => Err(format!("The service could not be removed: {e}")),
    }
}

/// "Restart indexer" (the service stopped): starts the FlintIndexer
/// service again through one administrator prompt, the same way
/// [`enable_full_indexing`] does (`install-service` registers it again if
/// it is gone and starts it).
pub fn start_service(
    app_exe: &std::path::Path,
    program_files: Option<&std::path::Path>,
    run_elevated: impl FnOnce(&std::path::Path, &str) -> std::io::Result<u32>,
) -> Result<Enable, String> {
    let indexer = admin_indexer(app_exe, program_files, "restarted")?;
    match run_elevated(&indexer, "install-service") {
        Ok(0) => Ok(Enable::Done),
        Ok(code) => Err(format!(
            "The indexer could not be started (exit code {code}). Details: %LOCALAPPDATA%\\Flint\\logs"
        )),
        Err(e) if e.raw_os_error() == Some(ERROR_CANCELLED) => Ok(Enable::Declined),
        Err(e) => Err(format!("The indexer could not be started: {e}")),
    }
}

/// `flint-indexer.exe` beside the app, when it may be run as
/// administrator (see [`enable_full_indexing`]); `what` ends the message
/// of a copy outside Program Files.
fn admin_indexer(
    app_exe: &std::path::Path,
    program_files: Option<&std::path::Path>,
    what: &str,
) -> Result<std::path::PathBuf, String> {
    let dir = app_exe.parent().unwrap_or(std::path::Path::new("."));
    if let Some(pf) = program_files
        && !admin_only(dir, pf)
    {
        return Err(format!(
            "Full indexing can be {what} only for Flint installed in {} (this copy runs from {}). Install Flint with its installer.",
            pf.display(),
            dir.display()
        ));
    }
    let indexer = dir.join("flint-indexer.exe");
    if !indexer.is_file() {
        return Err(format!(
            "flint-indexer.exe was not found in {}. Reinstall Flint to change full indexing.",
            dir.display()
        ));
    }
    Ok(indexer)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn full_indexing_runs_nothing_from_a_folder_users_can_change() {
        // the program run as administrator must sit where only
        // administrators can write: Program Files
        let pf = std::path::Path::new(r"C:\Program Files");
        let mut ran = false;
        for exe in [
            r"D:\Apps\Flint\flint.exe",
            r"C:\Users\x\Downloads\Flint\flint.exe",
            r"C:\Program Files Evil\Flint\flint.exe",
            r"C:\flint.exe",
        ] {
            let r = enable_full_indexing(std::path::Path::new(exe), Some(pf), |_, _| {
                ran = true;
                Ok(0)
            });
            assert!(r.unwrap_err().contains("Program Files"), "{exe}");
        }
        assert!(!ran);
        assert!(admin_only(
            std::path::Path::new(r"c:\PROGRAM FILES\Flint"),
            pf
        ));
        assert!(admin_only(
            std::path::Path::new(r"C:\Program Files\Tools\Flint"),
            pf
        ));
        assert!(!admin_only(std::path::Path::new(r"C:\Program Files"), pf));
    }

    #[test]
    fn enable_full_indexing_without_indexer_reports() {
        let dir = std::env::temp_dir().join(format!("flint-enable-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let exe = dir.join("flint.exe");
        let mut ran = false;
        let err = enable_full_indexing(&exe, Some(&std::env::temp_dir()), |_, _| {
            ran = true;
            Ok(0)
        })
        .unwrap_err();
        assert!(!ran, "nothing is started without the indexer");
        assert!(
            err.contains("flint-indexer.exe") && err.contains(&dir.display().to_string()),
            "{err}"
        );
        // with the indexer beside the app: the outcomes
        std::fs::write(dir.join("flint-indexer.exe"), b"").unwrap();
        let mut seen = None;
        let r = enable_full_indexing(&exe, Some(&std::env::temp_dir()), |p, args| {
            seen = Some((p.to_path_buf(), args.to_string()));
            Ok(0)
        });
        assert_eq!(r, Ok(Enable::Done));
        assert_eq!(
            seen,
            Some((dir.join("flint-indexer.exe"), "install-service".to_string()))
        );
        let declined = enable_full_indexing(&exe, Some(&std::env::temp_dir()), |_, _| {
            Err(std::io::Error::from_raw_os_error(ERROR_CANCELLED))
        });
        assert_eq!(declined, Ok(Enable::Declined));
        let failed =
            enable_full_indexing(&exe, Some(&std::env::temp_dir()), |_, _| Ok(2)).unwrap_err();
        assert!(failed.contains("exit code 2"), "{failed}");
        let other = enable_full_indexing(&exe, Some(&std::env::temp_dir()), |_, _| {
            Err(std::io::Error::from_raw_os_error(2))
        })
        .unwrap_err();
        assert!(!other.is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn disable_full_indexing_removes_the_service_the_same_way() {
        let pf = std::path::Path::new(r"C:\Program Files");
        let mut ran = false;
        let r = disable_full_indexing(
            std::path::Path::new(r"D:\Apps\Flint\flint.exe"),
            Some(pf),
            |_, _| {
                ran = true;
                Ok(0)
            },
        );
        assert!(
            r.unwrap_err().contains("turned off only"),
            "nothing runs outside Program Files"
        );
        assert!(!ran);
        let dir = std::env::temp_dir().join(format!("flint-disable-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let exe = dir.join("flint.exe");
        std::fs::write(dir.join("flint-indexer.exe"), b"").unwrap();
        let mut seen = None;
        let r = disable_full_indexing(&exe, Some(&std::env::temp_dir()), |p, args| {
            seen = Some((p.to_path_buf(), args.to_string()));
            Ok(0)
        });
        assert_eq!(r, Ok(Enable::Done));
        assert_eq!(
            seen,
            Some((
                dir.join("flint-indexer.exe"),
                "uninstall-service".to_string()
            ))
        );
        let declined = disable_full_indexing(&exe, Some(&std::env::temp_dir()), |_, _| {
            Err(std::io::Error::from_raw_os_error(ERROR_CANCELLED))
        });
        assert_eq!(declined, Ok(Enable::Declined));
        let failed =
            disable_full_indexing(&exe, Some(&std::env::temp_dir()), |_, _| Ok(4)).unwrap_err();
        assert!(
            failed.contains("could not be removed") && failed.contains("exit code 4"),
            "{failed}"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn history(tag: &str) -> Mutex<History> {
        let d = std::env::temp_dir().join(format!("flint-cmd-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        Mutex::new(History::load(&d.join("h.json")))
    }

    #[test]
    fn open_records_the_file() {
        let h = history("open");
        assert_eq!(
            act(r"C:\a.txt", &h, |_| Ok(()), 1_800_000_000, true),
            Ok(())
        );
        assert_eq!(h.lock().unwrap().len(), 1);
    }

    #[test]
    fn reveal_is_not_counted_as_an_open() {
        let h = history("reveal");
        assert_eq!(
            act(r"C:\a.txt", &h, |_| Ok(()), 1_800_000_000, false),
            Ok(())
        );
        assert_eq!(h.lock().unwrap().len(), 0);
    }

    #[test]
    fn open_missing_file_reports_and_forgets() {
        let h = history("missing");
        h.lock().unwrap().record_open(r"C:\gone.txt", 1_799_000_000);
        let r = act(
            r"C:\GONE.txt",
            &h,
            |_| Err(ShellError::Missing),
            1_800_000_000,
            true,
        );
        let e = r.unwrap_err();
        assert_eq!(e.kind, ErrorKind::Missing);
        assert_eq!(e.message, "File no longer exists");
        assert_eq!(
            e.folder.as_deref(),
            Some(r"C:\"),
            "the folder is still there"
        );
        assert_eq!(h.lock().unwrap().len(), 0, "forgotten");
    }

    #[test]
    fn a_failed_open_is_reported_and_not_recorded() {
        let h = history("failed");
        let r = act(
            r"C:\a.xyz",
            &h,
            |_| Err(ShellError::Failed("no app".into())),
            1,
            true,
        );
        assert_eq!(r.unwrap_err().kind, ErrorKind::Other);
        assert_eq!(h.lock().unwrap().len(), 0);
    }

    #[test]
    fn errors_say_their_kind_and_offer_the_folder_that_still_exists() {
        let h = history("denied");
        let d = std::env::temp_dir().join(format!("flint-cmd-folder-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let file = d.join("kilitli.txt").to_string_lossy().into_owned();
        h.lock().unwrap().record_open(&file, 1);
        let e = act(&file, &h, |_| Err(ShellError::Denied), 2, true).unwrap_err();
        assert_eq!(e.kind, ErrorKind::Denied);
        assert_eq!(e.folder.as_deref(), Some(d.to_string_lossy().as_ref()));
        assert_eq!(h.lock().unwrap().len(), 1, "a denied file is not forgotten");
        // a file whose folder is gone too: no "Show folder"
        let gone = d.join("yok").join("a.txt").to_string_lossy().into_owned();
        let e = act(&gone, &h, |_| Err(ShellError::Missing), 2, true).unwrap_err();
        assert_eq!((e.kind, e.folder), (ErrorKind::Missing, None));
        let json = serde_json::to_string(&ActError::other("x")).unwrap();
        assert_eq!(json, r#"{"kind":"other","message":"x","folder":null}"#);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn recent_hits_keep_existing_files_only() {
        let d = std::env::temp_dir().join(format!("flint-cmd-recent-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join("Gizli")).unwrap();
        let p = |n: &str| d.join(n).to_string_lossy().into_owned();
        for n in ["bütçe.xlsx", "b.txt", "c.txt", r"Gizli\x.txt"] {
            std::fs::write(p(n), b"x").unwrap();
        }
        let excluded = crate::settings::exclusion_keys(&[d.join("Gizli")]);
        let got = recent_hits(
            [
                p("gone.txt"),
                p(r"Gizli\x.txt"),
                r"\\server\share\a.txt".to_string(),
                p("bütçe.xlsx"),
                d.to_string_lossy().into_owned(),
                p("b.txt"),
                p("c.txt"),
            ],
            3,
            &excluded,
        );
        let names: Vec<_> = got.iter().map(|h| h.name.as_str()).collect();
        let folder = d.file_name().unwrap().to_string_lossy().into_owned();
        assert_eq!(names, ["bütçe.xlsx", folder.as_str(), "b.txt"]);
        assert!(got[1].is_dir && !got[0].is_dir);
        assert!(got[0].last_change > 0, "the file's modified time");
        assert!(got.iter().all(|h| !h.typo && h.highlights.is_empty()));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn restarting_the_indexer_starts_the_service_the_same_way() {
        let pf = std::path::Path::new(r"C:\Program Files");
        let mut ran = false;
        let r = start_service(
            std::path::Path::new(r"D:\Apps\Flint\flint.exe"),
            Some(pf),
            |_, _| {
                ran = true;
                Ok(0)
            },
        );
        assert!(
            r.unwrap_err().contains("restarted only"),
            "nothing runs outside Program Files"
        );
        assert!(!ran);
        let dir = std::env::temp_dir().join(format!("flint-restart-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let exe = dir.join("flint.exe");
        std::fs::write(dir.join("flint-indexer.exe"), b"").unwrap();
        let mut seen = None;
        let r = start_service(&exe, Some(&std::env::temp_dir()), |p, args| {
            seen = Some((p.to_path_buf(), args.to_string()));
            Ok(0)
        });
        assert_eq!(r, Ok(Enable::Done));
        assert_eq!(
            seen,
            Some((dir.join("flint-indexer.exe"), "install-service".to_string()))
        );
        let declined = start_service(&exe, Some(&std::env::temp_dir()), |_, _| {
            Err(std::io::Error::from_raw_os_error(ERROR_CANCELLED))
        });
        assert_eq!(declined, Ok(Enable::Declined));
        let failed = start_service(&exe, Some(&std::env::temp_dir()), |_, _| Ok(3)).unwrap_err();
        assert!(failed.contains("exit code 3"), "{failed}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn icon_uris() {
        assert_eq!(
            parse_icon_uri("/C%3A%5CUsers%5Cx%5Cb%C3%BCt%C3%A7e%202026.xlsx?dir=0&px=32"),
            Some((r"C:\Users\x\bütçe 2026.xlsx".into(), false, 32))
        );
        assert_eq!(
            parse_icon_uri("/C%3A%5CData?dir=1&px=64"),
            Some((r"C:\Data".into(), true, 64))
        );
        assert_eq!(
            parse_icon_uri("/C%3A%5Ca.txt"),
            Some((r"C:\a.txt".into(), false, 32))
        );
        assert_eq!(parse_icon_uri("/"), None);
        assert_eq!(parse_icon_uri("/C%3"), None, "a cut escape");
        assert_eq!(parse_icon_uri("/C%3A%5Ca.txt?px=big"), None);
    }
}

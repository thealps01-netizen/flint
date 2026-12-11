# Flint

Flint finds a file on your Windows PC by part of its name and opens it.
Press **Alt+Space**, type a few letters, press **Enter**.

- **Ranks what you mean first.** Files you open often and recently rise
  to the top; Windows' own list of recent files gives it a head start.
- **Forgives typing.** `rapro` finds `rapor`, `butce` finds `Bütçe`
  (Turkish and accented letters, and one typo in a word of four letters
  or more).
- **Searches every local drive.** With full indexing, Flint reads the
  NTFS file table and follows its change journal, so new, renamed and
  deleted files show up within moments.
- **Stays out of the way.** The window appears when you press the hotkey
  and hides when you press Esc or click elsewhere.

Flint searches file and folder **names**, not the text inside files.

## Install

1. Download `Flint_<version>_x64-setup.exe` from the
   [latest release](../../releases/latest).
2. Run it. Windows asks for administrator permission once: Flint installs
   for all users of the PC.
3. Windows SmartScreen may say "Windows protected your PC", because this
   first release is not code-signed. Choose **More info → Run anyway**.
4. The installer asks whether to turn on **full indexing**:
   - **Yes (recommended):** a small background service (`FlintIndexer`)
     indexes every NTFS drive and keeps the index up to date.
   - **No:** Flint indexes only your own folders (**your folders only**).

   You can turn full indexing on or off later in **Settings → Indexing**
   (Windows asks for administrator permission each time).

   Flint leaves out what is inside the hidden app data folders
   (`AppData`), in both modes and, with full indexing, for every account
   on the PC: they hold program caches and settings, and most of a
   disk's entries, so Windows' own search leaves them out by default too.
   The Start menu shortcuts kept there are still indexed. **Settings →
   Search apps and caches** brings your own app data folders back (a
   few games keep their saves there).

Needs Windows 10 version 22H2 or Windows 11, 64-bit. The installer adds
Microsoft's WebView2 runtime if it is missing (it comes with Windows 11).

Uninstall from **Settings → Apps**. The service and its index are
removed; tick "Delete the application data" to also remove your Flint
settings and history.

### Check the download

From 0.1.10 on, each release lists the SHA-256 checksum of every file in
`SHA256SUMS.txt`. To check the installer, run this in PowerShell in the
folder you downloaded it to, and compare the result with the installer's
line in `SHA256SUMS.txt`:

```powershell
(Get-FileHash .\Flint_<version>_x64-setup.exe -Algorithm SHA256).Hash.ToLower()
```

With the [GitHub CLI](https://cli.github.com/) you can also check that the
installer was built by this repository's release workflow, not uploaded
by hand. Sign in once with `gh auth login` (a free GitHub account is
enough), then run:

```powershell
gh attestation verify .\Flint_<version>_x64-setup.exe -R thealps01-netizen/flint
```

The release also carries a CycloneDX SBOM for each shipped part
(`flint-app.cdx.json`, `flint-indexer.cdx.json`, `flint-ui.cdx.json`): the
third-party components inside, with their versions.

To report a security problem, see [SECURITY.md](SECURITY.md).

## Use

| Key | Does |
|---|---|
| Alt+Space | Show or hide Flint (change it in Settings) |
| ↑ ↓, Page Up/Down | Move through the results |
| Ctrl+Home, Ctrl+End | Jump to the first or last result |
| Enter | Open (with no results: run the shorter search Flint offers) |
| Ctrl+Enter | Show in folder |
| Ctrl+C | Copy the path |
| Tab | Move between the search field and the buttons |
| Ctrl+, | Settings |
| Esc | Hide |
| ? (in the empty search field) | List these keys |

Enter, Ctrl+Enter and Ctrl+C act on the selected file while the search
field has focus; on a focused button, Enter and Space press that button.
**Settings → Keyboard shortcuts & help** lists the same keys and can show
the welcome screen again.

With the search field empty, Flint lists the files you opened last and
most often, the newest selected: press the hotkey, then Enter, to open
the last file again.

Separate words narrow the search, and each word may match a folder in the
path: `finans butce` finds `…\Finans\…\Bütçe_2026.xlsx`.

## Use from AI assistants (MCP)

`flint-indexer mcp` lets an AI assistant that speaks the Model Context
Protocol (Hermes Agent, Claude Code, Codex, …) find files by name
through Flint instead of walking folders. It is installed with Flint;
nothing else to download.

- One tool, `search`: a name as you would type it in Flint (typos,
  missing accents, `ext:pdf`, `C:` work as in the app), with an optional
  limit (20 by default, at most 50), kind (`file` or `folder`) and
  folder to search under. It returns names, full paths, kind and last
  change, never file contents; it opens, changes and deletes nothing.
- No network: the assistant starts the program and talks to it over its
  standard input and output; it stops when the assistant does. At most
  60 searches a minute in one session.
- It sees what the Flint app sees, and only while Flint's index runs
  (the app, or the service with Full indexing). An index that does not
  answer within 2 seconds is skipped and the answer says so.
- Folders in **Settings → Indexing → Excluded folders** and **Settings →
  Privacy → Hidden from AI assistants** are never returned, also when they were picked through a
  junction or link. When Flint's settings cannot be read, the tool shows
  nothing. These settings limit only what Flint's search returns: an
  assistant with its own file tools can still open those folders.
- Invisible and text-direction characters in names are replaced (the
  result is marked `cleaned`). Visible words in a file name can still
  try to instruct the assistant, so register Flint as untrusted, as
  below.
- **What leaves your PC:** the names and paths a search returns go to
  the assistant, and from there to the AI provider it uses, like the
  output of any search the assistant runs. Hidden by default: the
  folders in your user folder where keys and sign-in data are kept
  (`.ssh`, `.gnupg`, `.aws`, `.azure`, `.kube`, `.docker`); remove them
  in Settings if you want. Add any other folder with sensitive names,
  such as the one holding a password-manager file.

Hermes Agent (`config.yaml`):

```yaml
mcp_servers:
  flint:
    command: 'C:\Program Files\Flint\flint-indexer.exe'
    args: [mcp]
    trust: untrusted
    tools:
      include: [search]
      resources: false
      prompts: false
```

Claude Code:

```
claude mcp add --scope user flint -- "C:\Program Files\Flint\flint-indexer.exe" mcp
```

Codex (`~/.codex/config.toml`):

```toml
[mcp_servers.flint]
command = 'C:\Program Files\Flint\flint-indexer.exe'
args = ["mcp"]
```

The server answers both the `initialize` handshake (protocol versions
2024-11-05 to 2025-11-25) and per-request versions (2026-07-28).
`flint-indexer query TEXT` prints the same results in a terminal.

## Privacy

- The index and your open history stay on your PC. Flint sends nothing
  about your files anywhere.
- The service indexes every NTFS drive, but never shows a signed-in
  user another user's profile folder or recycle bin, system-only folders
  such as `System Volume Information`, or folders an ordinary user may
  not open. A single file with its own stricter permissions inside a
  folder you can open is not checked one by one in this version.
- Drives that are not NTFS (FAT32, exFAT, ReFS) are walked by Flint
  itself, as you, so Windows' own permissions apply.
- **Update check:** a minute after Flint starts, and then once a day,
  Flint asks this project's release page whether a newer version exists. Turn it off in **Settings → Updates**.
  Updates are signed; Flint installs only an installer signed with the
  project's key, and only for the version it announces.

## Measured speed

All numbers below were measured on one machine (AMD Ryzen 9 9900X,
31 GiB RAM, NVMe SSD, Windows 11 Pro) and are documented with their
method, so you can repeat them:

| What | Result (p95) | Budget | Details |
|---|---|---|---|
| Hotkey to visible window | 24–39 ms | ≤ 50 ms | [app-baseline.md](docs/benchmarks/app-baseline.md) |
| Keystroke to results on screen | 11.4–20.1 ms | ≤ 32.7 ms | [app-baseline.md](docs/benchmarks/app-baseline.md) |
| Search on a 2 M-name test corpus | 6.9–8.0 ms | ≤ 8 ms | [core-baseline.md](docs/benchmarks/core-baseline.md) |
| Search answered by the service, 3.5 M entries on C: | 12.7 ms | ≤ 16 ms | [indexer-baseline.md](docs/benchmarks/indexer-baseline.md) |

The keystroke budget is 16 ms of Flint's own work plus one 60 Hz frame
for the screen to show it (see app-baseline.md).

Two targets are **not** met yet and are listed with their causes in
[indexer-baseline.md](docs/benchmarks/indexer-baseline.md): the service's
memory (about 660 MB private for 3.5 M entries; target 200 MB) and the
cost of folder permission checks during the first index. Since 0.1.2 the
service leaves out app data folders: on the measured PC it holds 1.45 M
entries in a 231–239 MB working set (243–246 MB private since 0.1.3),
builds its first index in 26.7–40.8 s and answers 0.30–0.33 s after a
restart (0.1.1: 3.46 M entries, 424 MB), measured in
[everything-comparison.md](docs/benchmarks/everything-comparison.md).

### Compared with Everything

One measured comparison with Everything 1.4 on the same PC, in both of
Flint's modes, with its method and limits:
[everything-comparison.md](docs/benchmarks/everything-comparison.md).
In short:

- Over the same folders (your folders only) the two start and use memory about
  the same.
- Over the whole of C: (Full indexing) Everything builds its first index
  in less time and uses less memory per entry; after a restart Flint
  answered in 0.30–0.33 s, Everything in 0.46–2.16 s.
- Flint found all 17 test searches (13 as the first result); Everything
  found 12 (6–8 first), missing every search with a typo.
- Search speed was not compared: Everything's command-line client does
  not report its own search time.

## Build from source

Needs Rust (stable, from `rust-toolchain.toml`), Node.js 22.12 or later
(or 20.19) and Windows.

```
npm --prefix crates/flint-app/ui ci
cargo test --workspace --release
npm --prefix crates/flint-app/ui test
npm --prefix crates/flint-app/ui run release
```

The last command builds the installer
`target/release/bundle/nsis/Flint_<version>_x64-setup.exe`. A build made
this way has no update address and never checks for updates.

| Folder | What it is |
|---|---|
| `crates/flint-core` | Name matching and ranking |
| `crates/flint-indexer` | The index: NTFS reader, change journal, folder walk, the service |
| `crates/flint-app` | The launcher (Tauri) and its installer |
| `crates/flint-bench` | The search benchmark |
| `docs/benchmarks` | Measured results and how to repeat them |

## Licence

MIT, see [LICENSE](LICENSE).

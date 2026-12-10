// Release check: stops a build that ships a dependency with a known
// vulnerability, and writes what a release needs to be checked by others.
//
//   node scripts/release-check.mjs audit              known vulnerabilities (Rust and the UI's shipped npm packages)
//   node scripts/release-check.mjs sbom <dir>         CycloneDX SBOMs of what ships: flint-app, flint-indexer, the UI
//   node scripts/release-check.mjs sums <dir> <file>...   <dir>/SHA256SUMS.txt for the given files (sha256sum -c format)
//   node scripts/release-check.mjs self-test
//
// The tools are installed at the versions pinned below (cargo skips an
// install that is already at that version). A new advisory makes `audit`
// fail on an unchanged tree: that is the point, the release waits for a fix.
// Exit 0: done. Exit 1: a check failed. Exit 2: bad arguments.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const CARGO_AUDIT = "0.23.0";
const CARGO_CYCLONEDX = "0.5.10";
const CYCLONEDX_NPM = "7.0.1";
// the crates whose binaries are in the installer
const SHIPPED_CRATES = ["flint-app", "flint-indexer"];

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const ui = join(root, "crates", "flint-app", "ui");

function run(cmd, args, cwd = root) {
  console.log(`> ${cmd} ${args.join(" ")}`);
  // npm and npx are .cmd shims on Windows, which only a shell starts
  const r = spawnSync(cmd, args, { cwd, stdio: "inherit", shell: process.platform === "win32" });
  if (r.status !== 0) {
    console.error(`release-check: \`${cmd} ${args.join(" ")}\` failed (exit ${r.status ?? r.error})`);
    process.exit(1);
  }
}

const install = (crate, version) => run("cargo", ["install", crate, "--version", version, "--locked"]);

export function sumsText(files) {
  return files
    .map((f) => `${createHash("sha256").update(readFileSync(f)).digest("hex")}  ${basename(f)}\n`)
    .join("");
}

function audit() {
  install("cargo-audit", CARGO_AUDIT);
  run("cargo", ["audit"]);
  // only `dependencies` are bundled into the app; dev tools never ship
  run("npm", ["audit", "--omit=dev"], ui);
}

function sbom(dir) {
  const out = resolve(dir);
  mkdirSync(out, { recursive: true });
  install("cargo-cyclonedx", CARGO_CYCLONEDX);
  run("cargo", ["cyclonedx", "--format", "json"]);
  for (const crate of SHIPPED_CRATES) {
    const dirOf = join(root, "crates", crate);
    const made = readdirSync(dirOf).filter((f) => f.endsWith(".cdx.json"));
    if (made.length !== 1) {
      console.error(`release-check: expected one .cdx.json in crates/${crate}, found ${made.length}`);
      process.exit(1);
    }
    renameSync(join(dirOf, made[0]), join(out, `${crate}.cdx.json`));
  }
  // the other members' SBOMs describe nothing that ships
  for (const d of readdirSync(join(root, "crates"))) {
    for (const f of readdirSync(join(root, "crates", d)).filter((f) => f.endsWith(".cdx.json"))) {
      rmSync(join(root, "crates", d, f));
    }
  }
  run("npx", ["--yes", `@cyclonedx/cyclonedx-npm@${CYCLONEDX_NPM}`, "--omit", "dev",
    "--output-format", "JSON", "--output-file", join(out, "flint-ui.cdx.json")], ui);
  for (const f of [...SHIPPED_CRATES, "flint-ui"]) {
    const doc = JSON.parse(readFileSync(join(out, `${f}.cdx.json`), "utf8"));
    if (doc.bomFormat !== "CycloneDX" || !Array.isArray(doc.components) || !doc.components.length) {
      console.error(`release-check: ${f}.cdx.json is not a CycloneDX SBOM with components`);
      process.exit(1);
    }
    console.log(`sbom: ${f}.cdx.json, ${doc.components.length} components`);
  }
}

function sums(dir, files) {
  for (const f of files) {
    if (!existsSync(f)) {
      console.error(`release-check: ${f} does not exist`);
      process.exit(1);
    }
  }
  writeFileSync(join(dir, "SHA256SUMS.txt"), sumsText(files));
  console.log(readFileSync(join(dir, "SHA256SUMS.txt"), "utf8").trimEnd());
}

function selfTest() {
  const d = join(tmpdir(), `release-check-${process.pid}`);
  mkdirSync(d, { recursive: true });
  try {
    writeFileSync(join(d, "a.txt"), "abc");
    const line = sumsText([join(d, "a.txt")]);
    // sha256("abc"), a published test vector
    const want = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  a.txt\n";
    if (line !== want) throw new Error(`sums: got ${JSON.stringify(line)}`);
    console.log("self-test: ok");
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === "audit" && !rest.length) audit();
else if (cmd === "sbom" && rest.length === 1) sbom(rest[0]);
else if (cmd === "sums" && rest.length >= 2) sums(rest[0], rest.slice(1));
else if (cmd === "self-test" && !rest.length) selfTest();
else {
  console.error("usage: release-check.mjs audit | sbom <dir> | sums <dir> <file>... | self-test");
  process.exit(2);
}

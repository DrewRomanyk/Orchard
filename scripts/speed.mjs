// Measures how long somebody waits here between a change and knowing whether it is right:
//
//   node scripts/speed.mjs edit [core] [store] [host] [web]   one changed line: types, nearest test, --changed
//   node scripts/speed.mjs check                              the full check with its parts, once everything is built
//   node scripts/speed.mjs fresh                              a new worktree until its first tests ran
//   node scripts/speed.mjs disk                               what the build folder of this worktree holds
//   --of <types|test|changed>                                 only this one of `edit`
//   --save <file>, --with <file>                              keeps the numbers, and shows those of another run beside them
//
// Each number has the seconds that passed and those of all processors together. Only the second one means something
// while others work on this computer. It belongs behind the lock for heavy jobs, see AGENTS.md. `edit` with one crate
// and without --changed takes a minute. It builds everything first and does not count that, and it takes the line
// away again.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = fileURLToPath(new URL("../", import.meta.url));
const { values: flags, positionals: [what, ...given] } = parseArgs({
  allowPositionals: true,
  options: { of: { type: "string", multiple: true }, save: { type: "string" }, with: { type: "string" } },
});

const cargo = (...args) => ["mise", "exec", "--", "cargo", ...args];
const node = (...args) => ["mise", "exec", "--", "node", ...args];
const ALL = ["--locked", "--workspace", "--all-features"];
const lint = cargo("clippy", ...ALL, "--all-targets", "--", "-D", "warnings", "-F", "unsafe-code");
/** What `--changed` builds after a change of this crate, and it is of no use to run the tests for that. */
const built = (name) => {
  const uses = { core: ["--workspace"], store: ["-p", "orchard-host", "-p", "orchard-store"], host: ["-p", "orchard-host"] }[name];
  return [cargo("test", "--no-run", "--locked", ...uses, "--all-features"),
    cargo("clippy", "--locked", ...uses, "--all-features", "--all-targets", "--", "-D", "warnings", "-F", "unsafe-code")];
};
const RUST = { line: n => `    std::hint::black_box(${n}_u64);`, after: /^pub (async )?fn .*\{$/, types: lint };

/** Where a line is added, and the test that one would run first after that. */
const PLACES = {
  core: { ...RUST, warm: built("core"), file: "crates/core/src/wait.rs", test: cargo("test", "--locked", "-p", "orchard-core", "--lib", "wait") },
  store: { ...RUST, warm: built("store"), file: "crates/store/src/initiatives.rs", after: /^    pub async fn .*\{$/, test: cargo("test", "--locked", "-p", "orchard-store", "--test", "end-an-initiative") },
  host: { ...RUST, warm: built("host"), file: "crates/host/src/orchard/projects.rs", after: /^    pub(\(\w+\))? async fn .*\{$/, test: cargo("test", "--locked", "-p", "orchard-host", "--test", "sign-in") },
  web: {
    file: "web/src/text/inert.ts", after: /^export function .*\{$/, line: n => `  void ${n};`,
    warm: [], types: node("web/scripts/typecheck.mjs"), test: node("--test", "web/tests/unit/inert.test.ts"),
  },
};

const numbers = {};
let undo = () => {};
for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(name, () => { undo(); process.exit(1); });

async function time(name, command, { cwd = root, quiet, env } = {}) {
  const folder = mkdtempSync(join(tmpdir(), "orchard-speed-"));
  const [took, log] = [join(folder, "took"), join(folder, "log")];
  // The words of bash work on a Mac too, and count all that the command waited for.
  const timed = 'TIMEFORMAT="%R %U %S"; { time "$@" > "$LOG" 2>&1; } 2> "$TOOK"';
  const child = spawn("bash", ["-c", timed, "bash", ...command], { cwd, stdio: "inherit", env: { ...process.env, ...env, LOG: log, TOOK: took } });
  const code = await new Promise((done, failed) => child.on("error", failed).on("close", done));
  const [passed, ...processor] = readFileSync(took, "utf8").trim().split("\n").at(-1).split(" ").map(Number);
  const said = readFileSync(log, "utf8");
  rmSync(folder, { recursive: true });
  if (code !== 0) console.log(`${name} ended with ${code}:\n${said.trimEnd().split("\n").slice(-30).join("\n")}`);
  if (!quiet) note(name, { time: passed, processor: processor[0] + processor[1], ...(code !== 0 && { failed: true }) });
  return said;
}

const before = flags.with ? JSON.parse(readFileSync(flags.with, "utf8")) : {};
const show = ({ time, processor, gigabytes, failed }) =>
  (gigabytes !== undefined ? `${gigabytes.toFixed(2)} GB` : `${time.toFixed(1)} s, processors ${processor.toFixed(1)} s`) + (failed ? " (FAILED)" : "");
function note(name, number) {
  numbers[name] = number;
  console.log(`${name.padEnd(34)} ${show(number).padEnd(34)}${before[name] ? " before: " + show(before[name]) : ""}`);
  if (flags.save) writeFileSync(flags.save, JSON.stringify(numbers, null, 1) + "\n");
}

async function edit(...names) {
  const wanted = flags.of ?? ["types", "test", "changed"];
  for (const name of names.length > 0 ? names : Object.keys(PLACES)) {
    const place = PLACES[name];
    const commands = { types: place.types, test: place.test, changed: node("scripts/check.mjs", "--changed", "HEAD") };
    const path = join(root, place.file), was = readFileSync(path, "utf8");
    let number = Date.now();
    const change = () => {
      const lines = was.split("\n"), at = lines.findIndex(line => place.after.test(line));
      if (at < 0) throw new Error(`${place.file} has no line where one can be added. Repair PLACES in scripts/speed.mjs.`);
      writeFileSync(path, lines.toSpliced(at + 1, 0, place.line(number++)).join("\n"));
    };
    undo = () => writeFileSync(path, was);
    try {
      for (const of of wanted) {
        // `--changed` chooses its crates by itself, so it says too what to build before.
        const first = of === "changed" ? place.warm : [commands[of]];
        for (const command of first) await time(`${name}: ${of}, before`, command, { quiet: true });
        change();
        await time(`${name}: ${of}`, commands[of]);
      }
    } finally {
      undo();
      undo = () => {};
    }
  }
}

async function check() {
  for (const command of built("core")) await time("check, before", command, { quiet: true });
  const said = await time("check: with everything built", node("scripts/check.mjs"));
  console.log(said.slice(said.lastIndexOf("\nAll of it, ")));
}

async function fresh() {
  const folder = `${root.slice(0, -1)}-speed-${process.pid}`;
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
  undo = () => git("worktree", "remove", "--force", folder);
  try {
    git("worktree", "add", "--detach", folder, "HEAD");
    const there = { cwd: folder, env: { CARGO_TARGET_DIR: join(folder, "target") } };
    await time("fresh: trust and tools", ["sh", "-c", "mise trust --quiet && mise install"], there);
    await time("fresh: a test of core", PLACES.core.test, there);
    await time("fresh: a journey of the Host", PLACES.host.test, there);
    note("fresh: its build folder", { gigabytes: size(join(folder, "target")) });
    await time("fresh: the web packages", ["mise", "exec", "--", "pnpm", "--dir", "web", "install", "--frozen-lockfile"], there);
  } finally {
    undo();
    undo = () => {};
  }
}

/** In gigabytes. Cargo gives some files two names, and `du` counts those once. */
const size = path => existsSync(path) ? Number(execFileSync("du", ["-sk", path], { encoding: "utf8" }).split("\t")[0]) / 1024 ** 2 : 0;
function disk() {
  const target = process.env.CARGO_TARGET_DIR ?? join(root, "target");
  note("disk: the build folder", { gigabytes: size(target) });
  const debug = join(target, "debug");
  for (const name of existsSync(debug) ? readdirSync(debug) : []) {
    if (statSync(join(debug, name)).isDirectory()) note(`disk: ${name}`, { gigabytes: size(join(debug, name)) });
  }
}

const command = { edit, check, fresh, disk }[what];
if (!command || given.some(name => !Object.hasOwn(PLACES, name)) || flags.of?.some(name => !["types", "test", "changed"].includes(name))) {
  console.error("Usage: node scripts/speed.mjs edit [core] [store] [host] [web] | check | fresh | disk [--of <types|test|changed>] [--save <file>] [--with <file>]");
  process.exit(2);
}
await command(...given);

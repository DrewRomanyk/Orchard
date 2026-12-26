// Measures how long somebody waits here between a change and knowing whether it is right:
//
//   node scripts/speed.mjs edit [core] [store] [host] [web]   one changed line: types, nearest test, --changed
//   node scripts/speed.mjs check                              each part of the full check, one after the other
//   node scripts/speed.mjs fresh                              a new worktree until its first tests ran
//   node scripts/speed.mjs disk                               what the build folder of this worktree holds
//   --of <types|test|changed>                                 only this one of `edit`
//   --save <file>, --with <file>                              keeps the numbers, and shows those of another run beside them
//
// Each number has the seconds that passed and those of all processors together. Only the second one means something
// while others work on this computer. Each command waits for the lock for heavy jobs by itself, so take none around it.
// `edit` builds everything it needs first and does not count that. It adds a line to a file and takes it away again.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = fileURLToPath(new URL("../", import.meta.url));
const cache = join(homedir(), ".cache/orchard");
const { values: flags, positionals: [what, ...given] } = parseArgs({
  allowPositionals: true,
  options: { of: { type: "string", multiple: true }, save: { type: "string" }, with: { type: "string" } },
});

const cargo = (...args) => ["mise", "exec", "--", "cargo", ...args];
const node = (...args) => ["mise", "exec", "--", "node", ...args];
const ALL = ["--locked", "--workspace", "--all-features"];
const lint = cargo("clippy", ...ALL, "--all-targets", "--", "-D", "warnings", "-F", "unsafe-code");
const RUST = { line: n => `    std::hint::black_box(${n}_u64);`, after: /^pub (async )?fn .*\{$/, types: lint };

/** Where a line is added, and the test that one would run first after that. */
const PLACES = {
  core: { ...RUST, file: "crates/core/src/wait.rs", test: cargo("test", "--locked", "-p", "orchard-core", "--lib", "wait") },
  store: { ...RUST, file: "crates/store/src/initiatives.rs", after: /^    pub async fn .*\{$/, test: cargo("test", "--locked", "-p", "orchard-store", "--test", "end-an-initiative") },
  host: { ...RUST, file: "crates/host/src/orchard/projects.rs", after: /^    pub(\(\w+\))? async fn .*\{$/, test: cargo("test", "--locked", "-p", "orchard-host", "--test", "sign-in") },
  web: {
    file: "web/src/text/inert.ts", after: /^export function .*\{$/, line: n => `  void ${n};`,
    types: node("web/scripts/typecheck.mjs"), test: node("--test", "web/tests/unit/inert.test.ts"),
  },
};

const numbers = {};
let undo = () => {};
for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(name, () => { undo(); process.exit(1); });

/** Runs it behind the lock. The time it waits there does not count. */
async function time(name, command, { cwd = root, quiet, env } = {}) {
  mkdirSync(cache, { recursive: true });
  const folder = mkdtempSync(join(tmpdir(), "orchard-speed-"));
  const [took, log] = [join(folder, "took"), join(folder, "log")];
  const [lock, ...more] = process.platform === "darwin" ? ["lockf", "-k"] : ["flock"];
  // The words of bash work on a Mac too, and count all that the command waited for.
  const timed = 'TIMEFORMAT="%R %U %S"; { time "$@" > "$LOG" 2>&1; } 2> "$TOOK"';
  const child = spawn(lock, [...more, join(cache, "heavy.lock"), "bash", "-c", timed, "bash", ...command],
    { cwd, stdio: "inherit", env: { ...process.env, ...env, LOG: log, TOOK: took } });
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
        change();
        await time(`${name}: ${of}`, commands[of], { quiet: true });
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
  await time("check: all at once", node("scripts/check.mjs"));
  const said = await time("check: again, nothing changed", node("scripts/check.mjs"));
  console.log(said.slice(said.lastIndexOf("\nAll of it, ")));
}

async function fresh() {
  const folder = join(cache, `speed-${process.pid}`);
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

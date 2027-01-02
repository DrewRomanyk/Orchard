import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { forCheck, quietly } from "../../scripts/github/parts.mjs";

const { EDIT, CASE, SAMPLE, MODE, PART, RUNNER_TEMP, GITHUB_OUTPUT } = process.env;
const temp = RUNNER_TEMP ?? ".";
const archive = join(temp, "trial.tar"), restored = join(temp, "trial-hit");
const read = file => readFileSync(file, "utf8");
const json = file => JSON.parse(read(file));
const remove = file => rmSync(file, { force: true, recursive: true });
const emit = data => console.log("TRIAL " + JSON.stringify({ edit: EDIT, mode: MODE, case: CASE, sample: SAMPLE, part: PART, ...data }));
const run = (command, ...args) => execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
const digest = file => run("sha256sum", file).split(" ")[0];

function queueFree() {
  if (run("timeout", "25", "git", "ls-remote", "--heads", "origin", "gh-readonly-queue/main/*").trim())
    throw new Error("The merge queue goes first");
}

export function replaceOnce(source, before, after) {
  if (source.split(before).length !== 2) throw new Error("Unexpected source for " + before);
  return source.replace(before, () => after);
}

export const edits = {
  store: ["crates/store/src/lib.rs", "self.2.send_replace(true);", 'std::hint::black_box("trial-store"); self.2.send_replace(true);'],
  host: ["crates/host/src/lib.rs", "heartbeat: Duration::from_secs(15),", 'heartbeat: { std::hint::black_box("trial-host"); Duration::from_secs(15) },'],
  web: ["web/src/main.tsx", "hearTyped();", 'document.documentElement.dataset.trial = "trial-web";\nhearTyped();'],
};

function edit() {
  const [file, before, after] = edits[EDIT];
  writeFileSync(file, replaceOnce(read(file), before, after));
  // A copied checkout can have misleading timestamps. No workspace fingerprint may survive.
  run("touch", "-d", "2001-01-01", file);
}

function save() {
  queueFree();
  const incremental = "target/debug/incremental", kept = join(temp, "incremental");
  const { files } = json("target/check/built.json");
  if (MODE === "b") renameSync(incremental, kept);
  const packages = JSON.parse(run("cargo", "metadata", "--no-deps", "--locked", "--format-version=1")).packages.map(p => p.name);
  run("cargo", "clean", "--locked", ...packages.flatMap(name => ["-p", name]));
  if (files.some(existsSync)) throw new Error("A workspace executable survived cleaning");
  remove(incremental);
  if (MODE === "b") renameSync(kept, incremental);
  run("tar", "-cf", archive, "target/debug/.fingerprint", "target/debug/build", "target/debug/deps",
    ...(MODE === "b" ? [incremental] : []));
  emit({ bytes: Number(run("stat", "-c", "%s", archive)), packages });
  appendFileSync(GITHUB_OUTPUT, MODE + "=" + digest(archive) + "\n");
}

export function restore(file, expected, hit, target = "target", hash = digest) {
  remove(target);
  try {
    if (!hit || !expected || !existsSync(file)) return "miss";
    if (hash(file) !== expected) return "bad digest";
    run("tar", "-xf", file, "-C", dirname(target));
    return "hit";
  } catch (error) {
    remove(target);
    return "unusable: " + error.message;
  } finally {
    remove(file);
  }
}

function verify() {
  const state = restore(archive, process.env.DIGEST, CASE.endsWith("-warm") && process.env.HIT === "true");
  if (state === "hit") writeFileSync(restored, state);
  emit({ state });
}

// Check the queue even during a long part. check.mjs forwards termination to its own children.
async function check(part) {
  queueFree();
  const report = join(temp, "trial-report.json");
  remove(report);
  const env = { ...forCheck(process.env), ORCHARD_IN_LANE: "1", PLAYWRIGHT_BROWSERS_PATH: join(homedir(), ".cache/ms-playwright") };
  const start = performance.now();
  await quietly(() => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["scripts/check.mjs", "--browser", "--row", "--verbose", "--part", part, "--tell", report],
      { env, stdio: "inherit" });
    let stopped;
    const timer = setInterval(() => {
      try { queueFree(); } catch (error) {
        stopped = error;
        clearInterval(timer);
        child.kill("SIGTERM");
      }
    }, 45000);
    child.on("error", reject).on("close", code => {
      clearInterval(timer);
      if (stopped) reject(stopped);
      else if (code !== 0) reject(new Error(part + " exited " + code));
      else resolve();
    });
  }));
  const seconds = (performance.now() - start) / 1000;
  const result = json(report);
  if (result.part !== part || result.isStopped || result.late.length || result.failures.length || result.unnamed.length ||
      !result.steps.length || result.steps.some(s => !["pass", "none"].includes(s.is)))
    throw new Error("Incomplete or retried sample for " + part);
  return { seconds, steps: result.steps };
}

function inventory() {
  const { rust, files } = json("target/check/built.json");
  if (!rust.length || files.some(file => !existsSync(file))) throw new Error("Missing output");
  if (EDIT === "web") run("grep", "-rFq", "trial-web", "web/dist");
  else if (EDIT) run("grep", "-aFq", "trial-" + EDIT, "target/debug/orchard");
  const names = rust.map(p => [p.target.name, p.target.kind, p.profile.test]).sort();
  return createHash("sha256").update(JSON.stringify(names)).digest("hex");
}

async function compile() {
  const { seconds, steps } = await check("build");
  const programs = inventory();
  run(process.execPath, "scripts/github/parts.mjs", "pack");
  remove(join(temp, "built/built.tar.zst"));
  emit({ seconds, programs, steps: steps.map(s => [s.name, s.took]), diskKiB: Number(run("du", "-sk", "target/debug").split(/\s/)[0]) });
}

async function build() {
  try { await compile(); } catch (error) {
    if (!existsSync(restored)) throw error;
    queueFree();
    emit({ fallback: error.message });
    remove("target");
    remove(restored);
    await compile();
  }
}

export function splitSource(name, source) {
  if (name === "rust-tests.mjs") {
    const begin = source.indexOf("const mine = flags.part ?");
    const end = source.indexOf("const rankOf =", begin);
    if (begin < 0 || end < begin) throw new Error("Rust runner changed");
    return source.slice(0, begin) + `
import { rustCopies } from "../experiments/build-cache/divide.mjs";
const tests = rustCopies(all, times, readPart("rust:" + flags.part), isDemo);
` + source.slice(end);
  }
  const withRepeats = 'import { hostCopies } from "../experiments/build-cache/divide.mjs";\n' + replaceOnce(source, "  // The budget for repeats charges", `
  if (folder === "host" && one.repeats) {
    one.localCopies = hostCopies(all, one.repeats, part);
    return one.items = all;
  }
  // The budget for repeats charges`);
  return replaceOnce(replaceOnce(withRepeats, "mine.length * (one.repeats ?? 1)", "mine.length * (one.localCopies ?? one.repeats ?? 1)"),
    "String(one.repeats)", "String(one.localCopies ?? one.repeats)");
}

function assign(candidate) {
  for (const name of ["check.mjs", "rust-tests.mjs", "weights.json"]) {
    const path = "scripts/" + name, source = run("git", "show", "HEAD:" + path);
    if (!candidate) writeFileSync(path, source);
    else if (name === "weights.json") {
      const weights = JSON.parse(source);
      Object.assign(weights.tests, json(new URL("seconds.json", import.meta.url)));
      writeFileSync(path, JSON.stringify(weights));
    } else writeFileSync(path, splitSource(name, source));
  }
  remove(join(homedir(), ".cache/orchard/rust-tests.json"));
}

// The sum across parts must equal the inventory times the number of copies, even when a case moves.
export function sumKeys(keys) {
  return keys.reduce((sum, key) => sum + BigInt("0x" + createHash("sha256").update(key).digest("hex")), 0n).toString(16);
}

export function verifyShares(parts, copies) {
  const first = parts[0];
  if (!first?.count || parts.some(s => s.inventory !== first.inventory || s.count !== first.count))
    throw new Error("Different inventories");
  if (parts.reduce((n, s) => n + s.ran, 0) !== first.count * copies ||
      parts.reduce((n, s) => n + BigInt("0x" + s.actual), 0n) !== BigInt("0x" + first.inventory) * BigInt(copies))
    throw new Error("Missing or substituted tests");
}

async function split() {
  for (const sample of [1, 2, 3]) {
    const first = (sample + Number(PART.split(":")[1].split("/")[0])) % 2 === 0;
    for (const candidate of [first, !first]) {
      assign(candidate);
      let result;
      try { result = await check(PART); } catch (error) {
        queueFree();
        emit({ sample, case: candidate ? "c" : "control", invalid: error.message });
        process.exitCode = 1;
        continue;
      }
      const { seconds, steps } = result;
      const shares = steps.map(({ name, took, share }) => ({
        name, took, count: share.all.length, ran: share.ran.length, inventory: sumKeys(share.all), actual: sumKeys(share.ran),
      }));
      emit({ sample, case: candidate ? "c" : "control", seconds, shares });
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.env.RUNNER_ENVIRONMENT !== "github-hosted" || process.env.GITHUB_REF !== "refs/heads/o/build-cache-trial" ||
      process.env.GITHUB_EVENT_NAME !== "push") throw new Error("Only the hosted trial branch may run this");
  await ({ edit, archive: save, restore: verify, build, split })[process.argv[2]]();
}

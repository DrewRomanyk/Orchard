// Runs one whole check at a time on a computer with Linux that agents share, and protects it from them:
//
//   node scripts/lane.mjs --branch <name> --commit <sha> [--with-input] -- <command…>
//
// With --with-input it also stops once its input closes, so that it ends with whoever holds that.
// Its last line says how it ended, and so does its exit code. It needs no terminal, but a systemd that runs for you.
//   0   passed
//   75  replaced: somebody started a check of the same branch after this one. That is neither a pass nor a failure.
//   76  no result: somebody stopped or cut it, or it could not start
//   and any other is that of the command, which failed
//
// Checks of other branches wait in line. A newer one of the same branch stops the older one, also while that waits. The
// newer one is the one that came later. Whoever starts it knows which commit counts.
//
// The lane has all but the last two processors, which stay free for everybody else. On its own ones
// others only get what it leaves, because it runs in a systemd scope with a thousand times the weight of what T3 Code
// starts for agents. None of that needs rights. Everything the command starts stays in the scope, whatever group or
// session it makes for itself, so the end finds all of it.
// Not in the scope is what another service starts, such as `systemd-run` or Docker. No weight holds against what runs
// outside of your own systemd, and none divides memory or the disk.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { cpus, homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export const REPLACED = 75, NO_RESULT = 76;

/**
 * Whole cores for the page tests, for everything else in the check, see check.mjs, and for whoever is not in the lane.
 * A small computer has too few for that, so there the lane only has its weight. LANE_PROCESSORS says other ones, for the test that
 * a job beside the lane keeps to its own, which has to run on such a computer too.
 */
export function split(count = cpus().length) {
  if (process.env.LANE_PROCESSORS) return JSON.parse(process.env.LANE_PROCESSORS);
  // Measured with 16: the page tests fill four to five, and the rest needs all it can get.
  const pages = 2 * Math.floor(count * 3 / 16), lane = count - 2;
  return count < 16 ? undefined : { pages: `0-${pages - 1}`, others: `${pages}-${lane - 1}`, lane: `0-${lane - 1}`, free: `${lane},${count - 1}` };
}

/** Without what a job of GitHub adds: its token, which no test may have, and words such as CI, which change what tools do. */
export const outside = (env) => Object.fromEntries(Object.entries(env).filter(([name]) => !/^(GITHUB_|ACTIONS_|RUNNER_|GH_|CI$)/.test(name)));

const read = (file) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
};
const until = async (what, seconds) => {
  for (const end = performance.now() + seconds * 1000; !what();) {
    if (performance.now() > end) return false;
    await pause(50);
  }
  return true;
};

/** The IDs of all processes in a control group and in those that they made below it. */
function inside(group) {
  if (!existsSync(group)) return [];
  let folders = [];
  try {
    folders = readdirSync(group, { withFileTypes: true }).filter(one => one.isDirectory()).map(one => join(group, one.name));
  } catch { /* It just ended. */ }
  return [...read(join(group, "cgroup.procs")).split("\n").filter(Boolean).map(Number), ...folders.flatMap(inside)];
}
const named = (pid) => `${pid} ${read(`/proc/${pid}/cmdline`).replaceAll("\0", " ").trim().slice(0, 200) || read(`/proc/${pid}/comm`).trim()}`;

/** Ends all of a control group that the lane made. Whatever does not end is named, and holds nobody up. */
async function end(group) {
  try {
    writeFileSync(join(group, "cgroup.kill"), "1");
  } catch (error) {
    if (!["ENOENT", "ENODEV"].includes(error.code)) throw error;
  }
  if (!await until(() => inside(group).length === 0, 10)) console.log(`Lane: these did not end, and nothing waits for them:\n${inside(group).map(pid => `  ${named(pid)}`).join("\n")}`);
}

async function run({ branch, commit, withInput, command }) {
  const home = join(homedir(), ".cache/orchard/lane");
  mkdirSync(home, { recursive: true });
  const own = `${process.pid}-${Date.now()}`, from = performance.now();
  const claim = join(home, `branch-${createHash("sha256").update(branch).digest("hex").slice(0, 16)}.json`), last = join(home, "last-group");
  const what = `${branch} at ${commit.slice(0, 7)}`;

  /** Why this has to end before the command did: `replaced by …`, or a signal. */
  let why, wake;
  const stopped = new Promise(done => wake = done);
  const stop = (reason) => {
    why ??= reason;
    wake();
  };
  for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(name, () => stop({ code: NO_RESULT, says: `stopped by ${name}` }));

  if (withInput) process.stdin.on("close", () => stop({ code: NO_RESULT, says: "stopped, because whoever started it is gone" })).on("error", () => {}).resume();

  writeFileSync(`${claim}.${own}`, JSON.stringify({ own, commit }));
  renameSync(`${claim}.${own}`, claim);
  const look = () => {
    const newest = JSON.parse(read(claim) || "{}");
    if (newest.own && newest.own !== own) stop({ code: REPLACED, says: `replaced by ${newest.commit}` });
  };
  const looks = setInterval(look, 200);

  // The lock belongs to `flock`, which ends as soon as this process does, however that happens. So none can stay.
  // The signal ends it too while it still waits in line.
  const lock = spawn("setpriv", ["--pdeathsig", "KILL", "flock", join(home, "lane.lock"), "sh", "-c", "echo; read -r _"], { stdio: ["pipe", "pipe", "inherit"], detached: true });
  const gone = new Promise(done => lock.on("error", error => done(error.message)).on("exit", () => done("its lock is gone")));
  gone.then(says => stop({ code: NO_RESULT, says }));
  const waits = setTimeout(() => console.log(`Lane: ${what} waits, because another check runs.`), 1000);
  const isMine = await Promise.race([new Promise(done => lock.stdout.once("data", () => done(true))), stopped]);
  clearTimeout(waits);
  if (!isMine) lock.kill("SIGKILL");

  let ended;
  if (!why) {
    // What a lane left that was killed. The name is never used twice, so this can be nobody else's.
    const [before] = read(last).split("\n");
    if (before) await end(before);
    look();
  }
  if (!why) ended = await inScope();

  // From here on nothing changes the result, also not the end of the lock.
  const { code, says } = why ?? ended;
  clearInterval(looks);
  lock.stdin.on("error", () => {}).end();
  await gone;
  if (JSON.parse(read(claim) || "{}").own === own) rmSync(claim, { force: true });
  console.log(`Lane: ${what}: ${says}, ${((performance.now() - from) / 60_000).toFixed(1)} min with the time it waited.`);
  process.exitCode = code;

  async function inScope() {
    console.log(`Lane: ${what} begins.`);
    // The first process of the scope kills all of it once this one is gone, which closes the socket. It says where it is.
    const guarded = `group=/sys/fs/cgroup$(sed -n s/^0:://p /proc/self/cgroup)
      (trap '' TERM INT HUP; read -r _ <&3; echo 1 > "$group/cgroup.kill") > /dev/null 2>&1 &
      echo "$! $group" >&3
      exec "$@" 3<&-`;
    const parts = split();
    const child = spawn("taskset", ["-c", parts?.lane ?? `0-${cpus().length - 1}`,
      "systemd-run", "--user", "--scope", "--quiet", "--collect", "--property=CPUWeight=10000", `--unit=orchard-lane-${own}`, "--",
      "sh", "-c", guarded, "lane", ...command], {
      // In a group of its own, so that a stop reaches what the command started before all of it is killed.
      detached: true, stdio: ["ignore", "inherit", "inherit", "pipe"],
      env: { XDG_RUNTIME_DIR: `/run/user/${process.getuid()}`, ...outside(process.env), ORCHARD_IN_LANE: "1", ...(parts && { ORCHARD_PAGES_ON: parts.pages, ORCHARD_OTHERS_ON: parts.others }) },
    });
    const line = child.stdio[3].on("error", () => {});
    const over = new Promise(done => child.on("error", error => done({ error: error.message })).on("exit", (code, signal) => done({ code, signal })));
    const place = await Promise.race([new Promise(done => line.once("data", data => done(String(data).trim()))), over.then(() => undefined), pause(30_000, undefined, { ref: false })]);
    if (!place?.includes("/orchard-lane-")) {
      if (child.pid && child.exitCode === null && child.signalCode === null) process.kill(-child.pid, "SIGKILL");
      return { code: NO_RESULT, says: "it could not start in a scope of systemd" };
    }
    const [, guard, group] = /^(\d+) (.+)$/.exec(place);
    // `light` reads the second line.
    writeFileSync(last, `${group}\n${parts?.free ?? ""}\n`);
    if (!existsSync(join(group, "cpu.weight"))) console.log("Lane: this systemd gives no weight to a scope, so nothing protects this check from others.");

    const left = () => inside(group).filter(pid => pid !== Number(guard));
    await Promise.race([over, stopped]);
    if (why) {
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
      // Whoever was asked may take its time, and check.mjs gives its steps ten seconds. The third field after the name is the group.
      const wasAsked = pid => read(`/proc/${pid}/stat`).split(") ").at(-1).split(" ")[2] === `${child.pid}`;
      await until(() => !left().some(wasAsked), 15);
    }
    await until(() => left().length === 0, 2);
    if (left().length > 0) console.log(`Lane: this was still there at the end, and is stopped now:\n${left().map(pid => `  ${named(pid)}`).join("\n")}`);
    await end(group);
    line.destroy();
    rmSync(last, { force: true });
    const { code, signal, error } = await over;
    // A shell says 128 and more for a signal that ended what it ran.
    if (error || signal || code > 128) return { code: NO_RESULT, says: `cut by ${error ?? signal ?? `signal ${code - 128}`}` };
    return { code: [REPLACED, NO_RESULT].includes(code) ? 1 : code, says: code === 0 ? "passed" : `FAILED with ${code}` };
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values: { branch, commit, "with-input": withInput }, positionals: command } = parseArgs({ allowPositionals: true, options: { branch: { type: "string" }, commit: { type: "string" }, "with-input": { type: "boolean" } } });
  if (!branch || !/^[0-9a-f]{7,40}$/.test(commit ?? "") || command.length === 0 || process.platform !== "linux") {
    console.error("Usage, on Linux: node scripts/lane.mjs --branch <name> --commit <sha> [--with-input] -- <command…>");
    process.exit(2);
  }
  try {
    await run({ branch, commit, withInput, command });
    // An input that is still open would hold it here.
    process.exit();
  } catch (error) {
    // The guard of the scope and the lock end with this process.
    console.error(error);
    console.log("Lane: no result, because the lane itself failed.");
    process.exit(NO_RESULT);
  }
}

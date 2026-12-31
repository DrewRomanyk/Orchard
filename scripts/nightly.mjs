// Run from a dedicated clone by the user timer. No runner, status or merge gate is involved.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, openSync, closeSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { judge } from "./github/checks.mjs";
import { TRUNK } from "./trunk.mjs";

const TITLE = "The nightly run of main failed";
const MARK = "<!-- orchard-nightly -->";
export function issue(commit, gh) {
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error("Expected a commit of main.");
  const all = JSON.parse(gh("issue", "list", "--state", "all", "--author", "@me", "--search", `"${TITLE}" in:title`, "--json", "number,title,body,state"));
  const found = all.find(one => one.title === TITLE && one.body?.trimEnd().endsWith(MARK));
  // A public issue must contain no output or paths from the computer.
  const body = [`The independent nightly check failed at ${commit}.`, "See the local log for the failing tests. This report does not block merges.", MARK].join("\n\n");
  if (!found) return gh("issue", "create", "--title", TITLE, "--body", body);
  if (found.state === "CLOSED") gh("issue", "reopen", String(found.number));
  return gh("issue", "edit", String(found.number), "--body", body);
}

export function available(time, paused) {
  return !paused && (time.getHours() === 5 || time.getHours() === 6 && time.getMinutes() < 59);
}

async function night() {
  const pause = process.env.ORCHARD_PAUSE_FILE;
  if (!pause?.startsWith("/")) throw new Error("Set ORCHARD_PAUSE_FILE to an absolute path.");
  delete process.env.ORCHARD_PAUSE_FILE;
  const allowed = () => available(new Date(), existsSync(pause));
  if (!allowed()) return;
  const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: "utf8", timeout: 60_000 }).trim();
  const git = (...args) => run("git", ...args);
  git("fetch", "--quiet", "origin", `refs/heads/${TRUNK}:refs/remotes/origin/${TRUNK}`);
  const commit = git("rev-parse", `refs/remotes/origin/${TRUNK}`);
  const dir = mkdtempSync(join(tmpdir(), "orchard-night-")), tree = join(dir, "tree");
  const log = join(process.env.STATE_DIRECTORY, "last.log");
  try {
    git("worktree", "add", "--quiet", "--detach", tree, commit);
    if (!allowed()) return;
    const fd = openSync(log, "w", 0o600);
    // Without Chrome the page tests otherwise look inside the fresh checkout, outside Playwright's install cache.
    const env = { ...process.env, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH || join(homedir(), ".cache/ms-playwright") };
    const job = spawn(process.execPath, ["scripts/lane.mjs", "--branch", "nightly", "--commit", commit, "--", "bash", "-ec",
      "mise trust --quiet && mise exec -- pnpm --dir web install --frozen-lockfile && mise exec -- pnpm --dir web exec playwright install chromium && exec mise exec -- node scripts/check.mjs --browser --verbose"],
      { cwd: tree, env, stdio: ["ignore", fd, fd] });
    closeSync(fd);
    let stopped = false;
    const stop = () => { stopped = true; job.kill("SIGTERM"); };
    const timer = setInterval(() => { if (!allowed()) stop(); }, 2000);
    process.on("SIGTERM", stop);
    const code = await new Promise((done, fail) => job.on("exit", done).on("error", fail)).finally(() => {
      clearInterval(timer);
      process.off("SIGTERM", stop);
    });
    if (stopped || !allowed()) return;
    const answer = judge({ code, log: readFileSync(log, "utf8"), runs: "the whole" });
    console.log(commit, answer.state);
    if (answer.state === "failure") issue(commit, (...args) => run("gh", ...args));
    if (answer.state !== "success") process.exitCode = 1;
  } finally {
    if (existsSync(join(tree, ".git"))) git("worktree", "remove", "--force", tree);
    rmSync(dir, { recursive: true, force: true });
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await night();

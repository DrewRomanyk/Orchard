import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { expect, test as base, type Page } from "@playwright/test";
import { useRepository, newTask, tapsLikeAPerson } from "../browser/orchard.ts";
import { preparedDemo } from "./prepared.ts";
import { Proxy } from "./proxy.ts";

const PROGRAM = fileURLToPath(new URL("../../../target/debug/orchard", import.meta.url));
/** The page's build. A test can take another one with `test.use`. */
const DIST = fileURLToPath(new URL("../../dist", import.meta.url));

export const QUIET_PLAN = `## Outcome

At night nothing rings.

## Approach

Check the time before ringing.

## Scope

The bell only. Alarms stay as they are.

## Acceptance

- At midnight the bell stays quiet and an alarm rings.
`;

const SCRIPT = `
call get_brief {}
write quiet.txt At night nothing rings.
call request_help {"kind": "decision", "goal": "Know when night is", "situation": "People travel.", "ask": "Which clock counts?", "subjectRevision": "publication-1", "designRef": {"artifactRef": "scope", "revision": "publication-1"}, "blocking": true, "options": [{"label": "The phone's", "consequence": "It follows them."}, {"label": "The one at home", "consequence": "It stays."}], "recommendation": "The phone's", "safeDefault": "Nothing is muted."}
finish

== run 2
call take_messages {}
append quiet.txt The phone decides.
call finish_phase {"summary": "Quiet at night", "gaps": ["Holidays"], "handled": "$ids"}
finish
`;

const VERIFY = `
call get_brief {}
call finish_phase {"summary": "It is quiet", "gaps": []}
finish
`;

/** The numbers of the owner's messages are 1, 3 and 5, because an answer has one too. */
const THREAD = `
call get_brief {}
call take_messages {}
call reply_to_owner {"answers": 1, "text": "The cache is missing."}
call finish {"note": "Said why"}
finish

== run 2
call take_messages {}
call reply_to_owner {"answers": 3, "text": "One line is enough."}
call finish {"note": "Said how much"}
finish

== run 3
call take_messages {}
call reply_to_owner {"answers": 5, "text": "Then it is fast again."}
call finish {"note": "Said what then"}
finish
`;

/** A restricted PATH, so Orchard finds none of the owner's own agent tools. */
const ENV = { HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, USER: "Drew", PATH: `${dirname(process.execPath)}:/usr/bin:/bin` };

/** An Orchard that knows nothing yet, and a repository for it. */
function empty(): { dir: string; repo: string } {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "orchard-browser-")));
  const repo = join(dir, "repo");
  mkdirSync(repo);
  mkdirSync(join(dir, "scripts"));
  for (const [name, text] of [["default", "crash 3\n"], ["implement", SCRIPT], ["verify", VERIFY], ["thread", THREAD]] as const) writeFileSync(join(dir, "scripts", `${name}.txt`), text);
  writeFileSync(join(repo, "README.md"), "Bells\n");
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Drew", "-c", "user.email=drew@example.com", ...args], { cwd: repo });
  git("init", "--quiet", "--initial-branch=main");
  git("add", ".");
  git("commit", "--quiet", "--message=Bells");
  return { dir, repo };
}

/**
 * Taps, and the page never hears the answer. It ends only once the page lost it. Before that the Host may not have answered
 * yet, and then nothing gets lost at all.
 */
export async function loses(page: Page, orchard: Orchard, path: string, tap: () => Promise<unknown>): Promise<void> {
  const lost = page.waitForEvent("requestfailed", (one) => one.method() === "POST" && new URL(one.url()).pathname === path);
  orchard.loseAnswers = path;
  await Promise.all([lost, tap()]);
  orchard.loseAnswers = false;
}

/** The Host as it runs, without the proxy. `dir` is the folder of this test, and a demo makes its own in there. */
export interface Real { url: string; dir: string; repo: string; link: () => Promise<string>; script: (name: string, text: string) => void }

export interface Orchard extends Real, Omit<Proxy, "listen" | "close"> {
  /** Signs in and opens an address such as `tasks/t-late`. */
  open: (address?: string) => Promise<void>;
}

/**
 * Each test gets its own Orchard, repository and data. `orchard` has a proxy in front of it, with which a test sees and breaks
 * what is between the page and the Host. With `prepared` it begins with what the demo's stand-ins did, with `demo` it is the demo as somebody starts it, and else empty. `start` is for a test that needs the real port, a certain one, or something before it.
 */
export const test = base.extend<{ limits: string | undefined; web: string; packs: string | undefined; prepared: boolean; demo: boolean; start: (port?: number) => Promise<Real>; orchard: Orchard; wrong: string[] }>({
  limits: [undefined, { option: true }],
  web: [DIST, { option: true }],
  /** A folder with the owner's own packs. */
  packs: [undefined, { option: true }],
  prepared: [false, { option: true }],
  demo: [false, { option: true }],
  wrong: [async ({ page }, use) => {
    const wrong: string[] = [];
    page.on("pageerror", (error) => wrong.push(error.message));
    page.on("console", (message) => {
      if (/Content Security Policy|React|Base UI|Warning/i.test(message.text())) wrong.push(message.text());
    });
    // Without the Host, the page's own service worker answers with an error.
    page.on("response", (response) => {
      if (response.status() >= 400 && !response.fromServiceWorker()) wrong.push(`${response.status()} ${response.url()}`);
    });
    await use(wrong);
    expect(wrong, "errors, blocked content, refused requests or requests to elsewhere").toEqual([]);
  }, { auto: true }],
  orchard: async ({ page, start, wrong }, use) => {
    const real = await start();
    const proxy = new Proxy(Number(new URL(real.url).port));
    const url = await proxy.listen();
    page.on("request", (request) => {
      // A picture that the page has fetched already.
      if (!request.url().replace(/^blob:/, "").startsWith(url)) wrong.push(`Asked for ${request.url()}`);
    });
    const link = async () => (await real.link()).replace(real.url, url);
    const open = async (address = "") => {
      await page.goto(await link());
      await expect(page.locator("#main")).toBeVisible();
      if (address) await page.goto(`${url}#/${address}`);
    };
    await use(Object.assign(proxy, { ...real, url, link, open }));
    await proxy.close();
    if (proxy.ended) wrong.splice(0, wrong.length, ...wrong.filter((what) => !what.startsWith("401 ")));
  },
  start: async ({ page, web, packs, prepared, demo, limits }, use) => {
    const played = () => { const dir = preparedDemo(ENV); return { dir, repo: join(dir, "ridgeline-web") }; };
    // The demo makes its folder in there.
    const bare = () => { const dir = realpathSync(mkdtempSync(join(tmpdir(), "orchard-browser-"))); return { dir, repo: "" }; };
    const { dir, repo } = demo ? bare() : prepared ? played() : empty();
    const script = (name: string, text: string) => writeFileSync(join(dir, "scripts", `${name}.txt`), text);
    let stop = async () => {};
    const start = async (port = 0): Promise<Real> => {
      const orchard = spawn(PROGRAM, ["serve", "--port", String(port), "--print-link", "--web", web, ...(packs === undefined ? [] : ["--packs", packs]), ...(demo ? ["--demo"] : ["--data", join(dir, "data"), "--stand-in", join(dir, "scripts")])], {
        env: demo ? { ...ENV, TMPDIR: dir } : { ...ENV, ORCHARD_LIMITS: limits },
        stdio: ["pipe", "pipe", "inherit"],
      });
      const ended = new Promise((done) => orchard.once("exit", done));
      stop = async () => { orchard.kill("SIGINT"); await ended; };
      const links = createInterface(orchard.stdout)[Symbol.asyncIterator]();
      const next = async (): Promise<string> => {
        for (;;) {
          const { value, done } = await links.next();
          if (done) throw new Error("Orchard ended without a link");
          const link = /^Sign in: (.*)$/.exec(value)?.[1];
          if (link) return link;
        }
      };
      let shown: string | undefined = await next();
      const link = async () => {
        const first = shown;
        shown = undefined;
        if (first) return first;
        orchard.stdin.write("\n"); // Each works once, and Enter shows another one.
        return next();
      };
      return { url: shown.split("#")[0]!, dir, repo, link, script };
    };
    tapsLikeAPerson(page);
    try {
      await use(start);
    } finally {
      await stop();
      rmSync(dir, { recursive: true, force: true });
    }
  },
});

export { expect };

export const CHECK = 'echo "The notes say: $(cat notes.md)"\ngrep -q right notes.md\n';

/** Begins a check that waits until `letGo`. It sees only its own copy of the files, so it waits there until the test takes this away. */
export const HELD = "touch held\nwhile [ -e held ]; do sleep 0.2; done\n";

/** Lets the one check that waits go on. */
export async function letGo({ dir }: Orchard) {
  let at: string[] = [];
  await expect.poll(() => {
    try {
      at = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((path) => path.endsWith("/held"));
    } catch (error) {
      // Orchard clears a folder while this reads it. The next look sees the rest.
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      at = [];
    }
    return at.length;
  }, { timeout: 90_000 }).toBe(1);
  rmSync(join(dir, at[0]!));
}

/** What the stand-in plays in each run of a step. */
export const plays = (orchard: Orchard, step: string, runs: string[]) => orchard.script(step, runs.map((run, i) => `== run ${i + 1}\n${run}`).join("\n"));

/** Before the owner starts the work: each step waits for them, also if every check passes. */
export const acceptsEach = (page: Page) => page.getByRole("checkbox", { name: "Accept a step by itself if every check passes" }).uncheck();

/** A new task whose only check passes on the word "right", and the page on which its design waits. */
export async function toApprove(page: Page, orchard: Orchard, runs: string[], check = CHECK) {
  plays(orchard, "implement", runs);
  await toTask(page, orchard, "Small change", check);
  await expect(page.getByRole("region", { name: "Approve r1" })).toBeVisible();
}

/** The same with any workflow, where its owner has not said yes to anything. */
export async function toTask(page: Page, orchard: Orchard, workflow: string, check = CHECK, design?: string) {
  writeFileSync(join(orchard.repo, "check.sh"), check);
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Drew", "-c", "user.email=drew@example.com", ...args], { cwd: orchard.repo });
  git("add", ".");
  git("commit", "--quiet", "--message=A check");
  await orchard.open("accounts");
  const standIn = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Stand-in", exact: true }) });
  await standIn.getByRole("button", { name: "Allow without a limit" }).click();
  await expect(standIn.getByRole("button", { name: "Allow without a limit" })).toHaveCount(0);
  await page.goto(`${orchard.url}#/projects/new`);
  await useRepository(page);
  await page.getByLabel("Repository folder").fill(orchard.repo);
  await page.getByLabel("Name", { exact: true }).fill("Bells");
  await expect(page.getByLabel("Branch new work starts from")).toHaveValue("main");
  await page.getByRole("button", { name: "Add a check" }).click();
  await page.getByLabel("Name of check 1").fill("Unit tests");
  await page.getByLabel("Command of check 1").fill("sh check.sh");
  await page.getByRole("button", { name: "Add project" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Bells" })).toBeVisible();
  await newTask(page, page.url().split("/projects/")[1]!, { title: "Quiet hours", outcome: "At night nothing rings.", workflow, ...(design !== undefined ? { design } : workflow === "Small change" && { design: QUIET_PLAN }) });
}

import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { expect, test as base } from "@playwright/test";
import { tapsLikeAPerson } from "../browser/orchard.ts";

const PROGRAM = fileURLToPath(new URL("../../../target/debug/orchard", import.meta.url));
/** The page's build. A test can take another one with `test.use`. */
const DIST = fileURLToPath(new URL("../../dist", import.meta.url));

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

interface Real { link: string; url: string; repo: string }

/** Each test gets its own Orchard, repository and data. `start` is for a test that needs a certain port, or something before it. */
export const test = base.extend<{ web: string; start: (port?: number) => Promise<Real>; real: Real }>({
  web: [DIST, { option: true }],
  real: async ({ start }, use) => use(await start()),
  start: async ({ page, web }, use) => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "orchard-browser-")));
    const repo = join(dir, "repo");
    mkdirSync(repo);
    mkdirSync(join(dir, "scripts"));
    writeFileSync(join(dir, "scripts/default.txt"), "crash 3\n");
    writeFileSync(join(dir, "scripts/implement.txt"), SCRIPT);
    writeFileSync(join(dir, "scripts/thread.txt"), THREAD);
    writeFileSync(join(repo, "README.md"), "Bells\n");
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Drew", "-c", "user.email=drew@example.com", ...args], { cwd: repo });
    git("init", "--quiet", "--initial-branch=main");
    git("add", ".");
    git("commit", "--quiet", "--message=Bells");

    let stop = async () => {};
    const start = async (port = 0): Promise<Real> => {
      // A restricted PATH, so Orchard finds none of the owner's own agent tools.
      const orchard = spawn(PROGRAM, ["serve", "--port", String(port), "--print-link", "--web", web, "--data", join(dir, "data"), "--stand-in", join(dir, "scripts")], {
        env: { HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, USER: "Drew", PATH: `${dirname(process.execPath)}:/usr/bin:/bin` },
        stdio: ["ignore", "pipe", "inherit"],
      });
      const ended = new Promise((done) => orchard.once("exit", done));
      stop = async () => { orchard.kill("SIGINT"); await ended; };
      let link = "";
      for await (const line of createInterface(orchard.stdout)) {
        link = /^Sign in: (.*)$/.exec(line)?.[1] ?? "";
        if (link) break;
      }
      return { link, url: link.split("#")[0]!, repo };
    };
    tapsLikeAPerson(page);
    const wrong: string[] = [];
    page.on("pageerror", (error) => wrong.push(error.message));
    page.on("console", (message) => {
      if (/Content Security Policy|React|Warning/i.test(message.text())) wrong.push(message.text());
    });
    page.on("response", (response) => {
      if (response.status() >= 400) wrong.push(`${response.status()} ${response.url()}`);
    });
    try {
      await use(start);
    } finally {
      await stop();
      rmSync(dir, { recursive: true, force: true });
    }
    expect(wrong, "errors, blocked content or refused requests").toEqual([]);
  },
});

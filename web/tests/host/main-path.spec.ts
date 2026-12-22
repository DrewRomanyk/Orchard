import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { expect, test as base } from "@playwright/test";

const PROGRAM = fileURLToPath(new URL("../../../target/debug/orchard", import.meta.url));
const WEB = fileURLToPath(new URL("../../dist", import.meta.url));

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

interface Real { link: string; url: string; repo: string }

/** Each test gets its own Orchard, repository and data. */
const test = base.extend<{ real: Real }>({
  real: async ({ page }, use) => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "orchard-browser-")));
    const repo = join(dir, "repo");
    mkdirSync(repo);
    mkdirSync(join(dir, "scripts"));
    writeFileSync(join(dir, "scripts/default.txt"), "crash 3\n");
    writeFileSync(join(dir, "scripts/implement.txt"), SCRIPT);
    writeFileSync(join(repo, "README.md"), "Bells\n");
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Drew", "-c", "user.email=drew@example.com", ...args], { cwd: repo });
    git("init", "--quiet", "--initial-branch=main");
    git("add", ".");
    git("commit", "--quiet", "--message=Bells");

    // A restricted PATH, so Orchard finds none of the owner's own agent tools.
    const orchard = spawn(PROGRAM, ["serve", "--port", "0", "--print-link", "--web", WEB, "--data", join(dir, "data"), "--stand-in", join(dir, "scripts")], {
      env: { HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, USER: "Drew", PATH: `${dirname(process.execPath)}:/usr/bin:/bin` },
      stdio: ["ignore", "pipe", "inherit"],
    });
    const ended = new Promise((done) => orchard.once("exit", done));
    let link = "";
    for await (const line of createInterface(orchard.stdout)) {
      link = /^Sign in: (.*)$/.exec(line)?.[1] ?? "";
      if (link) break;
    }
    const url = link.split("#")[0]!;
    const wrong: string[] = [];
    page.on("pageerror", (error) => wrong.push(error.message));
    page.on("console", (message) => {
      if (/Content Security Policy|React|Warning/i.test(message.text())) wrong.push(message.text());
    });
    page.on("response", (response) => {
      if (response.status() >= 400) wrong.push(`${response.status()} ${response.url()}`);
    });
    try {
      await use({ link, url, repo });
    } finally {
      orchard.kill("SIGINT");
      await ended;
      rmSync(dir, { recursive: true, force: true });
    }
    expect(wrong, "errors, blocked content or refused requests").toEqual([]);
  },
});

test("from an empty Orchard to an accepted branch", async ({ page, real }) => {
  const phone = test.info().project.name === "phone";
  const back = async () => {
    if (phone) await page.getByRole("button", { name: "Back to the task" }).click();
  };
  await page.goto(real.link);
  await expect(page.getByRole("navigation", { name: "Orchard" })).toBeVisible();

  await page.goto(`${real.url}#/projects/new`);
  await page.getByLabel("Name", { exact: true }).fill("Bells");
  await page.getByLabel("Repository folder").fill(real.repo);
  await page.getByLabel("Branch new work starts from").fill("main");
  if (!await page.getByLabel("Check name").count()) await page.getByRole("button", { name: "Add another check" }).click();
  await page.getByLabel("Check name").fill("Says something");
  await page.getByLabel("Command").fill("test -s README.md");
  await page.getByRole("button", { name: "Add project" }).click();
  await page.getByRole("link", { name: "New task" }).click();

  await page.getByLabel("Title").fill("Quiet hours");
  await page.getByLabel("Outcome").fill("At night nothing rings.");
  await page.getByRole("radio", { name: /^Build a change/ }).check();
  await expect(page.getByLabel("Design", { exact: true })).toHaveValue(/## Acceptance/);
  await page.getByRole("button", { name: "Create task" }).click();
  await page.getByRole("button", { name: "Approve r1" }).click();
  await back();

  const start = page.getByRole("region", { name: "Start Implement" });
  await start.getByRole("radio", { name: /Stand-in/ }).check();
  await start.getByRole("button", { name: "Start on Stand-in" }).click();

  const card = page.getByRole("article", { name: "Which clock counts?" });
  await card.getByRole("radio", { name: /The phone/ }).check();
  await card.getByRole("button", { name: "Record for r1" }).click();
  await expect(card).toContainText("Your decision for r1");

  const next = page.getByRole("region", { name: "Continue Implement" });
  await next.getByRole("button", { name: "Continue on Stand-in" }).click();

  const accept = page.getByRole("button", { name: /^Accept commit [0-9a-f]{7}$/ });
  await expect(page.getByRole("listitem").filter({ hasText: "Says something" }).first()).toContainText(/passed/i);
  // The check may have ended while the result was on screen. Then the page asks to read that first.
  const read = page.getByRole("button", { name: "I read what changed" });
  await expect(async () => {
    if (await read.isVisible()) await read.click();
    await expect(accept).toBeEnabled({ timeout: 500 });
  }).toPass();
  await accept.click();
  await expect(page.getByRole("button", { name: /Implement Done/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Verify Ready to start/ })).toBeVisible();

  const git = (...args: string[]) => execFileSync("git", args, { cwd: real.repo, encoding: "utf8" }).trim();
  const added = () => git("branch", "--list", "--format=%(refname:short)", "orchard/*");
  // Any other news can show the page the decision a moment before the branch is there.
  await expect.poll(added, { timeout: 5_000 }).not.toBe("");
  const branch = added();
  expect(branch).toMatch(/^orchard\/.*quiet-hours-implement$/);
  expect(git("show", `${branch}:quiet.txt`)).toBe("At night nothing rings.\nThe phone decides.");
  expect(git("status", "--porcelain")).toBe("");
  expect(readFileSync(join(real.repo, ".git/HEAD"), "utf8")).toBe("ref: refs/heads/main\n");

  // What the task is for is part of what the owner agreed to.
  const task = new URL(page.url().replace("#/", "")).pathname;
  await page.goto(`${real.url}#${task}?show=design`);
  const design = page.getByRole("complementary");
  await design.getByRole("button", { name: "Edit the design" }).click();
  const words = design.getByRole("textbox", { name: "Design" });
  await words.fill((await words.inputValue()).replace("## Outcome\n", "## Outcome\n\nIn the morning it rings again.\n"));
  await design.getByRole("button", { name: "Save as a new revision" }).click();
  await expect(design).toContainText("A protected section changed: Outcome.");
});

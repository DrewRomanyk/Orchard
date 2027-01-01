// Guards tap: from an empty Orchard to an accepted branch
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { useRepository, dock, newTask, step, toSettings } from "../browser/orchard.ts";
import { acceptsEach, expect, QUIET_PLAN, test } from "./orchard.ts";

test("from an empty Orchard to an accepted branch", async ({ page, orchard }) => {
  // So long that the page can show it at work, however busy this computer is.
  orchard.script("verify", "call get_brief {}\nhang\n");
  await orchard.open();
  // The small script that sets the look before anything is drawn.
  expect(await page.evaluate(async () => (await fetch("/look.js")).headers.get("content-type"))).toMatch(/javascript/);

  await page.goto(`${orchard.url}#/projects/new`);
  await useRepository(page);
  await page.getByLabel("Repository folder").fill(orchard.repo);
  await page.getByLabel("Name", { exact: true }).fill("Bells");
  await expect(page.getByLabel("Branch new work starts from")).toHaveValue("main");
  await page.getByRole("button", { name: "Add a check" }).click();
  await page.getByLabel("Name of check 1").fill("Says something");
  await page.getByLabel("Command of check 1").fill("test -s README.md");
  await page.getByRole("button", { name: "Add project" }).click();
  await toSettings(page);
  await page.getByRole("navigation", { name: "Groups of settings" }).getByRole("link", { name: "Work" }).click();
  await page.getByText("If a check wants to download something").click();
  await expect(page.locator("code").filter({ hasText: /^\/.*\/prepared\/j\d+$/ })).toBeVisible();
  const project = /projects\/([^/?]+)/.exec(page.url())![1]!;
  // Where a new agent begins is what Orchard's own workflows say.
  await page.goto(`${orchard.url}#/packs?open=engineering/fix-a-bug`);
  await expect(page.getByRole("list", { name: "Phases of Fix a bug" }).getByRole("list", { name: "Steps of Build" }).getByRole("listitem")).toHaveText([/^ReproduceNew agent/, /^FixSame agent/, /^VerifyNew agent/]);
  // How a Lead comes to a task is in ask.spec.ts. Here nobody but the owner answers.
  await newTask(page, project, { title: "Quiet hours", outcome: "At night nothing rings.", workflow: "Small change", design: QUIET_PLAN });
  // One yes for the design and for its phases. It waits for what is in the way, and nobody taps again.
  const approve = page.getByRole("region", { name: "Approve r1" });
  // It is the only one that can start, so it stands there, and the tap names it.
  await expect(approve).toContainText(/Stand-in.*Costs nothing/);
  await acceptsEach(page);
  await dock(page).getByRole("button", { name: "Approve and start with Stand-in" }).click();
  await expect(page.getByRole("region", { name: "Starts by itself" })).toContainText("It could not start yet: Implement. Decide first what Stand-in may spend. Until then nothing starts by itself on it.");
  const task = new URL(page.url().replace("#/", "")).pathname;
  await page.goto(`${orchard.url}#/accounts`);
  const standIn = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Stand-in", exact: true }) });
  await expect(standIn).toContainText("One agent starts as soon as you tap, because you approved that before:");
  await expect(standIn).toContainText("Implement of Quiet hours, on Stand-in");
  await standIn.getByRole("button", { name: "Allow without a limit and start 1 agent" }).click();
  await page.goto(`${orchard.url}#${task}`);

  const card = page.getByRole("article", { name: "Which clock counts?" });
  await card.getByRole("radio", { name: /The phone/ }).check();
  await dock(page).getByRole("button", { name: "Answer and continue" }).click();
  await expect(card).toContainText("Your decision for r1");
  // The page stays with the answer until the owner goes on to what the task is at.
  await page.goto(`${orchard.url}#${task}`);

  const accept = dock(page).getByRole("button", { name: "Accept", exact: true });
  await expect(page.getByRole("link", { name: "Checks The one that must pass did" })).toBeVisible();
  // The check may have ended while the result was on screen. Then the page asks to read that first.
  const read = page.getByRole("button", { name: "I read what changed" });
  await expect(async () => {
    if (await read.isVisible()) await read.click();
    await expect(accept).toBeEnabled({ timeout: 500 });
  }).toPass();
  await accept.click();
  await expect(step(page, "Implement")).toHaveText(/, done$/);
  // The next phase started by itself, because the owner had said so.
  await expect(step(page, "Verify")).toHaveText(/, now$/);

  const git = (...args: string[]) => execFileSync("git", args, { cwd: orchard.repo, encoding: "utf8" }).trim();
  const added = () => git("branch", "--list", "--format=%(refname:short)", "orchard/*");
  // Any other news can show the page the decision a moment before the branch is there.
  await expect.poll(added, { timeout: 5_000 }).not.toBe("");
  const branch = added();
  expect(branch).toMatch(/^orchard\/.*quiet-hours-implement$/);
  expect(git("show", `${branch}:quiet.txt`)).toBe("At night nothing rings.\nThe phone decides.");
  expect(git("status", "--porcelain")).toBe("");
  expect(readFileSync(join(orchard.repo, ".git/HEAD"), "utf8")).toBe("ref: refs/heads/main\n");

  // What the task is for is part of what the owner agreed to.
  await page.goto(`${orchard.url}#${task}?show=design`);
  const design = page.getByRole("main");
  await design.getByRole("button", { name: "Edit the brief" }).click();
  const words = design.getByRole("textbox", { name: "Brief" });
  await words.fill((await words.inputValue()).replace("## Outcome\n", "## Outcome\n\nIn the morning it rings again.\n"));
  await design.getByRole("button", { name: "Save as a new revision" }).click();
  await expect(design).toContainText("A protected section changed: Outcome.");
});

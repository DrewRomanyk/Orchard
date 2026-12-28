import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { dock, sidebar, step, tapRow, toSettings } from "../browser/orchard.ts";
import { expect, test } from "./orchard.ts";

test("from an empty Orchard to an accepted branch", async ({ page, orchard }) => {
  // So long that the page can show it at work, however busy this computer is.
  orchard.script("verify", "call get_brief {}\nhang\n");
  await orchard.open();
  // The small script that sets the look before anything is drawn.
  expect(await page.evaluate(async () => (await fetch("/look.js")).headers.get("content-type"))).toMatch(/javascript/);

  await page.goto(`${orchard.url}#/projects/new`);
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
  await page.goBack();
  await page.goBack();
  await (await sidebar(page)).getByRole("button", { name: "New", exact: true }).click();
  await tapRow(page.getByRole("menuitem", { name: "Task" }));
  await page.getByRole("link", { name: "Write it myself" }).click();

  await page.getByLabel("Title").fill("Quiet hours");
  await page.getByLabel("Outcome").fill("At night nothing rings.");
  // What the form shows before the choice is made is what Orchard's own workflows say.
  const steps = page.getByRole("list", { name: "Steps of Build" }).getByRole("listitem");
  await page.getByRole("radio", { name: /^Fix a bug/ }).check();
  await expect(steps).toHaveText([/^Reproduce\s*New agent$/, "Fix", /^Verify\s*New agent$/]);
  await page.getByRole("radio", { name: /^Build a change/ }).check();
  await expect(page.getByLabel("Design", { exact: true })).toHaveValue(/## Outcome\n\nAt night nothing rings\.\n\n## Acceptance/);
  await page.getByRole("button", { name: "Create task" }).click();
  // One yes for the design and for its phases. It waits for what is in the way, and nobody taps again.
  const approve = page.getByRole("region", { name: "Approve r1" });
  // It is the only one that can start, so it stands there, and the tap names it.
  await expect(approve).toContainText(/Stand-in.*Costs nothing/);
  await dock(page).getByRole("button", { name: "Approve and start with Stand-in" }).click();
  await expect(page.getByRole("region", { name: "Starts by itself" })).toContainText("It could not start yet: Decide first what");
  const task = new URL(page.url().replace("#/", "")).pathname;
  await page.goto(`${orchard.url}#/accounts`);
  const standIn = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Stand-in", exact: true }) });
  await standIn.getByRole("button", { name: "Allow without a limit" }).click();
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
  await design.getByRole("button", { name: "Edit the design" }).click();
  const words = design.getByRole("textbox", { name: "Design" });
  await words.fill((await words.inputValue()).replace("## Outcome\n", "## Outcome\n\nIn the morning it rings again.\n"));
  await design.getByRole("button", { name: "Save as a new revision" }).click();
  await expect(design).toContainText("A protected section changed: Outcome.");
});

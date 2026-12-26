import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sidebar } from "../browser/orchard.ts";
import { expect, test } from "./orchard.ts";

test("from an empty Orchard to an accepted branch", async ({ page, orchard }) => {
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
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await page.getByText("If a check wants to download something").click();
  await expect(page.locator("code").filter({ hasText: /^\/.*\/prepared\/j\d+$/ })).toBeVisible();
  await page.goBack();
  await (await sidebar(page)).getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "Task" }).click();
  await page.getByRole("link", { name: "Write it myself" }).click();

  await page.getByLabel("Title").fill("Quiet hours");
  await page.getByLabel("Outcome").fill("At night nothing rings.");
  await page.getByRole("radio", { name: /^Build a change/ }).check();
  await expect(page.getByLabel("Design", { exact: true })).toHaveValue(/## Outcome\n\nAt night nothing rings\.\n\n## Acceptance/);
  await page.getByRole("button", { name: "Create task" }).click();
  await page.getByRole("button", { name: "Approve r1" }).click();
  // The page leads on from each decision, so nobody has to know where the next step is.
  await expect(page.getByText("Approved. Implement is ready to start.")).toBeVisible();
  await page.getByRole("button", { name: "Go to Implement" }).click();

  const start = page.getByRole("region", { name: "Start Implement" });
  await start.getByRole("radio", { name: /Stand-in/ }).check();
  await start.getByRole("button", { name: "Start with Stand-in" }).click();

  const card = page.getByRole("article", { name: "Which clock counts?" });
  await card.getByRole("radio", { name: /The phone/ }).check();
  await card.getByRole("button", { name: "Record for r1" }).click();
  await expect(card).toContainText("Your decision for r1");

  const next = page.getByRole("region", { name: "Continue Implement" });
  await next.getByRole("button", { name: "Continue with Stand-in" }).click();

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
  await expect(page.getByText("Verify is ready to start.")).toBeVisible();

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
  const task = new URL(page.url().replace("#/", "")).pathname;
  await page.goto(`${orchard.url}#${task}?show=design`);
  const design = page.getByRole("tabpanel");
  await design.getByRole("button", { name: "Edit the design" }).click();
  const words = design.getByRole("textbox", { name: "Design" });
  await words.fill((await words.inputValue()).replace("## Outcome\n", "## Outcome\n\nIn the morning it rings again.\n"));
  await design.getByRole("button", { name: "Save as a new revision" }).click();
  await expect(design).toContainText("A protected section changed: Outcome.");
});

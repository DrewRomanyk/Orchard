import { execFileSync } from "node:child_process";
import { expect } from "@playwright/test";
import { test } from "./real.ts";

test("the owner asks something without any project, reads the answer and asks on", async ({ page, real }) => {
  await page.goto(real.link);
  await expect(page.locator("#main")).toBeVisible();
  await page.goto(`${real.url}#/threads/new`);
  await page.getByLabel("What do you want to think over?").fill("Why is the export slow?\nIt was fast.");
  await page.getByRole("radio", { name: /Stand-in/ }).check();
  await expect(page.getByText("Only the folder that Orchard gives it")).toBeVisible();
  await page.getByRole("button", { name: "Send and start" }).click();
  await expect(page.locator("h1")).toHaveText("Why is the export slow?");
  const talk = page.getByRole("log", { name: "What you and the agent wrote" });
  await expect(talk.getByText("The cache is missing.")).toBeVisible();
  await expect(page.getByText("Not at work. Last on Stand-in.")).toBeVisible();

  await page.getByRole("textbox", { name: "Write back" }).fill("How much is it?");
  await page.getByRole("button", { name: "Send and start" }).click();
  await expect(talk.getByText("One line is enough.")).toBeVisible();
  await expect(talk.getByText("Answered.")).toHaveCount(2);

  // The page showed both answers, so none of them is new.
  await page.goto(`${real.url}#/threads`);
  const row = page.getByRole("main").getByRole("link", { name: /^Why is the export slow\?/ });
  await expect(row).toBeVisible();
  await expect(row).not.toContainText("New answer");
  await page.goto(`${real.url}#/needs-you`);
  await expect(page.locator("h1")).toHaveText(/Nothing needs you/);
});

test("a thread reads the last commit of a folder, and each answer says which one", async ({ page, real }) => {
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Kim", "-c", "user.email=kim@example.com", ...args], { cwd: real.repo, encoding: "utf8" }).trim();
  const last = () => git("rev-parse", "--short=7", "HEAD");
  const first = last();
  await page.goto(real.link);
  await expect(page.locator("#main")).toBeVisible();
  await page.goto(`${real.url}#/threads/new`);
  await page.getByLabel("What do you want to think over?").fill("What is this?");
  await page.getByRole("button", { name: "Give it a folder to read" }).click();
  await page.getByLabel("A folder to read").fill(real.repo);
  await expect(page.getByText(`The agent gets commit ${first} on main`)).toBeVisible();
  await page.getByRole("radio", { name: /Stand-in/ }).check();
  await page.getByRole("button", { name: "Send and start" }).click();
  const talk = page.getByRole("log", { name: "What you and the agent wrote" });
  await expect(talk.getByText(`It had read commit ${first} on main.`)).toBeVisible();
  await expect(page.getByText("Not at work. Last on Stand-in.")).toBeVisible();

  // The next run gets what is there by then, and the first answer still names what it rests on.
  git("commit", "--quiet", "--allow-empty", "--message=Louder bells");
  const second = last();
  await page.getByRole("textbox", { name: "Write back" }).fill("And now?");
  await page.getByRole("button", { name: "Send and start" }).click();
  await expect(talk.getByText(`It had read commit ${second} on main.`)).toBeVisible();
  await expect(talk.getByText(`It had read commit ${first} on main.`)).toBeVisible();
});

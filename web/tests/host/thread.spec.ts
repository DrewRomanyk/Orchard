import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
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

  // Out of the way, until something is written in it again.
  await row.click();
  await page.getByRole("button", { name: "Put away" }).click();
  await expect(page.getByText(/^You put this thread away at/)).toBeVisible();
  await page.goto(`${real.url}#/threads`);
  await expect(row).toHaveCount(0);
  await page.getByText("Put away (1)").click();
  await row.click();
  await page.getByRole("textbox", { name: "Write back" }).fill("And then?");
  await page.getByRole("button", { name: "Send and start" }).click();
  await expect(talk.getByText("Then it is fast again.")).toBeVisible();
  await page.goto(`${real.url}#/threads`);
  await expect(row).toBeVisible();
  await expect(page.getByText(/^Put away/)).toHaveCount(0);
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

test("a thread becomes a task: a new project, its first Lead, the Lead's list and the owner's yes", async ({ page, real }) => {
  await page.goto(real.link);
  await expect(page.locator("#main")).toBeVisible();
  await page.goto(`${real.url}#/threads/new`);
  await page.getByLabel("What do you want to think over?").fill("Why is the export slow?\nIt was fast.");
  await page.getByRole("radio", { name: /Stand-in/ }).check();
  await page.getByRole("button", { name: "Send and start" }).click();
  await expect(page.getByText("Not at work. Last on Stand-in.")).toBeVisible();
  const thread = page.url().split("/").at(-1)!;

  await page.getByRole("link", { name: "Turn into a task" }).click();
  await page.getByRole("link", { name: "Add a project" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Bells");
  await page.getByLabel("Repository folder").fill(real.repo);
  await expect(page.getByLabel("Branch new work starts from")).toHaveValue("main");
  await page.getByRole("button", { name: "Add project" }).click();
  await expect(page.getByRole("heading", { name: "Bells has no Lead yet" })).toBeVisible();
  await page.getByRole("radio", { name: /Stand-in/ }).check();
  await page.getByRole("button", { name: "Make it the Lead" }).click();

  const list = { why: "It is slow.", tasks: [{ key: "cache", title: "Cache the export", outcome: "It is fast.", workflow: "engineering/build-a-change", waits: [], thread, design: { text: "# Cache it", accept: false } }] };
  writeFileSync(join(real.repo, "../scripts/lead.txt"), `call take_messages {}\ncall propose_tasks ${JSON.stringify(list)}\ncall reply_to_owner {"answers": 1, "text": "One task waits for you."}\ncall finish {"note": "Proposed one"}\nfinish\n`);
  await page.getByRole("textbox", { name: "What do you want from the Lead?" }).fill("Make it fast again.");
  await expect(page.getByText(/up to the answer of Stand-in at/)).toBeVisible();
  await expect(page.getByText("“The cache is missing.”")).toBeVisible();
  await page.getByRole("button", { name: "Hand it over and start the Lead" }).click();
  await expect(page.locator("h1")).toHaveText("The Lead of Bells");
  await expect(page.getByText("One task waits for you.")).toBeVisible();

  const project = new URL(page.url().replace("#/", "")).pathname.replace(/\/lead$/, "");
  await page.goto(`${real.url}#${project}/proposal`);
  await expect(page.getByText(/^From the thread/)).toHaveText("From the thread Why is the export slow?");
  await page.getByRole("button", { name: /^Accept/ }).click();
  await page.getByRole("link", { name: "Cache the export" }).first().click();
  await expect(page.locator("h1")).toHaveText("Cache the export");
  await page.getByText(/^From the thread/).getByRole("link").click();
  await expect(page.getByText(/^Became/)).toHaveText("Became Cache the export.");
  await expect(page.getByText(/^Handed to the Lead of Bells at/)).toBeVisible();
});

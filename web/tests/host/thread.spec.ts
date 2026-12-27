import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";
import { about, tapRow, turnIntoTask } from "../browser/orchard.ts";
import { expect, test } from "./orchard.ts";

const withStandIn = async (page: Page) => {
  await page.getByRole("button", { name: "Choose who answers" }).click();
  await page.getByRole("radio", { name: /Stand-in/ }).check();
  await page.keyboard.press("Escape");
};

test("the owner asks something without any project, reads the answer and asks on", async ({ page, orchard }) => {
  await orchard.open("threads/new");
  await page.getByLabel("What do you want to think over?").fill("Why is the export slow?\nIt was fast.");
  await withStandIn(page);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator("h1")).toHaveText("Why is the export slow?");
  const talk = page.getByRole("log", { name: "What you and the agent wrote" });
  await expect(talk.getByText("The cache is missing.")).toBeVisible();
  await expect(talk.getByText(/^Working/)).toHaveCount(0);

  // Whoever leaves before the page has told Orchard may still see "New answer" (#516).
  const told = page.waitForResponse((one) => one.url().endsWith("/seen") && one.ok() && one.request().postDataJSON().newest === 4);
  await page.getByRole("textbox", { name: "Write back" }).fill("How much is it?");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(talk.getByText("One line is enough.")).toBeVisible();
  await expect(talk.getByText(/^Worked/)).toHaveCount(2);
  await told;

  // The page showed both answers, so none of them is new.
  await page.goto(`${orchard.url}#/threads`);
  const row = page.getByRole("main").getByRole("link", { name: /^Why is the export slow\?/ });
  await expect(row).toBeVisible();
  await expect(row).not.toContainText("New answer");

  // Out of the way, until something is written in it again.
  await row.click();
  await page.getByRole("button", { name: "More about this thread" }).click();
  await tapRow(page.getByRole("menuitem", { name: "Put away" }));
  await expect(page.getByText("Put away. A message brings it back.")).toBeVisible();
  await page.goto(`${orchard.url}#/threads`);
  await expect(row).toHaveCount(0);
  await page.getByText("Put away (1)").click();
  await row.click();
  await page.getByRole("textbox", { name: "Write back" }).fill("And then?");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(talk.getByText("Then it is fast again.")).toBeVisible();
  await page.goto(`${orchard.url}#/threads`);
  await expect(row).toBeVisible();
  await expect(page.getByText(/^Put away/)).toHaveCount(0);
  await page.goto(`${orchard.url}#/needs-you`);
  await expect(page.locator("#needs")).toHaveText("Nothing needs you");
});

test("a thread reads the last commit of a folder, and each answer says which one", async ({ page, orchard }) => {
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Kim", "-c", "user.email=kim@example.com", ...args], { cwd: orchard.repo, encoding: "utf8" }).trim();
  const last = () => git("rev-parse", "--short=7", "HEAD");
  const first = last();
  await orchard.open("threads/new");
  await page.getByLabel("What do you want to think over?").fill("What is this?");
  await page.getByRole("button", { name: "Give it a folder to read" }).click();
  await page.getByLabel("A folder to read").fill(orchard.repo);
  await expect(page.getByText(`The agent gets commit ${first} on main`)).toBeVisible();
  await withStandIn(page);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const talk = page.getByRole("log", { name: "What you and the agent wrote" });
  await expect(talk.getByText(`It had read commit ${first} on main.`)).toBeVisible();
  await expect(talk.getByText(/^Working/)).toHaveCount(0);

  // The next run gets what is there by then, and the first answer still names what it rests on.
  git("commit", "--quiet", "--allow-empty", "--message=Louder bells");
  const second = last();
  await page.getByRole("textbox", { name: "Write back" }).fill("And now?");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(talk.getByText(`It had read commit ${second} on main.`)).toBeVisible();
  await expect(talk.getByText(`It had read commit ${first} on main.`)).toBeVisible();
});

test("a thread becomes a task: a new project, its first Lead, the Lead's list and the owner's yes", async ({ page, orchard }) => {
  await orchard.open("threads/new");
  await page.getByLabel("What do you want to think over?").fill("Why is the export slow?\nIt was fast.");
  await withStandIn(page);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByRole("log").getByText("The cache is missing.")).toBeVisible();
  await expect(page.getByRole("log").getByText(/^Working/)).toHaveCount(0);
  const thread = page.url().split("/").at(-1)!;

  await turnIntoTask(page);
  await page.getByRole("main").getByRole("link", { name: "Add a project" }).click();
  await page.getByLabel("Repository folder").fill(orchard.repo);
  await page.getByLabel("Name", { exact: true }).fill("Bells");
  await expect(page.getByLabel("Branch new work starts from")).toHaveValue("main");
  await page.getByRole("button", { name: "Add project" }).click();
  await expect(page.getByRole("heading", { name: "Bells has no Lead yet" })).toBeVisible();
  await page.getByRole("radio", { name: /Stand-in/ }).check();
  await page.getByRole("button", { name: "Make it the Lead" }).click();

  const list = { message: 1, why: "It is slow.", tasks: [{ key: "cache", title: "Cache the export", outcome: "It is fast.", workflow: "engineering/build-a-change", waits: [], thread, design: { text: "# Cache it", accept: false } }] };
  orchard.script("lead", `call take_messages {}\ncall propose_tasks ${JSON.stringify(list)}\ncall reply_to_owner {"answers": 1, "text": "One task waits for you."}\ncall finish {"note": "Proposed one"}\nfinish\n`);
  await page.getByRole("textbox", { name: "What do you want from the Lead?" }).fill("Make it fast again.");
  await expect(page.getByText(/up to the answer of Stand-in at/)).toBeVisible();
  await expect(page.getByText("“The cache is missing.”")).toBeVisible();
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator("h1")).toHaveText("The Lead of Bells");
  await expect(page.getByText("One task waits for you.")).toBeVisible();

  const project = new URL(page.url().replace("#/", "")).pathname.replace(/\/lead$/, "");
  await page.goto(`${orchard.url}#${project}/proposal`);
  const line = page.getByRole("region", { name: "Cache the export" });
  await line.getByText("Details", { exact: true }).click();
  await expect(line.locator("dl > *").filter({ hasText: "From the thread" })).toContainText("Why is the export slow?");
  await page.getByRole("button", { name: /^Accept/ }).click();
  await page.getByRole("link", { name: "Cache the export" }).first().click();
  await expect(page.locator("h1")).toHaveText("Cache the export");
  await (await about(page)).getByRole("link", { name: "Why is the export slow?" }).click();
  await expect(page.getByText(/^Became/)).toHaveText("Became Cache the export.");
  await expect(page.getByText(/^Handed to the Lead of Bells at/)).toBeVisible();
});

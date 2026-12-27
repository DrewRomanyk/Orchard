import { execFileSync } from "node:child_process";
import type { Page } from "@playwright/test";
import { about, sidebar, turning, turnIntoTask } from "../browser/orchard.ts";
import { expect, test } from "./orchard.ts";

const withStandIn = async (page: Page) => {
  await page.getByRole("button", { name: "Choose who answers" }).click();
  await page.getByRole("radio", { name: /Stand-in/ }).check();
  await page.keyboard.press("Escape");
};

const closeDrawer = async (page: Page) => { if (test.info().project.name === "phone") await page.keyboard.press("Escape"); };

/** So long an answer has to stand there before a tap is meant for it too. */
const stood = (page: Page) => page.waitForTimeout(1100);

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
  const nav = await sidebar(page);
  const row = nav.getByRole("link", { name: /^Why is the export slow\?/ });
  await expect(row).toBeVisible();
  await expect(row).not.toHaveAccessibleName(/new answer/);
  await closeDrawer(page);

  // Out of the way, until something is written in it again.
  await stood(page);
  await page.getByRole("button", { name: "Settle", exact: true }).click();
  await expect(page.getByText("Settled. A message brings it back.")).toBeVisible();
  await page.goto(`${orchard.url}#/settings`);
  await sidebar(page);
  await expect(row).toHaveCount(0);
  await nav.getByRole("button", { name: /^Settled/ }).click();
  await row.click();
  await page.getByRole("textbox", { name: "Write back" }).fill("And then?");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(talk.getByText("Then it is fast again.")).toBeVisible();
  await sidebar(page);
  await expect(nav.getByRole("list", { name: "Your turn" }).getByRole("link", { name: /^Why is the export slow\?/ })).toBeVisible();
  await expect(nav.getByRole("button", { name: /^Settled/ })).toHaveCount(0);
  await closeDrawer(page);
  await page.goto(`${orchard.url}#/needs-you`);
  await expect(page.locator("#needs")).toHaveText("Nothing needs you");
});

test("a snoozed thread is snoozed on every device, and an answer brings it back at once", async ({ page, orchard, context }) => {
  await orchard.open("threads/new");
  await page.getByLabel("What do you want to think over?").fill("Why is the export slow?");
  await withStandIn(page);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const talk = page.getByRole("log", { name: "What you and the agent wrote" });
  await expect(talk.getByText("The cache is missing.")).toBeVisible();
  await expect(talk.getByText(/^Working/)).toHaveCount(0);
  await stood(page);
  await page.getByRole("button", { name: "Snooze", exact: true }).click();
  await page.getByRole("dialog", { name: "Snooze" }).getByRole("button", { name: /^Tomorrow morning/ }).click();
  await expect(page.getByText(/^Snoozed until .* before that\.$/)).toBeVisible();

  const other = await context.newPage();
  await other.goto(await orchard.link());
  const nav = await sidebar(other);
  const snoozed = nav.getByRole("button", { name: /^Snoozed/ });
  await expect(snoozed).toBeVisible();
  await snoozed.click();
  await expect(nav.getByRole("list", { name: "Snoozed" }).getByRole("link", { name: /^Why is the export slow\?.*back at/ })).toBeVisible();
  // Nothing has started because of it, and the owner's next word is what starts something.
  await expect(talk.getByText(/^Worked/)).toHaveCount(1);
  await page.getByRole("textbox", { name: "Write back" }).fill("How much is it?");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(talk.getByText("One line is enough.")).toBeVisible();
  await expect(nav.getByRole("list", { name: "Your turn" }).getByRole("link", { name: /^Why is the export slow\?/ })).toBeVisible();
  await expect(snoozed).toHaveCount(0);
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
  // Nothing is there yet, so all of it is made right beside the thread.
  const panel = turning(page);
  await panel.getByRole("combobox", { name: "Project" }).selectOption({ label: "+ New project…" });
  await page.getByLabel("Repository folder").fill(orchard.repo);
  await page.getByLabel("Name", { exact: true }).fill("Bells");
  await expect(page.getByLabel("Branch new work starts from")).toHaveValue("main");
  await page.getByRole("button", { name: "Add project" }).click();
  await expect(page.getByRole("heading", { name: "Bells has no Lead yet" })).toBeVisible();
  await page.getByRole("radio", { name: /Stand-in/ }).check();
  await page.getByRole("button", { name: "Make it the Lead" }).click();
  await panel.getByRole("combobox", { name: "Initiative" }).selectOption({ label: "+ New initiative…" });
  await panel.getByRole("textbox", { name: "Name" }).fill("A fast export");
  await panel.getByRole("textbox", { name: "Goal" }).fill("Nobody waits for it.");
  await panel.getByRole("textbox", { name: "Reached when" }).fill("It takes a second.");
  await panel.getByRole("button", { name: "Create initiative" }).click();
  await expect(panel.locator("#turn-initiative option:checked")).toHaveText("A fast export");

  const list = { message: 1, why: "It is slow.", tasks: [{ key: "cache", title: "Cache the export", outcome: "It is fast.", workflow: "engineering/build-a-change", waits: [], thread, design: { text: "# Cache it", accept: false } }] };
  orchard.script("lead", `call take_messages {}\ncall propose_tasks ${JSON.stringify(list)}\ncall reply_to_owner {"answers": 1, "text": "One task waits for you."}\ncall finish {"note": "Proposed one"}\nfinish\n`);
  await page.getByRole("textbox", { name: "What do you want from the Lead?" }).fill("Make it fast again.");
  await expect(page.getByText(/up to the answer of Stand-in at/)).toBeVisible();
  await expect(page.getByText("“The cache is missing.”")).toBeVisible();
  await panel.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator("h1")).toHaveText("The Lead of Bells");
  await expect(page.getByText("One task waits for you.")).toBeVisible();
  await expect(page.getByRole("group", { name: "You" })).toContainText("For the initiative A fast export");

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

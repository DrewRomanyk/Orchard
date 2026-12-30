// Guards rights, tap, data: who may start in a thread, a thread that becomes a task, and that a late word takes no newer reminder away
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { about, sidebar, takes, tray, turning, turnIntoTask, SEND } from "../browser/orchard.ts";
import { expect, test } from "./orchard.ts";

const withStandIn = (page: Page) => takes(page, /^Stand-in/);

const closeDrawer = async (page: Page) => { if (test.info().project.name === "phone") await page.keyboard.press("Escape"); };

/** So long an answer has to stand there before a tap is meant for it too. */
const stood = (page: Page) => page.waitForTimeout(1100);

test("the owner asks something without any project, reads the answer and asks on", async ({ page, orchard }) => {
  await orchard.open("threads/new");
  await page.getByLabel("What do you want to think over?").fill("Why is the export slow?\nIt was fast.");
  await withStandIn(page);
  await page.getByRole("button", { name: SEND }).click();
  await expect(page.locator("h1")).toHaveText("Why is the export slow?");
  const talk = page.getByRole("log", { name: "What you and the agent wrote" });
  await expect(talk.getByText("The cache is missing.")).toBeVisible();
  await expect(talk.getByText(/^Working/)).toHaveCount(0);

  // Whoever leaves before the page has told Orchard may still see "New answer" (old-516).
  const told = page.waitForResponse((one) => one.url().endsWith("/seen") && one.ok() && one.request().postDataJSON().newest === 4);
  await page.getByRole("textbox", { name: "Write back" }).fill("How much is it?");
  await page.getByRole("button", { name: SEND }).click();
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
  await page.getByRole("button", { name: SEND }).click();
  await expect(talk.getByText("Then it is fast again.")).toBeVisible();
  await sidebar(page);
  await expect(nav.getByRole("list", { name: "Your turn" }).getByRole("link", { name: /^Why is the export slow\?/ })).toBeVisible();
  await expect(nav.getByRole("button", { name: /^Settled/ })).toHaveCount(0);
  await closeDrawer(page);
  await page.goto(`${orchard.url}#/needs-you`);
  await expect(page.locator("#needs")).toHaveText("Nothing needs you");
});

test("the owner steers an agent at work, and the same run takes the words and answers", async ({ page, orchard }) => {
  orchard.script("thread", ["call get_brief {}", "call take_messages {}", "say I think long about it.", "hear", "wait 2", "call take_messages {}", 'call reply_to_owner {"text": "Then I leave the bell alone.", "answers": "$last:n"}', 'call finish {"note": "Said it."}', "finish"].join("\n"));
  await orchard.open("threads/new");
  await page.getByLabel("What do you want to think over?").fill("Why is the export slow?");
  await withStandIn(page);
  await page.getByRole("button", { name: SEND }).click();
  const talk = page.getByRole("log", { name: "What you and the agent wrote" });
  await expect(talk.getByText("I think long about it.")).toBeVisible();
  await page.getByRole("textbox", { name: "Write back" }).fill("Leave the bell alone");
  await expect(page.getByRole("button", { name: SEND })).toHaveText("Steer");
  await page.getByRole("button", { name: SEND }).click();
  await expect(tray(page)).toContainText("On its way. The agent reads it at its next step");
  await expect(talk.getByText("Then I leave the bell alone.")).toBeVisible();
  await expect(tray(page)).toHaveCount(0);
  await expect(talk.getByText("Leave the bell alone", { exact: true })).toHaveCount(1);
  await expect(talk.getByText(/^Worked/), "one run did all of it").toHaveCount(1);
});

test("a snoozed thread is snoozed on every device, and an answer brings it back at once", async ({ page, orchard, context }) => {
  await orchard.open("threads/new");
  await page.getByLabel("What do you want to think over?").fill("Why is the export slow?");
  await withStandIn(page);
  await page.getByRole("button", { name: SEND }).click();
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
  await page.getByRole("button", { name: SEND }).click();
  await expect(talk.getByText("One line is enough.")).toBeVisible();
  await expect(nav.getByRole("list", { name: "Your turn" }).getByRole("link", { name: /^Why is the export slow\?/ })).toBeVisible();
  await expect(snoozed).toHaveCount(0);
});

test("what a page says late takes away no reminder of a snooze that came after it", async ({ page, orchard, context }) => {
  // The first page has shown the answer, and its word about that takes long to arrive.
  let arrives = () => {};
  const held = new Promise<void>((go) => { arrives = go; });
  // It can say before that the question is on screen, and says nothing else until that one has ended.
  await page.route("**/api/threads/*/seen", async (route) => { if (route.request().postDataJSON().newest === 2) await held; await route.continue(); });
  await orchard.open("threads/new");
  await page.getByLabel("What do you want to think over?").fill("Why is the export slow?");
  await withStandIn(page);
  const says = page.waitForRequest((one) => one.url().endsWith("/seen") && one.postDataJSON().newest === 2);
  await page.getByRole("button", { name: SEND }).click();
  await expect(page.getByRole("log").getByText("The cache is missing.")).toBeVisible();
  await expect(page.getByRole("log").getByText(/^Working/)).toHaveCount(0);
  const late = (await says).response();
  const thread = page.url().split("#")[1]!;
  await page.goto(`${orchard.url}#/settings`);

  // Meanwhile the owner snoozes it on another one. The shortest time is hours, so this one is played. It begins only once that page
  // has left the thread, however long that takes: one that still shows it at the end rightly says that the owner saw it.
  const other = await context.newPage();
  let leaves = () => {};
  const left = new Promise<void>((go) => { leaves = go; });
  await other.route("**/api/threads/*/away", async (route) => { await left; await route.continue({ postData: JSON.stringify({ ...route.request().postDataJSON(), until: Date.now() + 1500 }) }); });
  await other.goto(await orchard.link());
  await other.goto(`${orchard.url}#${thread}`);
  await expect(other.getByRole("log").getByText("The cache is missing.")).toBeVisible();
  await other.waitForTimeout(1100);
  await other.getByRole("button", { name: "Snooze", exact: true }).click();
  const snoozes = other.waitForRequest((one) => one.url().endsWith("/away"));
  await other.getByRole("dialog", { name: "Snooze" }).getByRole("button", { name: /^Tomorrow morning/ }).click();
  await snoozes;
  await other.goto(`${orchard.url}#/settings`);
  await expect(other.getByRole("log")).toHaveCount(0);
  leaves();
  await expect(other.getByRole("status").getByText(/^Snoozed\. It comes back at/)).toBeVisible();
  const row = (await sidebar(other)).getByRole("link", { name: /^Why is the export slow\?/ });
  await expect(row).toHaveAccessibleName(/back from a snooze/, { timeout: 15_000 });

  arrives();
  expect((await late)?.status()).toBe(200);
  await other.reload();
  await sidebar(other);
  await expect(row).toHaveAccessibleName(/back from a snooze/);
  // Whoever looks at it now has seen that too.
  await row.click();
  await expect(other.getByRole("log").getByText("The cache is missing.")).toBeVisible();
  await sidebar(other);
  await expect(row).not.toHaveAccessibleName(/back from a snooze/);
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
  await page.getByRole("button", { name: SEND }).click();
  const talk = page.getByRole("log", { name: "What you and the agent wrote" });
  await expect(talk.getByText(`It had read commit ${first} on main.`)).toBeVisible();
  await expect(talk.getByText(/^Working/)).toHaveCount(0);

  // The next run gets what is there by then, and the first answer still names what it rests on.
  git("commit", "--quiet", "--allow-empty", "--message=Louder bells");
  const second = last();
  await page.getByRole("textbox", { name: "Write back" }).fill("And now?");
  await page.getByRole("button", { name: SEND }).click();
  await expect(talk.getByText(`It had read commit ${second} on main.`)).toBeVisible();
  await expect(talk.getByText(`It had read commit ${first} on main.`)).toBeVisible();
});

test("a thread becomes a task: a new project, its first Lead, the Lead's list and the owner's yes", async ({ page, orchard }) => {
  await orchard.open("threads/new");
  await page.getByLabel("What do you want to think over?").fill("Why is the export slow?\nIt was fast.");
  await withStandIn(page);
  await page.getByRole("button", { name: SEND }).click();
  await expect(page.getByRole("log").getByText("The cache is missing.")).toBeVisible();
  await expect(page.getByRole("log").getByText(/^Working/)).toHaveCount(0);
  const thread = page.url().split("/").at(-1)!;

  await turnIntoTask(page);
  // Nothing is there yet, so one tap makes all of it.
  const panel = turning(page);
  await panel.getByLabel("Name", { exact: true }).fill("Bells");
  // Without a project Orchard would take the home folder, which is no place for a test.
  await panel.getByText("More details", { exact: true }).click();
  await panel.getByLabel("New folder").fill(join(orchard.dir, "bells"));
  await takes(panel, /^Stand-in/);
  const initiative = panel.getByRole("group", { name: "Initiative" });
  await initiative.getByLabel("Initiative name").fill("A fast export");
  await initiative.getByLabel("What is it about?").fill("Nobody waits for it.");

  const list = { message: 1, why: "It is slow.", tasks: [{ key: "cache", title: "Cache the export", outcome: "It is fast.", workflow: "engineering/build-a-change", waits: [], thread, design: { text: "# Cache it", accept: false } }] };
  orchard.script("lead", `call take_messages {}\ncall propose_tasks ${JSON.stringify(list)}\ncall reply_to_owner {"answers": 1, "text": "One task waits for you."}\ncall finish {"note": "Proposed one"}\nfinish\n`);
  await page.getByRole("textbox", { name: "What do you want from the Lead?" }).fill("Make it fast again.");
  await expect(panel.getByText(/^The Lead gets this thread to read, up to/)).toBeVisible();
  await panel.getByRole("button", { name: "Create and send" }).click();
  await expect(page.getByRole("heading", { name: "The Lead of Bells" })).toBeVisible();
  await expect(page.getByText("One task waits for you.")).toBeVisible();
  await expect(page.getByRole("group", { name: "You" })).toContainText("For the initiative A fast export");

  const project = new URL(page.url().replace("#/", "")).pathname;
  await page.goto(`${orchard.url}#${project}/proposal`);
  const line = page.getByRole("region", { name: "Cache the export" });
  await line.getByText("All about it", { exact: true }).click();
  await line.getByText("Details", { exact: true }).click();
  await expect(line.locator("dl > *").filter({ hasText: "From the thread" })).toContainText("Why is the export slow?");
  await page.getByRole("button", { name: /^Accept/ }).click();
  await page.getByRole("link", { name: "Cache the export" }).first().click();
  await expect(page.locator("h1")).toHaveText("Cache the export");
  await (await about(page)).getByRole("link", { name: "Why is the export slow?" }).click();
  await expect(page.getByText(/^Became/)).toHaveText("Became Cache the export.");
  await expect(page.getByText(/^Handed to the Lead of Bells at/)).toBeVisible();
});

test("a thread alone goes to a new project's Lead at the revision shown", async ({ page, orchard }) => {
  orchard.script("lead", 'call take_messages {}\ncall reply_to_owner {"answers": 1, "text": "Read the thread."}\ncall finish {"note": "Read"}\nfinish\n');
  await orchard.open("threads/new");
  await page.getByLabel("What do you want to think over?").fill("Why is it slow?");
  await withStandIn(page);
  await page.getByRole("button", { name: SEND }).click();
  await expect(page.getByRole("log").getByText("The cache is missing.")).toBeVisible();
  await expect(page.getByRole("log").getByText(/^Working/)).toHaveCount(0);
  const threadId = page.url().split("/").at(-1)!;
  await turnIntoTask(page);
  const panel = turning(page);
  await expect(panel.getByLabel("What do you want from the Lead?")).toHaveValue("");
  const name = panel.getByLabel("Name", { exact: true });
  await expect(name).toHaveValue("");
  await name.fill("Cache");
  await panel.getByText("More details", { exact: true }).click();
  await panel.getByRole("button", { name: "Use a local Git repository" }).click();
  await panel.getByLabel("Repository folder").fill(orchard.repo);
  await expect(panel.getByLabel("Branch new work starts from")).toHaveValue("main");
  await takes(panel, /^Stand-in/);
  await panel.getByRole("button", { name: "Create and send thread" }).click();
  await expect(page.getByText("Read the thread.")).toBeVisible();
  const sent = orchard.sent().filter(({ path }) => path === "/api/beginnings");
  expect(sent).toHaveLength(1);
  expect(sent[0]!.body).toMatchObject({
    project: { name: "Cache", folder: orchard.repo, checkout: { base: "main" } },
    text: "Make a task of this thread.", thread: { threadId, newest: 2 },
  });
});

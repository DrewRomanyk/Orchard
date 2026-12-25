import type { Page } from "@playwright/test";
import { audit, expect, sidebar, test, type Orchard } from "./orchard.ts";

const row = async (page: Page, id: string) => (await sidebar(page)).locator(`[data-thread="${id}"]`);
const closeDrawer = async (page: Page) => { if (test.info().project.name === "phone") await page.keyboard.press("Escape"); };
const field = (page: Page) => page.getByRole("textbox", { name: "Write back" });
const sentTo = (orchard: Orchard, end: string) => orchard.sent().filter(({ path }) => path.endsWith(end)).map(({ body }) => body);
/** The agent of this thread ended without an answer. */
const died = (orchard: Orchard, id: string) => {
  orchard.mock.threads.ends(orchard.mock.thread(id), "lost", "Orchard ended while it ran.");
  orchard.mock.changed([], [], [id]);
};

test("the owner begins a thread, sees who pays, and reads the answer", async ({ page, orchard }) => {
  await orchard.open();
  await (await sidebar(page)).getByRole("link", { name: "New thread" }).click();
  await expect(page.locator("h1")).toHaveText("New thread");
  const send = page.getByRole("button", { name: "Send and start" });
  await expect(send).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByText("Write your message first.")).toBeVisible();
  // It goes on with the account of the last thread, and says so before anything starts.
  await expect(page.getByText("An agent on Claude Code")).toBeVisible();
  await expect(page.getByText("Who pays", { exact: true })).toBeVisible();
  await page.getByLabel("What do you want to think over?").fill("Is one list enough?\nI doubt it.");
  await send.click();
  await expect(page.locator("h1")).toHaveText("Is one list enough?");
  await expect(page.getByText("At work on Claude Code.")).toBeVisible();
  expect(sentTo(orchard, "/threads")).toEqual([expect.objectContaining({ text: "Is one list enough?\nI doubt it.", accountId: "acc-claude" })]);
  orchard.mock.agentReplies("h3", "One is enough for the start.");
  await expect(page.getByRole("log").getByText("One is enough for the start.")).toBeVisible();
  await expect(page.getByText("Not at work. Last on Claude Code.")).toBeVisible();
});

test("an answer is bold until a page showed it, on every device", async ({ page, orchard }) => {
  await orchard.open();
  await expect(await row(page, "h2")).toHaveAccessibleName(/^Why do people leave the first run\? ?, new answer$/);
  await expect((await row(page, "h2")).getByText("Why do people")).toHaveCSS("font-weight", "700");
  await expect(await row(page, "h1")).toHaveAccessibleName("Should a finished task still show its log?");
  // It is an answer and no question, so nothing needs the owner.
  await expect((await sidebar(page)).getByRole("link", { name: "Needs you" })).toHaveText("Needs you8");
  await (await row(page, "h2")).click();
  await expect.poll(() => sentTo(orchard, "/h2/seen").map(({ newest }) => newest)).toEqual([4]);
  await expect(await row(page, "h2")).toHaveAccessibleName("Why do people leave the first run?");
  await closeDrawer(page);
  // One that arrives on another page is new again. Another device then shows it.
  await page.goto(`${orchard.url}#/settings`);
  orchard.mock.threads.start({ text: "Another one", accountId: "acc-codex" });
  orchard.mock.agentReplies("h3", "Fine.");
  await expect(await row(page, "h3")).toHaveAccessibleName(/^Another one ?, new answer$/);
  orchard.mock.threads.see(orchard.mock.thread("h3"), 6);
  orchard.mock.changed([], [], ["h3"]);
  await expect(await row(page, "h3")).toHaveAccessibleName("Another one");
});

test("a page says once that it showed an answer, and a tab in the background never", async ({ page, orchard }) => {
  const seen = () => sentTo(orchard, "/h2/seen").map(({ newest }) => newest);
  const show = (hidden: boolean) => page.evaluate((hidden) => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
  await orchard.open();
  await show(true);
  await page.evaluate(() => { location.hash = "#/threads/h2"; });
  await expect(page.getByRole("log").getByText("Which of them can you measure today?")).toBeInViewport();
  orchard.mock.changed();
  await page.waitForTimeout(300);
  expect(seen()).toEqual([]);
  // The Host still says that it is unread, as when its answer takes long. That is no reason to say it again.
  orchard.mock.threads.see = () => {};
  await show(false);
  await expect.poll(seen).toEqual([4]);
  for (const _ of [1, 2, 3]) {
    await page.evaluate(() => scrollTo(0, 0));
    orchard.mock.changed([], [], ["h2"]);
    await page.waitForTimeout(150);
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  }
  await page.waitForTimeout(200);
  expect(seen()).toEqual([4]);
  // This one has nothing that is unread.
  await page.evaluate(() => { location.hash = "#/threads/h1"; });
  await expect(page.locator("h1")).toHaveText(/^Should a finished task/);
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(300);
  expect(sentTo(orchard, "/h1/seen")).toEqual([]);
});

test("a message to an agent at work starts nothing, and one that it left starts the next only by a tap", async ({ page, orchard }) => {
  await orchard.open("threads/h1");
  await field(page).fill("And after a year?");
  await page.getByRole("button", { name: "Send and start" }).click();
  await expect(page.getByText("At work on Codex.")).toBeVisible();
  await expect(page.getByText("reads this before it ends. Nothing else starts.")).toBeVisible();
  await field(page).fill("Or after two?");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByRole("log").getByText("Or after two?")).toBeVisible();
  expect(sentTo(orchard, "/h1/messages").map(({ working, generation }) => ({ working, generation }))).toEqual([{ working: false, generation: 1 }, { working: true, generation: 2 }]);
  expect(orchard.mock.thread("h1").run.generation).toBe(2);

  died(orchard, "h1");
  await expect(page.getByText("2 of your messages above have no answer yet.")).toBeVisible();
  await expect((await sidebar(page)).getByRole("link", { name: "Needs you" })).toHaveText("Needs you9");
  await expect(await row(page, "h1")).toHaveAccessibleName(/^Should a finished task still show its log\? ?, your message waits$/);
  await closeDrawer(page);
  await page.goto(`${orchard.url}#/needs-you`);
  await page.getByRole("main").getByRole("link", { name: "Should a finished task still show its log?" }).click();
  // Nobody saw how it ended, so its log comes first.
  const start = page.getByRole("button", { name: "Start an agent" });
  await expect(start).toHaveAttribute("aria-disabled", "true");
  await page.getByText("The log of its last run").click();
  await page.getByRole("checkbox", { name: "I looked at what the agent did" }).scrollIntoViewIfNeeded();
  await page.getByRole("checkbox", { name: "I looked at what the agent did" }).check();
  await start.click();
  await expect(page.getByText("At work on Codex.")).toBeVisible();
  const [, , last] = sentTo(orchard, "/h1/messages");
  expect(last).toEqual(expect.objectContaining({ generation: 2, reviewed: true }));
  expect(last).not.toHaveProperty("text");
  await expect((await sidebar(page)).getByRole("link", { name: "Needs you" })).toHaveText("Needs you8");
});

test("another account answers from here on, and only the one that was on screen", async ({ page, orchard }) => {
  await orchard.open("threads/h2");
  await field(page).fill("The folder.");
  await page.getByRole("button", { name: "Choose another account" }).click();
  await page.getByRole("radio", { name: /^Codex/ }).check();
  await expect(page.getByText("An agent on Codex")).toBeVisible();
  await page.getByRole("button", { name: "Send and start" }).click();
  await expect(page.getByText("At work on Codex.")).toBeVisible();
  expect(sentTo(orchard, "/h2/messages")).toEqual([expect.objectContaining({ accountId: "acc-codex" })]);
});

test("an answer that comes while the owner writes is named before they send, and their words stay", async ({ page, orchard }) => {
  await orchard.open("threads/h2");
  await field(page).fill("The folder.");
  // Written from another device.
  const { threads } = orchard.mock, one = orchard.mock.thread("h2");
  threads.write(one, { text: "The wait.", accountId: "acc-claude", generation: 1, working: false, newest: 4, reviewed: false });
  orchard.mock.agentReplies("h2", "Then make it shorter.");
  await expect(page.getByRole("log").getByText("Then make it shorter.")).toBeVisible();
  await expect(page.getByText("what you and the agent wrote")).toBeVisible();
  await expect(field(page)).toHaveValue("The folder.");
  expect(sentTo(orchard, "/h2/messages")).toEqual([]);
});

test("the rest of an ordinary end does not disturb who already writes, but the end itself does", async ({ page, orchard }) => {
  const one = orchard.mock.threads.start({ text: "One", accountId: "acc-codex" });
  orchard.mock.threads.reads(one);
  orchard.mock.threads.replies(one, "First.");
  await orchard.open("threads/h3");
  await field(page).fill("Two");
  // Until now this would have started nothing. From here on it does.
  one.run.ending = "finished";
  one.status = "idle";
  orchard.mock.changed([], [], ["h3"]);
  await expect(page.getByText("that the agent is not at work any more")).toBeVisible();
  await page.getByRole("button", { name: "I read what changed" }).click();
  await expect(page.getByRole("button", { name: "Send and start" })).toBeEnabled();
  Object.assign(one.run, { endedAt: new Date().toISOString(), detail: "Said why" });
  one.talk[1]!.text = "First of all.";
  orchard.mock.changed([], [], ["h3"]);
  await expect(page.getByRole("log").getByText("First of all.")).toBeVisible();
  await expect(page.getByRole("group", { name: /What changed/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Send and start" })).toBeEnabled();
});

test("an agent that ends while the owner only watches leaves nothing to confirm", async ({ page, orchard }) => {
  const one = orchard.mock.threads.start({ text: "One", accountId: "acc-codex" });
  await orchard.open("threads/h3");
  await expect(page.getByText("At work on Codex.")).toBeVisible();
  // The page can hear of the end before it hears that its message was read.
  Object.assign(one.run, { ending: "finished" });
  one.status = "idle";
  orchard.mock.changed([], [], ["h3"]);
  await expect(page.getByRole("button", { name: "Start an agent" })).toBeEnabled();
  orchard.mock.threads.reads(one);
  orchard.mock.threads.replies(one, "First.");
  orchard.mock.changed([], [], ["h3"]);
  await field(page).fill("Two");
  await expect(page.getByRole("button", { name: "Send and start" })).toBeEnabled();
  await expect(page.getByRole("group", { name: /What changed/ })).toHaveCount(0);
});

test("the owner stops an agent, and what they wrote waits", async ({ page, orchard }) => {
  orchard.mock.threads.start({ text: "Think long about this", accountId: "acc-codex" });
  await orchard.open("threads/h3");
  await page.getByRole("button", { name: "Stop the agent" }).click();
  await expect(page.getByText("Your message above has no answer yet.")).toBeVisible();
  expect(sentTo(orchard, "/h3/stop")).toEqual([expect.objectContaining({ generation: 1 })]);
});

test("the first thread has no account before it, so the owner chooses one", async ({ page, orchard }) => {
  orchard.mock.world.threads.length = 0;
  await orchard.open("threads");
  await expect(page.getByText("None yet.")).toBeVisible();
  await expect((await sidebar(page)).getByRole("link", { name: "All threads" })).toHaveCount(0);
  await closeDrawer(page);
  await page.getByRole("main").getByRole("link", { name: "New thread" }).click();
  await page.getByLabel("What do you want to think over?").fill("One");
  await expect(page.getByText("Choose an account first.")).toBeVisible();
  await page.getByRole("radio", { name: /^Codex/ }).check();
  await page.getByRole("button", { name: "Send and start" }).click();
  await expect(page.locator("h1")).toHaveText("One");
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`every page of a thread can be read, named and touched, ${colorScheme}`, async ({ page, orchard }) => {
    await page.emulateMedia({ colorScheme });
    orchard.mock.threads.start({ text: "Think long about this", accountId: "acc-codex" });
    died(orchard, "h3");
    await orchard.open();
    for (const address of ["threads", "threads/new", "threads/h2", "threads/h3", "needs-you"]) {
      await page.goto(`${orchard.url}#/${address}`);
      await expect(page.locator("h1")).toBeVisible();
      await audit(page);
    }
  });
}

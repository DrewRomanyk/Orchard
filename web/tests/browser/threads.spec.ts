// Guards tap, data: a thread starts once, on the account that was read
import type { Page } from "@playwright/test";
import { audit, expect, newThings, picker, sidebar, tapRow, test, type Orchard, asksFor, chosen, takes, SEND, tray } from "./orchard.ts";

const row = async (page: Page, id: string) => (await sidebar(page)).locator(`[data-thread="${id}"]`);
/** Threads whose agent is at work are folded, and counted there. */
const working = async (page: Page) => (await sidebar(page)).getByRole("button", { name: /^Working/ });
const closeDrawer = async (page: Page) => { if (test.info().project.name === "phone") await page.keyboard.press("Escape"); };
const field = (page: Page) => page.getByRole("textbox", { name: "Write back" });
const send = (page: Page) => page.getByRole("button", { name: SEND });
/** The button turns into this one while the agent works and nothing is written. */
const stop = (page: Page) => page.getByRole("button", { name: "Stop", exact: true });
/** The line below the field that says who answers. */
const who = (page: Page, account: string) => page.getByRole("button", { name: new RegExp(`^Who answers: ${account}`) });
const choose = async (page: Page, from: string, to: string) => {
  await expect(who(page, from)).toBeVisible();
  await takes(page, new RegExp(`^${to}`));
  await expect(who(page, to)).toBeVisible();
};
const works = (page: Page) => expect(page.getByRole("log").getByText(/^Working/)).toBeVisible();
const rests = (page: Page) => expect(page.getByRole("log").getByText(/^Working/)).toHaveCount(0);
const sentTo = (orchard: Orchard, end: string) => orchard.mock.posts.filter(({ path }) => path.endsWith(end)).map(({ body }) => body);
/** The agent of this thread ended without an answer. */
const died = (orchard: Orchard, id: string) => {
  orchard.mock.threads.ends(orchard.mock.thread(id), "lost", "Orchard ended while it ran.");
  orchard.mock.changed([], [], [id]);
};

test("the owner begins a thread, sees who pays, and reads the answer", async ({ page, orchard }) => {
  await orchard.open();
  await tapRow((await newThings(page)).getByRole("menuitem", { name: "Thread" }));
  await expect(page.locator("h1")).toHaveText("New thread");
  await expect(send(page)).toHaveAttribute("aria-disabled", "true");
  // It goes on with the account of the last thread, and says so before anything starts.
  await expect(who(page, "Claude Code")).toBeVisible();
  await who(page, "Claude Code").click();
  await expect(page.getByRole("dialog").getByRole("link", { name: "About Claude Code" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByLabel("What do you want to think over?").fill("Is one list enough?\nI doubt it.");
  await expect(send(page)).toHaveAccessibleDescription("Claude plan");
  await send(page).click();
  await expect(page.locator("h1")).toHaveText("Is one list enough?");
  await works(page);
  // What it works on stands above that it works.
  await expect(page.getByRole("log")).toContainText(/I doubt it\..*Working for/s);
  expect(sentTo(orchard, "/threads")).toEqual([expect.objectContaining({ text: "Is one list enough?\nI doubt it.", accountId: "acc-claude" })]);
  orchard.mock.agentReplies("h3", "One is enough for the start.");
  await expect(page.getByRole("log").getByText("One is enough for the start.")).toBeVisible();
  await rests(page);
});

test("an answer is bold and has a dot until a page showed it, on every device", async ({ page, orchard }) => {
  await orchard.open();
  await expect(await row(page, "h2")).toHaveAccessibleName(/^Why do people leave the first run\? ?, new answer$/);
  await expect((await row(page, "h2")).getByText("Why do people")).toHaveCSS("font-weight", "700");
  await expect((await row(page, "h2")).locator("[data-unread]")).toBeVisible();
  await expect((await row(page, "h1")).locator("[data-unread]")).toHaveCount(0);
  await expect(await row(page, "h1")).toHaveAccessibleName(/^Should a finished task still show its log\?$/);
  // It is an answer and no question, so nothing needs the owner.
  await expect((await sidebar(page)).getByRole("link", { name: /^Home/ })).toHaveText("Home8");
  await (await row(page, "h2")).click();
  await expect.poll(() => sentTo(orchard, "/h2/seen").map(({ newest }) => newest)).toEqual([4]);
  await expect(await row(page, "h2")).not.toHaveAccessibleName(/new answer/);
  await expect((await row(page, "h2")).locator("[data-unread]")).toHaveCount(0);
  await closeDrawer(page);
  // One that arrives on another page is new again. Another device then shows it.
  await page.goto(`${orchard.url}#/settings`);
  orchard.mock.threads.start({ text: "Another one", accountId: "acc-codex" });
  orchard.mock.agentReplies("h3", "Fine.");
  await expect(await row(page, "h3")).toHaveAccessibleName(/^Another one ?, new answer$/);
  orchard.mock.threads.see(orchard.mock.thread("h3"), 6);
  orchard.mock.changed([], [], ["h3"]);
  await expect(await row(page, "h3")).not.toHaveAccessibleName(/new answer/);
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
  await send(page).click();
  await works(page);
  await field(page).fill("Or after two?");
  await send(page).click();
  await expect(page.getByRole("group", { name: "You" }).filter({ hasText: "Or after two?" })).toContainText("Waits in line");
  expect(sentTo(orchard, "/h1/messages").map(({ working, generation }) => ({ working, generation }))).toEqual([{ working: false, generation: 1 }, { working: true, generation: 2 }]);
  expect(orchard.mock.thread("h1").run.generation).toBe(2);

  died(orchard, "h1");
  await expect(page.getByText("Not read. The agent lost contact")).toHaveCount(2);
  await expect((await sidebar(page)).getByRole("link", { name: /^Home/ })).toHaveText("Home9");
  await expect(await row(page, "h1")).toHaveAccessibleName(/^Should a finished task still show its log\? ?, your message waits$/);
  await closeDrawer(page);
  await page.goto(`${orchard.url}#/needs-you`);
  await page.getByRole("main").getByRole("link", { name: "Thread: Should a finished task still show its log?" }).click();
  // How it ended stands above, so nothing is left to confirm.
  await expect(page.getByText(/^It .*Orchard ended while it ran\.$/)).toBeVisible();
  await page.getByRole("button", { name: "Send it now" }).click();
  await works(page);
  const [, , last] = sentTo(orchard, "/h1/messages");
  expect(last).toEqual(expect.objectContaining({ generation: 2 }));
  expect(last).not.toHaveProperty("text");
  await expect((await sidebar(page)).getByRole("link", { name: /^Home/ })).toHaveText("Home8");
});

test("another account answers from here on, and only the one that was on screen", async ({ page, orchard }) => {
  await orchard.open("threads/h2");
  await field(page).fill("The folder.");
  await choose(page, "Claude Code", "Codex");
  await expect(who(page, "Codex")).toBeVisible();
  await send(page).click();
  await works(page);
  expect(sentTo(orchard, "/h2/messages")).toEqual([expect.objectContaining({ accountId: "acc-codex" })]);
});

test("an answer that comes while the owner writes, or the end of the run, stops no tap, and their words stay", async ({ page, orchard }) => {
  await orchard.open("threads/h2");
  await field(page).fill("The folder.");
  // Written from another device.
  startsElsewhere(orchard, "h2", "acc-claude");
  await works(page);
  orchard.mock.agentReplies("h2", "Then make it shorter.");
  await expect(page.getByRole("log").getByText("Then make it shorter.")).toBeVisible();
  await expect(page.getByRole("group", { name: /What changed/ })).toHaveCount(0);
  await expect(field(page)).toHaveValue("The folder.");
  await send(page).click();
  await expect(tray(page).getByText("The folder.")).toBeVisible();
  expect(sentTo(orchard, "/h2/messages")).toEqual([expect.objectContaining({ text: "The folder.", generation: 2, working: false, newest: 6 })]);
});

test("the end of a run on another account is news to a tap that would then start on the chosen one", async ({ page, orchard }) => {
  await orchard.open("threads/h2");
  await choose(page, "Claude Code", "Codex");
  startsElsewhere(orchard, "h2", "acc-claude");
  await works(page);
  await field(page).fill("The folder.");
  await expect(who(page, "Claude Code")).toBeVisible();
  orchard.mock.agentReplies("h2", "Then make it shorter.");
  await expect(page.getByRole("group", { name: /What changed/ })).toContainText("which account the agent starts on");
  await expect(send(page)).toHaveAttribute("aria-disabled", "true");
  await expect(who(page, "Codex")).toBeVisible();
  await page.getByRole("button", { name: "I read what changed" }).click();
  await send(page).click();
  await expect.poll(() => sentTo(orchard, "/h2/messages")).toEqual([expect.objectContaining({ text: "The folder.", accountId: "acc-codex", working: false })]);
});

test("what costs, what is used up and what goes out without words stand on the button too", async ({ page, orchard }) => {
  const account = orchard.mock.world.accounts.find(({ id }) => id === "acc-claude")!;
  Object.assign(account, { billed: "by_use", byUse: { mark: "m", number: 1 }, limit: { until: new Date(Date.now() + 3_600_000).toISOString(), guessed: false } });
  await orchard.open("threads/h2");
  await field(page).fill("The folder.");
  await expect(await picker(page)).toContainText(account.pays);
  await page.keyboard.press("Escape");
  const tries = page.getByRole("button", { name: "Try anyway" });
  await expect(tries).toHaveAccessibleDescription(/^Paid by use Used up, probably until /);
  await audit(page);
  await tries.click();
  await works(page);
});

test("whoever writes back on their Claude plan reads that beside the button, and on another one does not", async ({ page, orchard }) => {
  orchard.mock.threads.start({ text: "One", accountId: "acc-claude" });
  orchard.mock.threads.ends(orchard.mock.thread("h3"), "finished", "");
  await orchard.open("threads/h3");
  await field(page).fill("And two?");
  await expect(page.getByText("Claude plan", { exact: true })).toBeVisible();
  await expect(send(page)).toHaveAccessibleDescription("Claude plan");
  await choose(page, "Claude Code", "Codex");
  await expect(page.getByText("Claude plan", { exact: true })).toHaveCount(0);
  await choose(page, "Codex", "Claude Code");
  await send(page).click();
  await works(page);
  // The one at work gets this too, and goes on with it on the same plan.
  await field(page).fill("And three?");
  await expect(send(page)).toHaveAccessibleDescription(/(^| )Claude plan( |$)/);
  // The account is gone, so nobody knows any more who paid for it.
  Object.assign(orchard.mock.world.accounts.find(({ id }) => id === "acc-claude")!, { available: false, pays: "", billed: "unknown", why: "It was not among your accounts when Orchard started." });
  orchard.mock.changed();
  await expect(page.getByText("Claude plan", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Billing unknown", { exact: true })).toBeVisible();
});

test("an agent that ends while the owner only watches leaves nothing to confirm", async ({ page, orchard }) => {
  const one = orchard.mock.threads.start({ text: "One", accountId: "acc-codex" });
  await orchard.open("threads/h3");
  await works(page);
  // The page can hear of the end before it hears that its message was read.
  Object.assign(one.run, { ending: "finished" });
  one.status = "idle";
  orchard.mock.changed([], [], ["h3"]);
  await expect(page.getByRole("button", { name: "Send it now" })).toBeEnabled();
  orchard.mock.threads.reads(one);
  orchard.mock.threads.replies(one, "First.");
  orchard.mock.changed([], [], ["h3"]);
  // Whoever writes already is no longer only watching.
  await expect(page.getByRole("log").getByText("First.")).toBeVisible();
  await field(page).fill("Two");
  await expect(send(page)).toBeEnabled();
  await expect(page.getByRole("group", { name: /What changed/ })).toHaveCount(0);
});

test("the owner stops an agent, and what they wrote waits", async ({ page, orchard }) => {
  orchard.mock.threads.start({ text: "Think long about this", accountId: "acc-codex" });
  await orchard.open("threads/h3");
  await stop(page).click();
  await expect(page.getByText("Not read. The agent was stopped")).toBeVisible();
  expect(sentTo(orchard, "/h3/stop")).toEqual([expect.objectContaining({ generation: 1 })]);
});

/** From another device: the owner writes in this thread, which starts an agent on that account. */
const startsElsewhere = (orchard: Orchard, id: string, accountId: string) => {
  const one = orchard.mock.thread(id);
  expect(orchard.mock.threads.write(one, { text: "From my phone.", accountId, generation: one.run.generation, working: false, newest: one.talk.at(-1)!.n })).toBeUndefined();
  orchard.mock.changed([], [], [id]);
};

test("a new thread starts on the account that the owner read about, and once, also if the answer is lost", async ({ page, orchard }) => {
  await orchard.open("threads/new");
  await expect(who(page, "Claude Code")).toBeVisible();
  await page.getByLabel("What do you want to think over?").fill("One list?");
  orchard.mock.threads.start({ text: "Another one", accountId: "acc-codex" });
  orchard.mock.changed([], [], ["h3"]);
  await expect(await working(page)).toHaveText(/1$/);
  await closeDrawer(page);
  await expect(who(page, "Claude Code")).toBeVisible();
  orchard.mock.loseAnswers = true;
  await send(page).click();
  await expect(page.getByText("It is not known whether this thread was created.")).toBeVisible();
  orchard.mock.loseAnswers = false;
  // Whoever comes back finds what they sent, although the last thread is another one by now.
  await page.goto(`${orchard.url}#/accounts`);
  orchard.mock.threads.start({ text: "One more", accountId: "acc-codex" });
  orchard.mock.changed([], [], ["h5"]);
  await expect(await working(page)).toHaveText(/3$/);
  await closeDrawer(page);
  await page.goto(`${orchard.url}#/threads/new`);
  await expect(who(page, "Claude Code")).toBeVisible();
  await send(page).click();
  await expect(page.locator("h1")).toHaveText("One list?");
  // The browser repeats a request by itself whose connection dropped, so there can be more than two.
  const [first, ...again] = sentTo(orchard, "/threads");
  expect(first).toEqual(expect.objectContaining({ text: "One list?", accountId: "acc-claude" }));
  expect(again.length).toBeGreaterThan(0);
  for (const one of again) expect(one).toEqual(first);
  expect(orchard.mock.threads.all).toHaveLength(5);
});

test("another agent that starts in the thread while the owner writes is named before it gets their words", async ({ page, orchard }) => {
  await orchard.open("threads/h2");
  await field(page).fill("The folder.");
  startsElsewhere(orchard, "h2", "acc-codex");
  await works(page);
  await expect(page.getByText("which account the agent at work is on")).toBeVisible();
  await expect(send(page)).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("button", { name: "I read what changed" }).click();
  await send(page).click();
  await expect(tray(page).getByText("The folder.")).toBeVisible();
  expect(sentTo(orchard, "/h2/messages")).toEqual([expect.objectContaining({ accountId: "acc-codex", generation: 2, working: true })]);
});

test("another account that the next run would go on with is named, unless the owner chose one themselves", async ({ page, orchard }) => {
  const elsewhere = async (account: string, answer: string) => {
    startsElsewhere(orchard, "h2", account);
    orchard.mock.agentReplies("h2", answer);
    await expect(page.getByRole("log").getByText(answer)).toBeVisible();
  };
  await orchard.open("threads/h2");
  await field(page).fill("The folder.");
  await elsewhere("acc-codex", "Then make it shorter.");
  await expect(page.getByText("which account the agent starts on")).toBeVisible();
  await page.getByRole("button", { name: "I read what changed" }).click();
  // Now with a choice of theirs, which stays whatever ran in between.
  await choose(page, "Codex", "Claude Code");
  await elsewhere("acc-claude", "Shorter still.");
  await expect(page.getByText("which account the agent starts on")).toHaveCount(0);
  await expect(who(page, "Claude Code")).toBeVisible();
});

test("an agent at work is named with its own model, and the choice for the next one stays", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("threads/h2");
  await asksFor(page, "Haiku 9");
  const one = mock.thread("h2");
  expect(mock.threads.write(one, { text: "From my phone.", accountId: "acc-claude", asks: { model: "claude-opus-9" }, generation: one.run.generation, working: false, newest: one.talk.at(-1)!.n })).toBeUndefined();
  mock.changed([], [], ["h2"]);
  await works(page);
  await expect(chosen(page)).toHaveAccessibleName("Who answers: Claude Code, Opus 9");
  await field(page).fill("Read this too.");
  await send(page).click();
  await expect(field(page)).toHaveValue("");
  expect(sentTo(orchard, "/h2/messages").at(-1)).not.toHaveProperty("asks");
  mock.agentReplies("h2", "Both are read.");
  await expect(chosen(page)).toHaveAccessibleName("Who answers: Claude Code, Haiku 9");
});

test("what went out without a model is not called one that the list names by now", async ({ page, orchard }) => {
  const { mock } = orchard;
  Object.assign(mock.thread("h2").run, { accountId: "acc-codex", asks: undefined, models: undefined });
  mock.offers.set("acc-codex", [{ name: "gpt-large", title: "GPT Large", isDefault: true }]);
  let come = () => {};
  const may = new Promise<void>((done) => (come = done));
  await page.route("**/acc-codex/models", async (route) => { await may; await route.continue(); });
  await orchard.open("threads/h2");
  await field(page).fill("The folder.");
  // It never arrives.
  await page.route("**/h2/messages", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
  await send(page).click();
  await expect(page.getByText("It is not known whether this arrived.")).toBeVisible();
  come();
  const now = "Who answers: Codex chooses the model (now GPT Large)";
  await expect(chosen(page)).toHaveAccessibleName(now);
  await page.unroute("**/h2/messages");
  await send(page).click();
  await works(page);
  expect(sentTo(orchard, "/h2/messages")[0]).not.toHaveProperty("asks");
  await expect(chosen(page)).toHaveAccessibleName(now);
});

test("each message has its time, and the account stands once, at the field, until another one goes on", async ({ page, orchard }) => {
  await orchard.open("threads/h2");
  const log = page.getByRole("log");
  await expect(log.locator("time")).toHaveCount(orchard.mock.thread("h2").talk.length);
  await expect(who(page, "Claude Code")).toBeVisible();
  await expect(log.getByText("Claude Code")).toHaveCount(0);
  await expect(log.getByText(/^From here on/)).toHaveCount(0);
  // Another one goes on: whose words these are is no secret, also before it does.
  await choose(page, "Claude Code", "Codex");
  await expect(page.getByText("Until now: Claude Code.")).toBeVisible();
  startsElsewhere(orchard, "h2", "acc-codex");
  orchard.mock.agentReplies("h2", "Then make it shorter.");
  await expect(log.getByText("From here on:").locator("..")).toHaveText(/^From here on:.*Codex.*Before that: Claude Code$/);
  await expect(page.getByText(/^Until now/)).toHaveCount(0);
});

test("the first tap stops the agent that the owner just started", async ({ page, orchard }) => {
  await orchard.open("threads/h1");
  await field(page).fill("And after a year?");
  await send(page).click();
  await works(page);
  await stop(page).click();
  await rests(page);
  expect(sentTo(orchard, "/h1/stop")).toEqual([expect.objectContaining({ generation: 2 })]);
});

test("an answer that comes while the page says that it showed the one before is not left bold", async ({ page, orchard }) => {
  const seen = () => sentTo(orchard, "/h2/seen").map(({ newest }) => newest);
  const receipt = Promise.withResolvers<void>();
  orchard.mock.holdAnswers = receipt.promise;
  await orchard.open("threads/h2");
  await expect.poll(seen).toEqual([4]);
  startsElsewhere(orchard, "h2", "acc-claude");
  orchard.mock.agentReplies("h2", "Then make it shorter.");
  await expect(page.getByRole("log").getByText("Then make it shorter.")).toBeInViewport();
  expect(seen()).toEqual([4]);
  receipt.resolve();
  await expect.poll(seen).toEqual([4, 6]);
  await expect(await row(page, "h2")).not.toHaveAccessibleName(/new answer/);
});

test("a page that may not say that it showed an answer does not ask again and again", async ({ page, orchard }) => {
  let asked = 0;
  await page.route("**/h2/seen", (route) => { asked += 1; return route.fulfill({ status: 409, json: { error: "outdated", message: "No." } }); });
  await orchard.open("threads/h2");
  await expect.poll(() => asked).toBe(1);
  orchard.mock.changed([], [], ["h2"]);
  await page.waitForTimeout(500);
  expect(asked).toBe(1);
});

test("a message whose answer was lost leaves no choice behind once it arrived", async ({ page, orchard }) => {
  await orchard.open("threads/h2");
  await field(page).fill("The folder.");
  await choose(page, "Claude Code", "Codex");
  orchard.mock.loseAnswers = true;
  await send(page).click();
  await expect(tray(page).getByText("The folder.")).toBeVisible();
  orchard.mock.loseAnswers = false;
  await expect(field(page)).toHaveValue("");
  orchard.mock.agentReplies("h2", "Then the folder.");
  startsElsewhere(orchard, "h2", "acc-claude");
  orchard.mock.agentReplies("h2", "Fine.");
  await expect(who(page, "Claude Code")).toBeVisible();
});

test("the first thread has no account before it, so the owner chooses one", async ({ page, orchard }) => {
  orchard.mock.world.threads.length = 0;
  await orchard.open("threads");
  await page.getByLabel("What do you want to think over?").fill("One");
  await expect(page.getByText("Choose who answers first.")).toBeVisible();
  await takes(page, /^Codex/);
  await send(page).click();
  await expect(page.locator("h1")).toHaveText("One");
});

/** Opens the form, writes something and names a folder. */
const givesFolder = async (page: Page, path: string) => {
  await page.getByLabel("What do you want to think over?").fill("What is this?");
  await page.getByRole("button", { name: "Give it a folder to read" }).click();
  await expect(page.getByLabel("A folder to read")).toBeFocused();
  await page.getByLabel("A folder to read").fill(path);
};

test("a thread reads one folder, and each answer says which commit it rests on", async ({ page, orchard }) => {
  await orchard.open("threads/new");
  await givesFolder(page, "/Users/drew/bells");
  await expect(page.getByText("The agent gets commit a41f09c on main, the last one there. Changes without a commit are missing. Everything in that commit goes to the company behind Claude Code.")).toBeVisible();
  await send(page).click();
  await expect(page.locator("h1")).toHaveText("What is this?");
  expect(sentTo(orchard, "/threads")).toEqual([expect.objectContaining({ folder: "/Users/drew/bells", git: "/Users/drew/bells/.git", commit: "a41f09c2be70a41f09c2be70a41f09c2be70a41f" })]);
  await expect(page.getByText("Reads /Users/drew/bells")).toBeVisible();
  orchard.mock.agentReplies("h3", "A bell.");
  const log = page.getByRole("log");
  await expect(log.getByText("It had read commit a41f09c on main.")).toBeVisible();
  // The next run gets what is there by then. The first answer still rests on the older one.
  orchard.mock.commits.set("/Users/drew/bells", "bbbbbbbbbbbb");
  await field(page).fill("And now?");
  await expect(send(page)).toHaveAccessibleDescription(/^Claude plan Reads \/Users\/drew\/bells ?\. Everything in that commit goes to the company behind Claude Code\.$/);
  await send(page).click();
  await works(page);
  orchard.mock.agentReplies("h3", "Two bells.");
  await expect(log.getByText("It had read commit bbbbbbb on main.")).toBeVisible();
  await expect(log.getByText("It had read commit a41f09c on main.")).toBeVisible();
});

test("a commit that the owner makes while they write is named before anything gets it", async ({ page, orchard }) => {
  await orchard.open("threads/new");
  await givesFolder(page, "/Users/drew/bells");
  await expect(send(page)).toBeEnabled();
  // Nothing tells the page of it, so the Host refuses, and then the page looks again.
  orchard.mock.commits.set("/Users/drew/bells", "bbbbbbbbbbbb");
  await send(page).click();
  await expect(page.getByRole("alert")).toContainText("another last commit");
  await expect(page.getByText("the last commit of the folder, which is bbbbbbb now")).toBeVisible();
  expect(orchard.mock.threads.all).toHaveLength(2);
  await page.getByRole("button", { name: "I read what changed" }).click();
  await expect(page.getByText("The agent gets commit bbbbbbb on main")).toBeVisible();
  await send(page).click();
  await expect(page.locator("h1")).toHaveText("What is this?");
  expect(sentTo(orchard, "/threads").at(-1)).toEqual(expect.objectContaining({ commit: "bbbbbbbbbbbb" }));
});

test("a folder without Git says why it cannot be read and how to change that, and a thread can do without", async ({ page, orchard }) => {
  await orchard.open("threads/new");
  await givesFolder(page, "/Users/drew/without-git");
  const says = page.getByRole("status").filter({ hasText: "/Users/drew/" });
  await expect(says).toHaveText("/Users/drew/without-git is not the top folder of a git repository.");
  await expect(send(page)).toHaveAttribute("aria-disabled", "true");
  await page.getByText("It is a folder without Git").click();
  await expect(page.getByText("git init")).toBeVisible();
  // `git add .` takes everything, so what to leave out comes first.
  await expect(page.getByRole("main")).toContainText(/passwords\? First write .*\.gitignore.*git add \./s);
  await audit(page);
  // A repository of its own would not help in these.
  await page.getByLabel("A folder to read").fill("/Users/drew/bells/below/deep");
  await expect(says).toHaveText("/Users/drew/bells/below/deep is not the top folder of a git repository. It is inside the one at /Users/drew/bells. Enter that folder.");
  await expect(page.getByText("It is a folder without Git")).toHaveCount(0);
  await page.getByLabel("A folder to read").fill("/Users/drew/nowhere");
  await expect(says).toHaveText("There is no folder /Users/drew/nowhere.");
  await expect(page.getByText("It is a folder without Git")).toHaveCount(0);
  await page.getByLabel("A folder to read").fill("");
  await send(page).click();
  await expect(page.locator("h1")).toHaveText("What is this?");
  expect(sentTo(orchard, "/threads")[0]).not.toHaveProperty("folder");
  await expect(page.getByText(/^Reads/)).toHaveCount(0);
});

test("a folder that leads to another repository needs a yes for exactly that one, and a change of it is named", async ({ page, orchard }) => {
  const [one, two] = ["/Users/drew/downloads/one", "/Users/drew/downloads/two"];
  orchard.mock.elsewhere.set(one, "/Users/drew/work/private/.git");
  orchard.mock.elsewhere.set(two, "/Users/drew/work/other/.git");
  await orchard.open("threads/new");
  await givesFolder(page, one);
  const yes = (git: string) => page.getByRole("checkbox", { name: `Read the repository at ${git}` });
  await yes("/Users/drew/work/private/.git").check();
  await expect(send(page)).toBeEnabled();
  await page.getByLabel("A folder to read").fill(two);
  await expect(yes("/Users/drew/work/other/.git")).not.toBeChecked();
  await expect(send(page)).toHaveAttribute("aria-disabled", "true");
  await yes("/Users/drew/work/other/.git").check();
  await expect(send(page)).toBeEnabled();
  orchard.mock.elsewhere.set(two, "/Users/drew/work/third/.git");
  orchard.mock.changed();
  await expect(page.getByText("that the folder belongs to the repository at /Users/drew/work/third/.git")).toBeVisible();
  await page.getByRole("button", { name: "I read what changed" }).click();
  await expect(yes("/Users/drew/work/third/.git")).not.toBeChecked();
  expect(sentTo(orchard, "/threads")).toEqual([]);
});

test("whoever does not see the page hears what goes out, and the button says it too", async ({ page, orchard }) => {
  await orchard.open("threads/new");
  await givesFolder(page, "/Users/drew/bells");
  // It is there before there is anything to say, or nothing would be read out.
  await expect(page.locator("#folder-says")).toHaveRole("status");
  await expect(send(page)).toHaveAccessibleDescription(/The agent gets commit a41f09c on main.*company behind Claude Code/);
  orchard.mock.standsOn.set("/Users/drew/bells", undefined);
  orchard.mock.changed();
  await expect(page.locator("#folder-says")).toHaveText("The folder stands on no branch. Check one out there first.");
  await page.goto(`${orchard.url}#/threads/h1`);
  await field(page).fill("And now?");
  await expect(send(page)).toHaveAccessibleDescription(/^Reads \/Users\/drew\/orchard ?\. Everything in that commit goes to the company behind Codex\.$/);
});

test("after a lost answer the page says which commit goes out again, and what is newer beside it", async ({ page, orchard }) => {
  await orchard.open("threads/new");
  await givesFolder(page, "/Users/drew/bells");
  await expect(send(page)).toBeEnabled();
  orchard.mock.loseAnswers = true;
  await send(page).click();
  await expect(page.getByText("It is not known whether this thread was created.")).toBeVisible();
  orchard.mock.loseAnswers = false;
  const says = page.locator("#folder-says");
  await expect(says).toHaveText("The same goes out again: the agent gets commit a41f09c of /Users/drew/bells. Everything in that commit goes to the company behind Claude Code.");
  orchard.mock.commits.set("/Users/drew/bells", "bbbbbbbbbbbb");
  orchard.mock.changed();
  await expect(says).toContainText("The folder has commit bbbbbbb on main by now. That is not sent with this tap.");
  await expect(page.getByRole("button", { name: "I read what changed" })).toHaveCount(0);
  await send(page).click();
  await expect(page.locator("h1")).toHaveText("What is this?");
  const [first, ...again] = sentTo(orchard, "/threads");
  for (const one of again) expect(one).toEqual(first);
  expect(orchard.mock.threads.all).toHaveLength(3);
});

test("if the Host refuses what goes out again, a newer commit is read before the next tap", async ({ page, orchard }) => {
  await orchard.open("threads/new");
  await givesFolder(page, "/Users/drew/bells");
  await expect(send(page)).toBeEnabled();
  const posts = (then: "abort" | "refuse") => page.route("**/api/threads", (route) => (route.request().method() !== "POST" ? route.continue()
    : then === "abort" ? route.abort() : route.fulfill({ status: 422, json: { error: "blocked", message: "Not now." } })));
  await posts("abort");
  await send(page).click();
  await expect(page.getByText("It is not known whether this thread was created.")).toBeVisible();
  orchard.mock.commits.set("/Users/drew/bells", "bbbbbbbbbbbb");
  orchard.mock.changed();
  await expect(page.locator("#folder-says")).toContainText("That is not sent with this tap.");
  await page.unroute("**/api/threads");
  await posts("refuse");
  await send(page).click();
  await expect(page.getByRole("alert").filter({ hasText: "Not now." })).toBeVisible();
  await expect(page.getByText(/the last commit of the folder, which is bbbbbbb now/)).toBeVisible();
  await expect(send(page)).toHaveAttribute("aria-disabled", "true");
  expect(sentTo(orchard, "/threads")).toEqual([]);
});

test("while a large folder is copied the page says so", async ({ page, orchard }) => {
  await orchard.open("threads/new");
  await givesFolder(page, "/Users/drew/bells");
  const go: (() => void)[] = [];
  await page.route("**/api/threads", async (route) => {
    if (route.request().method() === "POST") await new Promise<void>((done) => go.push(done));
    await route.continue();
  });
  await send(page).click();
  await expect(page.getByText("Orchard is copying the folder. The first time, that can take minutes.")).toBeVisible();
  await expect(page.locator("#folder-says")).toContainText("Sent: the agent gets commit a41f09c of /Users/drew/bells.");
  for (const on of go) on();
  await expect(page.locator("h1")).toHaveText("What is this?");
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

test("a message to an agent whose last run is still cleaned up waits, and is not refused", async ({ page, orchard }) => {
  const { mock } = orchard;
  const late = page.getByText("Orchard still cleans up after the last run. If that takes longer than a minute, the end of its log says why.");
  const one = mock.threads.start({ text: "One", accountId: "acc-codex" });
  mock.threads.reads(one);
  mock.threads.replies(one, "First.");
  Object.assign(one, { status: "idle", isEnding: true });
  Object.assign(one.run, { ending: "finished", endedAt: new Date().toISOString() });
  await orchard.open("threads/h3");
  await field(page).fill("Two");
  await expect(late).toBeVisible();
  await expect(send(page)).toBeDisabled();
  one.isEnding = false;
  mock.changed([], [], ["h3"]);
  await expect(send(page)).toBeEnabled();
  await expect(late).toHaveCount(0);

  // The owner stopped the Lead, and its run has no end yet.
  const lead = mock.project("prj-pack").lead!;
  const run = { generation: 1, accountId: lead.accountId, startedAt: one.run.startedAt, publication: 0, revision: 0 };
  Object.assign(lead, { status: "stopped", isEnding: true, run });
  mock.changed([], ["prj-pack"]);
  await orchard.open("projects/prj-pack?panel=lead.prj-pack");
  const words = page.getByRole("textbox", { name: "Write to the Lead" });
  await words.fill("Is the review skill too long?");
  await expect(late).toBeVisible();
  await expect(send(page)).toBeDisabled();
  // Then it has one, and something of it is left.
  Object.assign(run, { ending: "stopped", endedAt: new Date().toISOString(), closing: true });
  await page.reload();
  await words.fill("Is the review skill too long?");
  await expect(late).toBeVisible();
  await expect(send(page)).toBeDisabled();
  lead.isEnding = false;
  Object.assign(run, { closing: undefined });
  mock.changed([], ["prj-pack"]);
  await expect(late).toHaveCount(0);
  await send(page).click();
  await expect.poll(() => lead.status).toBe("working");
});

test("on a phone the send options stay beside Stop as a reply begins", async ({ page, orchard }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await orchard.open("threads/h2");
  await field(page).fill("Would you charge a fee?");
  const box = page.locator("[data-slot=words]").filter({ has: field(page) });
  const height = () => box.evaluate((node) => node.clientHeight);
  const before = await height();
  await send(page).click();
  await works(page);
  await expect(stop(page)).toBeVisible();
  expect(await height()).toBeLessThanOrEqual(before + 4);
});

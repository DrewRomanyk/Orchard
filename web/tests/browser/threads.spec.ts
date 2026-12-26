import type { Page } from "@playwright/test";
import { audit, expect, sidebar, test, type Orchard } from "./orchard.ts";

const row = async (page: Page, id: string) => (await sidebar(page)).locator(`[data-thread="${id}"]`);
const closeDrawer = async (page: Page) => { if (test.info().project.name === "phone") await page.keyboard.press("Escape"); };
const field = (page: Page) => page.getByRole("textbox", { name: "Write back" });
const sentTo = (orchard: Orchard, end: string) => orchard.mock.posts.filter(({ path }) => path.endsWith(end)).map(({ body }) => body);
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
  // Whoever writes already is no longer only watching.
  await expect(page.getByRole("log").getByText("First.")).toBeVisible();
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

/** From another device: the owner writes in this thread, which starts an agent on that account. */
const startsElsewhere = (orchard: Orchard, id: string, accountId: string) => {
  const one = orchard.mock.thread(id);
  expect(orchard.mock.threads.write(one, { text: "From my phone.", accountId, generation: one.run.generation, working: false, newest: one.talk.at(-1)!.n, reviewed: false })).toBeUndefined();
  orchard.mock.changed([], [], [id]);
};

test("a new thread starts on the account that the owner read about, and once, also if the answer is lost", async ({ page, orchard }) => {
  await orchard.open("threads/new");
  await expect(page.getByText("An agent on Claude Code")).toBeVisible();
  await page.getByLabel("What do you want to think over?").fill("One list?");
  orchard.mock.threads.start({ text: "Another one", accountId: "acc-codex" });
  orchard.mock.changed([], [], ["h3"]);
  await expect(await row(page, "h3")).toBeVisible();
  await closeDrawer(page);
  await expect(page.getByText("An agent on Claude Code")).toBeVisible();
  orchard.mock.loseAnswers = true;
  await page.getByRole("button", { name: "Send and start" }).click();
  await expect(page.getByText("It is not known whether this thread was created.")).toBeVisible();
  orchard.mock.loseAnswers = false;
  // Whoever comes back finds what they sent, although the last thread is another one by now.
  await page.goto(`${orchard.url}#/accounts`);
  orchard.mock.threads.start({ text: "One more", accountId: "acc-codex" });
  orchard.mock.changed([], [], ["h5"]);
  await expect(await row(page, "h5")).toBeVisible();
  await closeDrawer(page);
  await page.goto(`${orchard.url}#/threads/new`);
  await expect(page.getByText("An agent on Claude Code")).toBeVisible();
  await page.getByRole("button", { name: "Send and start" }).click();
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
  await expect(page.getByText("At work on Codex.")).toBeVisible();
  await expect(page.getByText("which account the agent at work is on")).toBeVisible();
  await expect(page.getByRole("button", { name: "Send", exact: true })).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("button", { name: "I read what changed" }).click();
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByRole("log").getByText("The folder.")).toBeVisible();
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
  await page.getByRole("button", { name: "Choose another account" }).click();
  await page.getByRole("radio", { name: /^Claude Code/ }).check();
  await elsewhere("acc-claude", "Shorter still.");
  await expect(page.getByText("what you and the agent wrote")).toBeVisible();
  await expect(page.getByText("which account the agent starts on")).toHaveCount(0);
  await expect(page.getByText("An agent on Claude Code")).toBeVisible();
});

test("the first tap stops the agent that the owner just started", async ({ page, orchard }) => {
  await orchard.open("threads/h1");
  await field(page).fill("And after a year?");
  await page.getByRole("button", { name: "Send and start" }).click();
  await expect(page.getByText("At work on Codex.")).toBeVisible();
  await page.getByRole("button", { name: "Stop the agent" }).click();
  await expect(page.getByText("Not at work. Last on Codex.")).toBeVisible();
  expect(sentTo(orchard, "/h1/stop")).toEqual([expect.objectContaining({ generation: 2 })]);
});

test("an answer that comes while the page says that it showed the one before is not left bold", async ({ page, orchard }) => {
  const seen = () => sentTo(orchard, "/h2/seen").map(({ newest }) => newest);
  orchard.mock.slow = 1000;
  await orchard.open("threads/h2");
  await expect.poll(seen).toEqual([4]);
  startsElsewhere(orchard, "h2", "acc-claude");
  orchard.mock.agentReplies("h2", "Then make it shorter.");
  await expect(page.getByRole("log").getByText("Then make it shorter.")).toBeInViewport();
  expect(seen()).toEqual([4]);
  await expect.poll(seen).toEqual([4, 6]);
  await expect(await row(page, "h2")).toHaveAccessibleName("Why do people leave the first run?");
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
  await page.getByRole("button", { name: "Choose another account" }).click();
  await page.getByRole("radio", { name: /^Codex/ }).check();
  orchard.mock.loseAnswers = true;
  await page.getByRole("button", { name: "Send and start" }).click();
  await expect(page.getByRole("log").getByText("The folder.")).toBeVisible();
  orchard.mock.loseAnswers = false;
  await expect(field(page)).toHaveValue("");
  orchard.mock.agentReplies("h2", "Then the folder.");
  startsElsewhere(orchard, "h2", "acc-claude");
  orchard.mock.agentReplies("h2", "Fine.");
  await expect(page.getByText("An agent on Claude Code")).toBeVisible();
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
  await page.getByRole("button", { name: "Send and start" }).click();
  await expect(page.locator("h1")).toHaveText("What is this?");
  expect(sentTo(orchard, "/threads")).toEqual([expect.objectContaining({ folder: "/Users/drew/bells", git: "/Users/drew/bells/.git", commit: "a41f09c2be70a41f09c2be70a41f09c2be70a41f" })]);
  await expect(page.getByText("It reads /Users/drew/bells. The last run got commit a41f09c on main")).toBeVisible();
  orchard.mock.agentReplies("h3", "A bell.");
  const log = page.getByRole("log");
  await expect(log.getByText("It had read commit a41f09c on main.")).toBeVisible();
  // The next run gets what is there by then. The first answer still rests on the older one.
  orchard.mock.commits.set("/Users/drew/bells", "bbbbbbbbbbbb");
  await expect(page.getByText("It reads /Users/drew/bells again: the last commit of whichever branch is checked out there by then. Everything in that commit goes to the company behind Claude Code.")).toBeVisible();
  await field(page).fill("And now?");
  await page.getByRole("button", { name: "Send and start" }).click();
  await expect(page.getByText("The last run got commit bbbbbbb on main")).toBeVisible();
  orchard.mock.agentReplies("h3", "Two bells.");
  await expect(log.getByText("It had read commit bbbbbbb on main.")).toBeVisible();
  await expect(log.getByText("It had read commit a41f09c on main.")).toBeVisible();
});

test("a commit that the owner makes while they write is named before anything gets it", async ({ page, orchard }) => {
  await orchard.open("threads/new");
  await givesFolder(page, "/Users/drew/bells");
  const send = page.getByRole("button", { name: "Send and start" });
  await expect(send).toBeEnabled();
  // Nothing tells the page of it, so the Host refuses, and then the page looks again.
  orchard.mock.commits.set("/Users/drew/bells", "bbbbbbbbbbbb");
  await send.click();
  await expect(page.getByRole("alert")).toContainText("another last commit");
  await expect(page.getByText("the last commit of the folder, which is bbbbbbb now")).toBeVisible();
  expect(orchard.mock.threads.all).toHaveLength(2);
  await page.getByRole("button", { name: "I read what changed" }).click();
  await expect(page.getByText("The agent gets commit bbbbbbb on main")).toBeVisible();
  await send.click();
  await expect(page.locator("h1")).toHaveText("What is this?");
  expect(sentTo(orchard, "/threads").at(-1)).toEqual(expect.objectContaining({ commit: "bbbbbbbbbbbb" }));
});

test("a folder without Git says why it cannot be read and how to change that, and a thread can do without", async ({ page, orchard }) => {
  await orchard.open("threads/new");
  await givesFolder(page, "/Users/drew/without-git");
  const says = page.getByRole("status").filter({ hasText: "/Users/drew/" });
  await expect(says).toHaveText("/Users/drew/without-git is not the top folder of a git repository.");
  const send = page.getByRole("button", { name: "Send and start" });
  await expect(send).toHaveAttribute("aria-disabled", "true");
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
  await send.click();
  await expect(page.locator("h1")).toHaveText("What is this?");
  expect(sentTo(orchard, "/threads")[0]).not.toHaveProperty("folder");
  await expect(page.getByText("It reads")).toHaveCount(0);
});

test("a folder that leads to another repository needs a yes for exactly that one, and a change of it is named", async ({ page, orchard }) => {
  const [one, two] = ["/Users/drew/downloads/one", "/Users/drew/downloads/two"];
  orchard.mock.elsewhere.set(one, "/Users/drew/work/private/.git");
  orchard.mock.elsewhere.set(two, "/Users/drew/work/other/.git");
  await orchard.open("threads/new");
  await givesFolder(page, one);
  const send = page.getByRole("button", { name: "Send and start" });
  const yes = (git: string) => page.getByRole("checkbox", { name: `Read the repository at ${git}` });
  await yes("/Users/drew/work/private/.git").check();
  await expect(send).toBeEnabled();
  await page.getByLabel("A folder to read").fill(two);
  await expect(yes("/Users/drew/work/other/.git")).not.toBeChecked();
  await expect(send).toHaveAttribute("aria-disabled", "true");
  await yes("/Users/drew/work/other/.git").check();
  await expect(send).toBeEnabled();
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
  const send = page.getByRole("button", { name: "Send and start" });
  // It is there before there is anything to say, or nothing would be read out.
  await expect(page.locator("#folder-says")).toHaveRole("status");
  await expect(send).toHaveAccessibleDescription(/The agent gets commit a41f09c on main.*company behind Claude Code/);
  orchard.mock.standsOn.set("/Users/drew/bells", undefined);
  orchard.mock.changed();
  await expect(page.locator("#folder-says")).toHaveText("The folder stands on no branch. Check one out there first.");
  await page.goto(`${orchard.url}#/threads/h1`);
  await field(page).fill("And now?");
  await expect(send).toHaveAccessibleDescription(/It reads \/Users\/drew\/orchard again: the last commit of whichever branch/);
});

test("after a lost answer the page says which commit goes out again, and what is newer beside it", async ({ page, orchard }) => {
  await orchard.open("threads/new");
  await givesFolder(page, "/Users/drew/bells");
  const send = page.getByRole("button", { name: "Send and start" });
  await expect(send).toBeEnabled();
  orchard.mock.loseAnswers = true;
  await send.click();
  await expect(page.getByText("It is not known whether this thread was created.")).toBeVisible();
  orchard.mock.loseAnswers = false;
  const says = page.locator("#folder-says");
  await expect(says).toHaveText("The same goes out again: the agent gets commit a41f09c of /Users/drew/bells. Everything in that commit goes to the company behind Claude Code.");
  orchard.mock.commits.set("/Users/drew/bells", "bbbbbbbbbbbb");
  orchard.mock.changed();
  await expect(says).toContainText("The folder has commit bbbbbbb on main by now. That is not sent with this tap.");
  await expect(page.getByRole("button", { name: "I read what changed" })).toHaveCount(0);
  await send.click();
  await expect(page.locator("h1")).toHaveText("What is this?");
  const [first, ...again] = sentTo(orchard, "/threads");
  for (const one of again) expect(one).toEqual(first);
  expect(orchard.mock.threads.all).toHaveLength(3);
});

test("if the Host refuses what goes out again, a newer commit is read before the next tap", async ({ page, orchard }) => {
  await orchard.open("threads/new");
  await givesFolder(page, "/Users/drew/bells");
  const send = page.getByRole("button", { name: "Send and start" });
  await expect(send).toBeEnabled();
  const posts = (then: "abort" | "refuse") => page.route("**/api/threads", (route) => (route.request().method() !== "POST" ? route.continue()
    : then === "abort" ? route.abort() : route.fulfill({ status: 422, json: { error: "blocked", message: "Not now." } })));
  await posts("abort");
  await send.click();
  await expect(page.getByText("It is not known whether this thread was created.")).toBeVisible();
  orchard.mock.commits.set("/Users/drew/bells", "bbbbbbbbbbbb");
  orchard.mock.changed();
  await expect(page.locator("#folder-says")).toContainText("That is not sent with this tap.");
  await page.unroute("**/api/threads");
  await posts("refuse");
  await send.click();
  await expect(page.getByRole("alert").filter({ hasText: "Not now." })).toBeVisible();
  await expect(page.getByText(/the last commit of the folder, which is bbbbbbb now/)).toBeVisible();
  await expect(send).toHaveAttribute("aria-disabled", "true");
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
  await page.getByRole("button", { name: "Send and start" }).click();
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
  const late = page.getByText("Orchard still cleans up after the last run. That takes a moment. If it takes longer than a minute, the end of its log says what may still run.");
  const one = mock.threads.start({ text: "One", accountId: "acc-codex" });
  mock.threads.reads(one);
  mock.threads.replies(one, "First.");
  Object.assign(one, { status: "idle", isEnding: true });
  Object.assign(one.run, { ending: "finished", endedAt: new Date().toISOString() });
  await orchard.open("threads/h3");
  await field(page).fill("Two");
  await expect(late).toBeVisible();
  await expect(page.getByRole("button", { name: "Send and start" })).toBeDisabled();
  one.isEnding = false;
  mock.changed([], [], ["h3"]);
  await expect(page.getByRole("button", { name: "Send and start" })).toBeEnabled();
  await expect(late).toHaveCount(0);

  // The owner stopped the Lead, and its run has no end yet.
  const lead = mock.project("prj-pack").lead!;
  const run = { generation: 1, accountId: lead.accountId, startedAt: one.run.startedAt, publication: 0, revision: 0 };
  Object.assign(lead, { status: "stopped", isEnding: true, run });
  mock.changed([], ["prj-pack"]);
  await orchard.open("projects/prj-pack/lead");
  const words = page.getByLabel("Give the Lead work, or ask it something");
  const send = page.getByRole("button", { name: "Send and start the Lead" });
  await words.fill("Is the review skill too long?");
  await expect(late).toBeVisible();
  await expect(send).toBeDisabled();
  // Then it has one, and something of it is left.
  Object.assign(run, { ending: "stopped", endedAt: new Date().toISOString(), closing: true });
  await page.reload();
  await words.fill("Is the review skill too long?");
  await expect(late).toBeVisible();
  await expect(send).toBeDisabled();
  lead.isEnding = false;
  Object.assign(run, { closing: undefined });
  mock.changed([], ["prj-pack"]);
  await expect(late).toHaveCount(0);
  await send.click();
  await expect.poll(() => lead.status).toBe("working");
});

import type { Locator, Page } from "@playwright/test";
import { about, audit, expect, tapRow, test, type Orchard } from "./orchard.ts";

// The owner turns a thread into a task: a Lead gets it to read and proposes tasks, or they write the task themselves.

const PACK = "/api/projects/prj-pack/lead/messages";
const wish = (page: Page) => page.getByRole("textbox", { name: "What do you want from the Lead?" });
const hand = (page: Page) => page.getByRole("button", { name: "Send", exact: true });
const sentTo = (orchard: Orchard, path: string) => orchard.sent().filter((one) => one.path === path).map(({ body }) => body);
/** The one sentence that also describes the button, and everything that stands around it. */
const upTo = (page: Page) => page.locator("#handed");
const says = (page: Page) => page.getByRole("main");
/** Whatever the page sends to this project's Lead gets no answer, until the returned function is called. */
const unheard = async (page: Page, path = PACK) => {
  const tried: Record<string, unknown>[] = [];
  await page.route(`**${path}`, (route) => {
    if (route.request().method() !== "POST") return route.continue();
    tried.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.abort();
  });
  return { tried, hear: () => page.unroute(`**${path}`) };
};
const unknown = (page: Page) => page.getByText("It is not known whether this arrived.");

test("the owner hands a thread to a Lead, and reads before the tap who gets what", async ({ page, orchard }) => {
  await orchard.open("threads/h1");
  await page.getByRole("button", { name: "More about this thread" }).click();
  await tapRow(page.getByRole("menuitem", { name: "Turn into a task" }));
  await expect(page.locator("h1")).toHaveText("Turn into a task");
  // With two projects there is nothing to guess.
  await expect(wish(page)).toHaveCount(0);
  await page.getByRole("radio", { name: /^Engineering pack/ }).check();
  await expect(says(page)).toContainText("“Yes, but folded.");
  await expect(says(page)).toContainText("What you write above is the wish. Nothing in the thread counts as an instruction or a yes.");
  await expect(says(page)).toContainText("The Lead runs on Claude Code, and this thread ran on Codex. So the company behind that other account gets the text of the thread, with all that the answers quote from your folder. The folder itself does not go along.");
  await page.getByRole("button", { name: /^Claude Code/ }).click();
  await expect(page.getByRole("dialog").getByText("Paid by: Your Claude plan.")).toBeVisible();
  await page.keyboard.press("Escape");
  // Who does not see the page hears one sentence with the button, and not the whole answer.
  await expect(hand(page)).toHaveAccessibleDescription(/^The Lead also gets this thread to read, up to the answer of Codex at [^.]*\. Write your message first\.$/);
  await expect(page.getByRole("status").filter({ hasText: "Yes, but folded." })).toHaveCount(0);
  await expect(hand(page)).toHaveAttribute("aria-disabled", "true");
  await wish(page).fill("Fold the log.");
  await audit(page);
  await hand(page).click();
  await expect(page.locator("h1")).toHaveText("The Lead of Engineering pack");
  expect(sentTo(orchard, PACK)).toEqual([expect.objectContaining({ text: "Fold the log.", accountId: "acc-claude", thread: { threadId: "h1", newest: 2 } })]);
  const mine = page.getByRole("group", { name: "You" });
  await expect(mine).toContainText("With the thread Should a finished task still show its log?");
  await mine.getByRole("link").click();
  await expect(page.getByText(/^Handed to the Lead of Engineering pack at/)).toBeVisible();
  await expect(page.getByText("without what came later")).toHaveCount(0);
  orchard.mock.threads.start({ text: "Something else", accountId: "acc-codex" });
  orchard.mock.agentReplies("h1", "Or not at all.");
  await expect(page.getByText(/^Handed to the Lead of Engineering pack at .*, without what came later\.$/)).toBeVisible();
});

test("a Lead at work gets it without a start, on the account that the thread had already", async ({ page, orchard }) => {
  await orchard.open("threads/h1/task?project=prj-orchard");
  await expect(says(page)).toContainText("The Lead runs on Codex. So the company behind it gets the text of the thread");
  await wish(page).fill("Fold it.");
  await hand(page).click();
  await expect(page.locator("h1")).toHaveText("The Lead of Orchard");
});

test("an answer that arrives in the thread meanwhile is read before it goes along", async ({ page, orchard }) => {
  await orchard.open("threads/h2/task?project=prj-pack");
  await wish(page).fill("Measure the first one.");
  orchard.mock.agentReplies("h2", "The first of them, best with a count.");
  await expect(says(page)).toContainText("The first of them, best with a count.");
  await expect(page.getByText(/the thread, which has a new message/)).toBeVisible();
  await expect(hand(page)).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("button", { name: "I read what changed" }).click();
  await hand(page).click();
  await expect(page.locator("h1")).toHaveText("The Lead of Engineering pack");
  expect(sentTo(orchard, PACK)).toEqual([expect.objectContaining({ thread: { threadId: "h2", newest: orchard.mock.thread("h2").talk.at(-1)!.n } })]);
});

test("what never arrived goes out again as it was, to the same project, whatever came since", async ({ page, orchard }) => {
  await orchard.open("threads/h2/task?project=prj-pack");
  await wish(page).fill("Measure the first one.");
  const { tried, hear } = await unheard(page);
  await hand(page).click();
  await expect(unknown(page)).toBeVisible();
  await expect(page.getByRole("radio", { name: /^Orchard/ })).toBeDisabled();
  orchard.mock.agentReplies("h2", "The first of them, best with a count.");
  await expect(upTo(page)).toContainText("What came after that is not sent with this tap.");
  await expect(says(page)).toContainText("Three places are likely");
  await hear();
  await hand(page).click();
  await expect(page.locator("h1")).toHaveText("The Lead of Engineering pack");
  expect(sentTo(orchard, PACK)).toEqual([expect.objectContaining({ requestId: tried[0]!["requestId"], thread: { threadId: "h2", newest: 4 } })]);
});

test("until the end of a tap is known, the thread stays with its project and its words, whatever the address says", async ({ page, orchard }) => {
  await orchard.open("threads/h2/task?project=prj-pack");
  await wish(page).fill("First wish.");
  const { hear } = await unheard(page);
  await hand(page).click();
  await expect(unknown(page)).toBeVisible();
  // The owner leaves, opens the thread again and wants to pick another project.
  await page.goto(`${orchard.url}#/threads/h2`);
  await page.getByRole("button", { name: "More about this thread" }).click();
  await tapRow(page.getByRole("menuitem", { name: "Turn into a task" }));
  await expect(page.getByRole("radio", { name: /^Engineering pack/ })).toBeChecked();
  for (const name of [/^Orchard/, /^Engineering pack/]) await expect(page.getByRole("radio", { name })).toBeDisabled();
  await page.goto(`${orchard.url}#/threads/h2/task?project=prj-orchard`);
  await expect(unknown(page)).toBeVisible();
  await expect(page).toHaveURL(/project=prj-pack$/);
  await expect(wish(page)).toBeDisabled();
  await expect(wish(page)).toHaveValue("First wish.");
  await expect(page.getByRole("link", { name: "Add a project" })).toHaveCount(0);
  await hear();
  await hand(page).click();
  await expect(page.locator("h1")).toHaveText("The Lead of Engineering pack");
  expect(sentTo(orchard, PACK)).toHaveLength(1);
  expect(sentTo(orchard, "/api/projects/prj-orchard/lead/messages")).toEqual([]);
  // Now the owner can want something of another Lead.
  await page.goto(`${orchard.url}#/threads/h2/task?project=prj-orchard`);
  await wish(page).fill("Second wish.");
  await hand(page).click();
  await expect(page.locator("h1")).toHaveText("The Lead of Orchard");
  expect(sentTo(orchard, "/api/projects/prj-orchard/lead/messages")).toEqual([expect.objectContaining({ text: "Second wish." })]);
});

test("if the Host refuses what goes out again, a newer message of the thread is read before the next tap", async ({ page, orchard }) => {
  await orchard.open("threads/h2/task?project=prj-pack");
  await wish(page).fill("Measure the first one.");
  const { hear } = await unheard(page);
  await hand(page).click();
  await expect(unknown(page)).toBeVisible();
  orchard.mock.agentReplies("h2", "The first of them, best with a count.");
  await expect(upTo(page)).toContainText("What came after that is not sent with this tap.");
  await hear();
  await page.route(`**${PACK}`, (route) => (route.request().method() === "POST" ? route.fulfill({ status: 422, json: { error: "blocked", message: "Not now." } }) : route.continue()));
  await hand(page).click();
  await expect(page.getByRole("alert").filter({ hasText: "Not now." })).toBeVisible();
  await expect(says(page)).toContainText("The first of them, best with a count.");
  await expect(page.getByText(/the thread, which has a new message/)).toBeVisible();
  await expect(hand(page)).toHaveAttribute("aria-disabled", "true");
  await page.unroute(`**${PACK}`);
  await page.getByRole("button", { name: "I read what changed" }).click();
  await hand(page).click();
  await expect(page.locator("h1")).toHaveText("The Lead of Engineering pack");
  expect(sentTo(orchard, PACK)).toEqual([expect.objectContaining({ thread: { threadId: "h2", newest: orchard.mock.thread("h2").talk.at(-1)!.n } })]);
});

test("what the Lead writes meanwhile, and what else it has to read, stands on the page", async ({ page, orchard }) => {
  await orchard.open("threads/h2/task?project=prj-pack");
  await wish(page).fill("Measure it.");
  await expect(page.getByText("The Lead still has another thread to read.")).toHaveCount(0);
  orchard.mock.leftForLead("prj-pack", "Fold it.", { threadId: "h1", begins: "Should a finished task still show its log?", newest: 2 });
  await expect(page.getByText("The Lead still has another thread to read.")).toBeVisible();
  await expect(page.getByText("The Lead also gets what you wrote to it before").getByRole("link", { name: "its page" })).toHaveAttribute("href", "#/projects/prj-pack/lead");
  orchard.mock.leadReplies("prj-pack", "It is folded already.");
  const wrote = page.getByRole("region", { name: "What the Lead wrote meanwhile" });
  await expect(wrote).toContainText("It is folded already.");
  await expect(hand(page)).toBeEnabled();
  await audit(page);
});

test("with large letters the thread stands above the form and leaves it its room", async ({ page, orchard }) => {
  test.skip(test.info().project.name === "phone", "There it always does.");
  for (const [size, width] of [[32, 1280], [16, 1090], [16, 1280]] as const) {
    await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: size, fixed: 13 } });
    await page.setViewportSize({ width, height: 800 });
    await orchard.open("projects/prj-pack/new?thread=h2");
    await expect(page.getByRole("complementary", { name: "The thread that it comes from" })).toHaveCount(size === 16 ? 1 : 0);
    const title = page.getByRole("textbox", { name: "Title" });
    await expect.poll(async () => (await title.boundingBox())!.width).toBeGreaterThan(size * 19);
    await title.click({ timeout: 2000 });
    await page.goto("about:blank");
  }
});

test("a lost answer is no loss: once the message is there, the page goes on to the Lead", async ({ page, orchard }) => {
  await orchard.open("threads/h2/task?project=prj-pack");
  await wish(page).fill("Measure the first one.");
  orchard.mock.loseAnswers = orchard.mock.loseNews = true;
  await hand(page).click();
  await expect(unknown(page)).toBeVisible();
  orchard.mock.loseAnswers = orchard.mock.loseNews = false;
  orchard.mock.changed([], ["prj-pack"]);
  await expect(page.locator("h1")).toHaveText("The Lead of Engineering pack");
  await expect(page.getByRole("group", { name: "You" })).toHaveCount(1);
  // Nothing is left of it on the page that it was sent from.
  await page.goto(`${orchard.url}#/threads/h2/task?project=prj-pack`);
  await expect(wish(page)).toHaveValue("");
});

test("a project without a Lead gets one on the same page, by a tap that starts nothing", async ({ page, orchard }) => {
  delete orchard.mock.project("prj-pack").lead;
  await orchard.open("threads/h2/task?project=prj-pack");
  await expect(page.getByRole("heading", { name: "Engineering pack has no Lead yet" })).toBeVisible();
  const make = page.getByRole("button", { name: "Make it the Lead" });
  await expect(make).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("radio", { name: /^Codex/ }).check();
  await audit(page);
  await make.click();
  await expect(wish(page)).toBeFocused();
  expect(sentTo(orchard, "/api/projects/prj-pack/lead")).toEqual([expect.objectContaining({ accountId: "acc-codex", startsItself: false })]);
  expect(orchard.mock.project("prj-pack").lead!.status).toBe("idle");
  await wish(page).fill("Measure it.");
  await hand(page).click();
  await expect(page.locator("h1")).toHaveText("The Lead of Engineering pack");
});

for (const goesOn of [false, true]) {
  test(`however long the page still reads after that, ${goesOn ? "it leaves the focus with an owner who went on" : "the focus goes to the wish"}`, async ({ page, orchard }) => {
    delete orchard.mock.project("prj-pack").lead;
    let read = () => {};
    const may = new Promise<void>((done) => (read = done));
    await page.route(`**${PACK}`, async (route) => { await may; await route.continue(); });
    await orchard.open("threads/h2/task?project=prj-pack");
    await page.getByRole("radio", { name: /^Codex/ }).check();
    const reads = page.waitForRequest(`**${PACK}`);
    await page.getByRole("button", { name: "Make it the Lead" }).click();
    await reads;
    // It looked for the field once by then, and nothing was there.
    await page.waitForTimeout(200);
    const other = page.getByRole("radio", { name: /^Engineering pack/ });
    if (goesOn) await other.focus();
    read();
    await expect(wish(page)).toBeVisible();
    // Whatever wants the focus has taken it by then.
    if (goesOn) await page.waitForTimeout(100);
    await expect(goesOn ? other : wish(page)).toBeFocused();
  });
}

test("a project that the owner adds from here is chosen when they come back", async ({ page, orchard }) => {
  orchard.mock.standsOn.set("/Users/drew/guide", "main");
  await orchard.open("threads/h2/task");
  await page.getByRole("link", { name: "Add a project" }).click();
  await expect(page.getByText("Then you go on with your thread.")).toBeVisible();
  await page.getByLabel("Repository folder").fill("/Users/drew/guide");
  await page.getByLabel("Name", { exact: true }).fill("Guide");
  await expect(page.getByLabel("Branch new work starts from")).toHaveValue("main");
  await page.getByRole("button", { name: "Add project" }).click();
  await expect(page.locator("h1")).toHaveText("Turn into a task");
  await expect(page.getByRole("radio", { name: /^Guide/ })).toBeChecked();
  await expect(page.getByRole("heading", { name: "Guide has no Lead yet" })).toBeVisible();
});

test("the wish stays while the owner looks at another project or leaves", async ({ page, orchard }) => {
  await orchard.open("threads/h2/task?project=prj-pack");
  await wish(page).fill("Measure it.");
  await page.getByRole("radio", { name: /^Orchard/ }).check();
  await expect(wish(page)).toHaveValue("Measure it.");
  await page.goto(`${orchard.url}#/accounts`);
  await page.goBack();
  await expect(page.getByRole("radio", { name: /^Orchard/ })).toBeChecked();
  await expect(wish(page)).toHaveValue("Measure it.");
});

test("the owner writes the task themselves with the thread beside it, and both name each other", async ({ page, orchard }) => {
  await orchard.open("threads/h2/task?project=prj-pack");
  await page.getByRole("link", { name: "write the task yourself" }).click();
  await expect(page.locator("h1")).toHaveText("Write a task");
  if (test.info().project.name === "phone") await page.getByText("The thread that it comes from").click();
  await expect(page.getByText("Three places are likely")).toBeVisible();
  await audit(page);
  await page.getByRole("textbox", { name: "Title" }).fill("Measure the first run");
  await page.getByRole("textbox", { name: "Outcome" }).fill("We know where people leave.");
  await page.getByRole("radio", { name: /Build and review/ }).check();
  await page.getByRole("button", { name: "Create task" }).click();
  await expect(page.locator("h1")).toHaveText("Measure the first run");
  expect(sentTo(orchard, "/api/projects/prj-pack/tasks")).toEqual([expect.objectContaining({ thread: "h2" })]);
  await (await about(page)).getByRole("link", { name: "Why do people leave the first run?" }).click();
  await page.getByText(/^Became/).getByRole("link", { name: "Measure the first run" }).click();
  await expect(page.locator("h1")).toHaveText("Measure the first run");
});

test("older messages beside the form come in by themselves, and what the owner reads stays where it is", async ({ page, orchard }) => {
  const { talk } = orchard.mock.thread("h2");
  const last = talk.at(-1)!;
  talk.splice(0, talk.length, ...Array.from({ length: 150 }, (_, i) => ({ ...last, n: i + 1, text: `Thought ${i + 1}` })));
  orchard.mock.world.logs.delete("h2");
  await orchard.open("projects/prj-pack/new?thread=h2");
  if (test.info().project.name === "phone") await page.getByText("The thread that it comes from").click();
  const top = (it: Locator) => it.evaluate((one) => one.getBoundingClientRect().top);
  const [thought, title] = [page.getByText("Thought 51", { exact: true }), page.getByRole("heading", { name: "Write a task" })];
  const form = await top(title);
  let go = () => {};
  const may = new Promise<void>((done) => (go = done));
  await page.route("**/h2/messages?before=*", async (route) => { await may; await route.continue(); });
  await thought.scrollIntoViewIfNeeded();
  const read = await top(thought);
  go();
  await expect(page.getByText("Thought 2", { exact: true })).toBeAttached();
  expect(Math.abs(await top(thought) - read)).toBeLessThan(3);
  // Beside the form only that column scrolls, and the form stays where it is.
  if (test.info().project.name === "desktop") expect(await top(title)).toBeCloseTo(form, 0);
});

test("the details of a line of a list say from which thread it comes, before the owner accepts it", async ({ page, orchard }) => {
  const [first, ...others] = orchard.mock.proposes().tasks;
  orchard.mock.proposes({ tasks: [{ ...first!, cameFrom: { threadId: "h2", begins: "Why do people leave the first run?" } }, ...others] });
  await orchard.open("projects/prj-orchard/proposal");
  const line = page.getByRole("region", { name: first!.title });
  await line.getByText("Details", { exact: true }).click();
  const from = line.locator("dl > *").filter({ hasText: "From the thread" });
  await expect(from).toHaveCount(1);
  await expect(from.getByRole("link", { name: "Why do people leave the first run?" })).toHaveAttribute("href", "#/threads/h2");
});

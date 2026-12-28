import type { Locator, Page } from "@playwright/test";
import { about, addInitiative, addProject, asksFor, audit, expect, initiativeChoice, pickInitiative, pickProject, projectChoice, takes, test, turning, turnIntoTask, type Orchard } from "./orchard.ts";

// The owner turns a thread into a task: a Lead gets it to read and proposes tasks, or they write the task themselves.

// While the service worker takes the page over, a request can go past `page.route`, and then nothing holds it back.
test.use({ serviceWorkers: "block" });

const PACK = "/api/projects/prj-pack/lead/messages";
const panel = turning;
const project = projectChoice;
const initiative = initiativeChoice;
const wish = (page: Page) => page.getByRole("textbox", { name: "What do you want from the Lead?" });
const hand = (page: Page) => panel(page).getByRole("button", { name: "Send", exact: true });
const sentTo = (orchard: Orchard, path: string) => orchard.sent().filter((one) => one.path === path).map(({ body }) => body);
/** The one sentence that also describes the button, and everything that stands around it. */
const upTo = (page: Page) => page.locator("#handed");
const says = panel;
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
  await turnIntoTask(page);
  await expect(panel(page)).toBeVisible();
  // The thread stays beside it, and is attached as a link.
  if (test.info().project.name === "desktop") await expect(page.locator("h1")).toHaveText("Should a finished task still show its log?");
  await expect(panel(page).getByRole("link", { name: "Should a finished task still show its log?" })).toHaveAttribute("href", /^#\/threads\/h1/);
  // With two projects there is nothing to guess.
  await expect(project(page)).toHaveAccessibleName("Project: Choose a project");
  await expect(wish(page)).toHaveCount(0);
  await pickProject(page, "Engineering pack");
  await expect(project(page)).toHaveAccessibleDescription("Its Lead is on Claude Code.");
  await expect(says(page)).toContainText("“Yes, but folded.");
  await expect(says(page)).toContainText("What you write below is the wish. Nothing in the thread counts as an instruction or a yes.");
  await expect(says(page)).toContainText("The Lead runs on Claude Code, and this thread ran on Codex. So the company behind that other account gets the text of the thread, with all that the answers quote from your folder. The folder itself does not go along.");
  await panel(page).getByRole("button", { name: /^Who answers: Claude Code/ }).click();
  await expect(page.getByRole("dialog").getByText("Paid by: Your Claude plan.")).toBeVisible();
  await page.keyboard.press("Escape");
  // Who does not see the page hears one sentence with the button, and not the whole answer.
  await expect(hand(page)).toHaveAccessibleDescription(/^The Lead also gets this thread to read, up to the answer of Codex at [^.]*\. Write your message first\.$/);
  await expect(panel(page).getByRole("status").filter({ hasText: "Yes, but folded." })).toHaveCount(0);
  await expect(hand(page)).toHaveAttribute("aria-disabled", "true");
  await wish(page).fill("Fold the log.");
  await audit(page);
  await hand(page).click();
  await expect(page.getByRole("heading", { name: "The Lead of Engineering pack" })).toBeVisible();
  expect(sentTo(orchard, PACK)).toEqual([expect.objectContaining({ text: "Fold the log.", accountId: "acc-claude", thread: { threadId: "h1", newest: 2 } })]);
  expect(sentTo(orchard, PACK)[0]).not.toHaveProperty("initiative");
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
  await expect(page.getByRole("heading", { name: "The Lead of Orchard" })).toBeVisible();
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
  await expect(page.getByRole("heading", { name: "The Lead of Engineering pack" })).toBeVisible();
  expect(sentTo(orchard, PACK)).toEqual([expect.objectContaining({ thread: { threadId: "h2", newest: orchard.mock.thread("h2").talk.at(-1)!.n } })]);
});

test("what never arrived goes out again as it was, to the same project, whatever came since", async ({ page, orchard }) => {
  await orchard.open("threads/h2/task?project=prj-pack");
  await wish(page).fill("Measure the first one.");
  const { tried, hear } = await unheard(page);
  await hand(page).click();
  await expect(unknown(page)).toBeVisible();
  for (const one of [project(page), initiative(page)]) await expect(one).toBeDisabled();
  orchard.mock.agentReplies("h2", "The first of them, best with a count.");
  await expect(upTo(page)).toContainText("What came after that is not sent with this tap.");
  await expect(says(page)).toContainText("Three places are likely");
  await hear();
  await hand(page).click();
  await expect(page.getByRole("heading", { name: "The Lead of Engineering pack" })).toBeVisible();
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
  await turnIntoTask(page);
  await expect(project(page)).toHaveAccessibleName("Project: Engineering pack");
  await expect(project(page)).toBeDisabled();
  await page.goto(`${orchard.url}#/threads/h2/task?project=prj-orchard`);
  await expect(unknown(page)).toBeVisible();
  await expect(project(page)).toHaveAccessibleName("Project: Engineering pack");
  await expect(project(page)).toBeDisabled();
  await expect(wish(page)).toBeDisabled();
  await expect(wish(page)).toHaveValue("First wish.");
  // Not the other way either: that would be a second task from the same tap.
  await page.goto(`${orchard.url}#/projects/prj-orchard/new?thread=h2`);
  await expect(wish(page)).toHaveValue("First wish.");
  await expect(panel(page).getByRole("textbox", { name: "Title" })).toHaveCount(0);
  await hear();
  await hand(page).click();
  await expect(page.getByRole("heading", { name: "The Lead of Engineering pack" })).toBeVisible();
  expect(sentTo(orchard, PACK)).toHaveLength(1);
  expect(sentTo(orchard, "/api/projects/prj-orchard/lead/messages")).toEqual([]);
  // Now the owner can want something of another Lead.
  await page.goto(`${orchard.url}#/threads/h2/task?project=prj-orchard`);
  await wish(page).fill("Second wish.");
  await hand(page).click();
  await expect(page.getByRole("heading", { name: "The Lead of Orchard" })).toBeVisible();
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
  await expect(page.getByRole("heading", { name: "The Lead of Engineering pack" })).toBeVisible();
  expect(sentTo(orchard, PACK)).toEqual([expect.objectContaining({ thread: { threadId: "h2", newest: orchard.mock.thread("h2").talk.at(-1)!.n } })]);
});

test("what the Lead writes meanwhile, and what else it has to read, stands on the page", async ({ page, orchard }) => {
  await orchard.open("threads/h2/task?project=prj-pack");
  await wish(page).fill("Measure it.");
  await expect(page.getByText("The Lead still has another thread to read.")).toHaveCount(0);
  orchard.mock.leftForLead("prj-pack", "Fold it.", { threadId: "h1", begins: "Should a finished task still show its log?", newest: 2 });
  await expect(page.getByText("The Lead still has another thread to read.")).toBeVisible();
  await expect(page.getByText("The Lead also gets what you wrote to it before").getByRole("link")).toHaveAttribute("href", "#/projects/prj-pack?panel=lead.prj-pack");
  orchard.mock.leadReplies("prj-pack", "It is folded already.");
  const wrote = page.getByRole("region", { name: "What the Lead wrote meanwhile" });
  await expect(wrote).toContainText("It is folded already.");
  await expect(hand(page)).toBeEnabled();
  await audit(page);
});

test("a lost answer is no loss: once the message is there, the page goes on to the Lead", async ({ page, orchard }) => {
  await orchard.open("threads/h2/task?project=prj-pack");
  await wish(page).fill("Measure the first one.");
  orchard.mock.loseAnswers = orchard.mock.loseNews = true;
  await hand(page).click();
  await expect(unknown(page)).toBeVisible();
  orchard.mock.loseAnswers = orchard.mock.loseNews = false;
  orchard.mock.changed([], ["prj-pack"]);
  await expect(page.getByRole("heading", { name: "The Lead of Engineering pack" })).toBeVisible();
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
  await asksFor(panel(page), "GPT Large", "high");
  await audit(page);
  await make.click();
  await expect(wish(page)).toBeFocused();
  expect(sentTo(orchard, "/api/projects/prj-pack/lead")).toEqual([expect.objectContaining({ accountId: "acc-codex", asks: { model: "gpt-large", effort: "high" }, startsItself: false })]);
  expect(orchard.mock.project("prj-pack").lead!.status).toBe("idle");
  await wish(page).fill("Measure it.");
  await hand(page).click();
  await expect(page.getByRole("heading", { name: "The Lead of Engineering pack" })).toBeVisible();
});

for (const goesOn of [false, true]) {
  test(`however long the page still reads after that, ${goesOn ? "it leaves the focus with an owner who went on" : "the focus goes to the wish"}`, async ({ page, orchard }) => {
    delete orchard.mock.project("prj-pack").lead;
    let read = () => {};
    const may = new Promise<void>((done) => (read = done));
    await page.route(`**${PACK}`, async (route) => { await may; await route.continue(); });
    await orchard.open("threads/h2/task?project=prj-pack");
    await takes(panel(page), /^Codex/);
    const reads = page.waitForRequest(`**${PACK}`);
    await page.getByRole("button", { name: "Make it the Lead" }).click();
    await reads;
    // It looked for the field once by then, and nothing was there.
    await page.waitForTimeout(200);
    const other = project(page);
    if (goesOn) await other.focus();
    read();
    await expect(wish(page)).toBeVisible();
    // Whatever wants the focus has taken it by then.
    if (goesOn) await page.waitForTimeout(100);
    await expect(goesOn ? other : wish(page)).toBeFocused();
  });
}

/** The owner chose this repository and gave its project a name. */
const addsGuide = async (page: Page, orchard: Orchard) => {
  orchard.mock.standsOn.set("/Users/drew/guide", "main");
  await addProject(page);
  await expect(panel(page).getByRole("heading", { name: "New project" })).toBeVisible();
  await page.getByLabel("Repository folder").fill("/Users/drew/guide");
  await page.getByLabel("Name", { exact: true }).fill("Guide");
  await expect(page.getByLabel("Branch new work starts from")).toHaveValue("main");
};

test("a project that is not there yet is made right here, and is chosen then", async ({ page, orchard }) => {
  await orchard.open("threads/h2");
  await turnIntoTask(page);
  await addsGuide(page, orchard);
  await audit(page);
  await page.getByRole("button", { name: "Add project" }).click();
  await expect(project(page)).toHaveAccessibleName("Project: Guide");
  await expect(project(page)).toBeFocused();
  await expect(page).toHaveURL(/#\/threads\/h2\?panel=turn\.h2$/);
  await expect(panel(page).getByRole("heading", { name: "Guide has no Lead yet" })).toBeVisible();
});

test("an initiative that is not there yet is made right here, and the Lead gets it as a fact", async ({ page, orchard }) => {
  await orchard.open("threads/h2/task?project=prj-pack");
  await wish(page).fill("Measure the first one.");
  await addInitiative(page);
  await expect(panel(page).getByRole("heading", { name: "New initiative" })).toBeVisible();
  // What the owner wrote before waits for them.
  await panel(page).getByRole("button", { name: "Cancel" }).click();
  await expect(initiative(page)).toBeFocused();
  await expect(initiative(page)).toHaveAccessibleName("Initiative: No initiative");
  await expect(wish(page)).toHaveValue("Measure the first one.");
  await addInitiative(page);
  await panel(page).getByRole("textbox", { name: "Name" }).fill("A calm first run");
  await panel(page).getByRole("textbox", { name: "Goal" }).fill("Nobody leaves it.");
  await panel(page).getByRole("textbox", { name: "Reached when" }).fill("Nine of ten get to the end.");
  await audit(page);
  await panel(page).getByRole("button", { name: "Create initiative" }).click();
  await expect(initiative(page)).toHaveAccessibleName("Initiative: A calm first run");
  await expect(initiative(page)).toBeFocused();
  await expect(wish(page)).toHaveValue("Measure the first one.");
  const made = orchard.mock.world.initiatives.find(({ name }) => name === "A calm first run")!;
  expect(made.projectId).toBe("prj-pack");
  await hand(page).click();
  await expect(page.getByRole("heading", { name: "The Lead of Engineering pack" })).toBeVisible();
  expect(sentTo(orchard, PACK)).toEqual([expect.objectContaining({ text: "Measure the first one.", initiative: made.id })]);
  await expect(page.getByRole("group", { name: "You" })).toContainText("For the initiative A calm first run");
});

test("an answer to something new that the owner went away from meanwhile changes nothing of their choice", async ({ page, orchard }) => {
  const { initiatives } = orchard.mock.world;
  const path = "**/api/projects/prj-pack/initiatives";
  await orchard.open("threads/h2/task?project=prj-pack");
  for (const [name, away, its, chose] of [
    ["A calm first run", () => panel(page).getByRole("button", { name: "Cancel" }).click(), "Engineering pack", "No initiative"],
    ["A quick first run", () => pickProject(page, "Orchard"), "Orchard", "No initiative"],
    ["A short first run", async () => {
      await panel(page).getByRole("button", { name: "Cancel" }).click();
      await addInitiative(page);
      await panel(page).getByRole("textbox", { name: "Name" }).fill("Another one");
    }, "Engineering pack", "New initiative"],
  ] as const) {
    let go = () => {};
    const may = new Promise<void>((done) => (go = done));
    await page.route(path, async (route) => { await may; await route.continue(); });
    await pickProject(page, "Engineering pack");
    await addInitiative(page);
    await panel(page).getByRole("textbox", { name: "Name" }).fill(name);
    await panel(page).getByRole("textbox", { name: "Goal" }).fill("Nobody leaves it.");
    await panel(page).getByRole("textbox", { name: "Reached when" }).fill("Nine of ten get to the end.");
    const asked = page.waitForRequest(path);
    await panel(page).getByRole("button", { name: "Create initiative" }).click();
    await asked;
    await away();
    go();
    await expect.poll(() => initiatives.some((one) => one.name === name)).toBe(true);
    await expect(page.getByText("Initiative created. Nothing has started.").first()).toBeAttached();
    await expect(project(page)).toHaveAccessibleName(`Project: ${its}`);
    await expect(initiative(page)).toHaveAccessibleName(`Initiative: ${chose}`);
    await page.unroute(path);
  }
  await expect(panel(page).getByRole("textbox", { name: "Name" })).toHaveValue("Another one");
});

test("where the form takes the place of the thread, the thread can be read in it", async ({ page, orchard }) => {
  await orchard.open("projects/prj-pack/new?thread=h2");
  await expect(panel(page).getByRole("textbox", { name: "Title" })).toBeVisible();
  const read = panel(page).getByText("Read the thread here");
  if (test.info().project.name === "desktop") return expect(read).toHaveCount(0);
  await panel(page).getByRole("textbox", { name: "Title" }).fill("Measure it");
  await read.click();
  await expect(panel(page).getByText("Three places are likely")).toBeVisible();
  await expect(panel(page).getByRole("textbox", { name: "Title" })).toHaveValue("Measure it");
  await audit(page);
});

test("only open initiatives of the chosen project are offered, and each project keeps its own choice", async ({ page, orchard }) => {
  const { initiatives } = orchard.mock.world;
  const [one, done] = initiatives.filter(({ projectId }) => projectId === "prj-orchard");
  await orchard.open("threads/h2/task?project=prj-orchard");
  await pickInitiative(page, one!.name);
  await pickProject(page, "Engineering pack");
  await expect(initiative(page)).toHaveAccessibleName("Initiative: No initiative");
  await initiative(page).click();
  await expect(page.getByRole("menuitemradio", { name: "No initiative" })).toBeChecked();
  await expect(page.getByRole("menuitemradio", { name: one!.name })).toHaveCount(0);
  await audit(page);
  await page.keyboard.press("Escape");
  await pickProject(page, "Orchard");
  await expect(initiative(page)).toHaveAccessibleName(`Initiative: ${one!.name}`);
  await wish(page).fill("Measure it.");
  // From another device: it is complete by now.
  one!.confirmedAt = new Date().toISOString();
  orchard.mock.changed();
  await expect(initiative(page)).toHaveAccessibleDescription("This initiative is complete. Choose another one, or none.");
  await expect(hand(page)).toHaveAttribute("aria-disabled", "true");
  await pickInitiative(page, "No initiative");
  // While it closes it is still there to see, and Escape would close the panel.
  await expect(page.getByRole("menu")).toHaveCount(0);
  await initiative(page).click();
  await expect(page.getByRole("menuitemradio", { name: "No initiative" })).toBeVisible();
  await expect(page.getByRole("menuitemradio", { name: one!.name })).toHaveCount(0);
  if (done && done.confirmedAt === undefined) await expect(page.getByRole("menuitemradio", { name: done.name })).toHaveCount(1);
  // Pressed at once, the key now and then left no panel here either. Nobody knows why yet, and it has not happened since this waits.
  await expect(page.locator("[role=menu]:focus-within")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(hand(page)).not.toHaveAttribute("aria-disabled", "true");
});

test("the wish stays while the owner looks at another project or leaves", async ({ page, orchard }) => {
  await orchard.open("threads/h2/task?project=prj-pack");
  await wish(page).fill("Measure it.");
  await pickProject(page, "Orchard");
  await expect(wish(page)).toHaveValue("Measure it.");
  await page.goto(`${orchard.url}#/accounts`);
  await page.goBack();
  await expect(project(page)).toHaveAccessibleName("Project: Orchard");
  await expect(wish(page)).toHaveValue("Measure it.");
});

test("the owner writes the task themselves with the thread beside it, and both name each other", async ({ page, orchard }) => {
  await orchard.open("threads/h2/task?project=prj-pack");
  const [one] = orchard.mock.world.initiatives.filter(({ projectId }) => projectId === "prj-pack");
  if (one) await pickInitiative(page, one.name);
  await panel(page).getByRole("radio", { name: "I write it" }).click();
  await expect(panel(page).getByRole("textbox", { name: "Title" })).toBeVisible();
  // Beside it the whole thread stays readable.
  if (test.info().project.name === "desktop") await expect(page.getByRole("log").getByText("Three places are likely")).toBeVisible();
  await audit(page);
  await page.getByRole("textbox", { name: "Title" }).fill("Measure the first run");
  await page.getByRole("textbox", { name: "Outcome" }).fill("We know where people leave.");
  await page.getByRole("radio", { name: /Build and review/ }).check();
  await page.getByRole("button", { name: "Create task" }).click();
  await expect(page.locator("h1")).toHaveText("Measure the first run");
  expect(sentTo(orchard, "/api/projects/prj-pack/tasks")).toEqual([expect.objectContaining({ thread: "h2", ...(one && { initiative: one.id }) })]);
  await (await about(page)).getByRole("link", { name: "Why do people leave the first run?" }).click();
  await page.getByText(/^Became/).getByRole("link", { name: "Measure the first run" }).click();
  await expect(page.locator("h1")).toHaveText("Measure the first run");
});

test("older messages of the thread beside the form come in by themselves, and what the owner reads stays where it is", async ({ page, orchard }) => {
  const { talk } = orchard.mock.thread("h2");
  const last = talk.at(-1)!;
  talk.splice(0, talk.length, ...Array.from({ length: 150 }, (_, i) => ({ ...last, n: i + 1, text: `Thought ${i + 1}` })));
  orchard.mock.world.logs.delete("h2");
  // There the form takes the place of the thread, which unfolds in it.
  const beside = test.info().project.name === "desktop";
  await orchard.open("projects/prj-pack/new?thread=h2");
  const top = (it: Locator) => it.evaluate((one) => one.getBoundingClientRect().top);
  const [thought, title] = [page.getByText("Thought 51", { exact: true }), panel(page).getByRole("textbox", { name: "Title" })];
  const form = await top(title);
  let go = () => {};
  const may = new Promise<void>((done) => (go = done));
  await page.route("**/h2/messages?before=*", async (route) => { await may; await route.continue(); });
  if (!beside) await panel(page).getByText("Read the thread here").click();
  else {
    await page.getByText("Thought 150", { exact: true }).hover();
    // A turn of the wheel glides on. At the upper edge nobody sees it, and it would go further as soon as the older ones give it room.
    await page.evaluate(() => {
      const glides = (is: boolean) => () => { document.documentElement.dataset["glides"] = String(is); };
      document.addEventListener("scroll", glides(true), true);
      document.addEventListener("scrollend", glides(false), true);
    });
    await expect(async () => { await page.mouse.wheel(0, -2000); await expect(thought).toBeInViewport({ timeout: 100 }); }).toPass();
    await expect(page.locator("html")).toHaveAttribute("data-glides", "false");
  }
  const read = await top(thought);
  go();
  await expect(page.getByText("Thought 2", { exact: true })).toBeAttached();
  expect(Math.abs(await top(thought) - read)).toBeLessThan(3);
  // Only the thread scrolls, and the form stays where it is.
  if (beside) expect(await top(title)).toBeCloseTo(form, 0);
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

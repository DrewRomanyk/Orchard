// Guards tap, data: who gets what of a thread stands there before the tap, and it goes once
import type { Locator, Page } from "@playwright/test";
import { about, addInitiative, addProject, asItFades, asksFor, audit, ESCAPE, expect, initiativeChoice, newTask, pickInitiative, picker, pickProject, projectChoice, reads, takes, test, turning, turnIntoTask, type Orchard, SEND } from "./orchard.ts";

// The owner turns a thread into a task: a Lead gets it to read and proposes tasks.

// While the service worker takes the page over, a request can go past `page.route`, and then nothing holds it back.
test.use({ serviceWorkers: "block" });

const PACK = "/api/projects/prj-pack/lead/messages";
const panel = turning;
const project = projectChoice;
const initiative = initiativeChoice;
const wish = (page: Page) => page.getByRole("textbox", { name: "What do you want from the Lead?" });
const hand = (page: Page) => panel(page).getByRole("button", { name: SEND });
const sentTo = (orchard: Orchard, path: string) => orchard.sent().filter((one) => one.path === path).map(({ body }) => body);
/** What the Lead gets, which also describes the button. */
const upTo = (page: Page) => page.locator("#handed");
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
  await expect(hand(page)).toHaveAccessibleDescription(/Choose a project first\./);
  await wish(page).fill("Fold");
  await expect(hand(page)).toHaveAccessibleDescription(/Choose a project first\./);
  await wish(page).fill("");
  await pickProject(page, "Engineering pack");
  // The thread is one link. Nothing of it is said again, and one sentence says who gets it.
  await expect(panel(page).getByText("Yes, but folded.")).toHaveCount(0);
  await expect(upTo(page)).toHaveText(/^The Lead gets this thread to read, up to [^.]*\. It ran on Codex, and now the company behind Claude Code reads it too, with all that it quotes from your folder\.$/);
  await expect(panel(page).getByText("Claude plan", { exact: true })).toBeVisible();
  const alone = panel(page).getByRole("button", { name: "Send thread" });
  await expect(alone).toHaveAccessibleDescription(/The Lead gets this thread to read, up to /);
  await expect(alone).toHaveAttribute("aria-disabled", "false");
  await wish(page).fill("Fold the log.");
  await audit(page);
  await hand(page).click();
  await expect(page.getByRole("heading", { name: "The Lead of Engineering pack" })).toBeVisible();
  expect(sentTo(orchard, PACK)).toEqual([expect.objectContaining({ text: "Fold the log.", accountId: "acc-claude", thread: { threadId: "h1", newest: 2 } })]);
  expect(sentTo(orchard, PACK)[0]).not.toHaveProperty("initiative");
  const mine = page.getByRole("group", { name: "You" });
  await expect(mine).toContainText("With the thread");
  const its = mine.getByRole("link", { name: /^Thread Should a finished task still show/ });
  await expect(its).toHaveAttribute("title", /: Should a finished task still show its log\?$/);
  await its.click();
  await page.getByRole("link", { name: "Open thread" }).click();
  await expect(page.getByText(/^Handed to the Lead of Engineering pack at/)).toBeVisible();
  await expect(page.getByText("without what came later")).toHaveCount(0);
  orchard.mock.threads.start({ text: "Something else", accountId: "acc-codex" });
  orchard.mock.agentReplies("h1", "Or not at all.");
  await expect(page.getByText(/^Handed to the Lead of Engineering pack at .*, without what came later\.$/)).toBeVisible();
});

test("a Lead at work gets it without a start, on the account that the thread had already", async ({ page, orchard }) => {
  await orchard.open("threads/h1/task?project=prj-orchard");
  // The same company read it before, so there is nothing to say about that.
  await expect(upTo(page)).toHaveText(/^The Lead gets this thread to read, up to [^.]*\.$/);
  await wish(page).fill("Fold it.");
  await hand(page).click();
  await expect(page.getByRole("heading", { name: "The Lead of Orchard" })).toBeVisible();
});

test("an answer that arrives in the thread meanwhile is read before it goes along", async ({ page, orchard }) => {
  await orchard.open("threads/h2/task?project=prj-pack");
  await wish(page).fill("Measure the first one.");
  orchard.mock.agentReplies("h2", "The first of them, best with a count.");
  await expect(page.getByText(/the thread, which has a new message/)).toBeVisible();
  await expect(hand(page)).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("button", { name: "I read what changed" }).click();
  await hand(page).click();
  await expect(page.getByRole("heading", { name: "The Lead of Engineering pack" })).toBeVisible();
  expect(sentTo(orchard, PACK)).toEqual([expect.objectContaining({ thread: { threadId: "h2", newest: orchard.mock.thread("h2").talk.at(-1)!.n } })]);
});

test("Send thread without words waits for the owner to read both the new bill and the new message", async ({ page, orchard }) => {
  const { mock } = orchard;
  const account = mock.world.accounts.find(({ id }) => id === mock.project("prj-pack").lead!.accountId)!;
  Object.assign(account, { byUse: { mark: "m", number: 1 }, billed: "by_use", pays: "Paid by the minute." });
  await orchard.open("threads/h2/task?project=prj-pack");
  const send = panel(page).getByRole("button", { name: "Send thread" });
  await expect(send).toBeEnabled();
  account.pays = "Paid by the hour.";
  mock.changed();
  await expect(panel(page).getByText(/what Claude Code costs or may do/)).toBeVisible();
  await expect(send).toBeDisabled();
  await expect(await picker(panel(page))).toContainText(account.pays);
  await page.keyboard.press("Escape");
  mock.agentReplies("h2", "Measure the second one too.");
  await expect(panel(page).getByText(/the thread, which has a new message/)).toBeVisible();
  await expect(send).toBeDisabled();
  expect(sentTo(orchard, PACK)).toEqual([]);
  await panel(page).getByRole("button", { name: "I read what changed" }).click();
  await send.click();
  await expect.poll(() => sentTo(orchard, PACK)).toMatchObject([{
    accountId: account.id, text: "Make a task of this thread.", thread: { threadId: "h2", newest: mock.thread("h2").talk.at(-1)!.n },
  }]);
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
  await expect(page.getByText("Another thread still waits for the Lead too")).toHaveCount(0);
  orchard.mock.leftForLead("prj-pack", "Fold it.", { threadId: "h1", begins: "Should a finished task still show its log?", newest: 2 });
  await expect(page.getByText("Another thread still waits for the Lead too")).toBeVisible();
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

test("a thread that arrived without an answer is found also if its project has no Lead any more", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("threads/h1/task?project=prj-pack");
  await wish(page).fill("Fold the log.");
  mock.loseAnswers = mock.loseNews = true;
  await hand(page).click();
  await expect(unknown(page)).toBeVisible();
  delete mock.project("prj-pack").lead;
  mock.loseAnswers = mock.loseNews = false;
  // It stays with its project, also if the owner comes back to hand it to another one.
  await page.goto("about:blank");
  await orchard.open("threads/h1/task?project=prj-orchard");
  await expect(page).toHaveURL(/#\/projects\/prj-pack\?panel=/);
  await orchard.open("threads/h1/task?project=prj-pack");
  await expect(wish(page)).toHaveValue("");
  await orchard.open("threads/h1");
  await expect(page.getByText(/^Handed to the Lead of Engineering pack at/)).toHaveCount(1);
});

test("a project without a Lead gets one with the tap that hands the thread over", async ({ page, orchard }) => {
  orchard.mock.world.leadTalk.delete("prj-pack");
  delete orchard.mock.project("prj-pack").lead;
  await orchard.open("threads/h2/task?project=prj-pack");
  await expect(panel(page).getByText("Engineering pack has no Lead yet.")).toBeVisible();
  await wish(page).fill("Measure it.");
  await expect(hand(page)).toHaveAccessibleDescription(/Choose a model for the Lead first\.$/);
  await asksFor(panel(page), "GPT Large", "high");
  // Which company reads the thread stands there as soon as it is chosen.
  await expect(upTo(page)).toContainText("It ran on Claude Code, and now the company behind Codex reads it too");
  await audit(page);
  await hand(page).click();
  await expect(page.getByRole("heading", { name: "The Lead of Engineering pack" })).toBeVisible();
  expect(orchard.sent().map(({ path }) => path)).toEqual(["/api/beginnings"]);
  expect(sentTo(orchard, "/api/beginnings")).toEqual([expect.objectContaining({ projectId: "prj-pack", text: "Measure it.", accountId: "acc-codex", asks: { model: "gpt-large", effort: "high" }, thread: { threadId: "h2", newest: orchard.mock.thread("h2").talk.at(-1)!.n } })]);
  await expect(page.getByRole("group", { name: "You" })).toContainText("With the thread Why do people leave the first run?");
});
for (const demo of [false, true]) {
  test(`the thread can begin a new project, with one tap for all of it${demo ? ", also in the demo" : ""}`, async ({ page, orchard }) => {
    orchard.mock.demo = demo;
    await orchard.open("threads/h2");
    await turnIntoTask(page);
    await addProject(page);
    await expect(project(page)).toHaveAccessibleName("Project: New project");
    await expect(wish(page)).toBeFocused();
    // An initiative of a project that is not there yet is named below, if at all.
    await expect(initiative(page)).toHaveCount(0);
    await expect(panel(page).getByLabel("Name", { exact: true })).toHaveValue("");
    await page.keyboard.type("Make a tour for the first run");
    await expect(panel(page).getByLabel("Name", { exact: true })).toHaveValue("");
    await panel(page).getByText("More details", { exact: true }).click();
    await expect(panel(page).getByRole("button", { name: "Use a local Git repository" })).toHaveCount(demo ? 0 : 1);
    await panel(page).getByLabel("Name", { exact: true }).fill("First steps");
    await expect(panel(page).getByText("/Users/drew/code/first-steps", { exact: true })).toBeVisible();
    await takes(panel(page), /^Codex/);
    await audit(page);
    await panel(page).getByRole("button", { name: "Create and send" }).click();
    await expect(page.getByRole("heading", { name: "The Lead of First steps" })).toBeVisible();
    expect(orchard.sent().map(({ path }) => path)).toEqual(["/api/beginnings"]);
    expect(orchard.sent()[0]!.body).toMatchObject({ project: { name: "First steps", folder: "/Users/drew/code/first-steps" }, text: "Make a tour for the first run", thread: { threadId: "h2" } });
    await page.goto(`${orchard.url}#/threads/h2`);
    await expect(page.getByText(/^Handed to the Lead of First steps at/)).toBeVisible();
  });
}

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
  await expect(panel(page).getByRole("textbox", { name: "Name" })).toHaveValue("Measure the first one");
  await panel(page).getByRole("textbox", { name: "Name" }).fill("A calm first run");
  await panel(page).getByRole("textbox", { name: "What is it about?" }).fill("Nobody leaves it.");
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
    await panel(page).getByRole("textbox", { name: "What is it about?" }).fill("Nobody leaves it.");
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

test("where the panel takes the place of the thread, the thread can be read in it", async ({ page, orchard }) => {
  await orchard.open("threads/h2/task?project=prj-pack");
  await expect(wish(page)).toBeVisible();
  const read = panel(page).getByText("Read the thread here");
  if (test.info().project.name === "desktop") return expect(read).toHaveCount(0);
  await wish(page).fill("Measure it");
  await read.click();
  await expect(panel(page).getByText("Three places are likely")).toBeVisible();
  await expect(wish(page)).toHaveValue("Measure it");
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
  // While it closes its rows are still there to see, and are not those of the new one.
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

test("Escape means the menu that still fades out, and not the panel behind it", async ({ page, orchard }) => {
  await orchard.open("threads/h2/task?project=prj-orchard");
  await wish(page).fill("Measure it.");
  await initiative(page).click();
  await expect(page.getByRole("menuitemradio", { name: "No initiative" })).toBeVisible();
  await asItFades(page, ESCAPE);
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(wish(page)).toHaveValue("Measure it.");
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
});

/** Opens the menu of the button that has the focus, just as directly. */
const TAP = `document.activeElement.dispatchEvent(new MouseEvent("mousedown", { button: 0, bubbles: true, cancelable: true }))`;

test("Escape right after the tap that opens a menu leaves the panel open", async ({ page, orchard }) => {
  await orchard.open("threads/h2/task?project=prj-orchard");
  await wish(page).fill("Measure it.");
  await initiative(page).focus();
  // On a page that hangs both come before the next frame, and only that one opens the menu.
  await page.evaluate(`${TAP}, ${ESCAPE}`);
  await expect(page.getByRole("menuitemradio", { name: "No initiative" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(wish(page)).toHaveValue("Measure it.");
});

test("Escape right after the tap leaves the panel open, also if a busy computer closes the menu before it decides", async ({ page, orchard }) => {
  await orchard.open("threads/h2/task?project=prj-orchard");
  await wish(page).fill("Measure it.");
  await initiative(page).focus();
  // A frame still comes there, and only it opens the menu. All timers come late.
  await page.evaluate(() => {
    const [later, held] = [window.setTimeout, [] as (() => void)[]];
    window.setTimeout = ((act: () => void) => held.push(act)) as typeof setTimeout;
    Object.assign(window, { letGo: () => {
      window.setTimeout = later;
      for (const one of held) one();
    } });
  });
  await page.evaluate(`${TAP}, ${ESCAPE}`);
  await expect(page.locator("[role=menu]:focus-within")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("[role=menu][data-open]")).toHaveCount(0);
  await page.evaluate("letGo()");
  await expect(page.getByRole("menu")).toHaveCount(0);
  // A step back would come a moment later.
  await reads(page, "/api/inbox", () => orchard.mock.changed());
  await expect(wish(page)).toHaveValue("Measure it.");
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
});

test("Escape closes a panel in the place of the page, also if a menu there never finished closing", async ({ page, orchard }) => {
  // Without room for both. The page that the panel hides keeps its menu as it was then.
  await page.setViewportSize({ width: 900, height: 800 });
  await orchard.open("tasks/t-logs");
  await expect(page.locator("#bar-end").getByRole("link", { name: /^Lead/ })).toBeVisible();
  await page.locator("#more").click();
  await expect(page.getByRole("menu")).toBeVisible();
  await asItFades(page, `[...document.querySelectorAll("#bar-end a")].find((one) => one.href.includes("panel=lead")).click()`);
  await expect(page.getByRole("textbox", { name: "Write to the Lead" })).toBeVisible();
  await expect(page.locator("[role=menu]")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/#\/tasks\/t-logs$/);
});

test("Escape twice at once closes the panel, and goes no step further back", async ({ page, orchard }) => {
  await orchard.open("accounts");
  await page.goto(`${orchard.url}#/threads/h2`);
  await turnIntoTask(page);
  await page.evaluate(`${ESCAPE}, ${ESCAPE}`);
  await expect(panel(page)).toHaveCount(0);
  // A second step back would come a moment later.
  await reads(page, "/api/inbox", () => orchard.mock.changed());
  await expect(page).toHaveURL(/#\/threads\/h2$/);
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

test("older messages of the thread beside the panel come in by themselves, and what the owner reads stays where it is", async ({ page, orchard }) => {
  const { talk } = orchard.mock.thread("h2");
  const last = talk.at(-1)!;
  talk.splice(0, talk.length, ...Array.from({ length: 150 }, (_, i) => ({ ...last, n: i + 1, text: `Thought ${i + 1}` })));
  orchard.mock.world.logs.delete("h2");
  // There the panel takes the place of the thread, which unfolds in it.
  const beside = test.info().project.name === "desktop";
  await orchard.open("threads/h2/task?project=prj-pack");
  const top = (it: Locator) => it.evaluate((one) => one.getBoundingClientRect().top);
  const [thought, below] = [page.getByText("Thought 51", { exact: true }), wish(page)];
  const field = await top(below);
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
  // Only the thread scrolls, and the field stays where it is.
  if (beside) expect(await top(below)).toBeCloseTo(field, 0);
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

test("a task that came of a thread and the thread name each other", async ({ page, orchard }) => {
  await orchard.open();
  await newTask(page, "prj-pack", { title: "Measure the first run", outcome: "We know where people leave.", workflow: "Build and review", thread: "h2" });
  await (await about(page)).getByRole("link", { name: "Why do people leave the first run?" }).click();
  await page.getByText(/^Became/).getByRole("link", { name: "Measure the first run" }).click();
  await expect(page.locator("h1")).toHaveText("Measure the first run");
});

test("a refused handoff without words leaves the field empty", async ({ page, orchard }) => {
  await orchard.open("threads/h1");
  await turnIntoTask(page);
  await pickProject(page, "Engineering pack");
  await page.route(`**${PACK}`, (route) => route.request().method() === "POST"
    ? route.fulfill({ status: 409, json: { error: "outdated", message: "Read the thread again." } })
    : route.continue());
  await panel(page).getByRole("button", { name: "Send thread" }).click();
  await expect(page.getByRole("alert")).toContainText("Read the thread again.");
  await expect(wish(page)).toHaveValue("");
});

test("the same words with another thread do not settle a lost handoff", async ({ page, browser, orchard }) => {
  await orchard.open("threads/h2/task?project=prj-pack");
  const { tried, hear } = await unheard(page);
  await wish(page).fill("Make a plan");
  await hand(page).click();
  await expect(unknown(page)).toBeVisible();
  orchard.mock.loseNews = true;
  const other = await browser.newPage();
  try {
    await other.goto(`${orchard.url}#code=${orchard.mock.code}`);
    await expect(other.locator("#main")).toBeVisible();
    await other.goto(`${orchard.url}#/threads/h1/task?project=prj-pack`);
    await wish(other).fill("Make a plan");
    await hand(other).click();
    await expect(other).toHaveURL(/panel=lead\.prj-pack/);
  } finally {
    await other.close();
  }
  expect(sentTo(orchard, PACK)).toMatchObject([{ thread: { threadId: "h1" } }]);
  expect(tried[0]).toMatchObject({ thread: { threadId: "h2" } });
  orchard.mock.loseNews = false;
  await reads(page, PACK, () => orchard.mock.changed([], ["prj-pack"]));
  await expect(unknown(page)).toBeVisible();
  await expect(wish(page)).toHaveValue("Make a plan");
  await hear();
  await expect(hand(page)).toBeEnabled();
});

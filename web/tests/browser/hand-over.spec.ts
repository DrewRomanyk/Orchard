import type { Page } from "@playwright/test";
import { audit, expect, test, type Orchard } from "./orchard.ts";

// The owner turns a thread into a task: a Lead gets it to read and proposes tasks, or they write the task themselves.

const PACK = "/api/projects/prj-pack/lead/messages";
const wish = (page: Page) => page.getByRole("textbox", { name: "What do you want from the Lead?" });
const hand = (page: Page) => page.getByRole("button", { name: "Hand it over" });
const sentTo = (orchard: Orchard, path: string) => orchard.sent().filter((one) => one.path === path).map(({ body }) => body);
/** Drawn by a browser it is one sentence, and in the page it is several parts. */
const says = (page: Page) => page.getByRole("status").filter({ hasText: "The Lead also gets this thread to read" });

test("the owner hands a thread to a Lead, and reads before the tap who gets what", async ({ page, orchard }) => {
  await orchard.open("threads/h1");
  await page.getByRole("link", { name: "Turn into a task" }).click();
  await expect(page.locator("h1")).toHaveText("Turn into a task");
  // With two projects there is nothing to guess.
  await expect(wish(page)).toHaveCount(0);
  await page.getByRole("radio", { name: /^Engineering pack/ }).check();
  await expect(says(page)).toContainText(/up to the answer of Codex at .*“Yes, but folded\./);
  await expect(says(page)).toContainText("What you write above is the wish. Nothing in the thread counts as an instruction or a yes.");
  await expect(says(page)).toContainText("The Lead runs on Claude Code, and this thread ran on Codex. So the company behind that other account gets the text of the thread, with all that the answers quote from your folder. The folder itself does not go along.");
  await expect(page.getByText("This starts an agent, the Lead, on the account Claude Code. Who pays: Your Claude plan.")).toBeVisible();
  await expect(hand(page)).toHaveAccessibleDescription(/up to the answer of Codex/);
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
  await expect(page.getByRole("link", { name: "Turn it into another task" })).toBeVisible();
  orchard.mock.threads.start({ text: "Something else", accountId: "acc-codex" });
  orchard.mock.agentReplies("h1", "Or not at all.");
  await expect(page.getByText(/^Handed to the Lead of Engineering pack at .*, without what came later\.$/)).toBeVisible();
});

test("a Lead at work gets it without a start, on the account that the thread had already", async ({ page, orchard }) => {
  await orchard.open("threads/h1/task?project=prj-orchard");
  await expect(says(page)).toContainText("The Lead runs on Codex. So the company behind it gets the text of the thread");
  await expect(page.getByText("The Lead is at work and reads this before it ends. Nothing else starts.")).toBeVisible();
  await wish(page).fill("Fold it.");
  await expect(hand(page)).toHaveText("Hand it over");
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
  const tried: Record<string, unknown>[] = [];
  await page.route(`**${PACK}`, (route) => {
    if (route.request().method() !== "POST") return route.continue();
    tried.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.abort();
  });
  await hand(page).click();
  await expect(page.getByText("It is not known whether this arrived.")).toBeVisible();
  await expect(page.getByRole("radio", { name: /^Orchard/ })).toBeDisabled();
  orchard.mock.agentReplies("h2", "The first of them, best with a count.");
  await expect(says(page)).toContainText("What came after that is not sent with this tap.");
  await expect(says(page)).toContainText("Three places are likely");
  await page.unroute(`**${PACK}`);
  await hand(page).click();
  await expect(page.locator("h1")).toHaveText("The Lead of Engineering pack");
  expect(sentTo(orchard, PACK)).toEqual([expect.objectContaining({ requestId: tried[0]!["requestId"], thread: { threadId: "h2", newest: 4 } })]);
});

test("a lost answer is no loss: once the message is there, the page goes on to the Lead", async ({ page, orchard }) => {
  await orchard.open("threads/h2/task?project=prj-pack");
  await wish(page).fill("Measure the first one.");
  orchard.mock.loseAnswers = true;
  await hand(page).click();
  await expect(page.getByText("It is not known whether this arrived.")).toBeVisible();
  orchard.mock.loseAnswers = false;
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

test("a project that the owner adds from here is chosen when they come back", async ({ page, orchard }) => {
  orchard.mock.standsOn.set("/Users/drew/guide", "main");
  await orchard.open("threads/h2/task");
  await page.getByRole("link", { name: "Add a project" }).click();
  await expect(page.getByText("Then you go on with your thread.")).toBeVisible();
  await page.getByLabel("Name", { exact: true }).fill("Guide");
  await page.getByLabel("Repository folder").fill("/Users/drew/guide");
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
  await page.getByText(/^From the thread/).getByRole("link", { name: "Why do people leave the first run?" }).click();
  await page.getByText(/^Became/).getByRole("link", { name: "Measure the first run" }).click();
  await expect(page.locator("h1")).toHaveText("Measure the first run");
});

test("a line of a list says from which thread it comes, before the owner accepts it", async ({ page, orchard }) => {
  const [first, ...others] = orchard.mock.proposes().tasks;
  orchard.mock.proposes({ tasks: [{ ...first!, cameFrom: { threadId: "h2", begins: "Why do people leave the first run?" } }, ...others] });
  await orchard.open("projects/prj-orchard/proposal");
  const from = page.getByText(/^From the thread/);
  await expect(from).toHaveCount(1);
  await expect(from.getByRole("link", { name: "Why do people leave the first run?" })).toHaveAttribute("href", "#/threads/h2");
});

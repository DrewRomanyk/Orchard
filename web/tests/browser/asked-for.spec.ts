import type { Locator, Page } from "@playwright/test";
import { audit, dock, expect, standing, step, test, type Orchard } from "./orchard.ts";

/** A finished task that is not merged, in a project whose work goes to GitHub. */
function accepted({ mock }: Orchard) {
  mock.project("prj-orchard").upstream = { host: "github.com", repository: "tide/timer", branch: "next", readAt: "2026-12-21T09:00:00Z" };
  const task = mock.task("t-index");
  task.stage = "on_its_way";
  task.plan.words = [];
  return task;
}

const card = (page: Page) => page.getByRole("region", { name: "Pull request" });
const asked = (page: Page) => page.getByRole("region", { name: "Asked for" });
const no = (page: Page) => page.getByRole("region", { name: "Your no" });
/** The one line, and everything behind it. */
const open = async (part: Locator) => {
  await part.locator("summary").click();
  return part;
};
/** What would leave stands behind one line. */
const words = (page: Page) => card(page).getByText(/ goes to tide\/timer as /).click();
const send = (page: Page) => dock(page).getByRole("button", { name: /^Open / });
const WORDS = { title: "Find any journey at once", text: "Every journey in one list.\u202E", draft: true };

test("what an agent asks for is in the form as its own words, and the owner sends, changes or replaces them", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = accepted(orchard);
  mock.asks(task, WORDS);
  await orchard.open("needs-you");
  const row = page.getByRole("link", { name: "Decide about a pull request for this work List every journey in one index" });
  await expect(row).toBeVisible();
  await audit(page);
  await row.click();
  await expect(standing(page)).toContainText("Pull request asked for");
  await expect(await open(asked(page))).toContainText("The agent that worked on this asks for a pull request");
  await expect(asked(page)).toContainText("The reason given: “The team reads it there.”");
  await expect(asked(page)).toContainText("Nothing has left this computer.");
  expect(orchard.sent()).toEqual([]);
  await audit(page);

  await expect(send(page)).toHaveText("Open it as a draft");
  await words(page);
  const title = card(page).getByLabel("Title");
  const text = card(page).getByLabel("Text", { exact: true });
  const draft = card(page).getByRole("checkbox", { name: /draft/ });
  await expect(card(page)).toContainText("The agent that worked on this asked for this. What stands here as the title and the text is its own. Read it before you send it. It also chose whether this is a draft.");
  await expect(title).toHaveValue(WORDS.title);
  await expect(title).toHaveAccessibleDescription(/An agent wrote this/);
  await expect(text).toHaveAccessibleDescription(/An agent wrote this, and nobody checked it/);
  await expect(draft).toBeChecked();
  await audit(page);
  // What the owner writes is theirs, so the mark goes.
  await title.fill("My own title");
  await expect(title).not.toHaveAccessibleDescription(/An agent wrote this/);
  await card(page).getByRole("button", { name: "Take Orchard’s proposal instead" }).click();
  await expect(title).toHaveValue("List every journey in one index");
  await expect(text).toHaveValue(/No problem found/);
  await expect(text).not.toHaveAccessibleDescription(/An agent wrote this/);
  await expect(draft).not.toBeChecked();
  await title.fill("My own title");

  // Another one came in between, and nobody sends that unread.
  mock.asks(task, { ...WORDS, title: "Something else" }, { id: "wish-2" });
  await expect(dock(page)).toContainText("Changed while you were here: the title that is proposed and what somebody asked for");
  await expect(send(page)).toHaveAttribute("aria-disabled", "true");
  expect(task.pullRequest).toBeUndefined();
  await expect(title).toHaveValue("My own title");
  await dock(page).getByRole("button", { name: "I read what changed" }).click();
  await send(page).click();
  await expect(card(page)).toContainText("Orchard is sending it to tide/timer.");
  expect(orchard.sent().at(-1)!.body).toMatchObject({ wish: "wish-2", title: "My own title" });
  await expect(asked(page)).toHaveCount(0);
  await page.goto(`${orchard.url}#/needs-you`);
  await expect(page.getByRole("table", { name: "Needs you" }).getByRole("row").first()).toBeVisible();
  await expect(row).toHaveCount(0);
});

test("the owner says no, and reads why one waits or is out of date", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = accepted(orchard);
  mock.asks(task, WORDS, { state: "waits" });
  await orchard.open("tasks/t-index");
  await expect(await open(asked(page))).toContainText("Nothing leaves this computer before you accepted everything of the task and sent it.");
  mock.asks(task, WORDS, { state: "waits", allowed: true });
  await expect(asked(page)).toContainText("Orchard opens it as soon as you accepted everything, unless something speaks against it.");
  mock.asks(task, {}, { by: "rule", problem: "No check ran on it." });
  await expect(asked(page)).toContainText("By your rule, Orchard would open a pull request for this");
  await expect(asked(page)).toContainText("It waits for you, although your rule covers it. No check ran on it.");
  await expect(send(page)).toBeEnabled();
  await expect(card(page).getByRole("button", { name: "Take Orchard’s proposal instead" })).toHaveCount(0);
  mock.asks(task, WORDS, { by: "lead", state: "old", problem: "Somebody worked on it since." });
  await expect(asked(page)).toContainText("The Lead asked for a pull request");
  await expect(asked(page)).toContainText("It is out of date, so nobody can send it. Somebody worked on it since.");
  await audit(page);
  // The form has nothing of it.
  await words(page);
  await expect(card(page).getByLabel("Title")).toHaveValue("List every journey in one index");
  await expect(card(page)).not.toContainText("An agent wrote this");

  // That decides nothing, so nothing stands there of a no.
  await expect(asked(page).getByRole("button", { name: "No, do not open it" })).toHaveCount(0);
  await asked(page).getByRole("button", { name: "Put it away" }).click();
  await expect(asked(page)).toHaveCount(0);
  await expect(no(page)).toHaveCount(0);
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/tasks/t-index/wish/put-away", body: { wish: "wish-t-index" } });

  mock.asks(task, WORDS);
  await expect(await open(asked(page))).toContainText("A no holds for this task: no rule of yours opens a pull request for it, whatever comes later, until you send one yourself or let the rule count here again.");
  await asked(page).getByRole("button", { name: "No, do not open it" }).click();
  await expect(asked(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/tasks/t-index/wish/decline", body: { wish: "wish-t-index" } });
  await expect(send(page)).toBeVisible();
  await expect(card(page)).toContainText("“List every journey in one index” goes to tide/timer");
});

test("a no holds for the task until the owner lets their rule count there again", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = accepted(orchard);
  mock.asks(task, WORDS);
  await orchard.open("tasks/t-index");
  await (await open(asked(page))).getByRole("button", { name: "No, do not open it" }).click();
  await expect(await open(no(page))).toContainText("You said no to a pull request for this task");
  await expect(no(page).getByRole("button")).toHaveCount(0);
  await audit(page);

  await page.goto(`${orchard.url}#/projects/prj-orchard/settings`);
  const part = page.getByRole("region", { name: "On GitHub" }).getByRole("group", { name: "Who may open one without your tap" }).first();
  await part.getByRole("radio", { name: "The worker of a task, if it asks for one" }).check();
  await part.getByRole("button", { name: "Allow this" }).click();
  await expect(part).toContainText("You said so");
  await page.goto(`${orchard.url}#/tasks/t-index`);
  await expect(await open(no(page))).toContainText("The rule of the project: If the worker of a task asks for it, Orchard opens its pull request without asking you");
  await expect(no(page)).toContainText("What is accepted already still waits for your tap.");
  await audit(page);
  await no(page).getByRole("button", { name: "Let the rule count here again" }).click();
  await expect(no(page)).toHaveCount(0);
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/tasks/t-index/wish/let-rule-count", body: { no: "wish-t-index", rule: 1 } });
});

test("the owner stops one that a rule is just sending", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = accepted(orchard);
  await orchard.open("tasks/t-index");
  await send(page).click();
  await expect(card(page)).toContainText("Orchard is sending it to tide/timer.");
  await expect(card(page).getByRole("button", { name: "No, do not open it" })).toHaveCount(0);
  Object.assign(task.pullRequest!, { allowedBy: "Orchard opens a pull request by itself.", wish: "wish-9" });
  mock.changed([task.id], [task.projectId]);
  await expect(card(page)).toContainText("You can still stop it before it is open. Its branch can be at GitHub already, and stays there.");
  await audit(page);
  await card(page).getByRole("button", { name: "No, do not open it" }).click();
  await expect(card(page)).toContainText("You said no to it, so Orchard did not open it. The branch was sent to tide/timer, and no pull request for next has this commit.");
  await expect(no(page)).toBeVisible();
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/tasks/t-index/wish/decline", body: { wish: "wish-9" } });
});

test("the owner allows it in a sentence that says all of it, and takes it back", async ({ page, orchard }) => {
  const { mock } = orchard;
  accepted(orchard);
  await orchard.open("projects/prj-orchard/settings");
  const part = page.getByRole("region", { name: "On GitHub" }).getByRole("group", { name: "Who may open one without your tap" }).first();
  const allow = part.getByRole("button", { name: "Allow this" });
  await expect(part.getByRole("radio", { name: "Only you" })).toBeChecked();
  await expect(allow).toHaveCount(0);
  await part.getByRole("radio", { name: "The worker of a task, if it asks for one" }).check();
  const says = part.getByLabel("What you allow");
  await expect(says).toContainText("once you accepted the work of the task yourself and all checks passed. A phase that you left out does not stop it. It goes to github.com/tide/timer for next. It is private. The author is Drew <drew@example.com>, and the account drew at github.com opens it.");
  await expect(says).toContainText("It is a draft. Its title and text are Orchard’s own");
  await part.getByRole("checkbox", { name: "With the title and text that the agent wrote" }).check();
  await expect(says).toContainText("words of the agent that you did not read");
  await audit(page);
  await allow.click();
  await expect(part).toContainText("You said so");
  await expect(allow).toHaveCount(0);
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/projects/prj-orchard/may-create", body: { number: 0, who: "worker", draft: true, words: true, says: expect.stringContaining("words of the agent that you did not read") } });

  // The same sentence can name a different action. A new yes is possible and binds the new mark.
  const before = orchard.sent().at(-1)!.body;
  const becomes = mock.artifacts.becomes.bind(mock.artifacts);
  mock.artifacts.becomes = (...args) => {
    const one = becomes(...args);
    return one && { ...one, shown: "changed" };
  };
  await page.reload();
  await expect(part).toContainText("It opens nothing now.");
  await expect(says).toHaveText(String(before.says));
  await allow.click();
  await expect(allow).toHaveCount(0);
  expect(orchard.sent().at(-1)!.body.shown).not.toEqual(before.shown);

  // It goes somewhere else since, so the old yes opens nothing.
  mock.project("prj-orchard").upstream!.branch = "main";
  await page.reload();
  await expect(part).toContainText("It opens nothing now.");
  await expect(says).toContainText("for main");
  await expect(allow).toBeVisible();
  await audit(page);
  await part.getByRole("radio", { name: "Only you" }).check();
  await part.getByRole("button", { name: "Only I open them" }).click();
  await expect(part).not.toContainText("You said so");
  await expect(part.getByRole("radio", { name: "Only you" })).toBeChecked();
  expect(orchard.sent().at(-1)!.body).toMatchObject({ number: 2 });
});

test("one that left without a tap says so, and what allowed it", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = accepted(orchard);
  await orchard.open("tasks/t-index");
  await send(page).click();
  mock.sent(task);
  await step(page, "Pull request").click();
  await expect(card(page)).toContainText("You sent it");
  task.pullRequest!.allowedBy = "Orchard opens a pull request by itself.";
  mock.changed([task.id], [task.projectId]);
  await expect(card(page)).toContainText("Orchard sent it without your tap. You allowed that for this project: Orchard opens a pull request by itself.");
  await expect(card(page)).not.toContainText("You sent it");
  await audit(page);
});

/** The last result of a task waits, in a project whose work goes to GitHub. */
function handedIn(orchard: Orchard) {
  const task = accepted(orchard);
  task.stage = "open";
  const last = task.phaseDetails.at(-1)!;
  last.status = "result";
  delete last.result!.decision;
  return task;
}
const result = (page: Page) => page.getByRole("region", { name: /^Result of / });

test("the tap that accepts sends the words of the agent, and only if they stand there", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = handedIn(orchard);
  mock.asks(task, WORDS, { state: "waits" });
  await orchard.open("tasks/t-index");
  await expect(result(page)).toContainText("The agent that worked on this asked for this. What stands here as the title and the text is its own.");
  await expect(asked(page)).toContainText("The agent that worked on this asks for a pull request");
  const go = dock(page).getByRole("button", { name: /^Accept and open/ });
  await expect(go).toHaveText("Accept and open a draft");
  await audit(page);
  mock.asks(task, { ...WORDS, title: "Something else" }, { id: "wish-2", state: "waits" });
  await expect(dock(page)).toContainText("Changed while you were here: the title that is proposed and what somebody asked for");
  await expect(go).toHaveAttribute("aria-disabled", "true");
  await dock(page).getByRole("button", { name: "I read what changed" }).click();
  await go.click();
  await expect(card(page)).toContainText("Orchard is sending it to tide/timer.");
  expect(orchard.sent().at(-1)!.body).toMatchObject({ decision: "accept", sends: { wish: "wish-2", title: "Something else", draft: true } });
  await expect(asked(page)).toHaveCount(0);
});

test("after a no the page proposes only to accept, and the owner can choose the pull request again", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.asks(handedIn(orchard), WORDS, { state: "waits" });
  await orchard.open("tasks/t-index");
  await (await open(asked(page))).getByRole("button", { name: "No, do not open it" }).click();
  await expect(no(page)).toBeVisible();
  await expect(dock(page).getByRole("button", { name: "Accept", exact: true })).toBeVisible();
  await dock(page).getByRole("button", { name: "Other ways" }).click();
  await page.getByRole("menuitemradio", { name: "Accept and open the pull request" }).click();
  await expect(dock(page).getByRole("button", { name: "Accept and open the pull request" })).toBeVisible();
  await expect(result(page)).not.toContainText("An agent wrote this");
});

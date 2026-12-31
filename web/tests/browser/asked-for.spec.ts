// Guards tap, rights, data: the owner sends, changes or refuses what an agent asks for, and what they wrote stays
import type { Locator, Page } from "@playwright/test";
import { audit, dock, expect, part, standing, tapRow, test, type Orchard } from "./orchard.ts";

/** A finished task that is not merged, in a project whose work goes to GitHub. */
function accepted({ mock }: Orchard) {
  mock.project("prj-orchard").upstream = { host: "github.com", repository: "tide/timer", branch: "next", readAt: "2026-12-21T09:00:00Z" };
  const task = mock.task("t-index");
  task.stage = "on_its_way";
  task.plan.words = [];
  return task;
}

const card = (page: Page) => page.getByRole("region", { name: "Pull request" });
/** The one line at the task, or the note in the form. */
const asked = (page: Page) => page.getByRole("group", { name: "Requested pull request" });
const no = (page: Page) => page.getByRole("group", { name: "Declined pull request" });
/** The one line, and everything behind it. */
const open = async (part: Locator) => {
  await part.locator("summary").click();
  return part;
};
const send = (page: Page) => dock(page).getByRole("button", { name: /^Open / });
const WORDS = { title: "Find any journey at once", text: "Every journey in one list.\u202E", draft: true };

test("what an agent asks for is in the form as its own words, and the owner sends, changes or replaces them", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = accepted(orchard);
  mock.asks(task, WORDS);
  await orchard.open("needs-you");
  const row = page.getByRole("link", { name: "Pull request: List every journey in one index" });
  await expect(row).toBeVisible();
  await audit(page);
  await row.click();
  await expect(standing(page)).toContainText("Pull request asked for");
  const title = card(page).getByLabel("Title");
  const text = card(page).getByLabel("Text", { exact: true });
  const draft = card(page).getByRole("checkbox", { name: "Draft" });
  await expect(asked(page)).toContainText("The worker proposed this pull request.");
  await expect(asked(page)).toContainText("The team reads it there.");
  await expect(title).toHaveValue(WORDS.title);
  await expect(title).toHaveAccessibleDescription(/Written by the agent/);
  await expect(text).toHaveAccessibleDescription(/Written by the agent/);
  await expect(draft).toBeChecked();
  await expect(send(page)).toHaveText("Open draft");
  expect(orchard.sent()).toEqual([]);
  await audit(page);

  // What the owner writes is theirs, so the mark goes.
  await title.fill("My own title");
  await expect(title).not.toHaveAccessibleDescription(/Written by the agent/);
  await card(page).getByRole("button", { name: "Use Orchard’s wording" }).click();
  await expect(title).toHaveValue("List every journey in one index");
  await expect(text).toHaveValue(/No problem found/);
  await expect(text).not.toHaveAccessibleDescription(/Written by the agent/);
  await expect(draft).not.toBeChecked();
  await title.fill("My own title");

  // Another one came in between, and nobody sends that unread.
  mock.asks(task, { ...WORDS, title: "Something else" }, { id: "wish-2" });
  await expect(dock(page)).toContainText("Changed while you were here: the title that is proposed and what somebody asked for.");
  expect(task.pullRequest).toBeUndefined();
  await expect(title).toHaveValue("My own title");
  await dock(page).getByRole("button", { name: "I read what changed" }).click();
  await send(page).click();
  await expect(card(page)).toContainText("Opening on tide/timer…");
  expect(orchard.sent().at(-1)!.body).toMatchObject({ wish: "wish-2", title: "My own title" });
  await expect(asked(page)).toHaveCount(0);
  await page.goto(`${orchard.url}#/needs-you`);
  await expect(page.getByRole("table", { name: "Needs you" }).getByRole("row").first()).toBeVisible();
  await expect(row).toHaveCount(0);
});

test("the owner says no, and reads why one waits or is out of date", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = accepted(orchard);
  task.afterAcceptance = { nothing: "Accepting sends nothing.", accept: [], onlyAccept: [], sendDraft: [], send: [], hasWork: false };
  mock.asks(task, WORDS, { state: "waits" });
  await orchard.open("tasks/t-index");
  await expect(await open(asked(page))).toContainText("Accepting sends nothing.");
  task.afterAcceptance.accept = [{ fact: { kind: "open", target: "tide/timer/main", later: false, then: [] }, says: "Opens a pull request in tide/timer." }];
  mock.asks(task, WORDS, { state: "waits", allowed: true });
  await expect(asked(page)).toContainText("Opens a pull request in tide/timer.");
  mock.asks(task, {}, { by: "rule", problem: "No check ran on it." });
  await expect(card(page)).toContainText("Project rule waiting for you: No check ran on it.");
  await expect(card(page).getByRole("button", { name: "Use Orchard’s wording" })).toHaveCount(0);
  // They can say no to their own rule too, also while GitHub does not answer.
  await expect(asked(page).getByRole("button", { name: "Decline" })).toBeVisible();
  mock.wouldSend = "GitHub did not answer.";
  await page.reload();
  await expect(card(page)).toContainText("GitHub did not answer.");
  await expect(asked(page).getByRole("button", { name: "Decline" })).toBeVisible();
  mock.wouldSend = {};
  await page.reload();
  mock.asks(task, WORDS, { by: "lead", state: "old", problem: "Somebody worked on it since." });
  await expect(asked(page)).toContainText("The Lead requested a pull request");
  await expect(asked(page)).toContainText("Out of date. Somebody worked on it since.");
  await audit(page);
  // The form has nothing of it.
  await expect(card(page).getByLabel("Title")).toHaveValue("List every journey in one index");
  await expect(card(page)).not.toContainText("Written by the agent");

  // Dismissing an old request records no decline.
  await expect(asked(page).getByRole("button", { name: "Decline" })).toHaveCount(0);
  await asked(page).getByRole("button", { name: "Dismiss" }).click();
  await expect(asked(page)).toHaveCount(0);
  await expect(no(page)).toHaveCount(0);
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/tasks/t-index/wish/put-away", body: { wish: "wish-t-index" } });

  mock.asks(task, WORDS);
  await asked(page).getByRole("button", { name: "Decline" }).click();
  await expect(asked(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/tasks/t-index/wish/decline", body: { wish: "wish-t-index" } });
  await expect(send(page)).toBeVisible();
});

/** The rule stands with where the project is on GitHub. */
const unfold = (page: Page) => page.getByRole("button", { name: "Change where it is on GitHub" }).click();

test("a no holds for the task until the owner lets their rule count there again", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = accepted(orchard);
  mock.asks(task, WORDS);
  await orchard.open("tasks/t-index");
  await asked(page).getByRole("button", { name: "Decline" }).click();
  await expect(no(page)).toContainText("You declined automatic pull requests for this task");
  await expect(no(page).getByRole("button")).toHaveCount(0);
  await audit(page);

  await page.goto(`${orchard.url}#/projects/prj-orchard/settings/connections`);
  const part = page.getByRole("region", { name: "On GitHub" }).getByRole("group", { name: "Who may open one without your tap" }).first();
  await unfold(page);
  await part.getByRole("radio", { name: "The worker of a task, if it asks for one" }).check();
  await part.getByRole("button", { name: "Allow this" }).click();
  await expect(part).toContainText("You said so");
  await page.goto(`${orchard.url}#/tasks/t-index`);
  await expect(await open(no(page))).toContainText("Project rule: If the worker of a task asks for it, Orchard opens its pull request without asking you");
  await audit(page);
  await no(page).getByRole("button", { name: "Re-enable project rule" }).click();
  await expect(no(page)).toHaveCount(0);
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/tasks/t-index/wish/let-rule-count", body: { no: "wish-t-index", rule: 1 } });
});

test("the owner stops one that a rule is just sending", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = accepted(orchard);
  await orchard.open("tasks/t-index");
  await send(page).click();
  await expect(card(page)).toContainText("Opening on tide/timer…");
  await expect(card(page).getByRole("button", { name: "Decline" })).toHaveCount(0);
  Object.assign(task.pullRequest!, { allowedBy: "Orchard opens a pull request by itself.", wish: "wish-9" });
  mock.changed([task.id], [task.projectId]);
  await expect(card(page)).toContainText("Stops it before it is open. Its branch can stay on GitHub.");
  await audit(page);
  await card(page).getByRole("button", { name: "Decline" }).click();
  await expect(card(page)).toContainText("You stopped it. The branch was sent to tide/timer, and no pull request for next has this commit.");
  await expect(no(page)).toBeVisible();
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/tasks/t-index/wish/decline", body: { wish: "wish-9" } });
});

test("reconnecting the same branch leaves pull requests to the owner", async ({ page, orchard }) => {
  accepted(orchard);
  await orchard.open("projects/prj-orchard/settings/connections");
  await unfold(page);
  const github = page.getByRole("region", { name: "On GitHub" });
  const choice = github.getByRole("group", { name: "Who may open one without your tap" }).first();
  await choice.getByRole("radio", { name: "Orchard, for every task" }).check();
  await choice.getByRole("button", { name: "Allow this" }).click();
  await expect(choice).toContainText("You said so");
  await expect(github).toContainText("allow automatic pull requests again after reconnecting");
  await github.getByRole("button", { name: "Stop reading it" }).click();
  await github.getByLabel("Repository on GitHub").fill("tide/timer");
  await github.getByLabel("Branch you merge into").fill("next");
  await github.getByRole("button", { name: "Read this branch" }).click();
  await expect(choice.getByRole("radio", { name: "Only you" })).toBeChecked();
  await expect(choice).not.toContainText("You said so");
});

test("the owner allows it in a sentence that says all of it, and takes it back", async ({ page, orchard }) => {
  const { mock } = orchard;
  accepted(orchard);
  await orchard.open("projects/prj-orchard/settings/connections");
  const part = page.getByRole("region", { name: "On GitHub" }).getByRole("group", { name: "Who may open one without your tap" }).first();
  await unfold(page);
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
  await unfold(page);
  await expect(part).toContainText("It opens nothing now.");
  await expect(says).toHaveText(String(before.says));
  await allow.click();
  await expect(allow).toHaveCount(0);
  expect(orchard.sent().at(-1)!.body.shown).not.toEqual(before.shown);

  // It goes somewhere else since, so the old yes opens nothing.
  mock.project("prj-orchard").upstream!.branch = "main";
  await page.reload();
  await unfold(page);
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
  await expect(part(page, "Changes")).toContainText("What was sent");
  await expect(part(page, "Changes")).not.toContainText("by rule");
  task.pullRequest!.allowedBy = "Orchard opens a pull request by itself.";
  mock.changed([task.id], [task.projectId]);
  await expect(part(page, "Changes")).toContainText("Opened by rule");
  await part(page, "Changes").getByText("What was sent").click();
  await expect(part(page, "Changes")).toContainText("RuleOrchard opens a pull request by itself.");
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
  const draft = { kind: "send_draft" as const, target: "tide/timer/main", later: false, then: [] };
  task.afterAcceptance = { accept: [], onlyAccept: [], send: [], sendDraft: [{ fact: draft, says: "Opens a draft in tide/timer." }], nothing: "Accepting sends nothing.", hasWork: false };
  mock.asks(task, WORDS, { state: "waits" });
  await orchard.open("tasks/t-index");
  await expect(result(page)).toContainText("The worker proposed this pull request. Its title and text are filled in below. Draft setting is its own.");
  await expect(asked(page)).toContainText("The worker requests a pull request");
  const go = dock(page).getByRole("button", { name: /^Accept and open/ });
  await expect(go).toHaveText("Accept and open a draft");
  await expect(dock(page)).toContainText("Opens a draft in tide/timer.");
  await audit(page);
  mock.asks(task, { ...WORDS, title: "Something else" }, { id: "wish-2", state: "waits" });
  await expect(dock(page)).toContainText("Changed while you were here: the title that is proposed and what somebody asked for");
  await expect(go).toHaveAttribute("aria-disabled", "true");
  await dock(page).getByRole("button", { name: "I read what changed" }).click();
  await go.click();
  await expect(card(page)).toContainText("Opening on tide/timer…");
  expect(orchard.sent().at(-1)!.body).toMatchObject({ decision: "accept", effects: [draft], sends: { wish: "wish-2", title: "Something else", draft: true } });
  await expect(asked(page)).toHaveCount(0);
});

test("after a no the page proposes only to accept, and the owner can choose the pull request again", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.asks(handedIn(orchard), WORDS, { state: "waits" });
  await orchard.open("tasks/t-index");
  await (await open(asked(page))).getByRole("button", { name: "Decline" }).click();
  await expect(no(page)).toBeVisible();
  await expect(dock(page).getByRole("button", { name: "Accept", exact: true })).toBeVisible();
  await dock(page).getByRole("button", { name: "Other ways" }).click();
  await tapRow(page.getByRole("menuitemradio", { name: "Accept and open the pull request" }));
  await expect(dock(page).getByRole("button", { name: "Accept and open the pull request" })).toBeVisible();
  await expect(result(page)).not.toContainText("proposed this pull request");
});

test("after a decline the preselected Only accept also reserves publication", async ({ page, orchard }) => {
  orchard.mock.asks(handedIn(orchard), WORDS, { state: "waits" });
  await orchard.open("tasks/t-index");
  await (await open(asked(page))).getByRole("button", { name: "Decline" }).click();
  await expect(no(page)).toBeVisible();
  await dock(page).getByRole("button", { name: "Accept", exact: true }).click();
  await expect.poll(() => orchard.sent().find(({ path }) => path.endsWith("/result"))?.body).toMatchObject({ decision: "only_accept" });
});

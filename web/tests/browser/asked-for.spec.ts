import type { Page } from "@playwright/test";
import { audit, expect, test, type Orchard } from "./orchard.ts";

/** A finished task that is not merged, in a project whose work goes to GitHub. */
function accepted({ mock }: Orchard) {
  mock.project("prj-orchard").upstream = { host: "github.com", repository: "tide/timer", branch: "next", readAt: "2026-12-21T09:00:00Z" };
  const task = mock.task("t-index");
  task.stage = "on_its_way";
  task.plan.words = [];
  return task;
}

const card = (page: Page) => page.getByRole("region", { name: "Pull request" });
const asked = (page: Page) => card(page).getByRole("group", { name: "Asked for" });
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
  await expect(asked(page)).toContainText("The agent that worked on this asks for a pull request.");
  await expect(asked(page)).toContainText("The reason given: “The team reads it there.”");
  await expect(asked(page)).toContainText("Nothing has left this computer.");
  expect(orchard.sent()).toEqual([]);
  await audit(page);

  await card(page).getByRole("button", { name: "Open a pull request…" }).click();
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
  await card(page).getByRole("button", { name: "Send it to tide/timer" }).click();
  await expect(card(page)).toContainText("Changed while you were here: the title that is proposed and what somebody asked for. Nothing was sent.");
  expect(task.pullRequest).toBeUndefined();
  await expect(title).toHaveValue("My own title");
  await card(page).getByRole("button", { name: "I read what changed" }).click();
  await card(page).getByRole("button", { name: "Send it to tide/timer" }).click();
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
  await expect(asked(page)).toContainText("You decide once everything of the task is accepted.");
  mock.asks(task, WORDS, { state: "waits", allowed: true });
  await expect(asked(page)).toContainText("Orchard opens it as soon as you accepted everything, unless something speaks against it.");
  mock.asks(task, {}, { by: "rule", problem: "No check ran on it." });
  await expect(asked(page)).toContainText("By your rule, Orchard would open a pull request for this.");
  await expect(asked(page)).toContainText("It waits for you, although your rule covers it. No check ran on it.");
  await card(page).getByRole("button", { name: "Open a pull request…" }).click();
  await expect(card(page)).toContainText("Your rule covers this, and it waits for you: No check ran on it.");
  await expect(card(page).getByRole("button", { name: "Take Orchard’s proposal instead" })).toHaveCount(0);
  await card(page).getByRole("button", { name: "Not now" }).click();
  mock.asks(task, WORDS, { by: "lead", state: "old", problem: "Somebody worked on it since." });
  await expect(asked(page)).toContainText("The Lead asked for a pull request.");
  await expect(asked(page)).toContainText("It is out of date, so nobody can send it. Somebody worked on it since.");
  await audit(page);
  // The form has nothing of it.
  await card(page).getByRole("button", { name: "Open a pull request…" }).click();
  await expect(card(page).getByLabel("Title")).toHaveValue("List every journey in one index");
  await expect(card(page)).not.toContainText("An agent wrote this");
  await card(page).getByRole("button", { name: "Not now" }).click();

  mock.asks(task, WORDS);
  await asked(page).getByRole("button", { name: "No, do not open it" }).click();
  await expect(asked(page)).toHaveCount(0);
  await expect(card(page).getByRole("heading", { name: "Pull request" })).toBeFocused();
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/tasks/t-index/wish/decline", body: { wish: "wish-t-index" } });
  await expect(card(page).getByRole("button", { name: "Open a pull request…" })).toBeVisible();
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
  await expect(says).toContainText("once you accepted every result of the task yourself and all checks passed. It goes to github.com/tide/timer for next.");
  await expect(says).toContainText("It is a draft. Its title and text are Orchard’s own");
  await part.getByRole("checkbox", { name: "With the title and text that the agent wrote" }).check();
  await expect(says).toContainText("words of the agent that you did not read");
  await audit(page);
  await allow.click();
  await expect(part).toContainText("You said so");
  await expect(allow).toHaveCount(0);
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/projects/prj-orchard/may-create", body: { number: 0, who: "worker", draft: true, words: true, says: expect.stringContaining("words of the agent that you did not read") } });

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
  expect(orchard.sent().at(-1)!.body).toMatchObject({ number: 1 });
});

test("one that left without a tap says so, and what allowed it", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = accepted(orchard);
  await orchard.open("tasks/t-index");
  await card(page).getByRole("button", { name: "Open a pull request…" }).click();
  await card(page).getByRole("button", { name: "Send it to tide/timer" }).click();
  mock.sent(task);
  await expect(card(page)).toContainText("You sent it");
  task.pullRequest!.allowedBy = "Orchard opens a pull request by itself.";
  mock.changed([task.id], [task.projectId]);
  await expect(card(page)).toContainText("Orchard sent it without your tap. You allowed that for this project: Orchard opens a pull request by itself.");
  await expect(card(page)).not.toContainText("You sent it");
  await audit(page);
});

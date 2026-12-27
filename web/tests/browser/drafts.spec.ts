import type { Page } from "@playwright/test";
import type { Draft } from "../../src/api/types.ts";
import { connected, drafted } from "../../mock/story.ts";
import type { Mock } from "../../mock/server.ts";
import { about as aboutTask, audit, expect, tapRow, test } from "./orchard.ts";

const CLAUDE = { ...connected("e1", "Claude Code"), mayDraft: true, choice: 1 };

function leave(mock: Mock, more: Partial<Draft> = {}): Draft {
  if (!mock.world.readers.some(({ id }) => id === CLAUDE.id)) mock.world.readers.push({ ...CLAUDE });
  const draft = drafted(mock.world.drafts.length + 1, CLAUDE, more);
  mock.world.drafts.push(draft);
  mock.changed();
  return draft;
}

const form = (page: Page) => ({
  title: page.getByLabel("Title"), outcome: page.getByLabel("Outcome"), design: page.getByLabel("Design", { exact: true }),
  create: page.getByRole("button", { name: "Create task" }), away: page.getByRole("button", { name: "Throw away" }),
});

/** Nothing of the field is outside of what one sees of it. */
const allInSight = (field: ReturnType<Page["locator"]>) => expect.poll(() => field.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(2);

test("the owner opens a draft of a tool, changes it and makes a task of it", async ({ page, orchard }) => {
  const { mock } = orchard;
  const lines = Array.from({ length: 60 }, (_, n) => `- Point ${n} of a long design that nobody should have to look for inside of a small field.`);
  leave(mock, { design: ["## Outcome", "", "The log says why.", "", ...lines, "", "## Money", "", "Buy a server."].join("\n") });
  await orchard.open("needs-you?kind=draft");
  const row = page.getByRole("table", { name: "Needs you" }).getByRole("row").filter({ hasText: "Draft:" });
  await expect(row).toContainText("Say in the log why a check was skipped");
  await expect(row).toContainText("Written by Claude Code");
  await expect(row.getByRole("button")).toHaveCount(0);
  await audit(page);

  await row.getByRole("link").click();
  await expect(page.locator("h1")).toHaveText("Draft of a task");
  await expect.poll(() => orchard.sent().map(({ path }) => path)).toEqual(["/api/drafts/1/opened"]);
  const about = page.locator(".note").first();
  await expect(about).toContainText("Written by Claude Code, a connected tool,");
  await expect(about).toContainText("It is no task yet, and no worker and no Lead has read it.");
  await expect(about).toContainText("This tool also reads what workers wrote");
  await expect(about).toContainText("It says something under Money. Look there first. This is only a hint.");
  await expect(about).not.toContainText("cannot be read for certain");
  await expect(about).not.toContainText("paused");
  const { title, outcome, design, create } = form(page);
  await expect(title).toHaveValue("Say in the log why a check was skipped");
  await expect(outcome).toHaveValue("Whoever reads the log of a check sees why it did not run.");
  // Also before a workflow is chosen: the owner reads what they were given first.
  await expect(design).toHaveValue(/Buy a server\.$/);
  await expect(design).toHaveAccessibleDescription(/^The tool wrote this\. /);
  await create.click();
  await expect(page.getByRole("alert")).toHaveText("Choose a workflow.");
  await page.getByRole("radio").first().check();
  await expect(page.getByRole("button", { name: "Go back to what the tool wrote" })).toHaveCount(0);
  for (const field of [title, outcome, design]) await allInSight(field);
  await audit(page);

  // What the owner writes is there again when they come back, and can bring back the words of the tool.
  await title.fill("Say why\na check was skipped");
  await page.goBack();
  await page.goForward();
  await expect(title).toHaveValue("Say why a check was skipped");
  const back = page.getByRole("button", { name: "Go back to what the tool wrote" });
  await back.click();
  await expect(page.getByRole("button", { name: "Keep my changes" })).toBeFocused();
  await audit(page);
  await page.getByRole("button", { name: "Keep my changes" }).click();
  await expect(back).toBeFocused();
  await expect(title).toHaveValue("Say why a check was skipped");
  await back.click();
  await page.getByRole("button", { name: "Discard changes" }).click();
  await expect(title).toHaveValue("Say in the log why a check was skipped");
  await expect(title).toBeFocused();
  await expect(back).toHaveCount(0);
  await expect(page.getByRole("radio").first()).toBeChecked();
  await title.fill("Say why a check was skipped");
  await create.click();
  await expect(page.locator("h1")).toHaveText("Say why a check was skipped");
  await expect(await aboutTask(page)).toContainText("First written byClaude Code, a connected tool");
  await page.getByRole("button", { name: "Close the panel" }).click();
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/projects/prj-orchard/tasks", body: { draft: 1, title: "Say why a check was skipped" } });
  expect(mock.world.drafts).toEqual([]);
});

test("a draft with a disguised heading says so instead of nothing", async ({ page, orchard }) => {
  leave(orchard.mock, { design: "## Mon\\u{200d}ey\n\nBuy a server.", mentions: { under: [], somewhere: [], unclear: true } });
  await orchard.open("projects/prj-orchard/new?draft=1");
  const about = page.locator(".note").first();
  await expect(about).toContainText("Some headings of its design cannot be read for certain.");
  await expect(about).not.toContainText("It says something under");
  await expect(about).not.toContainText("It speaks of");
  await audit(page);
});

test("the owner throws a draft away, and nothing is created", async ({ page, orchard }) => {
  const { mock } = orchard;
  const tasks = mock.world.tasks.length;
  leave(mock);
  await orchard.open("projects/prj-orchard/new?draft=1");
  await form(page).away.click();
  await expect(page).toHaveURL(/#\/home$/);
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/drafts/1/throw-away" });
  expect(mock.world.tasks.length).toBe(tasks);
  await orchard.open("projects/prj-orchard/new?draft=1");
  await expect(page.locator("h1")).toHaveText("This draft is not here any more");
  // An empty form is still the usual one.
  await orchard.open("projects/prj-orchard/write");
  await expect(page.locator("h1")).toHaveText("Write a task");
  await expect(form(page).away).toHaveCount(0);
  await expect(page.locator("input[type=text], input:not([type])").first()).toHaveValue("");
});

test("a draft whose project is paused or gone can go to another one", async ({ page, orchard }) => {
  const { mock } = orchard;
  leave(mock);
  leave(mock, { projectId: "gone" });
  const [orchardIs, other] = mock.world.projects;
  orchardIs!.paused = { at: new Date().toISOString(), by: "Drew", goesOn: [], number: 1 } as never;
  mock.changed();
  // A paused project asks for nothing. The page of the tools still has it.
  await orchard.open("needs-you?kind=draft");
  await expect(page.getByRole("table", { name: "Needs you" }).getByRole("row").filter({ hasText: "Draft:" })).toHaveCount(1);
  await orchard.open("connected-tools");
  const drafts = page.getByRole("region", { name: "2 drafts for you" });
  await expect(drafts).toContainText("A draft that you don’t open for 30 days is thrown away.");
  await expect(drafts).toContainText("which is paused");
  await audit(page);
  await drafts.getByRole("link").first().click();
  const about = page.locator(".note").first();
  await expect(about).toContainText("is paused. Until it goes on, only your own taps start something there. You can also pick another project.");
  await form(page).title.fill("For another one");
  await page.getByLabel("Project", { exact: true }).selectOption({ value: other!.id });
  await expect(about).not.toContainText("paused");
  await expect(form(page).title).toHaveValue("For another one");

  await orchard.open("projects/gone/new?draft=2");
  await expect(about).toContainText("The project that it was for is not here. Pick another one.");
  await form(page).create.click();
  await expect(page.getByRole("alert")).toHaveText("Pick a project.");
  await page.getByLabel("Project", { exact: true }).selectOption({ value: other!.id });
  await page.getByRole("radio").first().check();
  await form(page).create.click();
  await expect(await aboutTask(page)).toContainText("First written byClaude Code, a connected tool");
  expect(orchard.sent().at(-1)).toMatchObject({ path: `/api/projects/${other!.id}/tasks`, body: { draft: 2 } });
});

test("a draft that goes while the owner writes keeps their words on the page and creates nothing", async ({ page, orchard }) => {
  const { mock } = orchard;
  leave(mock);
  await orchard.open("projects/prj-orchard/new?draft=1");
  const { title, create, away } = form(page);
  await title.fill("My own words");
  mock.world.drafts = [];
  mock.changed();
  await expect(page.getByRole("status").filter({ hasText: "This draft is not here any more" })).toBeVisible();
  await expect(create).toBeDisabled();
  await expect(away).toHaveCount(0);
  await expect(title).toHaveValue("My own words");
  await audit(page);

  // They come back later, and nothing of theirs is lost before they say so.
  await page.goto(`${orchard.url}#/needs-you`);
  await page.goBack();
  await expect(page.locator("h1")).toHaveText("This draft is not here any more");
  await expect(page.getByRole("region", { name: "What stood in your form" })).toContainText("My own words");
  await audit(page);
  await page.getByRole("button", { name: "Discard changes" }).click();
  await expect(page.getByText("My own words")).toHaveCount(0);
  await expect(page.locator("h1")).toBeFocused();
});

test("a draft that is opened by its address or a reload gets its 30 days again", async ({ page, orchard }) => {
  leave(orchard.mock);
  const opened = () => orchard.sent().filter(({ path }) => path === "/api/drafts/1/opened").length;
  await orchard.open("projects/prj-orchard/new?draft=1");
  await expect.poll(opened).toBe(1);
  await page.reload();
  await expect.poll(opened).toBe(2);
});

test("a lost answer to “Create task” says one thing once the draft is gone", async ({ page, orchard }) => {
  const { mock } = orchard;
  leave(mock);
  await orchard.open("projects/prj-orchard/new?draft=1");
  const { title, create } = form(page);
  await page.getByRole("radio").first().check();
  await title.fill("Ring later");
  mock.loseAnswers = true;
  await create.click();
  const lost = page.getByText("The answer got lost, and the draft is gone. Your task was probably created. Look in Orchard.");
  await expect(lost).toBeVisible();
  mock.loseAnswers = false;
  await expect(create).toHaveCount(0);
  for (const other of [/Send it again/, /somewhere else/, /would have two/, /did not answer/, /again here is safe/]) await expect(page.getByText(other)).toHaveCount(0);
  await expect(lost).toBeFocused();
  await audit(page);
  // The same when they come back later.
  await lost.getByRole("link", { name: "Orchard" }).click();
  await expect(page.getByRole("link", { name: "Ring later" }).first()).toBeVisible();
  await page.goBack();
  await expect(page.locator("h1")).toHaveText("This draft is not here any more");
  await expect(lost).toBeVisible();
  await page.getByRole("button", { name: "Discard changes" }).click();
  await expect(lost).toHaveCount(0);
  await expect(page.getByText(/You used it or threw it away/)).toBeVisible();
});

test("what went wrong with another tap stays beside a lost answer", async ({ page, orchard }) => {
  const { mock } = orchard;
  leave(mock);
  await orchard.open("projects/prj-orchard/new?draft=1");
  await page.getByRole("radio").first().check();
  mock.loseAnswers = true;
  await form(page).create.click();
  await expect(page.getByText(/The answer got lost, and the draft is gone/)).toBeVisible();
  mock.loseAnswers = false;

  await page.goto(`${orchard.url}#/tasks/t-council`);
  await page.getByRole("radio", { name: /Yes, always/ }).check();
  mock.slow = 400;
  await page.getByRole("button", { name: "Answer and continue" }).click();
  await page.goto(`${orchard.url}#/projects/prj-orchard/new?draft=1`);
  await expect(page.getByText(/The answer got lost, and the draft is gone/)).toBeVisible();
  const refused = page.getByRole("alert").filter({ hasText: "About the page you left: Your answer was not recorded." });
  await expect(refused).toBeVisible();
  // Long enough for the page to have loaded everything again after the refusal.
  await page.waitForTimeout(500);
  await expect(refused).toBeVisible();
});

test("a form whose “Create task” is on its way is still locked when the owner comes back to it", async ({ page, orchard }) => {
  const { mock } = orchard;
  leave(mock);
  await orchard.open("projects/prj-orchard/new?draft=1");
  const { title, create } = form(page);
  await page.getByRole("radio").first().check();
  mock.slow = 1500;
  await create.click();
  await page.goto(`${orchard.url}#/needs-you`);
  await expect(page.locator("h1")).toHaveText("Home");
  await page.goBack();
  await expect(title).toBeDisabled();
  await expect(create).toBeDisabled();
  await expect(page.getByText("Sending…")).toBeVisible();
  await expect(page.locator("h1")).toHaveText("Say in the log why a check was skipped");
  expect(orchard.sent().filter(({ path }) => path.endsWith("/tasks"))).toHaveLength(1);
});

test("that a draft was opened is sent once, also if the Host never answers that", async ({ page, orchard }) => {
  leave(orchard.mock);
  let tries = 0;
  await page.route("**/api/drafts/1/opened", async (route) => { tries++; await route.abort(); });
  await orchard.open("projects/prj-orchard/new?draft=1");
  await expect.poll(() => tries).toBe(1);
  await expect(form(page).create).toHaveAccessibleDescription("");
  await page.waitForTimeout(2500);
  expect(tries).toBe(1);
});

test("a lost answer of one form says nothing about another form of the same project", async ({ page, orchard }) => {
  const { mock } = orchard;
  leave(mock);
  leave(mock, { title: "The second one" });
  await orchard.open("projects/prj-orchard/new?draft=1");
  const { title, outcome, create } = form(page);
  const unsure = page.getByText(/It will not be created twice/);
  await page.getByRole("radio").first().check();
  mock.leavesAtTap = true;
  await create.click();
  await expect(page.getByRole("alert")).toContainText("not known whether this happened");
  mock.up = true;
  await expect(unsure).toBeVisible();
  await expect(title).toBeDisabled();

  await page.goto(`${orchard.url}#/projects/prj-orchard/new?draft=2`);
  await expect(title).toHaveValue("The second one");
  await expect(title).toBeEnabled();
  await expect(unsure).toHaveCount(0);
  await page.getByRole("radio").first().check();
  await create.click();
  await expect(page.locator("h1")).toHaveText("The second one");

  // Nor about the ordinary form, and the first one still knows about its own.
  await page.goto(`${orchard.url}#/projects/prj-orchard/write`);
  await expect(page.locator("h1")).toHaveText("Write a task");
  await expect(title).toBeEnabled();
  await expect(unsure).toHaveCount(0);
  await page.goto(`${orchard.url}#/projects/prj-orchard/new?draft=1`);
  await expect(unsure).toBeVisible();
  await expect(outcome).toBeDisabled();
  await create.click();
  await expect(page.locator("h1")).toHaveText("Say in the log why a check was skipped");
  const made = orchard.sent().filter(({ path }) => path.endsWith("/tasks")).map(({ body }) => body.draft);
  expect(made).toEqual([2, 1]);
});

test("throwing a changed draft away asks once, and the template says that it is one", async ({ page, orchard }) => {
  leave(orchard.mock);
  await orchard.open("projects/prj-orchard/new?draft=1");
  const { title, design, away } = form(page);
  await page.getByRole("radio").first().check();
  await page.getByRole("button", { name: "Replace the design with this workflow’s template" }).click();
  await expect(design).toBeFocused();
  await expect(design).toHaveAccessibleDescription(/^Starts from the workflow’s template/);
  await title.fill("Ring later");
  await away.click();
  await expect(page.getByText("Then your changes are gone too, and nothing is created.")).toBeVisible();
  expect(orchard.sent().filter(({ path }) => path.endsWith("/throw-away"))).toEqual([]);
  await audit(page);
  await away.click();
  await expect(page).toHaveURL(/#\/home$/);
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/drafts/1/throw-away" });
});

test("all of a draft is in sight in a browser that cannot fit a field to its text", async ({ page, orchard }) => {
  const long = "A sentence with words that wander on, so that a narrow page has to break it. ";
  leave(orchard.mock, { title: long.repeat(2).trim(), outcome: long.repeat(9), design: `## Outcome\n\n${long.repeat(12)}\n\n${long.repeat(12)}` });
  await orchard.open("projects/prj-orchard/new?draft=1");
  await page.setViewportSize({ width: 360, height: 740 });
  const { title, outcome, design } = form(page);
  await expect(design).toBeVisible();
  await page.evaluate(() => { for (const el of document.querySelectorAll("textarea")) el.classList.remove("grows"); });
  for (const field of [title, outcome, design]) await allInSight(field);
});

test("that a tool may leave drafts is a tap of its own, and taking it back says what goes with it", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.world.readers.push(connected("e1", "Claude Code"));
  await orchard.open("connected-tools");
  const tool = page.getByRole("article", { name: "Claude Code" });
  const allow = tool.getByRole("button", { name: "Allow Claude Code to leave drafts" });
  await expect(allow).toBeHidden();
  await tool.getByText("Allow task drafts").click();
  await expect(tool).toContainText("a worker’s words can end up in a draft. Read all of it before you create the task.");
  await audit(page);
  await allow.click();
  await expect(tool).toContainText("Can leave task drafts on Home.");
  await expect(tool.getByRole("heading", { name: "Claude Code" })).toBeFocused();
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/readers/e1/drafts", body: { allow: true, choice: 0 } });
  leave(mock);
  leave(mock);
  await tool.getByRole("button", { name: "Stop drafts from Claude Code" }).click();
  await expect(allow).toBeHidden();
  expect(orchard.sent().at(-1)).toMatchObject({ body: { allow: false, choice: 1 } });
  await expect(page.getByRole("region", { name: "2 drafts for you" })).toBeVisible();
  await audit(page);
  await tool.getByRole("button", { name: "More actions for Claude Code" }).click();
  await tapRow(page.getByRole("menuitem", { name: "Disconnect" }));
  await expect(tool).toContainText("Its 2 waiting drafts will be thrown away.");
  // One that comes while the question stands there was not read yet.
  leave(mock);
  await expect(tool).toContainText("Its 3 waiting drafts will be thrown away.");
  await tool.getByRole("button", { name: "I read what changed" }).click();
  await tool.getByRole("button", { name: "Disconnect Claude Code" }).click();
  await expect(page.getByText("No tools connected.")).toBeVisible();
  await expect(page.getByRole("region", { name: /drafts for you/ })).toHaveCount(0);
});

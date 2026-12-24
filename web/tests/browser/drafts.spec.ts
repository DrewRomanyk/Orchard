import type { Page } from "@playwright/test";
import type { Draft } from "../../src/api/types.ts";
import { connected, drafted } from "../../mock/story.ts";
import type { Mock } from "../../mock/server.ts";
import { audit, expect, test } from "./orchard.ts";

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
  const row = page.getByRole("row", { name: /Read a draft by Claude Code/ });
  await expect(row).toContainText("The tool says: “Say in the log why a check was skipped”");
  await expect(row).toContainText("It is thrown away at");
  await expect(row.getByRole("button")).toHaveCount(0);
  await audit(page);

  await row.getByRole("link").click();
  await expect(page.locator("h1")).toHaveText("Draft of a task");
  await expect.poll(() => orchard.sent().map(({ path }) => path)).toEqual(["/api/drafts/1/opened"]);
  const about = page.locator(".note").first();
  await expect(about).toContainText("Written by Claude Code, a connected tool,");
  await expect(about).toContainText("It is no task yet, and no worker and no Lead has read it.");
  await expect(about).toContainText("This tool also reads what workers wrote");
  await expect(about).toContainText("Its design says something under Money.");
  await expect(about).not.toContainText("paused");
  const { title, outcome, design, create } = form(page);
  await expect(title).toHaveValue("Say in the log why a check was skipped");
  await expect(outcome).toHaveValue("Whoever reads the log of a check sees why it did not run.");
  // Also before a workflow is chosen: the owner reads what they were given first.
  await expect(design).toHaveValue(/Buy a server\.$/);
  await create.click();
  await expect(page.getByRole("alert")).toHaveText("Choose a workflow.");
  await page.getByRole("radio").first().check();
  for (const field of [title, outcome, design]) await allInSight(field);
  await audit(page);

  // What the owner writes is there again when they come back, and one tap brings back the words of the tool.
  await title.fill("Say why\na check was skipped");
  await page.goBack();
  await page.goForward();
  await expect(title).toHaveValue("Say why a check was skipped");
  await page.getByRole("button", { name: "Go back to what the tool wrote" }).click();
  await expect(title).toHaveValue("Say in the log why a check was skipped");
  await page.getByRole("radio").first().check();
  await title.fill("Say why a check was skipped");
  await create.click();
  await expect(page.locator("h1")).toHaveText("Say why a check was skipped");
  await expect(page.getByText("First written by Claude Code, a connected tool.")).toBeVisible();
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/projects/prj-orchard/tasks", body: { draft: 1, title: "Say why a check was skipped" } });
  expect(mock.world.drafts).toEqual([]);
});

test("the owner throws a draft away, and nothing is created", async ({ page, orchard }) => {
  const { mock } = orchard;
  const tasks = mock.world.tasks.length;
  leave(mock);
  await orchard.open("projects/prj-orchard/new?draft=1");
  await form(page).away.click();
  await expect(page).toHaveURL(/#\/needs-you$/);
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/drafts/1/throw-away" });
  expect(mock.world.tasks.length).toBe(tasks);
  await orchard.open("projects/prj-orchard/new?draft=1");
  await expect(page.locator("h1")).toHaveText("This draft is not here any more");
  // An empty form is still the usual one.
  await orchard.open("projects/prj-orchard/new");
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
  await expect(page.getByRole("row", { name: /Read a draft/ })).toHaveCount(1);
  await orchard.open("connected-tools");
  const drafts = page.getByRole("region", { name: "2 drafts for you" });
  await expect(drafts).toContainText("A draft that you don’t open for 30 days is thrown away.");
  await expect(drafts).toContainText("which is paused");
  await audit(page);
  await drafts.getByRole("link").first().click();
  const about = page.locator(".note").first();
  await expect(about).toContainText("is paused. Until it goes on, only your own taps start something there. You can also pick another project.");
  await form(page).title.fill("For another one");
  await page.getByLabel("Project").selectOption({ value: other!.id });
  await expect(about).not.toContainText("paused");
  await expect(form(page).title).toHaveValue("For another one");

  await orchard.open("projects/gone/new?draft=2");
  await expect(about).toContainText("The project that it was for is not here. Pick another one.");
  await form(page).create.click();
  await expect(page.getByRole("alert")).toHaveText("Pick a project.");
  await page.getByLabel("Project").selectOption({ value: other!.id });
  await page.getByRole("radio").first().check();
  await form(page).create.click();
  await expect(page.getByText("First written by Claude Code, a connected tool.")).toBeVisible();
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
});

test("that a tool may leave drafts is a tap of its own, and taking it back says what goes with it", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.world.readers.push(connected("e1", "Claude Code"));
  await orchard.open("connected-tools");
  const tool = page.getByRole("article", { name: "Claude Code" });
  const allow = tool.getByRole("button", { name: "Let Claude Code leave drafts" });
  await expect(allow).toBeHidden();
  await tool.getByText("Let it leave drafts").click();
  await expect(tool).toContainText("So a worker could get it to write a task that you never asked for.");
  await expect(tool).toContainText("Every program that you start can use the file of this tool, and then it can leave drafts too.");
  await audit(page);
  await allow.click();
  await expect(tool).toContainText("It may leave drafts of new tasks.");
  await expect(tool.getByRole("heading", { name: "Claude Code" })).toBeFocused();
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/readers/e1/drafts", body: { allow: true, choice: 0 } });
  await expect(tool).not.toContainText("thrown away too");
  leave(mock);
  leave(mock);
  await expect(tool).toContainText("If you take it back, its 2 drafts are thrown away too.");
  await tool.getByRole("button", { name: "No more drafts from Claude Code" }).click();
  await expect(allow).toBeHidden();
  expect(orchard.sent().at(-1)).toMatchObject({ body: { allow: false, choice: 1 } });
  await expect(page.getByRole("region", { name: "2 drafts for you" })).toBeVisible();
  await audit(page);
  // They came after the owner opened the page, so the tap first asks whether they saw that.
  await tool.getByRole("button", { name: "I read what changed" }).click();
  await tool.getByRole("button", { name: "Take back from Claude Code" }).click();
  await expect(page.getByText("No tool is connected.")).toBeVisible();
  await expect(page.getByRole("region", { name: /drafts for you/ })).toHaveCount(0);
});

test("a design that hidden characters made too long can be shortened or replaced, and then saved", async ({ page, orchard }) => {
  // The most that a tool can cause: each of its 20000 characters is a hidden one and takes nine when it is spelled out.
  leave(orchard.mock, { title: "\\u{e0001}".repeat(200), design: "\\u{e0001}".repeat(20_000), mentions: { under: [], somewhere: [] } });
  await orchard.open("projects/prj-orchard/new?draft=1");
  const { title, design, create } = form(page);
  await page.getByRole("radio").first().check();
  await expect(create).toBeDisabled();
  await expect(create).toHaveAccessibleDescription("The title has 1800 characters. At most 200 are possible.");
  await title.fill("Ring later");
  await expect(create).toHaveAccessibleDescription("The design has 180000 characters. At most 100000 are possible.");
  await design.fill("\\u{e0001}".repeat(11_111));
  await expect(create).toBeEnabled();
  await page.getByRole("button", { name: "Go back to what the tool wrote" }).click();
  await expect(create).toBeDisabled();
  await page.getByRole("radio").first().check();
  await title.fill("Ring later");
  await page.getByRole("button", { name: "Replace the design with this workflow’s template" }).click();
  await create.click();
  await expect(page.locator("h1")).toHaveText("Ring later");
  expect(orchard.sent().at(-1)).toMatchObject({ body: { draft: 1, title: "Ring later" } });
});

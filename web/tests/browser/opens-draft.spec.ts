import type { Page } from "@playwright/test";
import { about, audit, dock, expect, startLater, test, type Orchard } from "./orchard.ts";

const TICK = "Open the work as a draft pull request by itself";
const places = ({ mock }: Orchard) => { mock.project("prj-orchard").upstream = { host: "github.com", repository: "tide/timer", branch: "next", readAt: "2026-12-21T09:00:00Z" }; };
const tick = (page: Page) => page.getByRole("checkbox", { name: TICK });
const said = "As soon as the work of this task is handed in, Orchard opens it as a draft pull request, before anybody accepted it. It goes to github.com/tide/timer for next. It is private.";
/** Without a start, so that nothing else is about an agent. */
const approves = async (page: Page) => (await startLater(page)).click();
const body = (orchard: Orchard) => orchard.sent().at(-1)!.body;

test("the owner lets the work open as a draft with the same tap, and takes that back", async ({ page, orchard }) => {
  places(orchard);
  const { mock } = orchard;
  await orchard.open("tasks/t-guide?show=design");
  await expect(tick(page)).toBeChecked();
  await expect(page.getByRole("main")).toContainText(said);
  await audit(page);
  await approves(page);
  await expect.poll(() => mock.task("t-guide").drafts?.says).toContain(said);
  expect(body(orchard)).toMatchObject({ drafts: { says: mock.task("t-guide").drafts!.says } });

  const panel = await about(page);
  await panel.getByText("Opens a draft by itself").click();
  await expect(panel).toContainText(said);
  await expect(panel).toContainText("A new version of the design or a pause ends it.");
  await audit(page);
  await panel.getByRole("button", { name: "Stop this" }).click();
  await expect(page.getByText("Nothing of it goes to GitHub before you accept it")).toBeVisible();
  await expect(panel.getByText("Opens a draft by itself")).toHaveCount(0);
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/tasks/t-guide/end-drafts", body: { number: 1 } });
});

test("without the tick the approval gives nothing", async ({ page, orchard }) => {
  places(orchard);
  await orchard.open("tasks/t-guide?show=design");
  await tick(page).click();
  await expect(page.getByRole("main")).not.toContainText(said);
  await approves(page);
  await expect.poll(() => orchard.mock.task("t-guide").design.publication?.number).toBe(1);
  expect(body(orchard)).not.toHaveProperty("drafts");
  expect(orchard.mock.task("t-guide").drafts).toBeUndefined();
});

test("a project without a repository asks nothing, and one that nobody can ask says why", async ({ page, orchard }) => {
  let asked = 0;
  page.on("request", (one) => { if (one.url().endsWith("/may-draft")) asked++; });
  await orchard.open("tasks/t-guide?show=design");
  await expect(dock(page).getByRole("button", { name: /^Approve/ })).toBeVisible();
  await expect(tick(page)).toHaveCount(0);
  expect(asked).toBe(0);
  places(orchard);
  orchard.mock.noDraft = "GitHub did not answer.";
  await page.reload();
  await expect(page.getByRole("main")).toContainText("No draft opens by itself. GitHub did not answer.");
  await approves(page);
  await expect.poll(() => orchard.mock.task("t-guide").design.publication?.number).toBe(1);
  expect(body(orchard)).not.toHaveProperty("drafts");
});

test("another place than on screen is refused, and the owner reads the new one", async ({ page, orchard }) => {
  places(orchard);
  const { mock } = orchard;
  await orchard.open("tasks/t-guide?show=design");
  await expect(tick(page)).toBeChecked();
  mock.project("prj-orchard").upstream!.branch = "main";
  await approves(page);
  await expect(page.getByRole("main")).toContainText("for main");
  expect(mock.task("t-guide").design.publication).toBeUndefined();
  await dock(page).getByRole("button", { name: "I read what changed" }).click();
  await dock(page).getByRole("button", { name: "Approve, start later" }).click();
  await expect.poll(() => mock.task("t-guide").drafts?.says).toContain("for main");
});

test("the draft is there while the work is checked, and accepting it sends nothing", async ({ page, orchard }) => {
  places(orchard);
  const { mock } = orchard;
  const task = mock.task("t-late");
  task.phaseDetails.splice(1);
  for (const check of task.phaseDetails[0]!.checks) check.state = "pass";
  task.drafts = { number: 1, says: said, by: "Drew", at: "2026-12-21T09:00:00Z" };
  mock.draft(task);
  await orchard.open("tasks/t-late?phase=t-late-build");
  const card = page.getByRole("region", { name: "Pull request", exact: true });
  const there = page.getByRole("region", { name: /#\d+$/ });
  await expect(card).toContainText("Opening on tide/timer…");
  mock.sent(task);
  await expect(there).toContainText("Opened by itself. You have not accepted this work yet.");
  await expect(dock(page)).toContainText("The draft on GitHub has this work already. Accepting sends nothing.");
  await expect(dock(page).getByRole("button", { name: "Other ways" })).toHaveCount(0);
  await audit(page);
  await dock(page).getByRole("button", { name: "Accept", exact: true }).click();
  await expect.poll(() => task.pullRequest?.beforeYes).toBe(false);
  expect(body(orchard)).not.toHaveProperty("sends");
  await expect(page.getByRole("main")).not.toContainText("You have not accepted this work yet.");
});

test("the owner says that a draft belongs to the task only after they accepted its work", async ({ page, orchard }) => {
  places(orchard);
  const { mock } = orchard;
  const task = mock.task("t-late");
  task.phaseDetails.splice(1);
  for (const check of task.phaseDetails[0]!.checks) check.state = "pass";
  task.drafts = { number: 1, says: said, by: "Drew", at: "2026-12-21T09:00:00Z" };
  mock.draft(task);
  mock.sent(task);
  const its = `tasks/t-late?artifact=${task.pullRequest!.artifactId}`;
  await orchard.open(its);
  const waits = page.getByText("Your rules do not count here yet. Orchard opened this by itself, or can have opened it, and you have not accepted its work.");
  const confirm = page.getByRole("button", { name: "It belongs here" });
  await expect(waits).toBeVisible();
  await expect(confirm).toHaveCount(0);
  await audit(page);
  await orchard.open("tasks/t-late?phase=t-late-build");
  await dock(page).getByRole("button", { name: "Accept", exact: true }).click();
  await expect.poll(() => task.pullRequest?.beforeYes).toBe(false);
  await orchard.open(its);
  await expect(waits).toHaveCount(0);
  await confirm.click();
  await expect(page.getByText("It belongs to this task")).toBeVisible();
  await expect(confirm).toHaveCount(0);
});

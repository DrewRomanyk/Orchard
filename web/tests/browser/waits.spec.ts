import type { Locator, Page } from "@playwright/test";
import type { Task, Wait } from "../../src/api/types.ts";
import { audit, expect, test, type Orchard } from "./orchard.ts";

/** What the Host would say. The mock does not have its rules yet. */
function waits(orchard: Orchard, id: string, list: (Partial<Wait> & Pick<Wait, "on">)[], says?: string): Task {
  const { mock } = orchard;
  const task = mock.task(id);
  const plan = list.map((one): Wait => ({ step: "phase", phase: "Build", until: "merged", reads: one.says ? "not_yet" : "reached", why: "", byOwner: false, notInBase: false, ...one }));
  task.plan = { ...task.plan, version: task.plan.version + 1, waits: plan, ...(says && { says }) };
  task.waits = plan.flatMap(({ on, says: line }) => (line === undefined ? [] : [{ on, says: line }]));
  for (const { on } of plan) mock.task(on).waitedForBy = [id];
  const [build] = task.phaseDetails;
  if (says) Object.assign(build!, { status: "blocked", blockedBy: says });
  return task;
}

const LATE = "Build waits until “Refuse late saves from a stopped worker” is merged.";
const PAYS = "Build waits until “Show who pays before every start” is accepted.";

test("a task that is held back says by which others and why, and those say it too", async ({ page, orchard }) => {
  const title = orchard.mock.task("t-logs").title;
  waits(orchard, "t-logs", [
    { on: "t-index", why: "It lists them." },
    { on: "t-late", why: "Its log is what gets long.", says: LATE, byOwner: true },
    { on: "t-pays", until: "accepted", says: PAYS },
  ], "Build waits until “Show who pays before every start” is accepted and “Refuse late saves from a stopped worker” is merged.");
  await orchard.open("tasks/t-logs");
  const card = page.getByRole("region", { name: "What it waits for" });
  await expect(card.getByRole("listitem")).toHaveText([
    `${LATE} Why: “Its log is what gets long.” This counts as yours, so the Lead cannot loosen it.`, PAYS,
  ]);
  await expect(page.getByRole("main").getByText("Build waits until"), "each reason stands there once").toHaveCount(2);
  await card.getByText("1 thing that it waited for is there").click();
  await expect(card).toContainText("“List every journey in one index” is merged. Build waited for it. Why: “It lists them.”");
  await audit(page);

  await card.getByRole("link", { name: "Refuse late saves from a stopped worker" }).click();
  await expect(page).toHaveURL(/#\/tasks\/t-late$/);
  const others = page.getByRole("heading", { name: "Others wait for this" }).locator("..");
  await expect(others.getByRole("listitem")).toHaveText(title + LATE);
  await audit(page);

  // Once it is merged, the other one is not finished and still builds on it.
  orchard.mock.task("t-logs").waits = [];
  orchard.mock.changed(["t-logs"], ["prj-orchard"]);
  await expect(others.getByRole("listitem")).toHaveText(`${title}Not held back by this any more`);
  await others.getByRole("link", { name: title }).click();
  await expect(page).toHaveURL(/#\/tasks\/t-logs$/);
});

const UNSEEN = "Build starts from next, and Orchard cannot see whether “List every journey in one index” is in it.";
const BEHIND = "Review starts from the work of Build, and Orchard cannot see whether “List every journey in one index” is in it.";
const HINT = "If you bring the merge into the base branch first, the worker gets that code.";

test("a start says which merged code the worker may not get, and holds if that is news", async ({ page, orchard }) => {
  const { mock } = orchard;
  waits(orchard, "t-logs", [{ on: "t-index" }]);
  await orchard.open("tasks/t-logs");
  const start = page.getByRole("region", { name: "Start Build" });
  await start.getByRole("radio", { name: "Claude Code" }).check();
  await expect(start.getByText("1 thing that it waited for is there")).toBeVisible();
  await expect(page.getByRole("region", { name: "What it waits for" }), "the card for the start lists it").toHaveCount(0);
  await expect(start).not.toContainText("cannot see whether");

  const [build] = mock.task("t-logs").phaseDetails;
  build!.startsWithout = { says: UNSEEN, asksFirst: true };
  mock.changed(["t-logs"]);
  await expect(start.getByText(`${UNSEEN} ${HINT}`, { exact: true })).toBeVisible();
  await expect(start).toContainText("Changed while you were here: which merged code it may not get");
  await expect(start.getByRole("button", { name: /^Start with/ })).toHaveAccessibleDescription(/Off until you have read what changed/);
  await audit(page);
});

test("that the merge came into the work after all is no news to read", async ({ page, orchard }) => {
  const { mock } = orchard;
  waits(orchard, "t-logs", [{ on: "t-index" }]);
  const [build] = mock.task("t-logs").phaseDetails;
  build!.startsWithout = { says: UNSEEN, asksFirst: true };
  await orchard.open("tasks/t-logs");
  const start = page.getByRole("region", { name: "Start Build" });
  await expect(start.getByText(`${UNSEEN} ${HINT}`, { exact: true })).toBeVisible();
  delete build!.startsWithout;
  mock.changed(["t-logs"]);
  await expect(start.getByText(`${UNSEEN} ${HINT}`, { exact: true })).toHaveCount(0);
  await expect(start).not.toContainText("Changed while you were here");
});

test("the next worker goes on from the older commit, and the page says whose code it does not get", async ({ page, orchard }) => {
  const { mock } = orchard;
  waits(orchard, "t-logs", [{ on: "t-index" }]);
  const [build] = mock.task("t-logs").phaseDetails;
  const at = new Date().toISOString();
  Object.assign(build!, { status: "stopped", run: { generation: 1, accountId: "acc-claude", startedAt: at, endedAt: at, ending: "stopped", publication: 1, revision: 1 } });
  await orchard.open("tasks/t-logs");
  const card = page.getByRole("region", { name: "Continue Build" });
  await expect(card).toContainText("Nothing was saved");
  const says = "“List every journey in one index” is merged, but Build goes on from where it began, which does not have it yet.";
  await expect(card.getByText(says, { exact: true })).toHaveCount(0);
  build!.startsWithout = { says, asksFirst: true };
  mock.changed(["t-logs"]);
  await expect(card.getByText(says, { exact: true })).toBeVisible();
  await expect(card).toContainText("Changed while you were here: which merged code it may not get");
  await audit(page);
});

test("phases that start by themselves say what they start without, and whether they ask first", async ({ page, orchard }) => {
  const { mock } = orchard;
  waits(orchard, "t-logs", [{ on: "t-index" }]);
  mock.world.accounts.find((a) => a.id === "acc-claude")!.budget = "no_limit";
  const [build, review] = mock.task("t-logs").phaseDetails;
  await orchard.open("tasks/t-logs");
  await page.getByText("Let phases start by themselves").click();
  const form = page.getByRole("main").locator("details").filter({ hasText: "Let phases start by themselves" });
  await form.getByRole("group", { name: "With which agent?" }).getByRole("radio", { name: "Claude Code" }).check();
  const button = page.getByRole("button", { name: /^Let (it|them) start by/ });
  await expect(button).toHaveAttribute("aria-disabled", "false");
  build!.startsWithout = { says: UNSEEN, asksFirst: true };
  review!.startsWithout = { says: BEHIND, asksFirst: false };
  mock.changed(["t-logs"]);
  await expect(button).toHaveAccessibleDescription("Off until you have read what changed.");
  await expect(form.getByText(/^Changed while you were here: which merged code it may not get/).last()).toBeVisible();
  await expect(form.getByText(`${UNSEEN} So it asks you first.`, { exact: true })).toBeVisible();
  await expect(form.getByText(BEHIND, { exact: true }), "the owner answered that before").toBeVisible();
  await audit(page);

  // It is about the phases that were chosen, and no others.
  await form.getByRole("checkbox", { name: "Review" }).uncheck();
  await expect(form.getByText(BEHIND)).toHaveCount(0);
});

test("a merged task does not say that the others are, too", async ({ page, orchard }) => {
  const { mock } = orchard;
  // The Host says nothing of a wait once the task that waits is merged itself.
  waits(orchard, "t-index", [{ on: "t-late", reads: "not_yet" }, { on: "t-guide", step: "merging", until: "design_approved", reads: "dropped" }]);
  mock.task("t-index").stage = "on_its_way";
  await orchard.open("tasks/t-index");
  const card = page.getByRole("region", { name: "What it waits for" });
  await card.getByText("2 things that it does not wait for any more").click();
  await expect(card.getByRole("listitem")).toHaveText([
    "Build no longer waits until “Refuse late saves from a stopped worker” is merged.", `Merging no longer waits until the design of “${mock.task("t-guide").title}” is approved.`,
  ]);
  await expect(card.getByText("that it waited for")).toHaveCount(0);
});

test("a finished task does not list what it waited for", async ({ page, orchard }) => {
  waits(orchard, "t-index", [{ on: "t-late", says: LATE }]);
  await orchard.open("tasks/t-index");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "What it waits for" })).toHaveCount(0);
});

/** Opens the list of waits of a task to change it. */
async function change(page: Page, name = "Let it wait for another task") {
  await page.getByRole("main").getByText(name, { exact: true }).click();
  return page.getByRole("main").locator("details").filter({ hasText: name });
}
const pick = async (form: Locator, title: string) => {
  await form.getByRole("button", { name: /^(Add another task|Choose a task to wait for)$/ }).click();
  const search = form.page().getByRole("dialog", { name: "Task to wait for" });
  await search.getByRole("combobox").fill(title);
  await expect(search.getByRole("option")).toHaveCount(1);
  await search.getByRole("option").click();
  await expect(search).toHaveCount(0);
};
const SAVE = { name: "Save what it waits for" };

test("the owner lets a phase wait for another task, which then frees it", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("tasks/t-logs");
  const form = await change(page);
  await expect(form.getByRole("button", SAVE)).toHaveAttribute("aria-disabled", "true");
  await pick(form, "Refuse late saves from a stopped worker");
  const first = form.getByRole("group", { name: "Refuse late saves from a stopped worker" });
  await expect(first.getByLabel("What waits")).toBeFocused();
  await expect(first.getByLabel("What waits")).toHaveValue("phase Build");
  await expect(first.getByLabel("Until")).toHaveValue("merged");
  await first.getByLabel("Until").selectOption("It is accepted");
  await first.getByLabel("Why (optional)").fill(" Both change the log. ");
  await expect(form).toContainText("so the Lead cannot loosen it. Saving starts nothing.");
  await audit(page);
  await form.getByRole("button", SAVE).click();
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/tasks/t-logs/waits", body: { version: 0, waits: [{ on: "t-late", step: "phase", phase: "Build", until: "accepted", why: "Both change the log." }] } });

  const says = "Build waits until “Refuse late saves from a stopped worker” is accepted.";
  await expect(page.getByRole("region", { name: "What it waits for" }).getByRole("listitem")).toHaveText(`${says} Why: “Both change the log.” This counts as yours, so the Lead cannot loosen it.`);
  await expect(page.getByRole("region", { name: "Start Build" })).toHaveCount(0);
  expect(mock.task("t-late").waitedForBy).toEqual(["t-logs"]);

  // Without the wait it can start again.
  const again = page.getByRole("main").locator("details").filter({ hasText: "Change what it waits for" });
  // Another reason for the same wait does not make it anybody else's.
  await again.getByLabel("Why (optional)").fill("Both change it.");
  await expect(again.getByText("Saving starts nothing.", { exact: true })).toBeVisible();
  await again.getByRole("button", { name: "Do not wait for this" }).click();
  await expect(again.getByText("It waits for no other task.")).toBeFocused();
  await expect(again.getByText("Saving starts nothing.", { exact: true })).toBeVisible();
  await expect(again).toContainText("After that, no other task holds back Build, so you can start it.");
  await again.getByRole("button", SAVE).click();
  await expect(page.getByRole("region", { name: "Start Build" })).toBeVisible();
  expect(mock.task("t-late").waitedForBy).toEqual([]);
});

test("a list that cannot be is refused in the Host's words, and stays as the owner wrote it", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("tasks/t-logs");
  const form = await change(page);
  await pick(form, "Name branches the same way everywhere");
  await form.getByRole("button", SAVE).click();
  await expect(page.getByRole("region", { name: "What it waits for" })).toBeVisible();

  await page.goto(`${orchard.url}#/tasks/t-names`);
  const other = await change(page);
  await pick(other, "Keep long logs readable");
  const group = other.getByRole("group", { name: "Keep long logs readable" });
  await group.getByLabel("What waits").selectOption("Build");
  await group.getByLabel("Until").selectOption("Its flag is on for everyone");
  await other.getByRole("button", SAVE).click();
  await expect(other).toContainText("“Keep long logs readable” ships behind no flag, so nothing can wait for one.");
  await group.getByLabel("Until").selectOption("It is merged");
  await other.getByRole("button", SAVE).click();
  await expect(other).toContainText("None of these could ever start.");
  await expect(group.getByLabel("Until")).toHaveValue("merged");
  expect(mock.task("t-names").plan.waits).toEqual([]);
  await audit(page);
});

test("a list that changed meanwhile is shown, and the owner says which one counts", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("tasks/t-logs");
  const form = await change(page);
  await pick(form, "Refuse late saves from a stopped worker");
  await form.getByLabel("Why (optional)").fill("Mine");
  // Leaving the page and coming back loses nothing.
  await page.goto(`${orchard.url}#/work`);
  await expect(page.getByRole("heading", { level: 1, name: "All work" })).toBeVisible();
  waits(orchard, "t-logs", [{ on: "t-pays", until: "accepted", says: PAYS }], PAYS);
  mock.changed(["t-logs"]);
  await page.goto(`${orchard.url}#/tasks/t-logs`);
  const mine = await change(page, "Change what it waits for");
  const newer = mine.getByRole("group", { name: "Changed since you began" });
  await expect(newer).toContainText(PAYS);
  await expect(mine.getByLabel("Why (optional)")).toHaveValue("Mine");
  await expect(mine.getByRole("button", SAVE)).toHaveAttribute("aria-disabled", "true");
  await audit(page);
  await newer.getByRole("button", { name: "Go on with my list" }).click();
  await expect(newer).toHaveCount(0);
  await mine.getByRole("button", SAVE).click();
  await expect(page.getByRole("region", { name: "What it waits for" })).toContainText(LATE);
  expect(orchard.sent().at(-1)).toMatchObject({ body: { version: 1, waits: [{ on: "t-late" }] } });
});

test("the owner reads that a change of the waits ends what starts by itself", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = mock.task("t-logs");
  task.startsItself = { number: 1, accountId: "acc-claude", phaseIds: ["t-logs-review"], by: "Sam", at: new Date().toISOString(), holds: true, says: "" };
  task.startsBefore = { number: 1, holds: true };
  await orchard.open("tasks/t-logs");
  const form = await change(page);
  const note = form.getByText("Nothing of this task starts by itself after that, until you allow it again.");
  await expect(note).toHaveCount(0);
  await pick(form, "Refuse late saves from a stopped worker");
  await expect(note).toBeVisible();
  await form.getByRole("button", SAVE).click();
  await expect(page.getByText("It does not start by itself any more, because its flag or what it waits for changed.")).toBeVisible();
});

test("the search for a task finds words inside a title, tells the projects apart and offers nothing that is over", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.task("t-council").title = mock.task("t-late").title;
  mock.task("t-aside").stage = "dropped";
  await orchard.open("tasks/t-logs");
  const form = await change(page);
  await form.getByRole("button", { name: "Choose a task to wait for" }).click();
  const search = page.getByRole("dialog", { name: "Task to wait for" });
  await search.getByRole("combobox").fill("stopped late");
  await expect(search.getByRole("option")).toHaveText(["Refuse late saves from a stopped workerOrchard", "Refuse late saves from a stopped workerEngineering pack"]);
  await search.getByRole("combobox").fill("unfinished");
  await expect(search).toContainText("No open task fits.");
  await search.getByRole("combobox").fill("late engineering");
  await audit(page);
  await page.keyboard.press("Enter");
  const added = form.getByRole("group", { name: "Refuse late saves from a stopped worker in Engineering pack" });
  await expect(added.getByLabel("What waits")).toBeFocused();
  // The design is approved, so nothing can wait there any more.
  await expect(added.getByLabel("What waits").getByRole("option")).toHaveText(["Build", "Review", "Merging, which you do"]);
});

test("what another window changed around the list holds the tap", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = mock.task("t-logs");
  waits(orchard, "t-logs", [{ on: "t-pays", step: "designing", says: PAYS }]);
  task.plan.flag = "long-logs";
  await orchard.open("tasks/t-logs");
  const form = await change(page, "Change what it waits for");
  const save = form.getByRole("button", SAVE);
  const row = form.getByRole("group", { name: "Show who pays before every start" });
  await expect(row.getByLabel("What waits"), "a step that is over stays where it was set").toHaveValue("designing");
  await expect(form).toContainText("It ships behind the flag long-logs. That stays as it is.");
  await row.getByLabel("Why (optional)").fill("It comes first.");
  await expect(save).toHaveAttribute("aria-disabled", "false");
  const held = async (what: string) => {
    await expect(form).toContainText(`Changed while you were here: ${what}. Nothing was sent.`);
    await expect(save).toHaveAttribute("aria-disabled", "true");
    await form.getByRole("button", { name: "I read what changed" }).click();
    await expect(save).toHaveAttribute("aria-disabled", "false");
  };

  task.startsItself = { number: 1, accountId: "acc-claude", phaseIds: ["t-logs-review"], by: "Sam", at: new Date().toISOString(), holds: true, says: "" };
  task.startsBefore = { number: 1, holds: true };
  mock.changed(["t-logs"]);
  await held("what starts by itself");
  await expect(form).toContainText("Nothing of this task starts by itself after that, until you allow it again.");

  task.plan.flag = "logs-2";
  mock.changed(["t-logs"]);
  await held("the flag it ships behind, “long-logs” before and “logs-2” now");

  mock.task("t-pays").stage = "dropped";
  mock.changed(["t-pays"], ["prj-orchard"]);
  await held("that a task in this list was dropped");
  await expect(row).toContainText("This task was dropped. Whatever waits for it waits in vain.");
  await audit(page);
});

test("the Host refuses a list that cannot be before it compares it with another one", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("tasks/t-logs");
  const form = await change(page);
  await pick(form, "Refuse late saves from a stopped worker");
  mock.task("t-logs").plan.flag = "not a flag";
  mock.task("t-logs").plan.version = 7;
  await form.getByRole("button", SAVE).click();
  await expect(form).toContainText("What this task waits for has changed.");
  await form.getByRole("button", { name: "I read what changed" }).click();
  await form.getByRole("button", SAVE).click();
  await expect(form).toContainText("The name of a flag has letters, digits, dots, slashes, hyphens and underscores.");
});

// Guards tap, data: what a change of the waits starts and ends stands there first, and a lost answer says so
import type { Locator, Page } from "@playwright/test";
import type { Task, Wait } from "../../src/api/types.ts";
import { optional } from "../../mock/optional.ts";
import { about, audit, choices, dock, doing, expect, more, type Orchard, takes, tapRow, test } from "./orchard.ts";

/** What the Host would say. The mock does not have its rules yet. */
function waits(orchard: Orchard, id: string, list: (Partial<Wait> & Pick<Wait, "on">)[], says?: string): Task {
  const { mock } = orchard;
  const task = mock.task(id);
  const plan = list.map((one): Wait => ({ step: "phase", phase: "Build", until: "merged", reads: one.says ? "not_yet" : "reached", why: "", byOwner: false, notInBase: false, ...one }));
  task.plan = { ...task.plan, version: task.plan.version + 1, waits: plan, ...(says && { says }) };
  task.waits = plan.flatMap(({ on, until, says: line }) => (line === undefined ? [] : [{ on, until, says: line }]));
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
  const card = page.getByRole("region", { name: "Waits for this" });
  await expect(card.getByRole("listitem")).toHaveText([
    `${LATE} Why: “Its log is what gets long.” This counts as yours, so the Lead cannot loosen it.`, PAYS,
  ]);
  await expect(page.getByRole("main").getByText("Build waits until"), "each reason stands there once").toHaveCount(2);
  await card.getByText("1 thing that it waited for is there").click();
  await expect(card).toContainText("“List every journey in one index” is merged. Build waited for it. Why: “It lists them.”");
  await audit(page);

  await card.getByRole("link", { name: "Refuse late saves from a stopped worker" }).click();
  await expect(page).toHaveURL(/#\/tasks\/t-late$/);
  await expect(page.locator("#main header")).toContainText("Blocks 1 task");
  const others = (await about(page)).getByRole("definition").filter({ hasText: title });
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
  await takes(start, "Claude Code");
  await expect(start.getByText("1 thing that it waited for is there")).toBeVisible();
  await expect(page.getByRole("region", { name: "Waits for this" }), "the card for the start lists it").toHaveCount(0);
  await expect(start).not.toContainText("cannot see whether");

  const [build] = mock.task("t-logs").phaseDetails;
  build!.startsWithout = { says: UNSEEN, asksFirst: true };
  mock.changed(["t-logs"]);
  await expect(start.getByText(`${UNSEEN} ${HINT}`, { exact: true })).toBeVisible();
  await expect(dock(page)).toContainText("Changed while you were here: which merged code it may not get");
  await expect(dock(page).getByRole("button", { name: /^Start with/ })).toHaveAccessibleDescription(/Off until you have read what changed/);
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
  await expect(dock(page)).not.toContainText("Changed while you were here");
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
  await expect(dock(page)).toContainText("Changed while you were here: which merged code it may not get");
  await audit(page);
});

test("phases that start by themselves say what they start without, and whether they ask first", async ({ page, orchard }) => {
  const { mock } = orchard;
  waits(orchard, "t-logs", [{ on: "t-index" }]);
  mock.world.accounts.find((a) => a.id === "acc-claude")!.budget = "no_limit";
  const [build, review] = mock.task("t-logs").phaseDetails;
  await orchard.open("tasks/t-logs");
  const form = await more(page, "Let phases start by themselves…");
  await takes(form, "Claude Code");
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
  const card = (await about(page)).getByRole("definition").filter({ hasText: "2 things that" });
  await card.getByText("2 things that it does not wait for any more").click();
  await expect(card.getByRole("listitem")).toHaveText([
    "Build no longer waits until “Refuse late saves from a stopped worker” is merged.", `Merging no longer waits until “${mock.task("t-guide").title}” is approved.`,
  ]);
  await expect(card.getByText("that it waited for")).toHaveCount(0);
});

test("a finished task does not list what it waited for", async ({ page, orchard }) => {
  waits(orchard, "t-index", [{ on: "t-late", says: LATE }]);
  await orchard.open("tasks/t-index");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Waits for this" })).toHaveCount(0);
});

/** Opens the list of waits of a task to change it. */
const change = async (page: Page, name?: string) => {
  if (name) return more(page, `${name}…`);
  await (await choices(page, "Let it wait for another task…")).getByRole("option", { name: "Set the step and the point yourself…" }).click();
  await expect(doing(page)).toBeVisible();
  return doing(page);
};
/** Takes one of a few from a field that opens a menu. */
const take = async (field: Locator, name: string) => {
  await field.click();
  await tapRow(field.page().getByRole("menuitemradio", { name, exact: true }));
  await expect(field).toHaveText(name);
};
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
  await expect(first.getByLabel("What waits")).toHaveText("Build");
  await expect(first.getByLabel("Until")).toHaveText("It is merged");
  await take(first.getByLabel("Until"), "It is accepted");
  await first.getByLabel("Why (optional)").fill(" Both change the log. ");
  await expect(form).toContainText("so the Lead cannot loosen it. Saving starts nothing.");
  await audit(page);
  await form.getByRole("button", SAVE).click();
  await expect.poll(() => orchard.sent().at(-1)).toMatchObject({ path: "/api/tasks/t-logs/waits", body: { version: 0, waits: [{ on: "t-late", step: "phase", phase: "Build", until: "accepted", why: "Both change the log." }] } });

  const says = "Build waits until “Refuse late saves from a stopped worker” is accepted.";
  await expect(page.getByRole("region", { name: "Waits for this" }).getByRole("listitem")).toHaveText(`${says} Why: “Both change the log.” This counts as yours, so the Lead cannot loosen it.`);
  await expect(page.getByRole("region", { name: "Start Build" })).toHaveCount(0);
  expect(mock.task("t-late").waitedForBy).toEqual(["t-logs"]);

  // Without the wait it can start again.
  const again = await change(page, "Change what it waits for");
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

test("a phase that starts by itself says which merge it waits for", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = mock.task("t-logs");
  await orchard.open("tasks/t-logs");
  const form = await change(page);
  await pick(form, "Refuse late saves from a stopped worker");
  await form.getByRole("button", SAVE).click();
  await expect(page.getByRole("region", { name: "Waits for this" })).toBeVisible();
  // Another list would take back what the owner approved, so that comes after it.
  task.startsItself = { number: 1, accountId: "acc-codex", phaseIds: task.phaseDetails.map((p) => p.id), by: "Drew", at: "2026-12-21T09:00:00Z", holds: true, tries: 0, triesUsed: 0, says: "" };
  mock.changed(["t-logs"], []);
  const itself = page.getByRole("region", { name: "Starts by itself", exact: true });
  await expect(itself).toContainText("Build starts by itself with Codex once “Refuse late saves from a stopped worker” is merged. Then Review does too, as soon as it can.");
});

test("a later phase that waits for a merge is said to go on without the merged code", async ({ page, orchard }) => {
  await orchard.open("tasks/t-logs");
  const form = await change(page);
  await pick(form, "Refuse late saves from a stopped worker");
  const row = form.getByRole("group", { name: "Refuse late saves from a stopped worker" });
  const says = row.getByText("Review goes on from the work before it. If that does not have the merged code, you read so beside Start, and it does not start by itself.");
  await expect(row.getByLabel("Until")).toHaveText("It is merged");
  await expect(says).toHaveCount(0);
  await take(row.getByLabel("What waits"), "Review");
  await expect(says).toBeVisible();
  await audit(page);
  await take(row.getByLabel("Until"), "It is accepted");
  await expect(says).toHaveCount(0);
  await take(row.getByLabel("Until"), "It is done: merged, and on for everyone if it has a flag");
  await expect(says).toBeVisible();
  await take(row.getByLabel("What waits"), "Merging, which you do");
  await expect(says).toHaveCount(0);
});

test("a list that cannot be is refused in the Host's words, and stays as the owner wrote it", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("tasks/t-logs");
  const form = await change(page);
  await pick(form, "Name branches the same way everywhere");
  await form.getByRole("button", SAVE).click();
  await expect(page.getByRole("region", { name: "Waits for this" })).toBeVisible();

  await page.goto(`${orchard.url}#/tasks/t-names`);
  const other = await change(page);
  await pick(other, "Keep long logs readable");
  const group = other.getByRole("group", { name: "Keep long logs readable" });
  await take(group.getByLabel("What waits"), "Build");
  await take(group.getByLabel("Until"), "Its flag is on for everyone");
  await other.getByRole("button", SAVE).click();
  await expect(other).toContainText("“Keep long logs readable” ships behind no flag, so nothing can wait for one.");
  await take(group.getByLabel("Until"), "It is merged");
  await other.getByRole("button", SAVE).click();
  await expect(other).toContainText("None of these could ever start.");
  await expect(group.getByLabel("Until")).toHaveText("It is merged");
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
  await expect(page.getByRole("region", { name: "Waits for this" })).toContainText(LATE);
  expect(orchard.sent().at(-1)).toMatchObject({ body: { version: 1, waits: [{ on: "t-late" }] } });
});

test("the owner reads that a change of the waits ends what starts by itself", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = mock.task("t-logs");
  task.startsItself = { number: 1, accountId: "acc-claude", phaseIds: ["t-logs-review"], by: "Sam", at: new Date().toISOString(), holds: true, tries: 0, triesUsed: 0, says: "" };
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

/** Accepted and not merged, as far as anybody said. */
function accepted(orchard: Orchard, flag?: string): Task {
  const task = orchard.mock.task("t-index");
  task.stage = "on_its_way";
  task.plan = { ...task.plan, words: [], ...(flag !== undefined && { flag }) };
  return task;
}

test("the owner says that a result is merged, which frees what waits for it", async ({ page, orchard }) => {
  const { mock } = orchard;
  accepted(orchard);
  await orchard.open("tasks/t-logs");
  const form = await change(page);
  await pick(form, "List every journey in one index");
  await form.getByRole("button", SAVE).click();
  const waits = page.getByRole("region", { name: "Waits for this" });
  await expect(waits).toContainText("Orchard cannot see whether “List every journey in one index” is merged. Say so once it is true.");
  await waits.getByRole("link", { name: "List every journey in one index" }).click();

  const merged = page.getByRole("region", { name: "Is it merged?" });
  await expect(merged).toContainText("Nobody said so yet.");
  await merged.getByText("Say it by hand").click();
  const say = merged.getByRole("button", { name: "Say so" });
  await expect(say).toHaveAttribute("aria-disabled", "true");
  await expect(merged.getByRole("radio")).toHaveCount(2);
  await expect(merged).not.toContainText("Agents may start");
  await merged.getByRole("radio", { name: "It is merged" }).check();
  const warning = merged.getByText("Agents may start right after this.").locator("../..");
  await expect(warning.getByRole("listitem")).toHaveText(/^Keep long logs readable\. .*Orchard cannot see whether “List every journey in one index” is merged\./);
  await expect(warning.getByRole("link")).toHaveAttribute("href", "#/tasks/t-logs");
  await expect(merged).toContainText("It holds until you or the base branch says no after this.");
  await merged.getByLabel("Note (optional)").fill("Squashed as 4711");
  await audit(page);
  await say.click();
  await expect.poll(() => orchard.sent().at(-1)).toMatchObject({ path: "/api/tasks/t-index/points", body: { resultId: "res-index-r", newest: 0, point: "merged", reached: true, note: "Squashed as 4711" } });
  await expect(merged).toContainText(/You: merged, .+“Squashed as 4711”/);
  await expect(page.locator("#main header [data-slot=standing]")).toHaveText(/^Done/);
  expect(mock.task("t-logs").plan.waits[0]).toMatchObject({ reads: "reached", notInBase: true });

  await page.goto(`${orchard.url}#/tasks/t-logs`);
  await expect(page.getByRole("region", { name: "Start Build" })).toContainText(`${UNSEEN} ${HINT}`);
});

test("before the tap the page says what one word sets and which no it overrules", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = accepted(orchard, "journey-index");
  const at = new Date().toISOString();
  const word = { resultId: "res-index-r", at, readAt: at, proof: "" };
  task.plan.words = [
    { ...word, number: 5, by: "repository", point: "merged", reached: false, fresh: true, proof: "Reverted in 88aa" },
    { ...word, number: 6, by: "connector", name: "Flags", flag: "journey-index", point: "flag_some", reached: true, fresh: false, onFor: "10%" },
    // About a flag that it had before, so it counts for nothing.
    { ...word, number: 7, by: "connector", name: "Flags", flag: "old-name", point: "flag_everyone", reached: false, fresh: true },
  ];
  await orchard.open("tasks/t-index");
  const merged = page.getByRole("region", { name: "Is it merged and on?" });
  await expect(merged).toContainText(/The base branch: not merged, .+“Reverted in 88aa”/);
  await expect(merged).toContainText(/Flags: on for some people, 10%, .+Until it is read again, this does not count\./);
  await expect(merged).toContainText("Counts as not merged.");
  await expect(merged).toContainText("Does not count as on for some people now.");
  await expect(merged.getByText("Nobody said so yet.")).toHaveCount(1);
  await merged.getByText("Say it by hand").click();
  await expect(merged.getByRole("radio")).toHaveCount(6);
  await merged.getByRole("radio", { name: "It is on for everyone", exact: true }).check();
  await expect(merged).toContainText("With this you also say that it is merged and on for some people.");
  const overrules = merged.getByText("This overrules:").locator("../..");
  await expect(overrules.getByRole("listitem")).toHaveText(/^The base branch: not merged/);
  await audit(page);

  // Another word arrives, so the owner looks again.
  task.plan.words.push({ ...word, number: 8, by: "connector", name: "Flags", flag: "journey-index", point: "flag_everyone", reached: false, fresh: true });
  mock.changed(["t-index"]);
  await expect(merged).toContainText("Changed while you were here: what is known about it");
  await expect(overrules.getByRole("listitem")).toHaveCount(2);
  await merged.getByRole("button", { name: "I read what changed" }).click();
  await merged.getByRole("button", { name: "Say so" }).click();
  await expect(page.locator("#main header [data-slot=standing]")).toHaveText(/^Done/);
  expect(orchard.sent().at(-1)).toMatchObject({ body: { flag: "journey-index", newest: 8, point: "flag_everyone", reached: true } });

  // What the owner said themselves is no news to them.
  await expect(merged.getByRole("heading", { name: "Is it merged and on?" })).toBeFocused();
  await expect(merged.getByRole("group", { name: "What changed" })).toHaveCount(0);
  await expect(merged.getByRole("button", { name: "Say so" })).toHaveAccessibleDescription("Choose what is so.");
  await merged.getByRole("radio", { name: "It is not on for everyone" }).check();
  await expect(merged).toContainText("It holds until you say yes here, also if the base branch says yes.");
  await merged.getByRole("button", { name: "Say so" }).click();
  await expect(page.locator("#main header [data-slot=standing]")).not.toHaveText(/^Done/);
});

test("if sources contradict each other, the page says first which one counts", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = accepted(orchard, "journey-index");
  const at = new Date().toISOString();
  const word = { resultId: "res-index-r", at, readAt: at, proof: "", fresh: true };
  const commit = "a1b2c3d4".repeat(5);
  task.plan.words = [
    { ...word, number: 2, by: "repository", point: "merged", reached: true, proof: `next at ${"0f9e8d7c".repeat(5)} has ${commit}` },
    { ...word, number: 3, by: "owner", name: "Drew", point: "merged", reached: false },
    { ...word, number: 4, by: "connector", name: "Flags", flag: "journey-index", point: "flag_some", reached: true },
  ];
  await orchard.open("tasks/t-index");
  const merged = page.getByRole("region", { name: "Is it merged and on?" });
  await expect(merged).toContainText("Counts as not merged. A no holds until whoever said it says yes, or you do.");
  await expect(merged).toContainText("“next at 0f9e8d7 has a1b2c3d”");
  await expect(merged).toContainText("Counts as on for some people. What waits for this waits all the same, because it does not count as merged.");
  await audit(page);
  task.plan.words.push({ ...word, number: 5, by: "owner", name: "Drew", point: "merged", reached: true });
  mock.changed(["t-index"]);
  await expect(merged).toContainText("Counts as merged.");
  await expect(merged).not.toContainText("waits all the same");
});

test("only what is on screen about an accepted result holds the owner's word, and so does a task that begins to wait", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = accepted(orchard);
  const at = new Date().toISOString();
  const word = { at, readAt: at, proof: "", fresh: true, by: "repository" as const, point: "merged" as const };
  await orchard.open("tasks/t-logs");
  await expect(page.getByRole("region", { name: "Start Build" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Is it merged?" }), "not every phase is accepted").toHaveCount(0);
  await page.goto(`${orchard.url}#/tasks/t-index`);
  const merged = page.getByRole("region", { name: "Is it merged?" });
  await merged.getByText("Say it by hand").click();
  await merged.getByRole("radio", { name: "It is merged" }).check();
  await merged.getByLabel("Note (optional)").fill("Squashed");
  const say = merged.getByRole("button", { name: "Say so" });
  const news = merged.getByRole("group", { name: "What changed" });

  // A word about an older result is not on screen, but the Host wants its number.
  task.plan.words.push({ ...word, number: 7, resultId: "res-older", reached: true });
  task.title = "Index the journeys";
  const read = page.waitForResponse("**/api/tasks/t-index");
  mock.changed(["t-index"]);
  await read;
  await expect(page.getByRole("heading", { name: task.title, exact: true })).toBeVisible();
  await expect(news).toHaveCount(0);

  const other = mock.task("t-logs");
  task.waitedForBy = ["t-logs"];
  other.waits = [{ on: "t-index", until: "merged", says: "Build waits until “List every journey in one index” is merged." }];
  mock.changed(["t-index", "t-logs"]);
  await expect(news).toContainText("the tasks that wait for this one");
  await expect(say).toHaveAttribute("aria-disabled", "true");
  await news.getByRole("button", { name: "I read what changed" }).click();

  // The result is another one now. The choice stays to be read again, and the note is not taken for this one.
  const last = task.phaseDetails.at(-1)!;
  last.result = { ...last.result!, id: "res-index-new" };
  mock.changed(["t-index"]);
  await expect(news).toContainText("the accepted result");
  await expect(merged.getByRole("radio", { name: "It is merged" })).toBeChecked();
  await expect(merged).toContainText("You wrote this for something that changed since.");
  await news.getByRole("button", { name: "I read what changed" }).click();
  await merged.getByRole("button", { name: "Use it here" }).click();

  // The page has not heard of this one yet, so the Host refuses.
  task.plan.words.push({ ...word, number: 8, resultId: "res-index-new", reached: false });
  await say.click();
  await expect(page.getByRole("alert")).toContainText("What is known about this task has changed.");
  await news.getByRole("button", { name: "I read what changed" }).click();
  await say.click();
  await expect(merged).toContainText(/You: merged, .+“Squashed”/);
  expect(orchard.sent().map(({ body }) => body.newest)).toEqual([7, 8]);
});

test("a word whose answer was lost is recognized, and nothing says that it is not known", async ({ page, orchard }) => {
  const { mock } = orchard;
  accepted(orchard);
  await orchard.open("tasks/t-index");
  const merged = page.getByRole("region", { name: "Is it merged?" });
  await merged.getByText("Say it by hand").click();
  await merged.getByRole("radio", { name: "It is merged" }).check();
  await merged.getByLabel("Note (optional)").fill("Squashed");
  mock.loseAnswers = true;
  await merged.getByRole("button", { name: "Say so" }).click();
  await expect(merged).toContainText(/You: merged, .+“Squashed”/);
  mock.loseAnswers = false;
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(merged.getByRole("group", { name: "What changed" })).toHaveCount(0);
  await expect(merged.getByLabel("Note (optional)")).toHaveValue("");
  await expect(merged.getByRole("heading", { name: "Is it merged?" })).toBeFocused();
  // The browser itself repeats a request whose connection broke.
  expect(new Set(orchard.sent().map(({ body }) => body.requestId)).size).toBe(1);
});

test("the focus stays on the task if the result is taken back while the owner writes about it", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = accepted(orchard);
  await orchard.open("tasks/t-index");
  const merged = page.getByRole("region", { name: "Is it merged?" });
  await merged.getByText("Say it by hand").click();
  await merged.getByLabel("Note (optional)").fill("Squashed");
  task.stage = "open";
  task.phaseDetails.at(-1)!.status = "result";
  mock.changed(["t-index"]);
  await expect(merged).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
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
  await expect(search.getByRole("option")).toHaveText(["ORC-2 Refuse late saves from a stopped worker Orchard", "EP-1 Refuse late saves from a stopped worker Engineering pack"]);
  await search.getByRole("combobox").fill("unfinished");
  await expect(search).toContainText("No open task fits.");
  await search.getByRole("combobox").fill("late engineering");
  await audit(page);
  await page.keyboard.press("Enter");
  const added = form.getByRole("group", { name: "Refuse late saves from a stopped worker in Engineering pack" });
  await expect(added.getByLabel("What waits")).toBeFocused();
  // The design is approved, so nothing can wait there any more.
  await added.getByLabel("What waits").click();
  await expect(page.getByRole("menuitemradio")).toHaveText(["Build", "Review", "Merging, which you do"]);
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
  await expect(row.getByLabel("What waits"), "a step that is over stays where it was set").toHaveText("Writing the brief");
  await expect(form).toContainText("It ships behind the flag long-logs. That stays as it is.");
  await row.getByLabel("Why (optional)").fill("It comes first.");
  await expect(save).toHaveAttribute("aria-disabled", "false");
  const held = async (what: string) => {
    await expect(form).toContainText(`Changed while you were here: ${what}. Nothing was sent.`);
    await expect(save).toHaveAttribute("aria-disabled", "true");
    await form.getByRole("button", { name: "I read what changed" }).click();
    await expect(save).toHaveAttribute("aria-disabled", "false");
  };

  task.startsItself = { number: 1, accountId: "acc-claude", phaseIds: ["t-logs-review"], by: "Sam", at: new Date().toISOString(), holds: true, tries: 0, triesUsed: 0, says: "" };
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

test("a wait at a step that was left out keeps its place, and no other wait can take that step", async ({ page, orchard }) => {
  const task = optional(orchard.mock);
  task.design.publication = { number: 1, revision: 1, by: "Drew", at: new Date().toISOString() };
  waits(orchard, "t-guide", [{ on: "t-late", phase: "Switch it on", reads: "not_yet" }, { on: "t-pays", until: "accepted", says: PAYS }], PAYS);
  await orchard.open("tasks/t-guide");
  const form = await change(page, "Change what it waits for");
  const out = form.getByRole("group", { name: "Refuse late saves from a stopped worker" });
  const on = form.getByRole("group", { name: "Show who pays before every start" });
  await expect(out.getByLabel("What waits")).toHaveText("Switch it on (left out)");
  await audit(page);
  await on.getByLabel("What waits").click();
  await expect(page.getByRole("menuitemradio")).toHaveText(["Build", "Review", "Merging, which you do"]);
  await page.keyboard.press("Escape");
  await take(on.getByLabel("What waits"), "Review");
  // It comes after the step that the task is at, so it does not hold that one back.
  await expect(form).toContainText("After that, no other task holds back Build, so you can start it.");
});

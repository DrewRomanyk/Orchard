// Guards tap: going on without a review is the owner's own tap
import type { Page } from "@playwright/test";
import { audit, dock, expect, more, pick, standing, startLater, step, test, type Orchard } from "./orchard.ts";

const NAME = "Go on without Review";
const BACK = "Bring Review back";

/** What the menu of the task offers. */
async function offered(page: Page): Promise<string[]> {
  await page.getByRole("button", { name: "More about this task" }).click();
  await expect(page.getByRole("menu")).toBeVisible();
  const names = await page.getByRole("menuitem").allTextContents();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  return names;
}

/** Another task that waits for this one. */
const waits = (mock: Orchard["mock"], on: string, until: "accepted" | "merged", id = "t-logs") => {
  const says = `Build waits until “${mock.task(on).title}” is ${until}.`;
  Object.assign(mock.task(id), { waits: [{ on, until, says }] });
  mock.task(id).plan.waits = [{ on, step: "phase", phase: "Build", until, why: "", byOwner: true, reads: "not_yet", notInBase: false, says }];
  mock.task(on).waitedForBy.push(id);
};

/** A task whose change is accepted and whose review has not begun. Another one waits until it is accepted. */
function changed({ mock }: Orchard) {
  mock.project("prj-orchard").upstream = { host: "github.com", repository: "tide/timer", branch: "next", readAt: "2026-12-21T09:00:00Z" };
  const task = mock.task("t-index");
  task.stage = "open";
  task.plan.words = [];
  const review = task.phaseDetails.at(-1)!;
  review.status = "ready";
  delete review.result;
  delete review.save;
  task.waitedForBy = [];
  waits(mock, task.id, "accepted");
  return task;
}

test("the owner goes on without a review, and it is said wherever the task counts as accepted", async ({ page, orchard }) => {
  const task = changed(orchard);
  await orchard.open("tasks/t-index");
  const part = await more(page, `${NAME}…`);
  await expect(part).toContainText("No agent does Review. The task then counts as accepted with the result of Build at");
  await expect(part).toContainText("Agents may start right after this.");
  await expect(part.getByRole("listitem")).toHaveText([/^Keep long logs readable\. Build waits until/]);
  await expect(part.getByRole("link", { name: "Keep long logs readable" })).toHaveAttribute("href", /tasks\/t-logs/);
  await audit(page);

  await part.getByRole("button", { name: NAME }).click();
  await expect.poll(() => orchard.sent().at(-1)).toMatchObject({ path: "/api/tasks/t-index/leave-out", body: { rest: { publication: 1, resultId: task.phaseDetails[0]!.result!.id, phaseIds: ["t-index-review"] } } });
  // Above the title, and at its step. The focus is at the top, where both stand.
  await expect(standing(page)).toContainText("Accepted, without Review: pull request to open");
  await expect(step(page, "Review")).toHaveText(/, left out$/);
  await expect(page.locator("#main h1")).toBeFocused();
  await audit(page);

  await expect(page.getByRole("region", { name: "What is asked of you" })).toContainText("It is accepted, without Review. Its pull request waits for you to open it.");
  const back = await more(page, `${BACK}…`);
  await expect(back).toContainText("Whatever waits until this task is accepted waits again.");
  await back.getByRole("button", { name: "Bring it back" }).click();
  await expect(standing(page)).toContainText("Ready to continue");
  await expect(step(page, "Review")).toHaveText(/, needs you$/);

  await (await more(page, `${NAME}…`)).getByRole("button", { name: NAME }).click();
  const card = page.getByRole("region", { name: "Pull request" });
  // The sign above the title says that already.
  await expect(standing(page)).toContainText("Accepted, without Review");
  await expect(card).not.toContainText("Accepted, without Review");
  const proposed = await card.getByLabel("Text", { exact: true }).inputValue();
  await card.getByLabel("Text", { exact: true }).fill("Mine");
  await expect(card).toContainText("Accepted, without Review. Not noted in the text.");
  await card.getByLabel("Text", { exact: true }).fill(proposed);
  await expect(card).not.toContainText("Accepted, without Review");
  await expect(card.getByLabel("Text", { exact: true })).toHaveValue(/\*\*Not done:\*\* Review\. The owner went on without them\./);
  await dock(page).getByRole("button", { name: "Open pull request" }).click();
  await expect(card).toContainText("Opening on tide/timer…");
  orchard.mock.sent(task);
  // It went out like this, so nobody brings it back. That it was the owner's choice stands with the other facts.
  await expect(step(page, "Pull request")).toHaveAttribute("aria-current", "step");
  expect(await offered(page)).not.toContain(`${BACK}…`);
  await page.getByText("Details", { exact: true }).click();
  await expect(page.getByRole("definition").filter({ hasText: /^Review, / })).toBeVisible();
});

test("a worker that starts meanwhile takes the way on away", async ({ page, orchard }) => {
  const task = changed(orchard);
  await orchard.open("tasks/t-index");
  await more(page, `${NAME}…`);
  task.phaseDetails.at(-1)!.status = "working";
  orchard.mock.changed([task.id], [task.projectId]);
  await expect(page.getByRole("button", { name: NAME })).toHaveCount(0);
});

test("one more task that waits holds the tap until it was read", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = changed(orchard);
  task.waitedForBy = [];
  waits(mock, task.id, "merged");
  await orchard.open("tasks/t-index");
  const part = await more(page, `${NAME}…`);
  await expect(part).toContainText("These tasks wait for more than that. From then on Orchard looks whether this one is merged");
  waits(mock, task.id, "accepted", "t-council");
  mock.changed([task.id, "t-council"]);
  const news = part.getByRole("group", { name: "What changed" });
  await expect(news).toContainText("the tasks that wait for this one");
  await expect(part).toContainText("Agents may start right after this.");
  await expect(part.getByRole("button", { name: NAME })).toHaveAttribute("aria-disabled", "true");
  await news.getByRole("button", { name: "I read what changed" }).click();
  await part.getByRole("button", { name: NAME }).click();
  await expect(standing(page)).toContainText("Accepted, without Review");
});

/** It is so when the page opens. */
function left(orchard: Orchard) {
  const task = changed(orchard);
  const review = task.phaseDetails.at(-1)!;
  review.status = "left_out";
  task.leftOut = { id: "left-1", phaseIds: [review.id], by: "Drew", at: "2026-12-21T09:00:00Z", sent: false };
  task.stage = "on_its_way";
  return { task, review };
}

test("reopening says that the phases come back, and a note does not wait for a worker", async ({ page, orchard }) => {
  const { task, review } = left(orchard);
  task.startsBefore = { number: 1, holds: false };
  review.waiting = [{ id: "m-note", kind: "note", text: "Look at the links.", at: "2026-12-21T09:00:00Z" }];
  await orchard.open(`tasks/t-index?phase=${review.id}`);
  await expect(page.getByText("Only if this phase comes back, its next worker gets this")).toBeVisible();
  await expect(page.getByText("Waiting for the next worker")).toHaveCount(0);
  await expect(await more(page, `${BACK}…`)).toContainText("Nothing starts by itself with that, also not what you let start before.");

  await orchard.open("tasks/t-index?phase=t-index-build");
  const reopens = await more(page, "Reopen Build…");
  await expect(reopens.getByText("You went on without Review. That was for the work you accepted, so reopening brings it back.")).toBeVisible();
  await reopens.getByLabel("What should change?").fill("Add the new journey.");
  await reopens.getByRole("button", { name: "Reopen Build" }).click();
  await expect.poll(() => orchard.sent().at(-1)).toMatchObject({ path: "/api/phases/t-index-build/reopen", body: { leftOut: "left-1" } });
  await expect(page.getByRole("list", { name: "The way of this task" })).not.toContainText("left out");
});

test("approving another design says that the phases come back", async ({ page, orchard }) => {
  const { task } = left(orchard);
  const { latest } = task.design;
  const next = { ...latest, number: latest.number + 1, text: `${latest.text}\n\n## More\n\nAlso the old ones.\n` };
  Object.assign(task.design, { latest: next, edit: { closes: [], protectedSections: [], otherSections: ["More"] } });
  await orchard.open("tasks/t-index?show=design");
  const card = page.getByRole("region", { name: `Approve r${next.number}` });
  await expect(card).toContainText("You went on without Review. That was for the brief before this one, so approving brings it back.");
  await (await startLater(page)).click();
  await expect.poll(() => orchard.sent().at(-1)).toMatchObject({ path: "/api/tasks/t-index/approve", body: { leftOut: "left-1" } });
  await expect(page.getByRole("list", { name: "The way of this task" })).not.toContainText("left out");
});

test("it is said where others waited for it, and nothing comes back after a merge", async ({ page, orchard }) => {
  const { mock } = orchard;
  const { task } = left(orchard);
  const initiative = mock.initiatives.find(({ tasks }) => tasks.includes(task.id))!;
  const wait = mock.task("t-logs").plan.waits[0]!;
  delete wait.says;
  wait.reads = "reached";
  mock.task("t-logs").waits = [];
  await orchard.open("tasks/t-logs");
  await page.getByText("1 thing that it waited for is there").click();
  await expect(page.getByText("is accepted, without Review. Build waited for it.")).toBeVisible();

  await orchard.open(`initiatives/${initiative.id}`);
  await pick(page, "Complete it");
  await expect(page.getByText("You accepted it, without Review.")).toBeVisible();

  const resultId = task.phaseDetails[0]!.result!.id;
  // Nobody can read it now, and it stays merged.
  task.plan.words = [{ number: 7, by: "repository", point: "merged", reached: true, resultId, proof: "", at: "2026-12-21T09:00:00Z", readAt: "2026-12-21T09:00:00Z", fresh: false }];
  await orchard.open("tasks/t-index");
  await expect(step(page, "Review")).toHaveText(/, left out$/);
  expect(await offered(page), "it is merged like this").not.toContain(`${BACK}…`);
});

test("nobody accepts or tries what a phase that was left out had proposed", async ({ page, orchard }) => {
  const { task, review } = left(orchard);
  const { decision: _, ...result } = task.phaseDetails[0]!.result!;
  review.result = { ...result, id: "res-old" };
  await orchard.open(`tasks/t-index?phase=${review.id}`);
  const card = page.getByRole("region", { name: "Result of Review" });
  await expect(card).toContainText("You went on without this phase, so nobody decides about this any more.");
  await expect(page.getByRole("main").getByRole("button", { name: /^(Accept|Ask for changes|Try it)/ })).toHaveCount(0);
  await expect(card.getByRole("region", { name: "Try it yourself" })).toHaveCount(0);
});

test("a step with nothing but edits set aside never says that it saved nothing, and the details stay with what was made", async ({ page, orchard }) => {
  const { task, review } = left(orchard);
  const build = task.phaseDetails[0]!;
  const run = build.run ?? build.history[0]!;
  Object.assign(review, { save: undefined, result: undefined, run: undefined, waiting: [], history: [{ ...structuredClone(run), generation: 1, setAside: { ref: "refs/orchard/aside/t-index-review/1", files: 1 } }] });
  await orchard.open("tasks/t-index");
  const changes = page.getByRole("region", { name: "Changes", exact: true });
  const step = changes.getByRole("listitem").filter({ has: page.getByRole("link", { name: "Set aside from worker 1 1 file" }) }).first();
  await expect(step).toContainText("ReviewLeft out");
  await changes.getByText("Details", { exact: true }).last().click();
  await expect(changes).toContainText(`Commit${build.result!.commit.slice(0, 7)}`);

  // An earlier step was reopened. What this one had saved counts no more, and only its last edits are still here.
  review.status = "ready";
  delete task.leftOut;
  orchard.mock.changed([task.id]);
  await expect(step).toContainText("ReviewSet aside");
  await expect(step).toContainText("These edits are set aside as unfinished, and no other worker gets them.");
  await expect(step).not.toContainText(/saved/i);

  // The owner interrupted that worker, and its agent went on with them.
  review.history[0]!.setAside!.takenBy = 2;
  orchard.mock.changed([task.id]);
  await expect(step).toContainText("These edits are set aside as unfinished. Worker 2 went on with the edits of worker 1.");
  await expect(step).not.toContainText("no other worker");
});

for (const approve of [true, false]) test(`permissions are proposed until the owner ${approve ? "approves the design" : "brings work back"}`, async ({ page, orchard }) => {
  const { task } = left(orchard);
  orchard.mock.artifacts.fill();
  const pull = orchard.mock.artifacts.get("art-pull");
  const link = pull.links[0]!;
  link.taskId = task.id;
  link.access = { shown: "offered", comment: true, change: false };
  const other = orchard.mock.artifacts.get("art-flag");
  other.title = pull.title;
  const another = other.links[0]!;
  another.taskId = task.id;
  another.access = { shown: "second", change: false };
  if (approve) {
    const { latest } = task.design;
    const next = { ...latest, number: latest.number + 1, text: `${latest.text}\n\n## More\n\nAlso the old ones.\n` };
    Object.assign(task.design, { latest: next, edit: { closes: [], protectedSections: [], otherSections: ["More"] } });
  }
  await orchard.open(approve ? "tasks/t-index?show=design" : "tasks/t-index");
  const card = approve ? page.getByRole("region", { name: /^Approve r/ }) : await more(page, `${BACK}…`);
  const approveLater = approve ? await startLater(page) : undefined;
  const choices = card.getByRole("group", { name: `${pull.title} ${pull.theirs}`, exact: true });
  const comment = choices.getByRole("checkbox", { name: "Comment" });
  await expect(choices.getByText("A comment can also start a bot that listens to it.")).toBeVisible();
  const second = card.getByRole("group", { name: `${other.title} ${other.theirs}`, exact: true });
  await expect(second.getByRole("checkbox", { name: "Change" })).not.toBeChecked();
  await expect(comment).toBeChecked();
  await comment.uncheck();
  link.access.shown = "read-again";
  orchard.mock.changed([task.id]);
  const changed = page.getByRole("button", { name: "I read what changed" });
  await expect(changed.first()).toBeVisible();
  await changed.first().click();
  await expect(comment).not.toBeChecked();
  await expect(choices).toContainText(pull.theirs);
  await choices.getByRole("checkbox", { name: "Change" }).check();
  expect(orchard.sent()).toHaveLength(0);
  if (approveLater) await approveLater.click();
  else await card.getByRole("button", { name: "Bring it back" }).click();
  await expect.poll(() => orchard.sent().at(-1)).toMatchObject({
    path: `/api/tasks/t-index/${approve ? "approve" : "bring-back"}`,
    body: { leftOut: "left-1", access: expect.arrayContaining([{ linkId: link.id, shown: "read-again", comment: false, change: true }, { linkId: another.id, shown: "second", change: false }]) },
  });
});

test("going on without Review sends the displayed effects and ignores merge progress", async ({ page, orchard }) => {
  const task = changed(orchard);
  const merge = { fact: { kind: "merge" as const, target: "tide/timer#42", later: false, then: [] }, says: "It merges by itself once 2 people have approved." };
  const open = { fact: { kind: "open" as const, target: "tide/timer", later: false, then: [] }, says: "Can open a pull request and merge it when your rule’s other conditions are met.", rules: ["Merge after the release."] };
  task.afterEnding = { endsWith: task.phaseDetails[0]!.result!.id, accept: [merge, open], onlyAccept: [merge], send: [], sendDraft: [], hasWork: false, nothing: "" };
  await orchard.open("tasks/t-index");
  const part = await more(page, `${NAME}…`);
  await expect(part.getByRole("list", { name: "After you go on" })).toContainText(open.says);
  const anyway = part.getByRole("list", { name: "Happens anyway" });
  await expect(anyway).toContainText(merge.says);
  await part.getByText("View rule").click();
  await expect(part).toContainText(open.rules[0]!);
  merge.says = "The merge is in progress.";
  orchard.mock.changed([task.id]);
  await expect(anyway).toContainText(merge.says);
  await part.getByRole("button", { name: NAME }).click();
  await expect.poll(() => orchard.sent().at(-1)).toMatchObject({ path: "/api/tasks/t-index/leave-out", body: { effects: [merge.fact, open.fact] } });
});

test("a merge that needs this acceptance is not listed as happening anyway", async ({ page, orchard }) => {
  const task = changed(orchard);
  const merge = {
    fact: { kind: "merge" as const, target: "a7@head", later: false, then: [{ action: "merge", shown: "rule", conditions: [] }] },
    says: "Your acceptance counts as the review. Orchard will merge it automatically.",
  };
  task.afterEnding = { endsWith: task.phaseDetails[0]!.result!.id, accept: [merge], onlyAccept: [merge], send: [], sendDraft: [], hasWork: true, nothing: "Accepting sends nothing." };
  await orchard.open("tasks/t-index");
  const part = await more(page, `${NAME}…`);
  await expect(part.getByRole("list", { name: "After you go on" })).toContainText(merge.says);
  await expect(part.getByText("Happens anyway")).toHaveCount(0);
  await expect(part.getByText("Accepting sends nothing.")).toHaveCount(0);
  await part.getByRole("button", { name: NAME }).click();
  await expect.poll(() => orchard.sent().at(-1)).toMatchObject({ path: "/api/tasks/t-index/leave-out", body: { effects: [merge.fact] } });
});

test("going on without Review waits for another look when a right changes", async ({ page, orchard }) => {
  const task = changed(orchard);
  task.afterEnding = { endsWith: task.phaseDetails[0]!.result!.id, accept: [], onlyAccept: [], send: [], sendDraft: [], hasWork: false, nothing: "Accepting sends nothing." };
  await orchard.open("tasks/t-index");
  const part = await more(page, `${NAME}…`);
  const go = part.getByRole("button", { name: NAME });
  await expect(go).toBeEnabled();
  task.afterEnding.accept = [{ fact: { kind: "draft", target: "tide/timer", later: false, then: [] }, says: "Can open a draft." }];
  orchard.mock.changed([task.id]);
  await expect(go).toBeDisabled();
  await expect(part).toContainText("Can open a draft.");
  await expect(part).toContainText("what going on does");
});

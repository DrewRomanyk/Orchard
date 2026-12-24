import { audit, expect, test, type Orchard } from "./orchard.ts";

const NAME = "Go on without Review";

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
  await page.getByText(NAME).click();
  const part = page.getByRole("group").filter({ hasText: NAME });
  await expect(part).toContainText("No agent does Review. The task then counts as accepted with the result of Build at");
  await expect(part).toContainText("Agents may start right after this.");
  await expect(part.getByRole("listitem")).toHaveText([/^Keep long logs readable\. Build waits until/]);
  await expect(part.getByRole("link", { name: "Keep long logs readable" })).toHaveAttribute("href", /tasks\/t-logs/);
  await audit(page);

  await part.getByRole("button", { name: NAME }).click();
  const left = page.getByRole("region", { name: "Accepted, without Review" });
  await expect(left).toContainText("No agent did Review. Drew went on without it");
  await expect(left.getByRole("heading")).toBeFocused();
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/tasks/t-index/leave-out", body: { rest: { publication: 1, resultId: task.phaseDetails[0]!.result!.id, phaseIds: ["t-index-review"] } } });
  // Above the title, in its own part, and on the card for a pull request.
  await expect(page.getByText("accepted, without Review")).toHaveCount(3);
  await expect(page.locator("#phase-t-index-review")).toContainText("Left out by you");
  await audit(page);

  await left.getByRole("button", { name: "Bring it back" }).click();
  await expect(left).toHaveCount(0);
  await expect(page.locator("#phase-t-index-review")).toContainText("Ready to continue");

  await page.getByText(NAME).click();
  await part.getByRole("button", { name: NAME }).click();
  const card = page.getByRole("region", { name: "Pull request" });
  await expect(card).toContainText("This task is accepted, without Review.");
  await card.getByRole("button", { name: "Open a pull request…" }).click();
  const proposed = await card.getByLabel("Text", { exact: true }).inputValue();
  await expect(card).toContainText("You accepted it, without Review. The text says so.");
  await card.getByLabel("Text", { exact: true }).fill("Mine");
  await expect(card).toContainText("The text does not say so.");
  await card.getByLabel("Text", { exact: true }).fill(proposed);
  await expect(card.getByLabel("Text", { exact: true })).toHaveValue(/\*\*Not done:\*\* Review\. The owner went on without them\./);
  await card.getByRole("button", { name: "Send it to tide/timer" }).click();
  await expect(left).toContainText("So you cannot bring it back");
  await expect(left.getByRole("button")).toHaveCount(0);
});

test("a worker that starts meanwhile takes the way on away", async ({ page, orchard }) => {
  const task = changed(orchard);
  await orchard.open("tasks/t-index");
  await page.getByText(NAME).click();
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
  await page.getByText(NAME).click();
  const part = page.getByRole("group").filter({ hasText: NAME });
  await expect(part).toContainText("These tasks wait for more than that. From then on Orchard looks whether this one is merged");
  waits(mock, task.id, "accepted", "t-council");
  mock.changed([task.id, "t-council"]);
  const news = part.getByRole("group", { name: "What changed" });
  await expect(news).toContainText("the tasks that wait for this one");
  await expect(part).toContainText("Agents may start right after this.");
  await expect(part.getByRole("button", { name: NAME })).toHaveAttribute("aria-disabled", "true");
  await news.getByRole("button", { name: "I read what changed" }).click();
  await part.getByRole("button", { name: NAME }).click();
  await expect(page.getByRole("region", { name: "Accepted, without Review" })).toBeVisible();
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
  await expect(page.getByRole("region", { name: "Accepted, without Review" })).toContainText("Nothing starts by itself with that, also not what you let start before.");

  await orchard.open("tasks/t-index?phase=t-index-build");
  await page.getByText("Reopen this phase").click();
  await expect(page.getByText("You went on without Review. That was for the work you accepted, so reopening brings it back.")).toBeVisible();
  await page.getByLabel("What should change?").fill("Add the new journey.");
  await page.getByRole("button", { name: "Reopen Build" }).click();
  await expect.poll(() => orchard.sent().at(-1)).toMatchObject({ path: "/api/phases/t-index-build/reopen", body: { leftOut: "left-1" } });
  await expect(page.locator(`#phase-${review.id}`)).not.toContainText("Left out by you");
});

test("approving another design says that the phases come back", async ({ page, orchard }) => {
  const { task, review } = left(orchard);
  const { latest } = task.design;
  const next = { ...latest, number: latest.number + 1, text: `${latest.text}\n\n## More\n\nAlso the old ones.\n` };
  Object.assign(task.design, { latest: next, edit: { closes: [], protectedSections: [], otherSections: ["More"] } });
  await orchard.open("tasks/t-index?show=design");
  const card = page.getByRole("region", { name: `Approve r${next.number}` });
  await expect(card).toContainText("You went on without Review. That was for the design before this one, so approving brings it back.");
  await card.getByRole("button", { name: `Approve r${next.number}` }).click();
  await expect.poll(() => orchard.sent().at(-1)).toMatchObject({ path: "/api/tasks/t-index/approve", body: { leftOut: "left-1" } });
  await expect(page.locator(`#phase-${review.id}`)).not.toContainText("Left out by you");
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
  await page.getByText("Complete it now").click();
  await expect(page.getByText("You accepted it, without Review.")).toBeVisible();

  const resultId = task.phaseDetails[0]!.result!.id;
  // Nobody can read it now, and it stays merged.
  task.plan.words = [{ number: 7, by: "repository", point: "merged", reached: true, resultId, proof: "", at: "2026-12-21T09:00:00Z", readAt: "2026-12-21T09:00:00Z", fresh: false }];
  await orchard.open("tasks/t-index");
  const part = page.getByRole("region", { name: "Accepted, without Review" });
  await expect(part).toContainText("It is merged like this. So you cannot bring it back.");
  await expect(part.getByRole("button")).toHaveCount(0);
});

test("nobody accepts or tries what a phase that was left out had proposed", async ({ page, orchard }) => {
  const { task, review } = left(orchard);
  const { decision: _, ...result } = task.phaseDetails[0]!.result!;
  review.result = { ...result, id: "res-old" };
  await orchard.open(`tasks/t-index?phase=${review.id}`);
  const card = page.getByRole("article", { name: "Result of Review" });
  await expect(card).toContainText("You went on without this phase, so nobody decides about this any more.");
  await expect(card.getByRole("button", { name: /Accept|Send back|Try it/ })).toHaveCount(0);
  await expect(card.getByRole("region", { name: "Try it yourself" })).toHaveCount(0);
});

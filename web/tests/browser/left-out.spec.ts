import { audit, expect, test, type Orchard } from "./orchard.ts";

const NAME = "Go on without Review";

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
  const other = mock.task("t-logs");
  other.plan.waits = [{ on: task.id, step: "phase", phase: "Build", until: "accepted", why: "", byOwner: true, reads: "not_yet", notInBase: false, says: `Build waits until “${task.title}” is accepted.` }];
  other.waits = [{ on: task.id, says: other.plan.waits[0]!.says! }];
  task.waitedForBy = [other.id];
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
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/before.png`, fullPage: true });

  await part.getByRole("button", { name: NAME }).click();
  const left = page.getByRole("region", { name: "Accepted, without Review" });
  await expect(left).toContainText("No agent did Review. Drew went on without it");
  await expect(left.getByRole("heading")).toBeFocused();
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/tasks/t-index/leave-out", body: { rest: { publication: 1, resultId: task.phaseDetails[0]!.result!.id, phaseIds: ["t-index-review"] } } });
  // Above the title, in its own part, and on the card for a pull request.
  await expect(page.getByText("accepted, without Review")).toHaveCount(3);
  await expect(page.locator("#phase-t-index-review")).toContainText("Left out by you");
  await audit(page);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/after.png`, fullPage: true });

  await left.getByRole("button", { name: "Bring it back" }).click();
  await expect(left).toHaveCount(0);
  await expect(page.locator("#phase-t-index-review")).toContainText("Ready to continue");

  await page.getByText(NAME).click();
  await part.getByRole("button", { name: NAME }).click();
  const card = page.getByRole("region", { name: "Pull request" });
  await expect(card).toContainText("This task is accepted, without Review.");
  await card.getByRole("button", { name: "Open a pull request…" }).click();
  await expect(card).toContainText("You accepted it, without Review. The text that Orchard proposes says so.");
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

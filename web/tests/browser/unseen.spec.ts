// Guards nothing
import { audit, expect, sidebar, standing, step, test } from "./orchard.ts";

const UNSEEN = /but Orchard cannot see it since \d/;
const ADVICE = "The plugin t3-code cannot see this agent now. That does not end it, and what it hands in counts. Stop it if this stays so.";

test("a worker that Orchard cannot see is named in every list, needs the owner later, and stops asking by itself", async ({ page, orchard }) => {
  const { mock } = orchard;
  const phase = mock.task("t-pays").phaseDetails.find(({ name }) => name === "Review")!;
  await orchard.open("work");
  const row = page.getByRole("main").getByRole("listitem").filter({ hasText: "Show who pays" });
  const at = row.getByRole("img", { name: /Review: working/ });
  // A phone has no room for the phases there.
  const wide = test.info().project.name !== "phone";
  await expect(row).toBeVisible();
  await expect(at).toBeVisible({ visible: wide });
  await expect(row).not.toContainText("cannot see");
  const waiting = mock.inbox().filter(({ section }) => section === "needs_you").length;

  mock.losesSight(phase, 1);
  await expect(at).toBeVisible({ visible: wide });
  await expect(row).toContainText(UNSEEN);
  await audit(page);
  await page.goto(`${orchard.url}#/projects/prj-orchard`);
  await expect(row).toContainText(UNSEEN);
  // A gap that short asks nobody.
  await page.goto(`${orchard.url}#/needs-you`);
  await expect(page.getByRole("table", { name: "Needs you" })).toBeVisible();
  const asks = page.getByRole("table", { name: "Needs you" }).getByRole("link", { name: /^Not seen: Show who pays/ });
  await expect(asks).toHaveCount(0);

  mock.losesSight(phase, 6);
  await expect(asks).toHaveCount(1);
  expect(mock.inbox().filter(({ section }) => section === "needs_you")).toHaveLength(waiting + 1);
  await audit(page);
  await page.goto(`${orchard.url}#/tasks/${phase.taskId}?phase=${phase.id}`);

  const worker = page.getByRole("region", { name: /^Claude Code at work on Review since/ });
  await expect(worker).toContainText(/Not seen since \d/);
  await expect(worker).toContainText(ADVICE);
  await expect(standing(page)).toContainText(UNSEEN);
  // The step that is now is amber, because it needs the owner.
  await expect(step(page, "Review")).toHaveText(/, needs you$/);
  await expect(worker.getByRole("button", { name: "Stop" })).toBeEnabled();
  await audit(page);
  await expect((await sidebar(page)).getByRole("link", { name: /^Show who pays before every start ?, worker not seen$/ })).toBeVisible();
  if (test.info().project.name === "phone") await page.keyboard.press("Escape");

  // It comes back while the owner is about to stop it. Nothing of what they read there has changed.
  await page.getByRole("button", { name: "More about this task" }).click();
  await page.getByRole("menuitem", { name: "Stop Review…" }).click();
  const work = page.locator('section[aria-labelledby^="work-"]');
  // On a phone the question covers the task, which stands still until it is seen again. The bar above says that the news came.
  if (!wide) await expect(work).toBeHidden();
  mock.losesSight(phase, undefined);
  if (wide) await expect(work).not.toContainText("Not seen");
  else await expect(page.getByRole("button", { name: `Open the sidebar, needs you: ${waiting}`, exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Stop now" })).toBeEnabled();
  await page.getByRole("button", { name: "Close the panel" }).click();
  await expect(work).toBeVisible();
  // At once, and not only after a moment.
  expect(await work.textContent()).not.toContain("Not seen");
  await expect(step(page, "Review")).toHaveText(/, now$/);
  await expect(standing(page)).not.toContainText("cannot see");
  await page.goto(`${orchard.url}#/needs-you`);
  await expect(page.getByRole("table", { name: "Needs you" })).toBeVisible();
  await expect(asks).toHaveCount(0);
});

test("a worker that waits for room on the disk says so with numbers, and asks nobody", async ({ page, orchard }) => {
  const { mock } = orchard;
  const phase = mock.task("t-pays").phaseDetails.find(({ name }) => name === "Review")!;
  const waiting = mock.inbox().filter(({ section }) => section === "needs_you").length;
  const why = "Waits for room on the disk: 3.1 GB are free, and this needs 5.4 GB. It begins by itself once there is room.";
  mock.noRoom.set(phase.id, why);
  await orchard.open("work");
  const row = page.getByRole("main").getByRole("listitem").filter({ hasText: "Show who pays" });
  await expect(row).toContainText(why);
  expect(mock.inbox().filter(({ section }) => section === "needs_you")).toHaveLength(waiting);

  await page.goto(`${orchard.url}#/tasks/${phase.taskId}?phase=${phase.id}`);
  const worker = page.getByRole("region", { name: /^Claude Code at work on Review since/ });
  await expect(worker).toContainText(why);
  await expect(worker.getByRole("button", { name: "Stop" })).toBeEnabled();
  await audit(page);

  mock.noRoom.delete(phase.id);
  mock.changed();
  await expect(worker).toBeVisible();
  await expect(worker).not.toContainText("room on the disk");
});

import { audit, expect, sidebar, test } from "./orchard.ts";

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

  const worker = page.getByRole("region", { name: "Worker of Review" });
  await expect(worker).toContainText("Working: Claude Code");
  await expect(worker).toContainText(/Not seen since \d/);
  await expect(worker).toContainText(ADVICE);
  await expect(worker).toHaveClass(/border-needs/);
  await expect(page.getByRole("main").locator("header")).toContainText(UNSEEN);
  await expect(worker.getByRole("button", { name: "Stop this worker" })).toBeEnabled();
  await audit(page);
  await expect((await sidebar(page)).getByRole("link", { name: /^Show who pays before every start ?, worker not seen$/ })).toBeVisible();
  if (test.info().project.name === "phone") await page.keyboard.press("Escape");

  // It comes back while the owner is about to stop it. Nothing of what they read there has changed.
  await worker.getByRole("button", { name: "Stop this worker" }).click();
  mock.losesSight(phase, undefined);
  await expect(worker).not.toContainText("Not seen");
  await expect(worker).not.toHaveClass(/border-needs/);
  await expect(page.getByRole("main").locator("header")).not.toContainText("cannot see");
  await expect(worker.getByRole("button", { name: "Stop now" })).toBeEnabled();
  await page.goto(`${orchard.url}#/needs-you`);
  await expect(page.getByRole("table", { name: "Needs you" })).toBeVisible();
  await expect(asks).toHaveCount(0);
});

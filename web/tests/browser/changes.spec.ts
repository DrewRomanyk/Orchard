// Guards tap, rights: what a tap on one change of a task is about, and that no other change is touched
import type { Page } from "@playwright/test";
import { several } from "../../mock/changes.ts";
import { audit, dock, expect, startLater, test, type Orchard } from "./orchard.ts";

const lines = (page: Page) => page.getByRole("list", { name: "Changes of this task" });
const line = (page: Page, title: string) => lines(page).getByRole("listitem").filter({ has: page.getByText(title, { exact: true }) });

test("the page shows each change as a line, opens the one that needs the owner, and says what else goes on", async ({ page, orchard }) => {
  const task = several(orchard.mock);
  await orchard.open("tasks/t-late");
  await expect(page.locator("#main")).toContainText("1 of 3 merged");
  await expect(lines(page).locator(":scope > li")).toHaveCount(3);
  await expect(line(page, "Refuse them in the data")).toContainText("Merged.");
  await expect(line(page, "Say how many came late")).toContainText("Waits until “Refuse them on the page” is merged.");
  // The one with a result that waits is open, and the others are a way there.
  await expect(lines(page).getByRole("heading", { name: "Refuse them on the page", exact: true })).toBeVisible();
  await expect(lines(page).getByRole("link", { name: "Refuse them in the data" })).toBeVisible();
  await expect(page.getByRole("list", { name: "The way of this task" })).toContainText("Build");
  // Each title has room for its words, however long the sentence beside it is.
  for (const { title } of task.changes!) {
    const words = (await lines(page).getByText(title, { exact: true }).first().boundingBox())!;
    expect(words.width, title).toBeGreaterThan(100);
    expect(words.height, title).toBeLessThan(60);
  }
  await audit(page);
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/changes-${test.info().project.name}.png`, fullPage: true });

  await lines(page).getByRole("link", { name: "Refuse them in the data" }).click();
  await expect(lines(page).getByRole("heading", { name: "Refuse them in the data", exact: true })).toBeVisible();
  await expect(page).toHaveURL(/change=t-late-1/);
  await expect(page.locator("#main")).toContainText("#7");
  // Nothing hides that another one waits.
  const others = page.getByRole("list", { name: "Other changes of this task" });
  await expect(others.getByRole("link", { name: "Refuse them on the page" })).toContainText("Waits for you too");
  await audit(page);
  await others.getByRole("link").click();
  await expect(lines(page).getByRole("heading", { name: "Refuse them on the page", exact: true })).toBeVisible();
});

/** Another version that takes the second change out, whose pull request is open. */
function takesOut({ mock }: Orchard) {
  const task = several(mock);
  mock.addRevision(task, `${task.design.latest.text}\nThe page stays as it is.`, "Sam");
  const [data, page, watch] = task.changes!;
  task.namesChanges = {
    changes: [
      { name: "data", title: data!.title, says: "Merged already", id: data!.id, merged: true },
      { name: "watch", title: watch!.title, says: "Stays", id: watch!.id, standsOn: data!.title },
      { name: "mail", title: "Say it in the mail", says: "New", anew: true },
    ],
    out: [{ id: page!.id, title: page!.title, says: "Nobody works on it any more. Pull request #8 stays open at GitHub until somebody closes it there.", pullRequest: 8 }],
  };
  return task;
}

test("the owner reads what another version makes of each change, and approves exactly that", async ({ page, orchard }) => {
  const task = takesOut(orchard);
  await orchard.open("tasks/t-late?show=design");
  const approve = page.getByRole("region", { name: "Approve r2" });
  await expect(approve).toContainText("names 3 changes");
  await expect(approve).toContainText("Say how many came late. Stays, after “Refuse them in the data” is merged.");
  await expect(approve).toContainText("This takes a change out:");
  await expect(approve).toContainText("Refuse them on the page. Nobody works on it any more. Pull request #8 stays open at GitHub");
  await audit(page);
  const button = await startLater(page);

  // It moved while the owner read it.
  task.namesChanges!.out = [{ id: "t-late-2", title: "Refuse them on the page", says: "Nobody works on it any more. What was done stays in Orchard." }];
  orchard.mock.changed([task.id], []);
  await expect(approve).toContainText("What was done stays in Orchard.");
  await expect(button).toBeDisabled();
  await expect(page.locator("#main")).toContainText(/what becomes of its changes/i);
  await dock(page).getByRole("button", { name: "I read what changed" }).click();
  await button.click();
  await expect.poll(() => orchard.sent().at(-1)?.path).toBe("/api/tasks/t-late/approve");
  expect(orchard.sent().at(-1)!.body).toMatchObject({ changes: { named: [{ name: "data", id: "t-late-1", merged: true }, { name: "watch", id: "t-late-3" }, { name: "mail" }], out: [{ id: "t-late-2" }], leftOut: [] } });
});

test("a design whose list of changes nobody can read is not approved", async ({ page, orchard }) => {
  const task = takesOut(orchard);
  task.namesChanges = { changes: [], out: [], wrong: "There are two changes “data”." };
  await orchard.open("tasks/t-late?show=design");
  await expect(page.getByRole("region", { name: "Approve r2" })).toContainText("There are two changes “data”.");
  await expect(dock(page)).toContainText("Off until the list of its changes can be read.");
  await expect(dock(page).getByRole("button", { name: /^Approve/ }).first()).toBeDisabled();
});

test("a task with one change looks as before", async ({ page, orchard }) => {
  await orchard.open("tasks/t-late");
  await expect(page.locator("#main h1")).toBeVisible();
  await expect(lines(page)).toHaveCount(0);
  await expect(page.locator("#main")).not.toContainText("merged");
});

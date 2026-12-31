// Guards rights, tap: a shared artifact shows the permission and unfinished choice of this link
import type { Page } from "@playwright/test";
import { expect, test, type Orchard } from "./orchard.ts";

const address = (task: string) => `tasks/${task}?panel=artifact.${task}.art-flag`;
const title = "Reach more people in steps";
const action = (page: Page) => page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
const choose = (page: Page) => action(page).getByRole("button", { name: /Let somebody else|Change this/ }).click();
const open = async (page: Page, orchard: Orchard, task: string) => {
  await page.goto(`${orchard.url}#/${address(task)}`);
  await page.getByText(/^All actions and permissions/).click();
};

function share({ mock: { artifacts } }: Orchard, withTask: string) {
  artifacts.fill();
  const flag = artifacts.get("art-flag");
  flag.links.push({ ...flag.links[0]!, id: "other-link", taskId: withTask });
  const shown = artifacts.shown(flag.id).can.find((one) => one.name === "advance")!.shown;
  return (project: string, taskId: string, who: "worker" | "lead") => artifacts.change(["projects", project, "rules"], {
    action: "advance", kindId: flag.kindId, who, taskId, number: 0, conditions: [], input: [], shown,
  } as never, project);
}

test("a shared flag has a different choice and draft for each task", async ({ page, orchard }) => {
  const rule = share(orchard, "t-logs");
  rule("prj-orchard", "t-pays", "worker");
  rule("prj-orchard", "t-logs", "lead");
  await orchard.open(address("t-pays"));
  await page.getByText(/^All actions and permissions/).click();
  await expect(action(page)).toContainText("The worker may do");
  await choose(page);
  const dialog = page.getByRole("dialog");
  const me = dialog.getByRole("radio", { name: /^Only me/ });
  await me.check();
  await page.keyboard.press("Escape");
  await open(page, orchard, "t-logs");
  await expect(action(page)).toContainText("The Lead may do");
  await choose(page);
  await expect(dialog.getByRole("radio", { name: /^The Lead/ })).toBeChecked();
  await page.keyboard.press("Escape");
  await open(page, orchard, "t-pays");
  await choose(page);
  await expect(me).toBeChecked();
  await page.keyboard.press("Escape");
  await action(page).getByRole("button", { name: "Stop it here" }).click();
  await expect(action(page)).toContainText("Only you");
  await open(page, orchard, "t-logs");
  await expect(action(page)).toContainText("Only you");
});

test("a shared flag stopped in one project keeps its rule in the other", async ({ page, orchard }) => {
  const rule = share(orchard, "t-council");
  rule("prj-orchard", "t-pays", "lead");
  rule("prj-pack", "t-council", "worker");
  await orchard.open(address("t-council"));
  await page.getByText(/^All actions and permissions/).click();
  await expect(action(page)).toContainText("The worker may do");
  await expect(action(page)).toContainText("Other projects keep their rules.");
  await action(page).getByRole("button", { name: "Stop it here" }).click();
  await expect(action(page)).toContainText("Only you here. Another project has a rule for this action.");
  await open(page, orchard, "t-pays");
  await expect(action(page)).toContainText("The Lead may do");
});

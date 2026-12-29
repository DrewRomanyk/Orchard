// Guards tap, rights: each change of a task has its own yes and pull request, against a real Host
import { audit, dock, startLater } from "../browser/orchard.ts";
import { CHECK, expect, plays, test, toTask } from "./orchard.ts";

const change = (name: string, title: string, on: string) => `\`\`\`change\nname: ${name}\ntitle: ${title}\nstands on: ${on}\n\`\`\`\n`;
const DESIGN = `## Outcome\n\nAt night nothing rings.\n\n## Changes\n\n${change("data", "Quiet hours in the data", "nothing")}\n${change("page", "Quiet hours on the page", "data")}`;

test("the owner reads which changes a design makes, approves them, and one agent begins the first one", async ({ page, orchard }) => {
  plays(orchard, "implement", ['call get_brief {}\nwrite notes.md right\ncall finish_phase {"summary": "It is quiet", "gaps": []}\nfinish\n']);
  await toTask(page, orchard, "Small change", CHECK, DESIGN);
  const approve = page.getByRole("region", { name: "Approve r1" });
  await expect(approve).toContainText("names 2 changes, each with a pull request of its own");
  await expect(approve.getByRole("listitem").filter({ hasText: "Quiet hours on the page" })).toContainText("New, after “Quiet hours in the data” is accepted.");
  await audit(page);
  await (await startLater(page)).click();
  await expect(page.getByRole("status").getByText("Approved r1. Nothing has started.")).toBeVisible();
  expect(orchard.sent().at(-1)!.body).toMatchObject({ changes: { named: [{ name: "data" }, { name: "page" }], out: [], leftOut: [] } });

  const lines = page.getByRole("list", { name: "Changes of this task" });
  await expect(page.locator("#main")).toContainText("0 of 2 merged");
  await expect(lines.getByRole("heading", { name: "Quiet hours in the data" })).toBeVisible();
  await expect(lines.getByRole("link", { name: "Quiet hours on the page" })).toContainText("Waits until “Quiet hours in the data” is accepted.");
  await dock(page).getByRole("button", { name: /^Start/ }).first().click();
  await expect(page.getByText("The result of Implement waits for your decision")).toBeVisible({ timeout: 60_000 });
  await expect(lines.getByRole("heading", { name: "Quiet hours in the data" })).toBeVisible();
  await audit(page);

  // The other one has steps of its own, and nothing there can start yet.
  await lines.getByRole("link", { name: "Quiet hours on the page" }).click();
  await expect(lines.getByRole("heading", { name: "Quiet hours on the page" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Other changes of this task" })).toContainText("Waits for you too");
  await expect(dock(page).getByRole("button", { name: /^Start/ })).toHaveCount(0);
});

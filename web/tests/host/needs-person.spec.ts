// Guards rights, tap: what the owner keeps for a person, what loosening it would start, and that nothing starts unasked
import type { Page } from "@playwright/test";
import { dock, takes } from "../browser/orchard.ts";
import { acceptsEach, expect, test, toApprove } from "./orchard.ts";

// What the owner keeps for a person, from the switch in the settings to the start that waits for it.
test.describe.configure({ timeout: 180_000 });
const PLAYED = { timeout: 90_000 };

const setting = (page: Page, title: string) => page.getByRole("radiogroup", { name: `${title}: always needs a person` });
/** From the task's way back, wherever that stands on this screen. */
const projectOf = async (page: Page) => {
  const link = page.locator('a[href^="#/projects/"]').filter({ hasText: "Bells" }).first();
  return /projects\/([^/?]+)/.exec((await link.getAttribute("href"))!)![1]!;
};
const SCRIPT = `
call get_brief {}
write notes.md right
call finish_phase {"summary": "Wrote it", "gaps": []}
finish
`;

test("a start that was approved waits where a person starts every agent, and goes on only if the owner says so", async ({ page, orchard }) => {
  await toApprove(page, orchard, [SCRIPT]);
  const task = page.url();
  const project = await projectOf(page);
  await page.goto(`${orchard.url}#/projects/${project}/settings/person`);
  const start = setting(page, "Start an agent");
  await expect(start.getByRole("radio", { name: "Off" })).toBeChecked();
  await start.getByRole("radio", { name: "On" }).click();
  await expect(start.getByRole("radio", { name: "On" })).toBeChecked();
  await expect(page.getByText("You turned this on")).toBeVisible();

  // The design is approved with its start, and that start rests and says why.
  await page.goto(task);
  await acceptsEach(page);
  await dock(page).getByRole("button", { name: "Approve and start with Stand-in" }).click();
  await expect(page.getByRole("main")).toContainText("Starting an agent always needs a person in “Bells”.", PLAYED);
  await page.getByRole("link", { name: "Change this setting" }).first().click();

  // Turned off, it names what waited only for that, and lets nothing go that is not chosen.
  await start.getByRole("radio", { name: "Off" }).click();
  const then = page.getByRole("group", { name: "This waits only for that. Shall it go on?" });
  await expect(then).toContainText("“Implement” starts, as you approved it.");
  await expect(then.getByRole("checkbox")).not.toBeChecked();
  await then.getByRole("checkbox").check();
  await page.getByRole("button", { name: /^Turn it off and let one go on/ }).click();
  await expect(start.getByRole("radio", { name: "Off" })).toBeChecked();
  await page.goto(task);
  await expect(page.getByRole("main")).toContainText("Wrote it", PLAYED);
});

test("what the space holds is held in a project, with a way there, and an old page loosens no newer setting", async ({ page, orchard }) => {
  await toApprove(page, orchard, [SCRIPT]);
  const project = await projectOf(page);
  await page.goto(`${orchard.url}#/settings/person`);
  const merge = setting(page, "Merge a pull request");
  await merge.getByRole("radio", { name: "On" }).click();
  await expect(merge.getByRole("radio", { name: "On" })).toBeChecked();

  await page.goto(`${orchard.url}#/projects/${project}/settings/person`);
  await expect(page.getByText("On for the whole space.")).toBeVisible();
  await expect(merge, "nothing to give back here").toHaveCount(0);
  await expect(page.getByText("Turning a flag off after a crossed limit always works by itself.")).toBeVisible();
  await page.getByRole("link", { name: "Change it there" }).click();
  await expect(merge.getByRole("radio", { name: "On" })).toBeChecked();

  // Another page turns it off and on again while this one asks. That is a newer setting, and this page begins again.
  await merge.getByRole("radio", { name: "Off" }).click();
  const off = page.getByRole("button", { name: /^Turn it off/ });
  await expect(off).toBeVisible();
  const other = await page.context().newPage();
  await other.goto(page.url());
  const there = setting(other, "Merge a pull request");
  await there.getByRole("radio", { name: "Off" }).click();
  await other.getByRole("button", { name: /^Turn it off/ }).click();
  await expect(there.getByRole("radio", { name: "Off" })).toBeChecked();
  await expect(off).toHaveCount(0);
  await there.getByRole("radio", { name: "On" }).click();
  await expect(there.getByRole("radio", { name: "On" })).toBeChecked();
  await expect(merge.getByRole("radio", { name: "On" })).toBeChecked();
  await expect(off).toHaveCount(0);
});

test("an initiative has the same switches below its aim", async ({ page, orchard }) => {
  await toApprove(page, orchard, [SCRIPT]);
  const project = await projectOf(page);
  await page.goto(`${orchard.url}#/projects/${project}/new-initiative`);
  // The words go to the project's Lead, which starts with them.
  orchard.script("lead", 'call take_messages {}\ncall reply_to_owner {"answers": 1, "text": "When does the night begin?"}\ncall finish {"note": "Answered"}\nfinish\n');
  await page.getByLabel("What do you want to reach?").fill("Quiet nights");
  await takes(page, /^Stand-in/);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page).toHaveURL(/#\/initiatives\/[^/?]+\?panel=lead\./);
  await page.getByRole("button", { name: "Close the panel" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Quiet nights" })).toBeVisible();
  const id = /initiatives\/([^/?]+)/.exec(page.url())![1]!;
  await page.goto(`${orchard.url}#/initiatives/${id}/change`);
  const push = setting(page, "Push a commit");
  await push.getByRole("radio", { name: "On" }).click();
  await expect(push.getByRole("radio", { name: "On" })).toBeChecked();
  await push.getByRole("radio", { name: "Off" }).click();
  await page.getByRole("button", { name: "Keep it on" }).click();
  await expect(push.getByRole("radio", { name: "On" })).toBeChecked();
  await push.getByRole("radio", { name: "Off" }).click();
  await page.getByRole("button", { name: /^Turn it off/ }).click();
  await expect(push.getByRole("radio", { name: "Off" })).toBeChecked();
});

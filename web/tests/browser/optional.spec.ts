import type { Locator, Page } from "@playwright/test";
import { optional } from "../../mock/optional.ts";
import { audit, dock, expect, part, test, startLater, type Orchard } from "./orchard.ts";

const approve = (page: Page) => page.getByRole("region", { name: /^Approve r/ });
const box = (of: Page | Locator, name: string) => of.getByRole("checkbox", { name: new RegExp(`^${name} optional`) });
const way = (page: Page) => page.getByRole("list", { name: "The way of this task" });
const left = (page: Page) => part(page, "Design").getByRole("region", { name: "What this task can leave out" });
const taps = ({ sent }: Orchard) => sent().filter(({ path }) => /\/(approve|accept)$/.test(path)).map(({ body }) => body);
const usual = ({ mock }: Orchard) => { mock.project("prj-orchard").agent = { accountId: "acc-codex" }; };

for (const colorScheme of ["light", "dark"] as const) {
  test(`the owner sees what a task can leave out, and approves exactly that, ${colorScheme}`, async ({ page, orchard }) => {
    await page.emulateMedia({ colorScheme });
    usual(orchard);
    optional(orchard.mock);
    await orchard.open("tasks/t-guide?show=design");
    const area = approve(page);
    // The design only recommends. What each may do is Orchard's own sentence.
    await expect(box(area, "Rollout")).toBeChecked();
    await expect(box(area, "Rollout")).toHaveAccessibleDescription(/An agent may change files, on a branch of its own\. The design recommends yes: “The time zone changes for every member at once.*Off by default\. “When members get the change behind a feature flag\.”/);
    await expect(box(area, "Log check")).not.toBeChecked();
    await expect(box(area, "Log check")).toHaveAccessibleDescription(/only reads here and changes no files\. The design recommends no: “A wrong time shows on the page itself\.”/);
    await expect(way(page)).not.toContainText("Rollout");
    await audit(page);

    // A step cannot be on in a phase that is off.
    await box(area, "Rollout").click();
    await expect(box(area, "Log check")).toBeDisabled();
    await expect(area).toContainText("It needs Rollout.");
    await box(area, "Rollout").focus();
    await page.keyboard.press("Space");
    await expect(box(area, "Rollout")).toBeChecked();
    // The owner's own switch is no news to them.
    await expect(page.getByRole("group", { name: "What changed" })).toHaveCount(0);
    await dock(page).getByRole("button", { name: "Approve and start with Codex" }).click();
    await expect(way(page)).toContainText("Switch it on");
    await expect(way(page)).not.toContainText("Log check");
    expect(taps(orchard)).toMatchObject([{
      optional: [{ part: "phase", name: "Rollout", on: true }, { part: "step", name: "Log check", on: false }],
      startsItself: { phases: ["t-guide-0", "t-guide-1", "t-guide-2"].map((phaseId) => ({ phaseId, generation: 0 })) },
    }]);

    // What was left out and why stands with the design.
    await page.goto(page.url().replace(/#.*/, "#/tasks/t-guide?show=design"));
    await expect(left(page)).toContainText("Rollout: you switched it on.");
    await expect(left(page)).toContainText("Log check: left out. The design recommends no: “A wrong time shows on the page itself.”");
    await audit(page);
  });
}

test("a phase that the owner leaves out never starts, and is on no way of the task", async ({ page, orchard }) => {
  usual(orchard);
  optional(orchard.mock);
  await orchard.open("tasks/t-guide?show=design");
  await box(approve(page), "Rollout").click();
  await dock(page).getByRole("button", { name: "Approve and start with Codex" }).click();
  await expect(way(page)).toContainText("Your OK");
  await expect(way(page)).not.toContainText("Rollout");
  expect(taps(orchard)).toMatchObject([{ optional: [{ on: false }, { on: false }], startsItself: { phases: [{ phaseId: "t-guide-0" }, { phaseId: "t-guide-1" }] } }]);
});

test("a later change needs another approval, and what cannot change says why", async ({ page, orchard }) => {
  const task = optional(orchard.mock);
  task.design.publication = { number: 1, revision: 1, by: "Drew", at: new Date().toISOString() };
  task.optional![1]!.fixed = "Later work has begun without it. To switch it on, open the result before it again first.";
  await orchard.open("tasks/t-guide?show=design");
  await expect(left(page)).toContainText("Rollout: left out. The design recommends yes:");
  await left(page).getByRole("button", { name: "Change this" }).click();
  // It stands at what was approved, not at the advice.
  await expect(box(approve(page), "Rollout")).not.toBeChecked();
  await expect(box(approve(page), "Log check")).toBeDisabled();
  await expect(approve(page)).toContainText("Later work has begun without it.");
  const button = dock(page).getByRole("button", { name: "Approve, start later" }).or(dock(page).getByRole("button", { name: /^Approve and start/ }));
  await expect(button).toBeDisabled();
  await expect(dock(page)).toContainText("Nothing is switched yet.");
  const asked = page.getByRole("region", { name: "What is asked of you" });
  await expect(asked).toContainText("You are changing what this task leaves out");
  await expect(asked).not.toContainText("waits for your yes");
  await dock(page).getByRole("button", { name: "Leave it as it is" }).click();
  await expect(left(page)).toBeVisible();
  await left(page).getByRole("button", { name: "Change this" }).click();
  await box(approve(page), "Rollout").click();
  await (await startLater(page)).click();
  await expect(way(page)).toContainText("Switch it on");
  expect(taps(orchard)).toMatchObject([{ publication: 1, revision: 1, optional: [{ name: "Rollout", on: true }, { name: "Log check", on: false }] }]);
});

test("news about what can be left out stops the tap", async ({ page, orchard }) => {
  usual(orchard);
  const task = optional(orchard.mock);
  await orchard.open("tasks/t-guide?show=design");
  await expect(box(approve(page), "Rollout")).toBeChecked();
  task.optional![0]!.advice = { on: false, why: "The change is small." };
  orchard.mock.changed([task.id]);
  await expect(page.getByRole("group", { name: "What changed" })).toContainText("what this task can leave out, or what the design recommends for it");
  expect(taps(orchard)).toEqual([]);
});

test("in a list of the Lead each task has its own switches, and nothing that is off starts", async ({ page, orchard }) => {
  usual(orchard);
  optional(orchard.mock);
  orchard.mock.proposes();
  await orchard.open("projects/prj-orchard/proposal");
  const line = (name: string) => page.getByRole("region", { name, exact: true });
  const [format, kept, draft] = [line("Write a month as CSV"), line("Name the kept edits in the export"), line("Export button")];
  await expect(box(kept, "Rollout")).toBeChecked();
  await expect(kept).toContainText("Starts with Codex");
  // Accepting the list does not approve this one's design.
  await expect(draft.getByRole("checkbox")).toHaveCount(0);
  // The Lead named the phases that start here, and another one that the owner switches on is not among them.
  await expect(format).toContainText("Only Build and Review start by themselves, with Codex");
  await box(kept, "Rollout").click();
  await expect(box(format, "Rollout")).toBeChecked();
  await expect(page.getByRole("group", { name: "What changed" })).toHaveCount(0);
  await audit(page);
  await page.getByRole("button", { name: "Accept and start when ready" }).click();
  await expect(page.getByText("Accepted", { exact: true })).toBeVisible();
  expect(taps(orchard)).toMatchObject([{ optional: [{ key: "format", chosen: [{ on: true }, { on: false }] }, { key: "kept", chosen: [{ on: false }, { on: false }] }] }]);
  await expect(page.getByText("You let Build and Review start by themselves with Codex.")).toHaveCount(2);
  const made = (title: string) => orchard.mock.world.tasks.find((task) => task.title === title)!.phaseDetails.map(({ name }) => name);
  expect(made("Write a month as CSV")).toEqual(["Build", "Review", "Switch it on"]);
  expect(made("Name the kept edits in the export")).toEqual(["Build", "Review"]);
});

test("the page of a workflow says what is off, and when it is worth having", async ({ page, orchard }) => {
  optional(orchard.mock);
  await orchard.open("packs");
  const row = page.getByRole("link", { name: /^Build and review/ });
  await expect(row).toContainText("Rollout, optional, 2 steps");
  await row.click();
  const phases = page.getByRole("list", { name: "Phases of Build and review" });
  await expect(phases.getByRole("link", { name: /^Rollout/ })).toHaveText("RolloutOptional");
  await expect(phases.getByRole("link", { name: /^Build$/ })).toHaveCount(1);
  await expect(phases.getByRole("link", { name: /^Log check/ })).toHaveText("Log checkOptional · New agent · Reads only");
  await phases.getByRole("link", { name: /^Rollout/ }).click();
  const off = "Off until you switch it on for a task.";
  await expect(page.getByText(`${off} “When members get the change behind a feature flag.”`)).toBeVisible();
  await phases.getByRole("link", { name: /^Log check/ }).click();
  await expect(page.getByText(`${off} “When a mistake would only show in the logs.”`)).toBeVisible();
  // The step before it may be the last one that changes files, and that depends on what the owner switches on.
  await phases.getByRole("link", { name: /^Build(?=.*agent)/ }).click();
  await expect(page.getByText("unless you switch on a later step that changes files")).toBeVisible();
  await audit(page);
});

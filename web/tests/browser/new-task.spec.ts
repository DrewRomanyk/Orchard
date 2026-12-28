import type { WorkflowPhase } from "../../src/api/types.ts";
import { audit, expect, test, type Orchard } from "./orchard.ts";

const step = (name: string, partOf: string, more: Partial<WorkflowPhase> = {}): WorkflowPhase =>
  ({ name, purpose: `What ${name} is for.`, proof: `What ${name} shows.`, readOnly: false, skills: [], partOf, ...more });

/** As in Orchard's own pack, with a second phase. Tidy goes on with the agent of Reproduce, although Verify came between. */
function fixABug({ mock }: Orchard) {
  const [pack] = mock.world.packs;
  pack!.workflows.push({
    ...pack!.workflows[0]!, id: "flow-bug", name: "Fix a bug", description: "Find out why something breaks and repair the cause.", fingerprint: "flow-bug-1",
    phases: [
      step("Reproduce", "Build", { sharesAgent: true }), step("Fix", "Build", { sharesAgent: true }), step("Verify", "Build", { readOnly: true }),
      step("Tidy", "Build", { sharesAgent: true }), step("Write it down", "Look back", { sharesAgent: true }),
    ],
  });
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`choosing a workflow shows its phases with their steps, and where a new agent begins, ${colorScheme}`, async ({ page, orchard }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    fixABug(orchard);
    await orchard.open("projects/prj-orchard/write");
    const [bug, flat] = [page.getByRole("radio", { name: /^Fix a bug/ }), page.getByRole("radio", { name: /^Build and review/ })];
    // Before the choice one line is enough to compare them.
    await expect(bug).toHaveAccessibleName(/Phases: Build \(Reproduce, Fix, Verify, Tidy\), then Look back \(Write it down\)/);
    await expect(page.getByRole("list", { name: /^Phases of/ })).toHaveCount(0);

    await bug.check();
    const phases = page.getByRole("list", { name: "Phases of Fix a bug" });
    await expect(phases.getByRole("list")).toHaveCount(2);
    // The cards take the width of the form. Without it each of them is as wide as one letter.
    expect((await phases.boundingBox())!.width).toBeGreaterThan(0.9 * (await page.getByRole("group", { name: "Workflow" }).boundingBox())!.width);
    const build = phases.getByRole("list", { name: "Steps of Build" }).getByRole("listitem");
    await expect(build).toHaveText([/^Reproduce\s*New agent$/, "Fix", /^Verify\s*New agent$/, "Tidy"]);
    await expect(phases.getByRole("list", { name: "Steps of Look back" }).getByRole("listitem")).toHaveText([/^Write it down\s*New agent$/]);
    await audit(page);

    // The keyboard chooses too. In a flat list each step has an agent of its own, and all of them are one phase.
    await flat.focus();
    await page.keyboard.press("Space");
    await expect(phases).toHaveCount(0);
    await expect(page.getByRole("list", { name: "Phases of Build and review" }).getByRole("list", { name: "Steps of Build" }).getByRole("listitem")).toHaveText([/^Build\s*New agent$/, /^Review\s*New agent$/]);
  });
}

test("a new task has the phases and steps that the form showed", async ({ page, orchard }) => {
  fixABug(orchard);
  await orchard.open("projects/prj-orchard/write");
  await page.getByRole("textbox", { name: "Title" }).fill("Ring at noon");
  await page.getByRole("textbox", { name: "Outcome" }).fill("Everybody hears the bell.");
  await page.getByRole("radio", { name: /^Fix a bug/ }).check();
  const steps = (phase: string) => page.getByRole("list", { name: `Steps of ${phase}` }).getByRole("listitem");
  await expect(steps("Build")).toHaveCount(4);
  await page.getByRole("button", { name: "Create task" }).click();
  await expect(page.locator("h1")).toHaveText("Ring at noon");
  await expect(steps("Build")).toHaveText([/^Reproduce/, /^Fix/, /^Verify/, /^Tidy/]);
  await expect(steps("Look back").first()).toHaveText(/^Write it down/);
});

test("the page of workflows shows the same phases, steps and new agents", async ({ page, orchard }) => {
  fixABug(orchard);
  await orchard.open("packs?open=flow-bug");
  const phases = page.getByRole("list", { name: "Phases of Fix a bug" });
  await expect(phases.getByRole("list", { name: "Steps of Build" }).getByRole("listitem")).toHaveText([/^Reproduce New agent/, /^Fix(?! New agent)/, /^Verify New agent, reads only, changes no files/, /^Tidy(?! New agent)/]);
  await expect(phases.getByRole("list", { name: "Steps of Look back" }).getByRole("listitem")).toHaveText([/^Write it down New agent/]);
  await audit(page);
});

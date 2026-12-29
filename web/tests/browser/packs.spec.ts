// Guards leaves: the text of a pack is shown as text
import type { WorkflowPhase } from "../../src/api/types.ts";
import { audit, expect, presses, test, type Orchard } from "./orchard.ts";

const WIDTHS = [[1440, 900], [390, 844]] as const;

for (const colorScheme of ["light", "dark"] as const) {
  test(`packs and bundles can be read and used, ${colorScheme}`, async ({ page, orchard }) => {
    const [width, height] = WIDTHS[test.info().project.name === "phone" ? 1 : 0];
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await orchard.open("packs?open=example-tools-incidents/look-back+example-tools-incidents/skills/write-timeline");
    await expect(page.getByRole("group", { name: "Words of the bundle example-tools" })).toHaveCount(1);
    await expect(page.locator("pre")).toContainText("name: write-timeline");
    await audit(page);
  });
}

test("a refused folder comes first and says what to do", async ({ page, orchard }) => {
  await orchard.open("settings");
  await page.getByRole("link", { name: "Workflows" }).click();
  await expect(page.getByRole("heading", { level: 2 }).first()).toHaveText("Left out");
  const refused = page.getByRole("region", { name: "Left out" }).getByRole("listitem");
  await expect(refused).toHaveText([
    /^Bundle \/Users\/drew\/new-tools.*bundle\.json has the field 'themes'/,
    /^Pack \/Users\/drew\/notes.*Give a pack, or the folder that holds your packs\.$/,
  ]);
  const bundles = page.getByRole("region", { name: "Bundles" });
  await expect(bundles).toContainText("example-tools 1.0.0");
  await expect(bundles).toContainText("/Users/drew/example-tools");
  // Nobody may wait for a connector that nothing starts.
  await expect(bundles.getByRole("term")).toHaveText(["Folder", "Packs", "Not used"]);
  await expect(bundles.getByRole("definition").last()).toContainText("None of them runs.");
  await expect(bundles.getByRole("definition").last()).toContainText("Connector incident-desk");
});

test("without a bundle the page says what one is and how to attach it", async ({ page, orchard }) => {
  orchard.mock.world.bundles = { refused: [], attached: [] };
  await orchard.open("packs");
  await expect(page.getByRole("region", { name: "Bundles" })).toContainText("orchard serve --bundle <folder>");
  await expect(page.getByRole("region", { name: "Left out" })).toHaveCount(0);
});

test("the text of a skill is shown word for word, as text, with whose words it is", async ({ page, orchard }) => {
  await orchard.open("packs");
  const words = page.getByRole("group", { name: "Words of the bundle example-tools" });
  // Nothing of the pack stands outside of the frame, or it could speak as Orchard.
  await expect(words).toContainText("How the fictional team learns from an incident.");
  await expect(words.locator("pre")).toHaveCount(0);
  await page.getByRole("button", { name: "write-timeline" }).click();
  await expect(words).toContainText("name: write-timeline");
  await expect(words).toContainText("<b>Name roles</b>, never persons.");
  await expect(words.locator("pre b")).toHaveCount(0);
  await expect(words.locator(".mark")).toHaveAttribute("title", /^Hidden character/);

  // What is open stands in the address.
  await page.getByRole("button", { name: "Build and review" }).click();
  const own = page.getByRole("region", { name: /^engineering/ });
  await expect(own).toContainText("Comes with Orchard");
  await expect(own).toContainText("Done when: Every acceptance case has evidence");
  await page.reload();
  await expect(words.locator("pre")).toBeVisible();
  await page.getByRole("button", { name: "write-timeline" }).click();
  await expect(words.locator("pre")).toHaveCount(0);
  await expect(own).toContainText("Done when: Every acceptance case has evidence");
});

test("a row opens also if the page moves it away while the owner presses it", async ({ page, orchard }) => {
  await orchard.open("packs");
  const row = page.getByRole("button", { name: "Build and review" });
  await row.scrollIntoViewIfNeeded();
  const { x, y, height } = (await row.boundingBox())!;
  const lift = await presses(page, { x: x + 40, y: y + height / 2 });
  await row.evaluate((el) => { el.style.marginTop = "60px"; });
  await lift();
  await expect(row).toHaveAttribute("aria-expanded", "true");
});

test("a workflow only suggests who accepts, and the page says so first", async ({ page, orchard }) => {
  await orchard.open("packs?open=example-tools-incidents/look-back+flow-build");
  // Orchard says it above the packs, so no pack can say it differently in Orchard's place.
  await expect(page.getByText("You accept each phase unless you let the Lead do it.")).toBeVisible();
  const words = page.getByRole("group", { name: "Words of the bundle example-tools" });
  await expect(words.getByText("Suggests:")).toHaveText("Suggests: the Lead accepts, and you when it is unsure, only if every check passed.");
  const own = page.getByRole("region", { name: /^engineering/ });
  await expect(own).toContainText("independent review, changes no files");
  await expect(own.getByText("Suggests:")).toHaveCount(0);
});

test("a pack from a folder of the owner is never called Orchard's", async ({ page, orchard }) => {
  await orchard.open("packs");
  const pack = page.getByRole("region", { name: /^evenings/ });
  await expect(pack).toContainText("From your folder: /Users/drew/my-packs/evenings");
  await expect(pack.getByRole("group", { name: "Words of the pack evenings" })).toContainText("Comes with Orchard.");
});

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

test("a workflow shows its phases with their steps, and where a new agent begins", async ({ page, orchard }) => {
  fixABug(orchard);
  await orchard.open("packs?open=flow-bug");
  const phases = page.getByRole("list", { name: "Phases of Fix a bug" });
  await expect(phases.getByRole("list", { name: "Steps of Build" }).getByRole("listitem")).toHaveText([/^Reproduce New agent/, /^Fix(?! New agent)/, /^Verify New agent, reads only, changes no files/, /^Tidy(?! New agent)/]);
  await expect(phases.getByRole("list", { name: "Steps of Look back" }).getByRole("listitem")).toHaveText([/^Write it down New agent/]);
  await audit(page);
});

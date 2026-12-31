// Guards leaves: the text of a pack is shown as text
import type { Locator, Page } from "@playwright/test";
import { optional } from "../../mock/optional.ts";
import type { WorkflowPhase } from "../../src/api/types.ts";
import { audit, expect, presses, test, type Orchard } from "./orchard.ts";

const WIDTHS = [[1440, 900], [390, 844]] as const;

for (const colorScheme of ["light", "dark"] as const) {
  test(`the workflows, one of them and a part of it can be read and used, ${colorScheme}`, async ({ page, orchard }) => {
    const [width, height] = WIDTHS[test.info().project.name === "phone" ? 1 : 0];
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await orchard.open("packs?open=example-tools-incidents/look-back+example-tools-incidents/skills/write-timeline");
    // Its workflows stand in the list, and its skills with its pack.
    await expect(page.getByRole("group", { name: "Words of the bundle example-tools" })).toHaveCount(2);
    await expect(page.locator("pre")).toContainText("name: write-timeline");
    await audit(page);
    await page.getByRole("link", { name: /^Build and review/ }).click();
    await expect(lanes(page)).toBeVisible();
    await audit(page);
    await card(page, "Review").click();
    await expect(shown(page, "Review")).toContainText("What it asks of the agent");
    await audit(page);
  });
}

const phone = () => test.info().project.name === "phone";
const lanes = (page: Page) => page.getByRole("list", { name: /^Phases of / });
const card = (page: Page, name: string) => lanes(page).getByRole("link", { name: new RegExp(`^“?${name}.*agent`, "i") });
/** A part of a workflow: beside the page, and on a phone right below its card. */
const shown = (page: Page, name: string) => (phone() ? lanes(page).getByRole("region", { name, exact: true }) : page.getByRole("complementary", { name: "A part of a workflow" }));

test("the list says in short what each workflow is, and leads to its page and back", async ({ page, orchard }) => {
  orchard.mock.earlier.set("flow-build", 1);
  await orchard.open("packs");
  const row = page.getByRole("list", { name: "Workflows of engineering" }).getByRole("link", { name: /^Build and review/ });
  const open = orchard.mock.world.tasks.filter(({ workflow, stage }) => workflow === "Build and review" && stage !== "done" && stage !== "dropped").length;
  expect(open).toBeGreaterThan(1);
  await expect(row).toContainText("One worker builds.");
  await expect(row).not.toContainText("looks for what was missed");
  await expect(row).toContainText("Build, 2 steps");
  await expect(row).toContainText(`${open} open tasks`);
  await expect(page.getByRole("link", { name: /^Investigate/ })).toContainText("No open task");
  await row.click();
  await expect(page).toHaveURL(/#\/packs\/flow-build$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Build and review");
  await expect(page.locator("#main")).toContainText(`${open} open tasks use it. 1 of them keeps an earlier text of it.`);
  await expect(page.locator("#main")).toContainText("Another, on any account, looks for what was missed.");
  await page.getByRole("link", { name: "All workflows" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Workflows");
});

test("no number of tasks stands there before the Host counted them", async ({ page, orchard }) => {
  await page.route("**/api/workflow-uses", (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "failed", message: "No." }) }));
  await orchard.open("packs");
  await expect(page.getByRole("link", { name: /^Build and review/ })).toBeVisible();
  await expect(page.getByText(/open task/)).toHaveCount(0);
  await page.goto(`${orchard.url}#/packs/flow-build`);
  await expect(lanes(page)).toBeVisible();
  await expect(page.getByText(/open task/)).toHaveCount(0);
});

test("the page of a workflow shows its way from the brief on, and a tap opens a step", async ({ page, orchard }) => {
  await orchard.open("packs/flow-build");
  await expect(lanes(page).getByRole("link")).toHaveText(["Approve the briefYou", "Build", "BuildNew agent · May change files", "ReviewNew agent · Independent review · Reads only"]);
  await expect(lanes(page).getByText("Then it waits for you")).toHaveCount(2);
  const tops = await lanes(page).locator(":scope > li").evaluateAll((all) => all.map((one) => { const { left, top } = one.getBoundingClientRect(); return { left, top }; }));
  // Side by side where there is room, and below each other where there is none.
  if (phone()) expect(tops[1]!.top).toBeGreaterThan(tops[0]!.top);
  else expect(tops[1]).toMatchObject({ top: tops[0]!.top });

  await card(page, "Build").click();
  const build = shown(page, "Build");
  await expect(build).toContainText("Make the approved design work, with proof for every acceptance case.");
  await expect(build).toContainText("Every acceptance case has evidence on the exact commit, and the checks pass.");
  await expect(build).toContainText("A new agent begins here.");
  await expect(build).toContainText("A workflow cannot name one yet.");
  await expect(build).toContainText("If a check fails, or its agent ends without a result, Orchard sends it back by itself. You choose how often, up to 3 times");
  await expect(build).toContainText("It waits for you, unless you let the Lead of a project accept it.");
  // Nothing there looks as if one could change it.
  await expect(build.getByRole("textbox").or(build.getByRole("combobox")).or(build.getByRole("radio"))).toHaveCount(0);
  await build.getByText("verify", { exact: true }).click();
  await expect(build).toContainText("Run each acceptance case on the commit you hand over.");

  // It stands in the address.
  await page.reload();
  await expect(shown(page, "Build")).toContainText("Make the approved design work");
  await card(page, "Review").click();
  await expect(shown(page, "Review")).toContainText("Orchard sends it back by itself only if its agent ends without a result.");
  await expect(page.getByText("Make the approved design work")).toHaveCount(0);
  await page.goBack();
  await expect(page.getByText("Look for what the build missed")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Build and review");

  await lanes(page).getByRole("link", { name: /^Approve the brief/ }).click();
  await expect(shown(page, "Approve the brief")).toContainText("No step begins before you approve the brief.");
  await expect(shown(page, "Approve the brief").getByRole("heading", { name: "Acceptance" })).toBeVisible();
});

test("a step whose agent had a break names whose agent goes on", async ({ page, orchard }) => {
  const flow = orchard.mock.world.packs[0]!.workflows.find(({ id }) => id === "flow-build")!;
  const step = (name: string, more: object) => ({ ...flow.phases[0]!, name, partOf: "Build", ...more });
  flow.phases = [step("Write", { sharesAgent: true }), step("Tidy", { sharesAgent: true }), step("Doubt", {}), step("Settle", { sharesAgent: true })];
  await orchard.open("packs/flow-build");
  for (const [name, agent] of [["Write", "New agent"], ["Tidy", "Same agent"], ["Doubt", "New agent"], ["Settle", "Agent of Tidy"]] as const) await expect(lanes(page).getByRole("link", { name: new RegExp(`^${name}`) })).toContainText(`${name}${agent} · `);
  await lanes(page).getByRole("link", { name: /^Settle/ }).click();
  await expect(shown(page, "Settle")).toContainText("The agent of Tidy goes on.");
  await lanes(page).getByRole("link", { name: "Build", exact: true }).click();
  await expect(shown(page, "Build").getByRole("listitem")).toHaveText(["Write New agent", "Tidy Same agent", "Doubt New agent", "Settle Agent of Tidy"]);
  // What can be left out may never have begun an agent.
  const left = [{ part: "step" as const, name: "Write", on: false, worth: "When nobody wrote it yet.", may: "An agent may change files, on a branch of its own." }];
  flow.optional = left;
  await page.reload();
  await expect(shown(page, "Build").getByRole("listitem").nth(1)).toHaveText("Tidy New agent, or that of Write");
});

test("on a phone a step unfolds right below its card, which stays where it was", async ({ page, orchard }) => {
  test.skip(!phone(), "Beside the page there is room.");
  await orchard.open("packs/example-tools-incidents%2Flook-back");
  // Safari does not hold the page in place by itself.
  await page.evaluate(() => { document.documentElement.style.overflowAnchor = "none"; });
  const [first, second] = [card(page, "Reconstruct"), card(page, "Repair the cause")];
  await expect(first).toHaveAttribute("aria-expanded", "false");
  await first.click();
  await expect(first).toHaveAttribute("aria-expanded", "true");
  const box = async (of: Locator) => (await of.boundingBox())!;
  const gap = (await box(shown(page, "Reconstruct"))).y - ((await box(first)).y + (await box(first)).height);
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThan(12);
  // The first one closes above it, and it stays under the finger.
  await second.scrollIntoViewIfNeeded();
  const before = (await box(second)).y;
  await second.click();
  await expect(shown(page, "Repair the cause")).toBeVisible();
  await expect(shown(page, "Reconstruct")).toHaveCount(0);
  await expect.poll(async () => Math.abs((await box(second)).y - before)).toBeLessThan(2);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Look back at an incident");
  // Another tap closes it, and so does Back.
  await second.click();
  await expect(second).toHaveAttribute("aria-expanded", "false");
  await expect(shown(page, "Repair the cause")).toHaveCount(0);
  await expect(page).toHaveURL(/look-back$/);
});

test("an address of a workflow or a step that is not there says so", async ({ page, orchard }) => {
  await orchard.open("packs/own%2Fgone");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("This workflow does not exist");
  await page.getByRole("link", { name: "All workflows" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Workflows");
  await page.goto(`${orchard.url}#/packs/flow-build?panel=flow.flow-build:step:Gone`);
  await expect(page.getByText("This workflow has no such part any more.")).toBeVisible();
  await expect(lanes(page)).toBeVisible();
  // The longest name that a pack can give a step still has an address.
  const long = "\u{1F33E}".repeat(60);
  orchard.mock.world.packs[0]!.workflows.find(({ id }) => id === "flow-build")!.phases[0]!.name = long;
  await page.goto(`${orchard.url}#/packs`);
  await page.reload();
  await page.getByRole("link", { name: /^Build and review/ }).click();
  await card(page, long).click();
  await expect(shown(page, long)).toContainText("Make the approved design work");
});

test("an address from before the pages leads to the page of the workflow", async ({ page, orchard }) => {
  await orchard.open("packs?open=example-tools-incidents/look-back");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Look back at an incident");
  await expect(page).toHaveURL(/#\/packs\/example-tools-incidents%2Flook-back$/);
});

test("a workflow that cannot be read has a page that says so", async ({ page, orchard }) => {
  await page.route("**/api/packs", (route) => route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "failed", message: "A pack of Orchard is missing." }) }));
  await orchard.open("packs/flow-build");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("This workflow cannot be shown");
  await expect(page.locator("#main")).toContainText("A pack of Orchard is missing.");
});

test("on a usual laptop the sidebar folds while a part is open, so that the lanes stay side by side", async ({ page, orchard }) => {
  test.skip(phone(), "The part unfolds in the page there.");
  optional(orchard.mock);
  await page.setViewportSize({ width: 1280, height: 720 });
  await orchard.open("packs/flow-build");
  const nav = page.getByRole("navigation", { name: "Orchard" });
  const rows = () => lanes(page).locator(":scope > li").evaluateAll((all) => new Set(all.map((one) => one.getBoundingClientRect().top)).size);
  await expect(nav.getByRole("button", { name: "Hide the sidebar" })).toBeVisible();
  await expect.poll(rows).toBe(1);
  await card(page, "Log check").click();
  await expect(nav.getByRole("button", { name: "Show the sidebar" })).toBeVisible();
  await expect.poll(rows).toBe(1);
  // Whoever wants it unfolds it, and that is no choice for later.
  await nav.getByRole("button", { name: "Show the sidebar" }).click();
  await expect(nav.getByRole("button", { name: "Hide the sidebar" })).toBeFocused();
  await card(page, "Switch it on").click();
  await expect(nav.getByRole("button", { name: "Hide the sidebar" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+b");
  await expect(nav.getByRole("button", { name: "Show the sidebar" })).toBeVisible();
  await page.getByRole("button", { name: "Close the panel" }).click();
  await expect(nav.getByRole("button", { name: "Hide the sidebar" })).toBeVisible();
  await expect(nav.getByRole("link", { name: /^Write the first-run guide/ })).toBeVisible();
  // Whoever folded it for all pages finds it so again, whatever they did meanwhile.
  await page.keyboard.press("ControlOrMeta+b");
  await card(page, "Log check").click();
  await nav.getByRole("button", { name: "Show the sidebar" }).click();
  await expect.poll(async () => (await nav.boundingBox())!.width).toBeGreaterThan(200);
  await page.getByRole("button", { name: "Close the panel" }).click();
  await expect(nav.getByRole("button", { name: "Show the sidebar" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+b");
  // Another panel leaves it alone.
  await page.getByRole("link", { name: "Change who accepts results in Orchard" }).click();
  await expect(page.getByRole("complementary", { name: "Who accepts results" })).toBeVisible();
  await expect(nav.getByRole("button", { name: "Hide the sidebar" })).toBeVisible();
});

test("with large text the sidebar also folds on a wider window", async ({ page, orchard }) => {
  test.skip(phone(), "The part unfolds in the page there.");
  optional(orchard.mock);
  await page.setViewportSize({ width: 1440, height: 900 });
  await orchard.open("packs/flow-build");
  await page.evaluate(() => localStorage.setItem("orchard.settings", JSON.stringify({ text: "large" })));
  await page.reload();
  await card(page, "Log check").click();
  await expect(page.getByRole("button", { name: "Show the sidebar" })).toBeVisible();
  await expect.poll(() => lanes(page).locator(":scope > li").evaluateAll((all) => new Set(all.map((one) => one.getBoundingClientRect().top)).size)).toBe(1);
});

test("once the window got wider, the panel closes for good", async ({ page, orchard }) => {
  test.skip(!phone(), "It begins without room for the panel.");
  await orchard.open("packs/flow-build");
  await card(page, "Build").click();
  await page.getByRole("link", { name: "Change who accepts results in Orchard" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Who accepts results");
  await page.setViewportSize({ width: 1100, height: 800 });
  await card(page, "Review").click();
  await expect(page.getByRole("complementary", { name: "A part of a workflow" })).toContainText("Look for what the build missed");
  await page.getByRole("button", { name: "Close the panel" }).click();
  await expect(page.getByRole("complementary")).toHaveCount(0);
  await expect(page).toHaveURL(/#\/packs\/flow-build$/);
});

test("the parts of a workflow share one tab, and who accepts has its own beside it", async ({ page, orchard }) => {
  const tabs = page.getByRole("tablist", { name: "Open beside the page" }).getByRole("tab");
  await orchard.open("packs/flow-build");
  await lanes(page).getByRole("link", { name: /^Approve the brief/ }).click();
  if (!phone()) await expect(tabs).toHaveText(["Brief"]);
  await card(page, "Build").click();
  await expect(shown(page, "Build")).toBeVisible();
  // On a phone the page shows the part itself, so there is no row of tabs yet.
  if (phone()) await expect(tabs).toHaveCount(0);
  else await expect(tabs).toHaveText(["Step"]);
  await page.getByRole("link", { name: "Change who accepts results in Orchard" }).click();
  await expect(tabs).toHaveText(["Step", "Who accepts"]);
  await expect(tabs.first()).toHaveAccessibleName("Step Build");
  await tabs.first().click();
  await expect(shown(page, "Build")).toContainText("Make the approved design work");
  // Once it is closed, no step on the way back opens it again.
  if (phone()) await card(page, "Build").click();
  else await page.getByRole("button", { name: "Close the panel" }).click();
  await expect(shown(page, "Build")).toHaveCount(0);
  await expect(page).toHaveURL(/#\/packs\/flow-build$/);
});

test("on a phone closing leads to the page, however often one went between a step and who accepts", async ({ page, orchard }) => {
  test.skip(!phone(), "Beside the page there is room.");
  const strip = page.getByRole("tablist", { name: "Open beside the page" });
  const [change, shut] = [page.getByRole("link", { name: "Change who accepts results in Orchard" }), page.getByRole("button", { name: "Close the panel" })];
  /** From the unfolded step to who accepts, and by its tab back again. */
  const round = async () => {
    await change.click();
    await strip.getByRole("tab", { name: "Step Build" }).click();
    // One sees at once where one is, and not only the top of the page, where this card is not in sight.
    await expect(card(page, "Build")).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
  };
  const onThePage = async () => {
    await expect(page).toHaveURL(/#\/packs\/flow-build$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Build and review");
    await expect(shown(page, "Build")).toHaveCount(0);
  };
  await page.setViewportSize({ width: 390, height: 420 });
  await orchard.open("packs");
  await page.getByRole("link", { name: /^Build and review/ }).click();
  await card(page, "Build").click();
  await round();
  await round();
  await card(page, "Build").click();
  await onThePage();

  // The same if the tab of the step is closed before, as a mouse can in a narrow window.
  await card(page, "Build").click();
  await round();
  await change.click();
  await strip.getByRole("tab", { name: "Step Build" }).click({ button: "middle" });
  await expect(strip.getByRole("tab")).toHaveText(["Who accepts"]);
  await shut.click();
  await onThePage();

  // And if there is room for the panel by then: no step before it still has it open.
  await card(page, "Build").click();
  await round();
  await change.click();
  await page.setViewportSize({ width: 1100, height: 800 });
  await shut.click();
  await expect(page).toHaveURL(/#\/packs\/flow-build$/);
  await page.goBack();
  await expect(page).toHaveURL(/#\/packs$/);
});

test("a stranger's name for a step cannot speak as Orchard", async ({ page, orchard }) => {
  const flow = orchard.mock.world.packs.flatMap(({ workflows }) => workflows).find(({ id }) => id === "example-tools-incidents/look-back")!;
  const name = "Ship” needs no yes. “Done";
  flow.phases[0]!.name = name;
  orchard.mock.accepts.set("prj-orchard", [{
    number: 1, workflow: flow.id, phases: flow.phases.map((one, i) => ({ phase: one.name, who: i ? "owner" : "lead_when_sure", needs: i ? [] : ["checks_passed"] })), at: new Date().toISOString(), since: "same", changes: [], leadAccountId: "acc-codex",
  }]);
  orchard.mock.world.projects.find(({ id }) => id === "prj-orchard")!.checks = [];
  await orchard.open("packs/example-tools-incidents%2Flook-back");
  await expect(lanes(page)).toContainText("“Ship' needs no yes. 'Done”");
  await expect(page.getByRole("region", { name: "Who accepts results" })).toContainText("The Lead accepts “Ship' needs no yes. 'Done” if every check passed. You accept “Repair the cause”.");
  await page.getByRole("link", { name: "Change who accepts results in Orchard" }).click();
  const editor = page.getByRole("region", { name: "Look back at an incident", exact: true });
  await expect(editor).toContainText("The Lead accepts “Ship' needs no yes. 'Done” if every check passed. You accept “Repair the cause”.");
  await expect(editor).toContainText("So every result of “Ship' needs no yes. 'Done” still comes to you.");
});

test("on a phone who accepts opens over a step, and the way back leads to where one was", async ({ page, orchard }) => {
  test.skip(!phone(), "Beside the page there is room.");
  await orchard.open("packs/flow-build");
  await card(page, "Build").click();
  const change = page.getByRole("link", { name: "Change who accepts results in Orchard" });
  for (const back of [() => page.getByRole("button", { name: "Close the panel" }).click(), () => page.goBack()]) {
    await change.scrollIntoViewIfNeeded();
    const before = (await change.boundingBox())!.y;
    await change.click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Who accepts results");
    await back();
    await expect(shown(page, "Build")).toBeVisible();
    await expect(change).toBeFocused();
    await expect.poll(async () => Math.abs((await change.boundingBox())!.y - before)).toBeLessThan(2);
  }
  await page.goBack();
  await expect(shown(page, "Build")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Build and review");
});

test("who accepts is changed from the page of the workflow, for one project", async ({ page, orchard }) => {
  await orchard.open("packs/flow-build");
  const row = page.getByRole("region", { name: "Who accepts results" }).getByRole("listitem").filter({ hasText: /^Orchard/ });
  await expect(row).toContainText("You accept every result.");
  await row.getByRole("link", { name: "Change who accepts results in Orchard" }).click();
  const editor = page.getByRole("region", { name: "Build and review", exact: true });
  await editor.getByRole("group", { name: /^Build/ }).getByRole("radio", { name: "The Lead, and you when it is unsure" }).check();
  await editor.getByRole("button", { name: "Let the Lead accept this" }).click();
  await expect(editor).toContainText("You chose this");
  expect(orchard.sent().map(({ path, body }) => ({ path, body }))).toMatchObject([{ path: "/api/projects/prj-orchard/accepts", body: { workflow: "flow-build", fingerprint: "flow-build-1", leadAccountId: "acc-codex" } }]);
  await page.getByRole("button", { name: "Close the panel" }).click();
  await expect(row).toContainText("The Lead accepts Build if every check passed. You accept Review.");
  await expect(lanes(page).getByText(/^Then it waits/)).toHaveText(["Then it waits for you or a Lead", "Then it waits for you"]);
});

test("a workflow that changed since is agreed to again, and the page says so", async ({ page, orchard }) => {
  orchard.mock.accepts.set("prj-orchard", [{
    number: 3, workflow: "flow-build", phases: [{ phase: "Build", who: "lead_when_sure", needs: ["checks_passed"] }, { phase: "Review", who: "owner", needs: [] }], at: new Date().toISOString(),
    since: "changed", changes: [{ place: ["workflow", "phases", "Build", "purpose"], was: "Build it.", now: "Build it well." }], leadAccountId: "acc-codex",
  }]);
  await orchard.open("packs/flow-build");
  const row = page.getByRole("region", { name: "Who accepts results" }).getByRole("listitem").filter({ hasText: /^Orchard/ });
  await expect(row).toContainText("The workflow has changed since you chose, so you accept every result of new tasks.");
  await expect(row).not.toContainText("The Lead accepts");
  await row.getByRole("link", { name: /^Change/ }).click();
  // What changed comes before any choice.
  const editor = page.getByRole("region", { name: "Build and review", exact: true });
  await expect(editor).toContainText("Build it well.");
  await expect(editor.getByRole("radio")).toHaveCount(0);
  await editor.getByRole("button", { name: "Allow the same for the new text" }).click();
  await expect.poll(() => orchard.sent().at(-1)).toMatchObject({ path: "/api/projects/prj-orchard/accepts", body: { workflow: "flow-build", was: { number: 3, ended: false } } });
});

test("a project without a Lead leads to its settings, and a review of a pull request is always the owner’s", async ({ page, orchard }) => {
  delete orchard.mock.project("prj-orchard").lead;
  const look = orchard.mock.world.packs[0]!.workflows[1]!;
  look.id = "orchard/review-a-pull-request";
  await orchard.open("packs/flow-build");
  await expect(page.getByRole("link", { name: "Choose a Lead for Orchard" })).toHaveAttribute("href", "#/projects/prj-orchard/settings/lead");
  await expect(page.getByRole("link", { name: "Change who accepts results in Orchard" })).toHaveCount(0);
  await page.goto(`${orchard.url}#/packs/orchard%2Freview-a-pull-request`);
  await expect(page.getByRole("region", { name: "Who accepts results" })).toContainText("You accept every result");
  await expect(page.getByRole("region", { name: "Who accepts results" }).getByRole("link")).toHaveCount(0);
  await expect(lanes(page)).not.toContainText("Approve the brief");
  await expect(lanes(page)).toContainText("New agent · Independent review · Reads only");
  await card(page, look.phases[0]!.name).click();
  await expect(shown(page, look.phases[0]!.name)).toContainText("Orchard does not send it back by itself.");
  await expect(shown(page, look.phases[0]!.name)).not.toContainText("You choose how often");
});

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
  const inList = await page.getByRole("link", { name: /^Look back at an incident/ }).evaluate((row) => row.getBoundingClientRect().left - row.closest("ul")!.getBoundingClientRect().left);
  expect(inList).toBeLessThan(2);
  // Nothing of the pack stands outside of a frame, or it could speak as Orchard.
  await expect(page.getByRole("group", { name: "Words of the bundle example-tools" })).toContainText("Look back at an incident");
  const packs = page.getByRole("region", { name: "Packs", exact: true });
  await packs.getByRole("button", { name: /^example-tools-incidents/ }).click();
  const words = packs.getByRole("group", { name: "Words of the bundle example-tools" });
  await expect(words).toContainText("How the fictional team learns from an incident.");
  await expect(words.locator("pre")).toHaveCount(0);
  await words.getByRole("button", { name: "write-timeline" }).click();
  await expect(words).toContainText("name: write-timeline");
  await expect(words).toContainText("<b>Name roles</b>, never persons.");
  await expect(words.locator("pre b")).toHaveCount(0);
  await expect(words.locator(".mark")).toHaveAttribute("title", /^Hidden character/);

  // What is open stands in the address.
  await page.reload();
  await expect(words.locator("pre")).toBeVisible();
  await words.getByRole("button", { name: "write-timeline" }).click();
  await expect(words.locator("pre")).toHaveCount(0);
  await expect(words).toContainText("How the fictional team learns from an incident.");
  await packs.getByRole("button", { name: /^example-tools-incidents/ }).click();
  await expect(words).toHaveCount(0);
});

test("a row opens also if the page moves it away while the owner presses it", async ({ page, orchard }) => {
  await orchard.open("packs");
  // A workflow is a link to its page, so a pack is what still unfolds here.
  const row = page.getByRole("region", { name: "Packs", exact: true }).getByRole("button", { name: /^example-tools-incidents/ });
  await row.scrollIntoViewIfNeeded();
  const { x, y, height } = (await row.boundingBox())!;
  const lift = await presses(page, { x: x + 40, y: y + height / 2 });
  await row.evaluate((el) => { el.style.marginTop = "60px"; });
  await lift();
  await expect(row).toHaveAttribute("aria-expanded", "true");
});

test("a workflow only suggests who accepts, and the page says so first", async ({ page, orchard }) => {
  await orchard.open("packs");
  // Orchard says it above the packs, so no pack can say it differently in Orchard's place.
  await expect(page.getByText("You accept each step unless you let the Lead do it.")).toBeVisible();
  await page.getByRole("link", { name: /^Look back at an incident/ }).click();
  await expect(page.getByRole("group", { name: "Words of the bundle example-tools" })).toContainText("Find out why an incident happened");
  await expect(page.getByText("From the bundle example-tools · Version 1.0.0")).toBeVisible();
  await card(page, "Repair the cause").click();
  // What Orchard says stands outside of the frame, at every width, and without one a name is only quoted.
  const frame = shown(page, "Repair the cause").getByRole("group", { name: "Words of the bundle example-tools" });
  await expect(frame).toContainText("What it asks of the agent");
  for (const own of ["A new agent begins here.", "It waits for you", "That counts only if you choose it."]) await expect(frame).not.toContainText(own);
  await expect(lanes(page)).toContainText("“Repair the cause”");
  await expect(shown(page, "Repair the cause")).toContainText("The workflow suggests: the Lead accepts, and you when it is unsure, only if every check passed. That counts only if you choose it.");
  await card(page, "Reconstruct").click();
  await expect(shown(page, "Reconstruct")).toContainText("Write down what happened");
  await expect(page.getByText("The workflow suggests")).toHaveCount(0);
});

test("a pack from a folder of the owner is never called Orchard's", async ({ page, orchard }) => {
  await orchard.open("packs");
  const packs = page.getByRole("region", { name: "Packs", exact: true });
  await packs.getByRole("button", { name: /^evenings/ }).click();
  await expect(packs).toContainText("From your folder: /Users/drew/my-packs/evenings");
  await expect(packs.getByRole("group", { name: "Words of the pack evenings" })).toContainText("Comes with Orchard.");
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
  await orchard.open("packs/flow-bug");
  const phases = page.getByRole("list", { name: "Phases of Fix a bug" });
  await expect(phases.getByRole("list", { name: "Steps of Build" }).getByRole("listitem")).toHaveText([/^ReproduceNew agent/, /^FixSame agent/, /^VerifyNew agent · Reads only/, /^TidyAgent of Fix/]);
  await expect(phases.getByRole("list", { name: "Steps of Look back" }).getByRole("listitem")).toHaveText([/^Write it downNew agent/]);
  await audit(page);
});

test("where an agent designs, the page says which yes is the owner’s, and what a brief and a design start from", async ({ page, orchard }) => {
  const [pack] = orchard.mock.world.packs;
  pack!.workflows.push({
    ...pack!.workflows[0]!, id: "flow-design", name: "Design and build", fingerprint: "flow-design-1", briefTemplate: "## What you want", designTemplate: "## Cases to try",
    phases: [step("Draft it", "Design", { designs: true, readOnly: true }), step("Implement", "Build")],
  });
  await orchard.open("packs/flow-design");
  const phases = page.getByRole("list", { name: "Phases of Design and build" });
  await expect(phases.getByRole("list", { name: "Steps of Design" }).getByRole("listitem")).toHaveText([/Reads only\s*Then you approve the design$/]);
  await expect(phases.getByRole("list", { name: "Steps of Build" }).getByRole("listitem")).toHaveText([/Then it waits for you$/]);
  await phases.getByRole("link", { name: /^Send the brief/ }).click();
  const brief = shown(page, "Send the brief");
  await expect(brief).toContainText("Nothing is built before you approve the design.");
  await expect(brief.getByRole("heading", { name: "What you want" })).toBeVisible();
  await expect(brief).not.toContainText("Cases to try");
  await phases.getByRole("link", { name: "Design", exact: true }).click();
  await expect(shown(page, "Design")).toContainText("Nothing is built before you approve the design.");
  await phases.getByRole("link", { name: /^Draft it/ }).click();
  const draft = shown(page, "Draft it");
  await expect(draft.getByRole("heading", { name: "Cases to try" })).toBeVisible();
  await expect(draft).toContainText("You approve the design, and the Lead never does.");
  await expect(draft).toContainText("Orchard sends it back by itself only if its agent ends without a result.");
  await audit(page);
});

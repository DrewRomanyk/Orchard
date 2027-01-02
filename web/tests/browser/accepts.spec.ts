// Guards rights, tap: who accepts is what the page showed
import type { Page } from "@playwright/test";
import { audit, expect, test, type Orchard, takes } from "./orchard.ts";

const PATH = "/api/projects/prj-orchard/accepts";
const flow = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const phase = (page: Page, name: string) => page.getByRole("group", { name: new RegExp(`^${name}`) });
const LEAD = "The Lead, and you when it is unsure";
const BOTH = [{ phase: "Build", who: "lead_when_sure" as const, needs: ["checks_passed" as const] }, { phase: "Review", who: "owner" as const, needs: [] }];

/** What the owner set earlier for the main workflow of the story. */
function give({ mock }: Orchard, more: object = {}): void {
  mock.accepts.set("prj-orchard", [{ number: 3, workflow: "flow-build", phases: BOTH, at: new Date().toISOString(), since: "same", changes: [], leadAccountId: "acc-codex", ...more }]);
  mock.changed([], ["prj-orchard"]);
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`who accepts can be read, named and touched, ${colorScheme}`, async ({ page, orchard }) => {
    await page.emulateMedia({ colorScheme });
    await orchard.open("projects/prj-orchard/accepts?workflow=flow-build");
    await phase(page, "Review").getByRole("radio", { name: LEAD }).check();
    await audit(page);
  });
}

test("the owner lets the Lead accept a phase, sees it, and takes it back", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard/accepts");
  const build = flow(page, "Build and review");
  await expect(build).toContainText("You accept every result.");
  await build.getByRole("button", { name: "Change" }).click();
  const save = build.getByRole("button", { name: "Let the Lead accept this" });
  await expect(save).toHaveAccessibleDescription("You accept every result already.");
  await phase(page, "Build").getByRole("radio", { name: LEAD }).check();
  // Every check is always a condition where there are checks, so nobody is asked about it.
  await expect(phase(page, "Build")).toContainText("Only if every check passed.");
  await expect(phase(page, "Build").getByRole("checkbox")).toHaveCount(0);
  await phase(page, "Review").getByRole("radio", { name: LEAD }).check();
  await expect(phase(page, "Review").getByRole("checkbox", { name: "Only if an independent review says that it is clear" })).toBeChecked();
  await expect(build).toContainText("The Lead accepts Build if every check passed, and Review if every check passed and an independent review says that it is clear.");
  await expect(build).toContainText("for the Lead on Codex");
  await save.click();
  await expect(build.getByRole("heading", { name: "Build and review" })).toBeFocused();
  expect(orchard.sent().map(({ path, body: { requestId: _, ...body } }) => ({ path, body }))).toEqual([{ path: PATH, body: {
    workflow: "flow-build", fingerprint: "flow-build-1", leadAccountId: "acc-codex",
    phases: [{ phase: "Build", who: "lead_when_sure", needs: ["checks_passed"] }, { phase: "Review", who: "lead_when_sure", needs: ["checks_passed", "independent_review"] }],
  } }]);
  await page.reload();
  await expect(build).toContainText("You chose this");
  await expect(flow(page, "Investigate")).toContainText("You accept every result.");

  await build.getByRole("button", { name: "Take it back" }).click();
  await expect(build).toContainText("You accept every result.");
  await expect(build).toContainText("for the Lead on Codex: The Lead accepts Build if every check passed");
  expect(orchard.sent().at(-1)).toMatchObject({ path: `${PATH}/take-back`, body: { numbers: [1] } });
  // The next one names the one that was taken back.
  await build.getByRole("button", { name: "Change" }).click();
  await expect(phase(page, "Build").getByRole("radio", { name: "You", exact: true })).toBeChecked();
  await phase(page, "Build").getByRole("radio", { name: LEAD }).check();
  await save.click();
  await expect(build).toContainText("You accept Review.");
  expect(orchard.sent().at(-1)!.body).toMatchObject({ was: { number: 1, ended: true } });
});

test("a workflow that changed asks again, shows what is new, and one tap gives the same", async ({ page, orchard }) => {
  give(orchard, { since: "changed", changes: [
    { place: ["workflow", "phases", "Build", "proof"], was: "The checks pass and a new test covers it.", now: "The checks pass." },
    { place: ["skills", "implement", "text"], now: Array.from({ length: 40 }, (_, i) => `Line ${i}`).join("\n") },
  ] });
  await orchard.open("projects/prj-orchard/accepts");
  const build = flow(page, "Build and review");
  await expect(build).toContainText("The workflow has changed since you chose, so you accept every result of new tasks.");
  await expect(build).toContainText("Build, when it is done");
  await expect(build.locator("del")).toContainText("a new test covers it");
  await expect(build.locator("ins")).toHaveText("AddedThe checks pass.");
  // A long one unfolds, and all of it is there.
  await build.getByText("The skill implement").click();
  await expect(build.locator("ins")).toHaveCount(41);
  await expect(build).toContainText("Before: The Lead accepts Build if every check passed. You accept Review.");
  await audit(page);
  await build.getByRole("button", { name: "Allow the same for the new text" }).click();
  await expect(build).toContainText("You chose this");
  expect(orchard.sent()).toMatchObject([{ path: PATH, body: { was: { number: 3, ended: false }, fingerprint: "flow-build-1", leadAccountId: "acc-codex", phases: BOTH } }]);
});

/** The owner gives the project another Lead in its settings. */
async function leadOn(page: Page, orchard: Orchard, name: string, ends: boolean): Promise<void> {
  await page.goto(`${orchard.url}#/projects/prj-orchard/settings/lead`);
  const lead = page.getByRole("region", { name: "Project Lead" });
  await lead.getByRole("button", { name: /^(Change the|Choose a) Lead$/ }).click();
  await takes(lead, name);
  await expect(lead.getByText("Saving this ends what the Lead may accept.")).toHaveCount(ends ? 1 : 0);
  await lead.getByRole("button", { name: /^Save/ }).click();
  await expect(lead.getByRole("button", { name: "Change the Lead" })).toBeVisible();
}

test("what the Lead may accept ends with its account, and never comes back by itself", async ({ page, orchard }) => {
  give(orchard);
  await orchard.open("projects/prj-orchard/accepts");
  const build = flow(page, "Build and review");
  await expect(build).toContainText("You chose this");
  await leadOn(page, orchard, "Stand-in", true);
  await page.goto(`${orchard.url}#/projects/prj-orchard/accepts`);
  await expect(build).toContainText("You accept every result.");
  await expect(build).toContainText("The Lead has another account now.");
  await expect(build).toContainText("for the Lead on Codex: The Lead accepts Build if every check passed. You accept Review.");
  await expect(build.getByRole("button", { name: "Allow the same for Stand-in" })).toBeVisible();
  await leadOn(page, orchard, "Codex", false);
  await page.goto(`${orchard.url}#/projects/prj-orchard/accepts`);
  await expect(build).toContainText("You accept every result.");
  await build.getByRole("button", { name: "Allow the same again" }).click();
  await expect(build).toContainText("You chose this");
  expect(orchard.sent().at(-1)).toMatchObject({ path: PATH, body: { was: { number: 3, ended: true }, leadAccountId: "acc-codex", fingerprint: "flow-build-1", phases: BOTH } });
});

test("a Lead that the owner saved themselves is no news on the next page, however late that hears of it", async ({ page, orchard }) => {
  give(orchard);
  await orchard.open("projects/prj-orchard");
  await leadOn(page, orchard, "Stand-in", true);
  // What this test holds back below must not be the news of this first save.
  await expect(page.getByRole("region", { name: "Project Lead" })).toContainText(/^Project Lead\s*Stand-in\./);
  let hear = () => {};
  const late = new Promise<void>((done) => (hear = done));
  await page.route("**/api/projects", async (route) => { await late; await route.continue(); });
  await leadOn(page, orchard, "Codex", false);
  await page.goto(`${orchard.url}#/projects/prj-orchard/accepts`);
  const build = flow(page, "Build and review");
  // Until then it shows what was before the save, and nobody can decide on that.
  await expect(build.getByRole("button", { name: "Allow the same for Stand-in" })).toHaveAttribute("aria-disabled", "true");
  await expect(build).toContainText("Off until everything has loaded.");
  hear();
  const again = build.getByRole("button", { name: "Allow the same again" });
  await expect(again).toBeEnabled();
  await expect(page.getByText("Changed while you were here")).toHaveCount(0);
  await again.click();
  await expect(build).toContainText("You chose this");
  expect(orchard.sent().at(-1)).toMatchObject({ path: PATH, body: { leadAccountId: "acc-codex" } });
});

test("a choice from before it was taken back does not return, not even after leaving with Back", async ({ page, orchard }) => {
  give(orchard);
  await orchard.open("projects/prj-orchard");
  await page.goto(`${orchard.url}#/projects/prj-orchard/accepts`);
  const build = flow(page, "Build and review");
  await build.getByRole("button", { name: "Change" }).click();
  await phase(page, "Review").getByRole("radio", { name: LEAD }).check();
  await page.goBack();
  await expect(page.locator("h1")).toHaveText("Orchard");
  await page.goto(`${orchard.url}#/projects/prj-orchard/accepts`);
  await build.getByRole("button", { name: "Take it back" }).click();
  await build.getByRole("button", { name: "Change" }).click();
  for (const name of ["Build", "Review"]) await expect(phase(page, name).getByRole("radio", { name: "You", exact: true })).toBeChecked();
});

test("a choice for the Lead on one account does not stand filled in for another", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard/accepts?workflow=flow-build");
  await phase(page, "Build").getByRole("radio", { name: LEAD }).check();
  await leadOn(page, orchard, "Stand-in", false);
  await page.goto(`${orchard.url}#/projects/prj-orchard/accepts?workflow=flow-build`);
  await expect(phase(page, "Build").getByRole("radio", { name: "You", exact: true })).toBeChecked();
});

test("an editor that is open in a second tab does not bring back what was taken back in the first", async ({ page, orchard }) => {
  give(orchard);
  await orchard.open("projects/prj-orchard/accepts?workflow=flow-build");
  await phase(page, "Review").getByRole("radio", { name: LEAD }).check();
  orchard.mock.accepts.get("prj-orchard")![0]!.endedAt = new Date().toISOString();
  orchard.mock.changed([], ["prj-orchard"]);
  await expect(page.getByText("Changed while you were here: who accepts its results.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Let the Lead accept this" })).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("button", { name: "I read what changed" }).click();
  for (const name of ["Build", "Review"]) await expect(phase(page, name).getByRole("radio", { name: "You", exact: true })).toBeChecked();
  expect(orchard.sent()).toEqual([]);
});

test("the editor shows what changed too, and never drops a condition that cannot hold any more", async ({ page, orchard }) => {
  const changes = [{ place: ["workflow", "phases", "Review", "review"], was: "true" }];
  const strict = [BOTH[0]!, { phase: "Review", who: "lead_when_sure" as const, needs: ["checks_passed" as const, "independent_review" as const] }];
  give(orchard, { since: "changed", changes, phases: strict });
  await orchard.open("projects/prj-orchard/accepts?workflow=flow-build");
  const build = flow(page, "Build and review");
  // It still fits, so the owner starts from what they had.
  await expect(build).toContainText("The workflow has changed since you chose");
  await expect(build).toContainText("Review, whether it is the independent review");
  await expect(phase(page, "Review").getByRole("radio", { name: LEAD })).toBeChecked();
  await expect(phase(page, "Review").getByRole("checkbox")).toBeChecked();

  const { review: _, ...unmarked } = orchard.mock.world.packs[0]!.workflows[0]!.phases[1]!;
  orchard.mock.world.packs[0]!.workflows[0]!.phases[1] = unmarked;
  orchard.mock.world.packs[0]!.workflows[0]!.fingerprint = "flow-build-2";
  await page.reload();
  await expect(build).toContainText("What you chose does not fit the new steps");
  for (const name of ["Build", "Review"]) await expect(phase(page, name).getByRole("radio", { name: "You", exact: true })).toBeChecked();
  await expect(build.getByRole("button", { name: "Accept everything myself" })).toBeVisible();
});

test("the tap that gives the same again is about the text that the shown changes lead to", async ({ page, orchard }) => {
  give(orchard, { since: "changed", changes: [{ place: ["workflow", "phases", "Build", "proof"], was: "Old.", now: "New." }] });
  // The packs come from an older read than the changes.
  const older = JSON.stringify(orchard.mock.world.packs);
  await page.route("**/api/packs", (route) => route.fulfill({ contentType: "application/json", body: older }));
  orchard.mock.world.packs[0]!.workflows[0]!.fingerprint = "flow-build-2";
  await orchard.open("projects/prj-orchard/accepts");
  await flow(page, "Build and review").getByRole("button", { name: "Allow the same for the new text" }).click();
  await expect(flow(page, "Build and review")).toContainText("You chose this");
  expect(orchard.sent()).toMatchObject([{ body: { fingerprint: "flow-build-2" } }]);
});

test("a slow answer does not pull the owner back from another page", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard/accepts?workflow=flow-build");
  await phase(page, "Build").getByRole("radio", { name: LEAD }).check();
  let answer = () => {};
  const held = new Promise<void>((done) => { answer = done; });
  await page.route(`**${PATH}`, async (route) => { if (route.request().method() === "POST") await held; await route.fallback(); });
  await page.getByRole("button", { name: "Let the Lead accept this" }).click();
  await expect(page.getByText("Sending…")).toBeVisible();
  await page.goto(`${orchard.url}#/packs`);
  const done = page.waitForResponse((one) => one.url().endsWith(PATH) && one.request().method() === "POST");
  answer();
  await done;
  await expect(page.locator("[role=status].unseen")).toContainText("Saved.");
  await expect(page.locator("h1")).toHaveText("Workflows");
  await page.goto(`${orchard.url}#/projects/prj-orchard/accepts`);
  await expect(flow(page, "Build and review")).toContainText("You chose this");
});

test("buttons with the same name say which workflow they are about", async ({ page, orchard }) => {
  give(orchard);
  await orchard.open("projects/prj-orchard/accepts");
  for (const name of ["Build and review", "Investigate"]) await expect(flow(page, name).getByRole("button", { name: "Change" })).toHaveAccessibleDescription(name);
  await expect(flow(page, "Build and review").getByRole("button", { name: "Take it back" })).toHaveAccessibleDescription("Build and review");
});

test("the same cannot be given again if the phases are other ones, and a workflow that is gone can be taken back", async ({ page, orchard }) => {
  give(orchard, { since: "changed", changes: [{ place: ["workflow", "phases", "order"], was: "Write", now: "Build, Review" }], phases: [{ phase: "Write", who: "lead_when_sure", needs: [] }] });
  orchard.mock.accepts.get("prj-orchard")!.push({ number: 2, workflow: "old/gone", phases: BOTH, at: new Date().toISOString(), since: "gone", changes: [], leadAccountId: "acc-codex" });
  await orchard.open("projects/prj-orchard/accepts");
  const build = flow(page, "Build and review");
  await expect(build).toContainText("What you chose does not fit the new steps");
  await expect(build.getByRole("button", { name: /^Allow the same/ })).toHaveCount(0);
  await expect(build.getByRole("button", { name: "Choose again" })).toBeVisible();
  await expect(flow(page, "old/gone")).toContainText("No pack has this workflow any more.");
  await page.getByRole("button", { name: "Take back everything in this project" }).click();
  await expect(flow(page, "old/gone")).toHaveCount(0);
  await expect(build).toContainText("You accept every result.");
  expect(orchard.sent()).toMatchObject([{ path: `${PATH}/take-back`, body: { numbers: [3, 2] } }]);
});

test("a Lead waiting for a sign-in check still has the owner’s permission", async ({ page, orchard }) => {
  give(orchard);
  const lead = orchard.mock.world.projects.find((one) => one.id === "prj-orchard")!.lead!;
  lead.startsItself = false;
  lead.signInNotice = "The sign-in changed.";
  await orchard.open("projects/prj-orchard/accepts");
  const says = page.locator("h1 + .note");
  await expect(says).toContainText("The sign-in changed. Check who is signed in before you let questions start the Lead again.");
  await expect(says.getByRole("link", { name: "Allow automatic starts again" })).toHaveAttribute("href", "#/projects/prj-orchard/settings/lead");
  lead.signInNotice = "Orchard doesn't know who was signed in when you allowed this.";
  orchard.mock.changed([], ["prj-orchard"]);
  await expect(says).toContainText(lead.signInNotice);
  await expect(says).not.toContainText("You did not allow");
});

test("where no result reaches the Lead by itself, that stands before every choice", async ({ page, orchard }) => {
  const { accounts, projects } = orchard.mock.world;
  const [project, codex] = [projects.find((one) => one.id === "prj-orchard")!, accounts.find((one) => one.id === "acc-codex")!];
  give(orchard);
  orchard.mock.accepts.get("prj-orchard")!.push({ number: 2, workflow: "flow-look", phases: [{ phase: "Investigate", who: "lead_when_sure", needs: [] }], at: new Date().toISOString(), since: "changed", changes: [], leadAccountId: "acc-codex" });
  const says = page.locator("h1 + .note");
  await orchard.open("projects/prj-orchard/accepts");
  await expect(flow(page, "Build and review")).toBeVisible();
  await expect(says).toHaveCount(0);
  project.lead!.accountId = "acc-claude";
  orchard.mock.changed([], ["prj-orchard"]);
  await expect(says).toContainText("This Lead is on a Claude plan, so Orchard never starts it by itself. Every result comes to you, whatever you choose here.");
  await expect(says.getByRole("link", { name: "Change the Lead" })).toHaveAttribute("href", "#/projects/prj-orchard/settings/lead");
  // It says so, and still lets the owner choose for later.
  await expect(flow(page, "Investigate").getByRole("button", { name: "Change" })).toBeEnabled();
  project.lead!.accountId = "acc-codex";
  Object.assign(codex, { starts: "ask", billed: "by_use", byUse: { mark: "m", number: 1 } });
  orchard.mock.changed([], ["prj-orchard"]);
  await expect(says).toContainText("You did not allow that work on Codex starts by itself");
  await expect(says.getByRole("link", { name: "Go to Agents and plans" })).toBeVisible();
  // Neither a yes nor a budget can be given to one of a plugin.
  codex.plugin = "t3-code";
  orchard.mock.changed([], ["prj-orchard"]);
  await expect(says).toContainText("This Lead is on Codex, which ran through a plugin, and Orchard starts nothing there any more. Every result comes to you");
  await expect(says.getByRole("link")).toHaveText(["Change the Lead"]);
  delete codex.plugin;
  await page.goto(`${orchard.url}#/projects/prj-orchard/settings/lead`);
  await page.getByText("What it did and what it may do").click();
  await expect(page.getByRole("region", { name: "Project Lead" })).toContainText("None. Who accepts results");
  codex.starts = "balanced";
  orchard.mock.changed([], ["prj-orchard"]);
  const lead = page.getByRole("region", { name: "Project Lead" });
  await expect(lead).toContainText("Of 1 workflow. Who accepts results");
  await expect(lead).toContainText("By itself, when a worker asks or leaves a result that it may accept");
  await expect(lead).toContainText("It got 3 questions or results.");
  orchard.mock.accepts.get("prj-orchard")!.shift();
  orchard.mock.changed([], ["prj-orchard"]);
  await expect(lead).toContainText("Only for older tasks. Who accepts results");
});

test("a project without checks says that nothing is tried, and only the owner's own tick lets it through", async ({ page, orchard }) => {
  orchard.mock.project("prj-orchard").checks = [];
  await orchard.open("projects/prj-orchard/accepts?workflow=flow-build");
  const [build, review] = [phase(page, "Build"), phase(page, "Review")];
  await build.getByRole("radio", { name: LEAD }).check();
  await expect(build).toContainText("So every result of Build still comes to you.");
  await expect(build).not.toContainText("Only if every check passed.");
  const tick = (one: typeof build) => one.getByRole("checkbox", { name: "The Lead may accept it although nothing was tried" });
  await expect(tick(build)).not.toBeChecked();
  await tick(build).check();
  await review.getByRole("radio", { name: LEAD }).check();
  await page.getByRole("button", { name: "Let the Lead accept this" }).click();
  await expect(flow(page, "Build and review")).toContainText("The Lead accepts Build, also if nothing was tried, and Review if every check passed");
  expect(orchard.sent()[0]!.body).toMatchObject({ phases: [{ needs: [] }, { needs: ["checks_passed", "independent_review"] }] });
});

test("a workflow that changes while the owner chooses is not what they chose for", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard/accepts?workflow=flow-build");
  await phase(page, "Build").getByRole("radio", { name: LEAD }).check();
  orchard.mock.world.packs[0]!.workflows[0]!.fingerprint = "flow-build-2";
  orchard.mock.changed([], ["prj-orchard"]);
  await expect(page.getByText("Changed while you were here: the workflow.")).toBeVisible();
  const save = page.getByRole("button", { name: "Let the Lead accept this" });
  await expect(save).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("button", { name: "I read what changed" }).click();
  // The choice was for the old text.
  await expect(phase(page, "Build").getByRole("radio", { name: "You", exact: true })).toBeChecked();
  expect(orchard.sent()).toEqual([]);
});

test("without a Lead there is nobody to choose, and a suggestion counts only once it is chosen", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard/accepts?workflow=example-tools-incidents/look-back");
  await expect(phase(page, "Repair the cause").getByRole("radio", { name: "You", exact: true })).toBeChecked();
  await page.getByRole("button", { name: "Fill in what the workflow suggests" }).click();
  await expect(phase(page, "Repair the cause").getByRole("radio", { name: LEAD })).toBeChecked();
  await expect(phase(page, "Reconstruct").getByRole("radio", { name: "You", exact: true })).toBeChecked();
  delete orchard.mock.project("prj-orchard").lead;
  orchard.mock.changed([], ["prj-orchard"]);
  await expect(page.getByText("This project has no Lead, so you accept every result.")).toBeVisible();
  await expect(page.getByRole("radio")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Change" })).toHaveCount(0);
});

// Guards tap, rights: whether the checks may accept a step, and that the page says when they did
import type { Page } from "@playwright/test";
import { audit, dock, expect, made, more, startLater, step, test, type Orchard } from "./orchard.ts";

const MERGE = "A merge rule still waits for acceptance and review.";
const TICK = "Accept a step by itself if every check passes";
const tick = (page: Page) => page.getByRole("checkbox", { name: TICK });
const usual = ({ mock }: Orchard) => { mock.project("prj-orchard").agent = { accountId: "acc-codex" }; };
const withDraft = ({ mock }: Orchard) => { mock.project("prj-orchard").upstream = { host: "github.com", repository: "tide/timer", branch: "next", readAt: "2026-12-21T09:00:00Z" }; };
const draft = (page: Page) => page.getByRole("checkbox", { name: "Open the work as a draft pull request by itself" });
const OF_REQUEST = "The checks on the pull request count too.";
const starts = (orchard: Orchard) => (orchard.sent().at(-1)!.body as { startsItself: object }).startsItself;
const approve = (page: Page) => dock(page).getByRole("button", { name: "Approve and start with Codex" });

const reminder = (page: Page) => dock(page).getByRole("button", { name: "The checks may accept steps." });

test("the dock names the right before the tap and brings its tick into view", async ({ page, orchard }) => {
  usual(orchard);
  await orchard.open("tasks/t-guide");
  await expect(approve(page)).toBeInViewport({ ratio: 1 });
  await expect(reminder(page)).toBeInViewport({ ratio: 1, timeout: 3000 });
  await reminder(page).click();
  await expect(tick(page)).toBeInViewport({ ratio: 1 });
  await expect(tick(page)).toBeFocused();
  await expect(page.getByText(MERGE)).toBeVisible();
  await tick(page).uncheck();
  await expect(page.getByText(MERGE)).toHaveCount(0);
  await expect(reminder(page)).toHaveCount(0);
  await expect(approve(page)).toBeInViewport({ ratio: 1 });
  await approve(page).click();
  await expect.poll(() => orchard.mock.task("t-guide").startsItself?.holds).toBe(true);
  expect(starts(orchard)).not.toHaveProperty("checksAccept");
});

test("the checks may accept the first step of each new change, never its last one", async ({ page, orchard }) => {
  usual(orchard);
  const task = orchard.mock.task("t-guide");
  task.namesChanges = { changes: [
    { name: "data", title: "Keep the time", says: "Goes on with the work so far", id: "t-guide-1" },
    { name: "page", title: "Show the time", says: "New", anew: true },
  ], out: [] };
  await orchard.open("tasks/t-guide?show=design");
  await expect(tick(page)).toBeChecked();
  await expect(page.getByRole("main")).toContainText("The checks may accept Build of “Keep the time” and Build of “Show the time”. You accept the other steps.");
  await tick(page).uncheck();
  await expect(page.getByRole("main")).not.toContainText("The checks may accept Build");
});

test("the yes to start lets the checks accept, and says what still waits for the owner", async ({ page, orchard }) => {
  withDraft(orchard);
  usual(orchard);
  await orchard.open("tasks/t-guide?show=design");
  await expect(tick(page)).toBeChecked();
  await expect(page.getByRole("main")).toContainText("mise exec -- node scripts/check.mjs");
  await expect(page.getByRole("main")).toContainText("The checks may accept Build. You accept the other steps.");
  await expect(page.getByRole("main")).toContainText(OF_REQUEST);
  await expect(dock(page).getByText(OF_REQUEST)).toBeInViewport({ ratio: 1 });
  await audit(page);
  await expect(reminder(page)).toBeInViewport({ ratio: 1 });
  await expect(approve(page)).toBeInViewport({ ratio: 1 });
  await approve(page).click();
  await expect.poll(() => orchard.mock.task("t-guide").startsItself?.holds).toBe(true);
  expect(starts(orchard)).toMatchObject({ checksAccept: true, requestChecks: true, checksShown: orchard.mock.project("prj-orchard").checks });
});

for (const lead of [[], ["Build"]]) {
  test(`Build starts by itself and stays with the owner ${lead.length ? "with" : "without"} a Lead`, async ({ page, orchard }) => {
    usual(orchard);
    orchard.mock.task("t-guide").leadByHand = lead;
    await orchard.open("tasks/t-guide?show=design");
    await expect(approve(page)).toBeVisible();
    await expect(tick(page)).toHaveCount(0);
    await expect(page.getByRole("main")).toContainText("You accept each step before the next one starts.");
    await approve(page).click();
    await expect.poll(() => orchard.mock.task("t-guide").startsItself?.holds).toBe(true);
    expect(starts(orchard)).not.toHaveProperty("checksAccept");
  });
}

const OWNER = "You accept each step before the next one starts.";
const LEAD = "The Lead may accept Build. You accept the other steps.";
const CHECKS = "The checks may accept Build and Verify. You accept the other steps.";

for (const [state, chosen, who, words] of [
  ["ready", true, "Lead", OWNER], ["ready", false, "Lead", LEAD], ["working", false, "Lead", LEAD],
  ["ready", true, "owner", OWNER], ["ready", false, "owner", OWNER], ["working", false, "owner", OWNER],
  ["ready", true, "checks", CHECKS], ["ready", false, "checks", "The checks may accept Verify. You accept the other steps."],
  ["working", false, "checks", "The checks may accept Verify. You accept the other steps."],
] as const) {
  test(`Build is ${state} and ${chosen ? "chosen" : "outside the selection"} with ${who}`, async ({ page, orchard }) => {
    usual(orchard);
    const task = orchard.mock.task("t-logs");
    const build = task.phaseDetails[0]!;
    if (who !== "checks") task.leadByHand = who === "Lead" ? ["Build"] : [];
    task.phaseDetails.splice(1, 0, { ...build, id: "t-logs-verify", name: "Verify", status: "blocked" });
    build.status = state;
    const run = orchard.mock.task("t-pays").phaseDetails.find((one) => one.run)!.run!;
    if (state === "working") build.run = run;
    await orchard.open("tasks/t-logs");
    const form = await more(page, "Let phases start by themselves…");
    const step = form.getByRole("checkbox", { name: "Build", exact: true });
    if (!chosen && state === "ready") await step.uncheck();
    if (state === "working") await expect(step).toHaveCount(0);
    const answer = form.locator("p").filter({ hasText: /The (Lead|checks) may accept|You accept (each step|the other steps)/ });
    await expect(answer).toHaveText([words]);
    if (who === "checks") await expect(tick(page)).toBeChecked();
    else await expect(tick(page)).toHaveCount(0);
    if (who === "Lead" && chosen) {
      build.run = run;
      build.status = "working";
      orchard.mock.changed([task.id]);
      await expect(step).toHaveCount(0);
      await expect(answer).toHaveText([LEAD]);
      build.status = "done";
      task.leadByHand = [];
      orchard.mock.changed([task.id]);
      await expect(answer).toHaveText([OWNER]);
    }
  });
}

test("a gap between chosen phases is no next step", async ({ page, orchard }) => {
  usual(orchard);
  const task = orchard.mock.task("t-logs");
  const build = task.phaseDetails[0]!;
  task.phaseDetails.splice(1, 0, { ...build, id: "t-logs-verify", name: "Verify", status: "blocked" });
  await orchard.open("tasks/t-logs");
  const form = await more(page, "Let phases start by themselves…");
  await expect(tick(page)).toBeChecked();
  await form.getByRole("checkbox", { name: "Verify", exact: true }).uncheck();
  await expect(tick(page)).toHaveCount(0);
  await form.getByRole("checkbox", { name: "Verify", exact: true }).check();
  await expect(tick(page)).toBeChecked();
});

test("changing the commands before approval needs another look", async ({ page, orchard }) => {
  usual(orchard);
  await orchard.open("tasks/t-guide?show=design");
  await expect(tick(page)).toBeChecked();
  orchard.mock.project("prj-orchard").checks[0]!.command = ["make", "all"];
  orchard.mock.changed([], ["prj-orchard"]);
  await expect(dock(page).getByRole("group", { name: "What changed" })).toContainText("the checks that test the work, now make all");
  await expect(approve(page)).toBeDisabled();
});

for (const before of [true, false]) {
  test(`the new commands offer the previous choice, ${before ? "on" : "off"}, and only the tap decides`, async ({ page, orchard }) => {
    const task = orchard.mock.task("t-late");
    const project = orchard.mock.project(task.projectId);
    task.startsItself = { number: 7, accountId: "acc-codex", phaseIds: task.phaseDetails.slice(1).map((one) => one.id), by: "owner", at: "2026-12-21T09:00:00Z", holds: true, tries: 0, triesUsed: 0, says: "Review starts next." };
    task.checksChoice = before;
    task.checksUnder = ["Build"];
    project.olderChecks = [{ taskId: task.id, title: task.title, checks: project.checks }];
    project.checks = [{ name: "Build", command: ["make", "test"] }];
    await orchard.open("tasks/t-late?phase=t-late-build");
    await page.getByRole("region", { name: "Result of Build" }).getByRole("link", { name: /^Checks/ }).click();
    const group = page.getByRole("group", { name: "Older checks" }).first();
    await expect(group).toContainText("Build: make test");
    const choice = group.getByRole("checkbox", { name: TICK });
    await expect(choice).toBeChecked({ checked: before });
    await choice.click();
    await group.getByRole("button", { name: "Use the new checks for this task" }).click();
    await expect(group).toHaveCount(0);
    const sent = orchard.sent().find(({ path }) => path.endsWith("/t-late/checks"))!;
    expect(sent.body).toMatchObject({ checks: project.checks });
    if (before) expect(sent.body).not.toHaveProperty("acceptUnder");
    else expect(sent.body).toHaveProperty("acceptUnder", 7);
  });
}

test("without the tick each step waits, and nothing of it is sent", async ({ page, orchard }) => {
  usual(orchard);
  await orchard.open("tasks/t-guide?show=design");
  await tick(page).click();
  await expect(page.getByRole("main")).toContainText("You accept each step before the next one starts.");
  await approve(page).click();
  await expect.poll(() => orchard.mock.task("t-guide").startsItself?.holds).toBe(true);
  expect(starts(orchard)).not.toHaveProperty("checksAccept");
});

// The Host takes this yes only from a page that said it, and it is for what Orchard sends back too.
test("the checks of the pull request count only with a yes that says so", async ({ page, orchard }) => {
  withDraft(orchard);
  usual(orchard);
  await orchard.open("tasks/t-guide?show=design");
  const main = page.getByRole("main");
  await tick(page).click();
  await expect(main, "one that failed is still sent back").toContainText(OF_REQUEST);
  await expect(dock(page).getByText(OF_REQUEST)).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "Change how often it tries again" }).click();
  await page.getByRole("radio", { name: "Never" }).click();
  await expect(main).not.toContainText(OF_REQUEST);
  await approve(page).click();
  await expect.poll(() => orchard.mock.task("t-guide").startsItself?.holds).toBe(true);
  expect(starts(orchard)).not.toHaveProperty("requestChecks");
});

for (const place of [false, true]) {
  test(`no pull request checks ${place ? "after taking back the draft" : "without a place for a draft"}`, async ({ page, orchard }) => {
    usual(orchard);
    if (place) withDraft(orchard);
    await orchard.open("tasks/t-guide");
    await expect(tick(page)).toBeChecked();
    if (place) {
      await expect(dock(page).getByText(OF_REQUEST)).toBeInViewport({ ratio: 1 });
      await draft(page).uncheck();
    }
    await expect(page.getByText(OF_REQUEST)).toHaveCount(0);
    await approve(page).click();
    await expect.poll(() => orchard.mock.task("t-guide").startsItself?.holds).toBe(true);
    expect(starts(orchard)).not.toHaveProperty("requestChecks");
    expect(starts(orchard)).toMatchObject({ checksAccept: true });
  });
}

test("the list counts the checks only for an approved draft", async ({ page, orchard }) => {
  usual(orchard);
  withDraft(orchard);
  orchard.mock.proposes();
  await orchard.open("projects/prj-orchard/proposal");
  await expect(page.getByText(OF_REQUEST)).toBeVisible();
  await draft(page).uncheck();
  await expect(page.getByText(OF_REQUEST)).toHaveCount(0);
  await page.getByRole("button", { name: "Accept and start when ready" }).click();
  await expect(page.getByText("Accepted", { exact: true })).toBeVisible();
  const yes = orchard.sent().find(({ path }) => path.startsWith("/api/projects/prj-orchard/proposals"))!.body;
  expect(yes).not.toHaveProperty("requestChecks");
});

test("what did not run on the pull request is named beside the step and in each question about it", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [build, task] = mock.phase("t-late-build");
  for (const check of build.checks) check.state = "pass";
  const says = "Did not run on GitHub: Windows.";
  build.result!.requestChecks = { says: "The checks of the pull request passed.", passed: true };
  await orchard.open("tasks/t-late?phase=t-late-build");
  const main = page.getByRole("main");
  await expect(main).toContainText("The checks of the pull request passed.");
  await expect(main).not.toContainText(says);
  build.result!.requestChecks = { says };
  mock.changed([task.id], []);
  await expect(main).toContainText(says);
  // The tap was for what stood there before.
  await expect(dock(page).getByRole("group", { name: "What changed" })).toContainText("what the checks of the pull request say");
  await expect(dock(page).getByRole("button", { name: /^Accept/ })).toBeDisabled();
  await audit(page);
  await page.goto(`${orchard.url}#/needs-you`);
  await expect(main).toContainText("Did not run on GitHub: Windows.");
  const acceptedByChecks = "Did not run on GitHub: Windows, so the project's checks decided.";
  await expect(main).not.toContainText("so the project's checks decided");
  build.result!.requestChecks = { says: acceptedByChecks };
  build.status = "done";
  build.result!.decision = { kind: "accepted", by: "orchard", at: "2026-12-21T09:00:00Z", byChecks: { tests: [] } };
  mock.changed([task.id], []);
  await orchard.open("tasks/t-late");
  await expect(step(page, "Build")).toHaveText(/, done$/);
  const accepted = await made(page, "Build");
  await expect(accepted).toContainText(acceptedByChecks);
  await expect(accepted).not.toContainText("every check passed");
  const last = task.phaseDetails.at(-1)!;
  last.status = "result";
  last.result = { ...build.result!, id: "latest" };
  delete last.result.decision;
  delete last.result.requestChecks;
  mock.changed([task.id], []);
  await orchard.open("tasks/t-late?phase=" + last.id);
  const question = page.getByRole("region", { name: "What is asked of you" });
  await expect(question).toContainText(acceptedByChecks);
  await expect(question).not.toContainText("every check passed");
  await page.goto(`${orchard.url}#/needs-you`);
  await expect(main).toContainText(acceptedByChecks);
});

test("a reason that Orchard gave already is not said twice", async ({ page, orchard }) => {
  const [build] = orchard.mock.phase("t-late-build");
  const says = "Checks of the pull request failed: Linux.";
  Object.assign(build.result!, { requestChecks: { says }, checksLeft: `The result names a gap. ${says}` });
  await orchard.open("tasks/t-late?phase=t-late-build");
  await expect(page.getByRole("main").getByText(says)).toHaveCount(1);
});

test("it is not asked where no check could accept anything, or nothing starts", async ({ page, orchard }) => {
  usual(orchard);
  const { mock } = orchard;
  await orchard.open("tasks/t-guide?show=design");
  await expect(tick(page)).toBeVisible();
  await startLater(page);
  await expect(tick(page)).toHaveCount(0);
  mock.project("prj-orchard").checks.splice(0);
  await page.reload();
  await expect(approve(page)).toBeVisible();
  await expect(tick(page)).toHaveCount(0);
  await approve(page).click();
  await expect.poll(() => mock.task("t-guide").startsItself?.holds).toBe(true);
  expect(starts(orchard)).not.toHaveProperty("checksAccept");
});

test("a step that the checks accepted says so, also at the draft, and names the tests that it touched", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [build, task] = mock.phase("t-late-build");
  for (const check of build.checks) check.state = "pass";
  build.status = "done";
  build.result!.decision = { kind: "accepted", by: "orchard", at: "2026-12-21T09:00:00Z", byChecks: { tests: ["tests/late.rs"] } };
  mock.project("prj-orchard").upstream = { host: "github.com", repository: "tide/timer", branch: "next", readAt: "2026-12-21T09:00:00Z" };
  task.drafts = { number: 1, says: "It opens as a draft.", by: "the owner", at: "2026-12-21T09:00:00Z" };
  mock.draft(task);
  mock.sent(task);
  await orchard.open("tasks/t-late");
  await expect(step(page, "Build")).toHaveText(/, done$/);
  const one = await made(page, "Build");
  await expect(one).toContainText("Accepted by Orchard, because every check passed");
  await expect(one).toContainText("Changed tests that Orchard recognizes: tests/late.rs.");
  const there = page.getByRole("region", { name: /#\d+$/ });
  await expect(there).toContainText("Opened by itself. Orchard accepted Build, because every check passed. You accept the work at the end.");
  await expect(there).not.toContainText("You have not accepted this work yet");
  await audit(page);
});

test("while Orchard looks nobody is asked, and what it leaves to the owner says why", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [build, task] = mock.phase("t-late-build");
  build.result!.checksFirst = true;
  await orchard.open("tasks/t-late?phase=t-late-build");
  const asked = page.getByRole("region", { name: "What is asked of you" });
  await expect(asked).toContainText("Orchard looks at the checks of Build first");
  // They may decide it all the same.
  await expect(dock(page).getByRole("button", { name: /^Accept/ })).toBeVisible();
  await audit(page);
  delete build.result!.checksFirst;
  build.result!.checksLeft = "The result names a gap.";
  mock.changed([task.id], []);
  await expect(asked).toContainText("The result of Build waits for your decision");
  await expect(page.getByRole("main")).toContainText("Why Orchard did not accept this by itself: The result names a gap.");
  await audit(page);
});

test("the page of who accepts says that a yes can let the checks do it, and how to rule that out", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard/accepts");
  const main = page.getByRole("main");
  await expect(main).toContainText("When you approve a task you can also let the checks accept a step. That does not count for a workflow that you choose for here.");
  await main.getByRole("link", { name: "always needs a person" }).click();
  await expect(page.getByRole("heading", { name: "Always needs a person" }).first()).toBeVisible();
  await expect(page.getByRole("main")).toContainText("Accept a result");
});

test("the tick names only the steps on lines that leave them to the checks", async ({ page, orchard }) => {
  usual(orchard);
  const list = orchard.mock.proposes();
  const other = list.tasks[1]!;
  other.workflow = { ...other.workflow, leadByHand: [] };
  await orchard.open("projects/prj-orchard/proposal");
  await expect(tick(page)).toBeChecked();
  await expect(page.getByRole("main")).toContainText("The checks may accept Build of “Write a month as CSV”. You accept the other steps.");
  await page.getByRole("button", { name: "Accept and start when ready" }).click();
  await expect(page.getByText("Accepted", { exact: true })).toBeVisible();
  const yes = orchard.sent().find(({ path }) => path.startsWith("/api/projects/prj-orchard/proposals"))!.body;
  expect(yes).toHaveProperty("checksAccept", [{ key: "format", step: "Build" }]);
});

for (const checked of [true, false]) {
  test(`the owner accepts the Lead’s list with the tick ${checked ? "on" : "off"}`, async ({ page, orchard }) => {
    usual(orchard);
    orchard.mock.proposes();
    await orchard.open("projects/prj-orchard/proposal");
    await expect(tick(page)).toBeChecked();
    if (!checked) await tick(page).click();
    await page.getByRole("button", { name: "Accept and start when ready" }).click();
    await expect(page.getByText("Accepted", { exact: true })).toBeVisible();
    const yes = orchard.sent().find(({ path }) => path.startsWith("/api/projects/prj-orchard/proposals"))!.body;
    if (checked) expect(yes).toHaveProperty("checksAccept", [{ key: "format", step: "Build" }, { key: "kept", step: "Build" }]);
    else expect(yes).not.toHaveProperty("checksAccept");
  });
}

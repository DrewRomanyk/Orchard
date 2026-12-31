// Guards tap, rights: whether the checks may accept a step, and that the page says when they did
import type { Page } from "@playwright/test";
import { audit, dock, expect, made, more, startLater, step, test, type Orchard } from "./orchard.ts";

const TICK = "Accept a step by itself if every check passes";
const tick = (page: Page) => page.getByRole("checkbox", { name: TICK });
const usual = ({ mock }: Orchard) => { mock.project("prj-orchard").agent = { accountId: "acc-codex" }; };
const starts = (orchard: Orchard) => (orchard.sent().at(-1)!.body as { startsItself: object }).startsItself;
const approve = (page: Page) => dock(page).getByRole("button", { name: "Approve and start with Codex" });

test("the yes to start lets the checks accept, and says what still waits for the owner", async ({ page, orchard }) => {
  usual(orchard);
  await orchard.open("tasks/t-guide?show=design");
  await expect(tick(page)).toBeChecked();
  await expect(page.getByRole("main")).toContainText("You still accept every review and the last step");
  await audit(page);
  await approve(page).click();
  await expect.poll(() => orchard.mock.task("t-guide").startsItself?.holds).toBe(true);
  expect(starts(orchard)).toMatchObject({ checksAccept: true, checksShown: orchard.mock.project("prj-orchard").checks });
});

for (const lead of [[], ["Build"]]) {
  test(`the setting gives Build to ${lead.length ? "the Lead" : "the owner"}`, async ({ page, orchard }) => {
    usual(orchard);
    orchard.mock.task("t-guide").leadMayAccept = lead;
    await orchard.open("tasks/t-guide?show=design");
    await expect(approve(page)).toBeVisible();
    await expect(tick(page)).toHaveCount(0);
    await expect(page.getByRole("main")).toContainText(lead.length ? "The Lead may accept Build." : "You accept each step before the next one starts.");
    await approve(page).click();
    await expect.poll(() => orchard.mock.task("t-guide").startsItself?.holds).toBe(true);
    expect(starts(orchard)).not.toHaveProperty("checksAccept");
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
  await expect(one).toContainText("This change also touched what a check can go by: tests/late.rs.");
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
    if (checked) expect(yes).toHaveProperty("checksAccept", true);
    else expect(yes).not.toHaveProperty("checksAccept");
  });
}

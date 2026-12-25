import { audit, expect, opened, overview, readWorkerLog, test } from "./orchard.ts";

// What the page says is what happened, also when it went wrong.

const wide = () => test.info().project.name === "desktop";
const LOCKED = "fatal: cannot lock ref 'refs/heads/orchard/refuse-late-saves-build'";

test("a branch that Git refused is never said to be there, and can be tried again", async ({ page, orchard }) => {
  orchard.mock.noBranch = LOCKED;
  orchard.mock.phase("t-late-build")[0].checks.forEach((c) => (c.state = "pass"));
  await orchard.open("tasks/t-late?phase=t-late-build");
  await page.getByRole("button", { name: /^Accept commit/ }).click();
  const card = page.getByRole("article", { name: "Result of Build" });
  // The name can exist there, so the page speaks of the commit and never of the branch.
  await expect(card).toContainText(/The accepted commit \w{7} is not in your repository yet. Orchard still has it/);
  await expect(card).not.toContainText("does not have the branch");
  await expect(card).toContainText(LOCKED);
  await expect(card).toContainText("the worker did nothing wrong");
  await expect(card).not.toContainText("Your repository has it");

  await page.goto(`${orchard.url}#/`);
  const item = page.getByRole("row").filter({ hasText: "Not in your repository" }).last();
  await expect(item).toContainText(LOCKED);
  await expect(item).not.toContainText("The worker says");
  // The same words stood there before, so only the answer says that this try is over.
  const answered = page.waitForResponse(/\/branch$/);
  await item.getByRole("button", { name: "Try again" }).click();
  await answered;
  await expect(item).toContainText(LOCKED);
  orchard.mock.noBranch = undefined;
  await item.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("Not in your repository")).toHaveCount(0);
  const { branch, result, delivery } = orchard.mock.phase("t-late-build")[0];
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/phases/t-late-build/branch", body: { resultId: result!.id, branch } });
  expect(delivery).toEqual({ state: "delivered", branch });
  await page.goto(`${orchard.url}#/tasks/t-late?phase=t-late-build`);
  // What became of the branch since then is not Orchard's to say.
  await expect(card).toContainText("Orchard added it to your repository as the branch");
  await expect(card).not.toContainText("Your repository has it");
});

test("something in the way of the branch can stay, and the commit gets another name", async ({ page, orchard }) => {
  const why = "Your repository already has a branch orchard/refuse-late-saves-build, at commit 0123456789ab, and Orchard did not put it there.";
  const [phase] = orchard.mock.phase("t-late-build");
  phase.checks.forEach((c) => (c.state = "pass"));
  orchard.mock.noBranch = why;
  await orchard.open("tasks/t-late?phase=t-late-build");
  await page.getByRole("button", { name: /^Accept commit/ }).click();
  const card = page.getByRole("article", { name: "Result of Build" });
  // The mock has it once the tap arrived there.
  await expect(card).toContainText(why);
  const { otherName } = phase.delivery!;
  await expect(card).toContainText(otherName!);
  await card.getByRole("button", { name: "Add it under this name" }).click();
  await expect(card).toContainText(`Orchard added it to your repository as the branch ${otherName}`);
  // The phase says where its work is now, and not the name that belongs to somebody else.
  await expect(page.getByRole("region", { name: "Where Build is kept" }).locator("code").first()).toHaveText(otherName!);
  expect(orchard.sent().at(-1)!.body).toMatchObject({ resultId: phase.result!.id, branch: otherName });
});

test("the page of what needs you does not call things fine while accepted work is missing", async ({ page, orchard }) => {
  const phase = orchard.mock.phase("t-index-build")[0];
  for (const task of orchard.mock.world.tasks) if (task.id !== "t-index") task.phaseDetails.forEach((p) => (p.status = "blocked"));
  phase.delivery = { state: "failed", branch: phase.branch!, why: LOCKED, otherName: "orchard-index-r1" };
  await orchard.open();
  await expect(page.getByText("Not in your repository").first()).toBeVisible();
  await expect(page.locator("[data-slot=summary]")).toContainText("An accepted commit is not in your repository yet.");
  await expect(page.locator("[data-slot=summary]")).not.toContainText("Nothing is held up");
});

test("edits of a worker that never saved are not after a save", async ({ page, orchard }) => {
  const phase = orchard.mock.phase("t-drafts-build")[0];
  delete phase.save;
  await orchard.open("tasks/t-drafts?phase=t-drafts-build");
  await expect(page.getByText("Nothing was saved")).toBeVisible();
  await expect(page.getByText(/changed after that save/)).toHaveCount(0);
  await expect(page.getByText(/2 files changed and were not saved/)).toBeVisible();
});

test("a branch on its way is not said to be there", async ({ page, orchard }) => {
  orchard.mock.phase("t-index-build")[0].delivery = { state: "waiting", branch: "orchard/t-index-build" };
  await orchard.open("tasks/t-index?phase=t-index-build");
  await expect(page.getByText("Orchard is adding the branch")).toBeVisible();
  await expect(page.getByText("Orchard added it")).toHaveCount(0);
});

test("the owner's receipt says what the chosen option means", async ({ page, orchard }) => {
  const [r] = orchard.mock.request("req-cut");
  Object.assign(r, { with: "owner" });
  r.options = [{ responseId: "a", label: "Same", consequence: "At home." }, { responseId: "b", label: "Same", consequence: "On the phone." }];
  await orchard.open(`tasks/${r.taskId}?phase=${r.phaseId}&question=req-cut`);
  const card = page.getByRole("article", { name: r.ask });
  await card.getByRole("radio").nth(1).check();
  await card.getByRole("button", { name: /^Record for/ }).click();
  await expect(card.locator("#a-req-cut")).toContainText("On the phone.");
  await expect(card.locator("#a-req-cut")).not.toContainText("At home.");
});

test("an answer without an option shows its words, on the question and beside what needs you", async ({ page, orchard }) => {
  const [r] = orchard.mock.request("req-sort");
  Object.assign(r.answer!, { label: "Newest first, always.", responseId: undefined, consequence: undefined, note: undefined });
  await orchard.open();
  const item = page.getByRole("row").filter({ hasText: "The Lead answered" }).last();
  await expect(item).toContainText("“Newest first, always.”");
  await page.goto(`${orchard.url}#/tasks/t-index?phase=t-index-build&question=req-sort`);
  await expect(page.locator("#a-req-sort")).toContainText("None of the options. “Newest first, always.”");
});

test("a long log opens at its end, goes back on request, and counts as read only at its end", async ({ page, orchard }) => {
  const at = "2026-12-22T09:00:00Z";
  orchard.mock.world.logs.set("t-drafts-build", Array.from({ length: 1301 }, (_, i) => ({ n: i + 1, at, kind: "said" as const, text: `Line ${i + 1}.` })));
  await orchard.open("tasks/t-drafts");
  const next = page.getByRole("region", { name: "Continue Build" });
  // On a phone it is behind the log meanwhile.
  const looked = page.getByRole("checkbox", { name: "I looked at what the last worker did", includeHidden: true });
  await expect(looked).toBeDisabled();
  await next.getByRole("button", { name: "Open its log" }).click();
  const log = opened(page);
  await expect(log.getByText("Line 1301.", { exact: true })).toBeAttached();
  await expect(looked).toBeDisabled();
  await log.getByRole("button", { name: "Show 500 of 1001 earlier lines" }).click();
  await expect(log.getByText("Line 502.", { exact: true })).toBeAttached();
  await log.getByRole("button", { name: "Show 500 of 501 earlier lines" }).click();
  await log.getByRole("button", { name: "Show 1 earlier line" }).click();
  await expect(log.getByRole("listitem")).toHaveCount(1301);
  await expect(log.getByRole("listitem").first()).toContainText("Line 1.");
  await expect(looked).toBeDisabled();
  await log.getByRole("button", { name: "Go to the end" }).click();
  await expect(log.getByText("The log of worker 1 ends here.")).toBeInViewport();
  await overview(page);
  await looked.check();
});

test("a confirmation that is off because something changed says so there, and leads to it", async ({ page, orchard }) => {
  await orchard.open("tasks/t-drafts");
  await readWorkerLog(page);
  const looked = page.getByRole("checkbox", { name: "I looked at what the last worker did" });
  await expect(looked).toBeEnabled();
  const [phase] = orchard.mock.phase("t-drafts-build");
  phase.run!.detail = "It ended for another reason.";
  orchard.mock.changed(["t-drafts"]);
  await expect(looked).toBeDisabled();
  await page.getByRole("button", { name: "Read what changed", exact: true }).click();
  const box = page.getByRole("region", { name: "Continue Build" }).locator(".changed");
  await expect(box).toBeFocused();
  await expect(box).toBeInViewport();
  await box.getByRole("button", { name: "I read what changed" }).click();
  await looked.check();
  await expect(page.getByText("Something changed while you were here.")).toBeHidden();
});

test("a new worker's log has to be read again", async ({ page, orchard }) => {
  await orchard.open("tasks/t-drafts");
  await readWorkerLog(page);
  const looked = page.getByRole("checkbox", { name: "I looked at what the last worker did" });
  await looked.check();
  const [phase] = orchard.mock.phase("t-drafts-build");
  if (!wide()) phase.run!.generation = 2;
  else {
    // The log is open beside the task, so the end of the newer one has to be out of sight.
    orchard.mock.world.logs.set("t-drafts-build", Array.from({ length: 200 }, (_, i) => ({ n: i + 1, at: phase.run!.startedAt, kind: "said" as const, text: `Line ${i + 1}.` })));
    phase.run!.generation = 2;
    await page.reload();
  }
  orchard.mock.changed();
  await expect(looked).not.toBeChecked();
  await expect(looked).toBeDisabled();
});

test("a folder that was kept is named before a new worker starts", async ({ page, orchard }) => {
  orchard.mock.phase("t-drafts-build")[0].run!.kept = "/Users/drew/Orchard/kept/p7-1";
  await orchard.open("tasks/t-drafts");
  await expect(page.getByRole("region", { name: "Continue Build" })).toContainText("/Users/drew/Orchard/kept/p7-1");
});

test("what workers reported stands under the project, newest first, with where it came from", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard");
  const area = page.getByRole("region", { name: "What workers reported" });
  const reports = area.locator("li.item");
  await expect(reports).toHaveCount(2);
  await expect(reports.first()).toContainText("cargo was missing and nothing said so.");
  await expect(reports.last()).toContainText("The Lead");
  await area.getByText("How to see it, and why it may happen").click();
  await expect(area).toContainText("Run cargo --version as a worker.");
  await reports.first().getByRole("link", { name: "Build: Refuse late saves" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Refuse late saves");
});

test("many reports are shown a few at a time", async ({ page, orchard }) => {
  const [one] = orchard.mock.world.feedback.get("prj-orchard")!;
  orchard.mock.world.feedback.set("prj-orchard", Array.from({ length: 7 }, (_, i) => ({ ...one!, id: `f${i}` })));
  await orchard.open("projects/prj-orchard");
  const area = page.getByRole("region", { name: "What workers reported" });
  await expect(area.locator("li.item")).toHaveCount(5);
  await area.getByRole("button", { name: "Show 2 older reports" }).click();
  await expect(area.locator("li.item")).toHaveCount(7);
});

test("a demo says that it is one, and takes no repository", async ({ page, orchard }) => {
  orchard.mock.demo = true;
  await orchard.open("projects/new");
  await expect(page.getByText("This is a demo.", { exact: true })).toBeVisible();
  await expect(page.getByText("it works only in its own projects")).toBeVisible();
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await orchard.open("tasks/t-drafts");
  await expect(page.getByText("no model is asked")).toBeVisible();
});

test("real work does not look like a demo", async ({ page, orchard }) => {
  await orchard.open("projects/new");
  await expect(page.getByRole("textbox").first()).toBeVisible();
  await expect(page.getByText("This is a demo")).toHaveCount(0);
});

test("an answer of the Lead in an accepted phase is corrected by reopening that phase first", async ({ page, orchard }) => {
  const [request] = orchard.mock.request("req-sort");
  await orchard.open();
  const settled = page.getByRole("region", { name: "What the Lead takes care of" }).getByRole("row").filter({ hasText: request.ask });
  await expect(settled).toContainText("The Lead answered");
  await expect(settled).toContainText("Build is accepted, so this answer is final for now. To correct it, reopen Build first.");
  await expect(settled.getByRole("link", { name: "Correct this" })).toHaveCount(0);

  // An old link leads to the same words, and to no form that could only be refused.
  await page.goto(`${orchard.url}#/tasks/t-index?phase=t-index-build&question=req-sort&correct=1`);
  const card = page.getByRole("article", { name: request.ask });
  await expect(card).toContainText("To correct it, reopen Build first.");
  await expect(card.getByRole("button")).toHaveText([/^r1$/]);
  await expect(card.getByRole("radio")).toHaveCount(0);

  await page.getByText("Reopen this phase").click();
  await page.getByLabel("What should change?").fill("Keep the order on disk.");
  await page.getByRole("button", { name: "Reopen Build" }).click();
  await expect(card.getByRole("radio", { name: /Keep the order on disk/ })).toBeVisible();
  await expect(card).not.toContainText("reopen Build first");
});

test("a phase that is accepted while the owner corrects an answer closes the form", async ({ page, orchard }) => {
  const [request] = orchard.mock.request("req-sort");
  const [phase] = orchard.mock.phase("t-index-build");
  phase.status = "result";
  delete phase.result!.decision;
  await orchard.open("tasks/t-index?phase=t-index-build&question=req-sort&correct=1");
  const card = page.getByRole("article", { name: request.ask });
  await expect(card.getByRole("radio")).not.toHaveCount(0);
  phase.status = "done";
  orchard.mock.changed();
  await expect(card.getByRole("radio")).toHaveCount(0);
  await expect(card).toContainText("reopen Build first");
});

test("an accepted phase promises no next worker for what still waits there", async ({ page, orchard }) => {
  const [phase] = orchard.mock.phase("t-index-build");
  phase.waiting.push({ id: "m-late", kind: "check", text: "Recovery journey: pass, on commit b7c4410e9d2f", at: "2026-12-21T09:00:00Z" });
  await orchard.open("tasks/t-index?phase=t-index-build");
  await expect(page.getByText("Recovery journey: pass, on commit b7c4410e9d2f")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Only if you reopen this phase, its next worker gets this" })).toBeVisible();
  await expect(page.getByText("Waiting for the next worker")).toHaveCount(0);
});

test("what an earlier worker marked as handled stands before Continue, whole, until a result is accepted", async ({ page, orchard }) => {
  const [phase] = orchard.mock.phase("t-drafts-build");
  phase.waiting = [{ id: "m-2", kind: "decision", text: "Which counts?\n\nThe note", at: new Date().toISOString() }];
  phase.takenUp = [{ id: "m-1", kind: "note", text: "1. Ring the bell.\n2. Only once.", at: new Date().toISOString() }];
  await orchard.open("tasks/t-drafts");
  const taken = page.locator("section", { has: page.getByRole("heading", { name: "The next worker can also read this" }) }).last();
  await expect(taken.getByRole("listitem").filter({ hasText: "Only once." }).last()).toBeVisible();
  await expect(taken).not.toContainText("Which counts?");
  // Of many, the newest three stand open, and the older ones are one tap away.
  phase.takenUp = [1, 2, 3, 4, 5].map((n) => ({ id: `m-${n}`, kind: "note", text: `Point ${n}`, at: new Date().toISOString() }));
  orchard.mock.changed(["t-drafts"]);
  await expect(taken.getByText(/^Point/)).toHaveText(["Point 3", "Point 4", "Point 5"]);
  await taken.getByText("2 earlier ones").click();
  await expect(taken.getByText(/^Point/)).toHaveText(["Point 1", "Point 2", "Point 3", "Point 4", "Point 5"]);
  phase.takenUp = [];
  orchard.mock.changed(["t-drafts"]);
  await expect(taken).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "The next worker gets this first" })).toBeVisible();
});

test("every tap that starts an agent says if nobody can tell who is signed in", async ({ page, orchard }) => {
  const { mock } = orchard;
  const whoever = "Orchard cannot tell who is signed in to Codex, so it runs as whoever that is then.";
  mock.project("prj-pack").lead!.accountId = "acc-codex";
  const main = page.getByRole("main");

  await orchard.open("tasks/t-logs");
  const start = main.getByRole("region", { name: "Start Build" });
  await start.getByRole("radio", { name: "Claude Code" }).check();
  await expect(start).toContainText("Your Claude plan.");
  await expect(start).not.toContainText("cannot tell who is signed in");
  await start.getByRole("radio", { name: "Codex" }).check();
  await expect(start).toContainText(whoever);
  // A tool that names the person can stop doing so while the owner reads.
  await start.getByRole("radio", { name: "Claude Code" }).check();
  mock.world.accounts.find((one) => one.id === "acc-claude")!.runsAs = whoever.replace("Codex", "Claude Code");
  mock.changed();
  await expect(start).toContainText("Changed while you were here: who is signed in to Claude Code");
  await expect(start).toContainText("Orchard cannot tell who is signed in to Claude Code");

  await page.goto(`${orchard.url}#/tasks/t-names`);
  mock.phase("t-names-build")[0].status = "stopped";
  mock.changed(["t-names"]);
  const again = main.getByRole("region", { name: "Continue Build" });
  await again.getByRole("radio", { name: "Codex" }).check();
  await expect(again).toContainText(whoever);

  await page.goto(`${orchard.url}#/tasks/t-council`);
  await expect(main.getByRole("article", { name: /Is a change to a public contract/ })).toContainText(whoever);
  await page.goto(`${orchard.url}#/projects/prj-pack/lead`);
  await expect(main.getByText(whoever)).toBeVisible();
  await audit(page);

  // Saving this lets questions start the Lead without another tap.
  await page.goto(`${orchard.url}#/projects/prj-pack`);
  await main.getByRole("button", { name: "Change the Lead" }).click();
  const settings = main.locator(".panel").filter({ hasText: "Who sees questions first?" });
  await settings.getByRole("radio", { name: "Codex" }).check();
  await expect(settings).toContainText(whoever);
});

test("what a start costs holds back no question to a Lead that is at work", async ({ page, orchard }) => {
  const { mock } = orchard;
  const { lead } = mock.project("prj-pack");
  Object.assign(lead!, { status: "working", run: { generation: 1, accountId: lead!.accountId, startedAt: new Date().toISOString(), publication: 0, revision: 0 } });
  await orchard.open("tasks/t-council");
  const card = page.getByRole("article", { name: /Is a change to a public contract/ });
  const ask = card.getByRole("button", { name: "Ask the Lead" });
  await expect(ask).toHaveAttribute("aria-disabled", "false");
  mock.world.accounts.find((one) => one.id === lead!.accountId)!.pays = "Your Claude plan, which has changed.";
  mock.changed();
  await expect(card).toContainText("Your Claude plan, which has changed.");
  await expect(ask).toHaveAttribute("aria-disabled", "false");
  await expect(card).not.toContainText("Changed while you were here");
});

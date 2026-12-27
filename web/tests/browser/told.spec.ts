import { audit, dock, expect, more, reads, step, test } from "./orchard.ts";

// What the page says is what happened, also when it went wrong.

const LOCKED = "fatal: cannot lock ref 'refs/heads/orchard/refuse-late-saves-build'";

test("a branch that Git refused is never said to be there, and can be tried again", async ({ page, orchard }) => {
  orchard.mock.noBranch = LOCKED;
  orchard.mock.phase("t-late-build")[0].checks.forEach((c) => (c.state = "pass"));
  await orchard.open("tasks/t-late?phase=t-late-build");
  await dock(page).getByRole("button", { name: "Accept", exact: true }).click();
  await step(page, "Build").click();
  const card = page.getByRole("region", { name: "Result of Build" });
  // The name can exist there, so the page speaks of the commit and never of the branch.
  await expect(card).toContainText(/The accepted commit \w{7} is not in your repository yet. Orchard still has it/);
  await expect(card).not.toContainText("does not have the branch");
  await expect(card).toContainText(LOCKED);
  await expect(card).toContainText("the worker did nothing wrong");
  await expect(card).not.toContainText("Your repository has it");

  await page.goto(`${orchard.url}#/`);
  const row = page.getByRole("row").filter({ hasText: "The result of Build is not in your repository" });
  await row.getByRole("link", { name: "Branch: Refuse late saves from a stopped worker" }).click();
  await expect(card).toContainText(LOCKED);
  // The same words stood there before, so only the answer says that this try is over.
  const answered = page.waitForResponse(/\/branch$/);
  await card.getByRole("button", { name: "Try again" }).click();
  await answered;
  await expect(card).toContainText(LOCKED);
  orchard.mock.noBranch = undefined;
  await card.getByRole("button", { name: "Try again" }).click();
  await expect(card.getByRole("button", { name: "Try again" })).toHaveCount(0);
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
  await dock(page).getByRole("button", { name: "Accept", exact: true }).click();
  await step(page, "Build").click();
  const card = page.getByRole("region", { name: "Result of Build" });
  // The mock has it once the tap arrived there.
  await expect(card).toContainText(why);
  const { otherName } = phase.delivery!;
  await expect(card).toContainText(otherName!);
  await card.getByRole("button", { name: "Add it under this name" }).click();
  await expect(card).toContainText(`Orchard added it to your repository as the branch ${otherName}`);
  // The phase says where its work is now, and not the name that belongs to somebody else.
  await page.getByText("Details", { exact: true }).click();
  await expect(page.getByRole("definition").filter({ hasText: otherName! })).toBeVisible();
  expect(orchard.sent().at(-1)!.body).toMatchObject({ resultId: phase.result!.id, branch: otherName });
});

test("the page of what needs you does not call things fine while accepted work is missing", async ({ page, orchard }) => {
  const phase = orchard.mock.phase("t-index-build")[0];
  for (const task of orchard.mock.world.tasks) if (task.id !== "t-index") task.phaseDetails.forEach((p) => (p.status = "blocked"));
  phase.delivery = { state: "failed", branch: phase.branch!, why: LOCKED, otherName: "orchard-index-r1" };
  await orchard.open();
  await expect(page.locator("#needs")).toHaveText("Needs you");
  await expect(page.getByRole("table", { name: "Needs you" })).toContainText("The result of Build is not in your repository");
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
  await dock(page).getByRole("button", { name: /^Answer/ }).click();
  await expect(card.locator("#a-req-cut")).toContainText("On the phone.");
  await expect(card.locator("#a-req-cut")).not.toContainText("At home.");
});

test("an answer without an option shows its words, on the question and among the answers of the Lead", async ({ page, orchard }) => {
  const [r] = orchard.mock.request("req-sort");
  Object.assign(r.answer!, { label: "Newest first, always.", responseId: undefined, consequence: undefined, note: undefined });
  await orchard.open("answers");
  await expect(page.getByRole("main").getByText("Newest first, always.")).toBeVisible();
  await page.goto(`${orchard.url}#/tasks/t-index?phase=t-index-build&question=req-sort`);
  await expect(page.locator("#a-req-sort")).toContainText("None of the options. “Newest first, always.”");
});

test("a long log opens at its beginning, loads what is older by itself, and draws only what is near the screen", async ({ page, orchard }) => {
  const at = "2026-12-22T09:00:00Z";
  orchard.mock.world.logs.set("t-drafts-build", Array.from({ length: 1301 }, (_, i) => ({ n: i + 1, run: 1, at, kind: "said" as const, text: `Line ${i + 1}.` })));
  await orchard.open("tasks/t-drafts");
  const log = page.getByRole("log", { name: "What the worker did" });
  await expect(log.getByText("Line 1.", { exact: true })).toBeAttached();
  // What a worker says never folds.
  await expect(log.getByText(/^Worked/)).toHaveCount(0);
  expect(await log.locator("[data-row]").count()).toBeLessThan(400);
  await page.getByRole("button", { name: "Latest" }).click();
  await expect(log.getByText("Line 1301.", { exact: true })).toBeInViewport();
});

test("the way to the latest words stands above the bar, whatever the bar holds, and leads to where one can read them", async ({ page, orchard }) => {
  const said = (run: number) => Array.from({ length: 200 }, (_, i) => ({ n: i + 1, run, at: "2026-12-22T09:00:00Z", kind: "said" as const, text: `Line ${i + 1}.` }));
  orchard.mock.world.logs.set("t-drafts-build", said(1));
  orchard.mock.world.logs.set("t-pays-review", said(orchard.mock.phase("t-pays-review")[0].run!.generation));
  // One whose bar has buttons, and one whose bar has the field for the worker, which grows with what one writes.
  for (const id of ["t-drafts", "t-pays"]) {
    await orchard.open(`tasks/${id}`);
    if (id === "t-pays") await page.getByLabel("Tell the worker something").fill("One.\nTwo.\nThree.\nFour.\nFive.");
    await page.getByRole("log").getByText("Line 1.", { exact: true }).scrollIntoViewIfNeeded();
    const [latest, bar] = [page.getByRole("button", { name: "Latest" }), dock(page)];
    await expect(async () => {
      const [on, under] = [(await latest.boundingBox())!, (await bar.boundingBox())!];
      expect(on.y + on.height).toBeLessThanOrEqual(under.y);
      expect(on.y).toBeGreaterThan(under.y - 80);
    }).toPass();
    await latest.click();
    const end = page.getByRole("log").getByText("Line 200.", { exact: true });
    await expect(async () => {
      const [last, under] = [(await end.boundingBox())!, (await bar.boundingBox())!];
      expect(last.y + last.height).toBeLessThanOrEqual(under.y);
    }).toPass();
  }
});

test("a folder that was kept is named before a new worker starts", async ({ page, orchard }) => {
  orchard.mock.phase("t-drafts-build")[0].run!.kept = "/Users/drew/Orchard/kept/p7-1";
  await orchard.open("tasks/t-drafts");
  await expect(page.getByRole("region", { name: "Continue Build" })).toContainText("/Users/drew/Orchard/kept/p7-1");
});

test("what workers reported stands in its settings, newest first, with where it came from", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard/settings");
  const area = page.getByRole("region", { name: "What workers reported" });
  const reports = area.locator("li.item");
  await area.getByText("2 reports").click();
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
  await orchard.open("projects/prj-orchard/settings");
  const area = page.getByRole("region", { name: "What workers reported" });
  await area.getByText("7 reports").click();
  await expect(area.locator("li.item")).toHaveCount(5);
  await area.getByRole("button", { name: "Show 2 older reports" }).click();
  await expect(area.locator("li.item")).toHaveCount(7);
});

test("a demo says that it is one, and takes no repository", async ({ page, orchard }) => {
  orchard.mock.demo = true;
  await orchard.open("projects/new");
  const chip = page.getByRole("button", { name: "Demo", exact: true });
  await expect(chip).toHaveAttribute("title", /^This is a demo\. No model is asked\./);
  await chip.press("Enter");
  const says = page.getByRole("dialog", { name: "This is a demo" });
  await expect(says).toContainText("Everything here is gone when Orchard stops.");
  await audit(page);
  await page.keyboard.press("Escape");
  await expect(says).toHaveCount(0);
  await expect(chip).toBeFocused();
  await expect(page.getByText("it works only in its own projects")).toBeVisible();
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await orchard.open("tasks/t-drafts");
  await expect(chip).toBeVisible();
});

test("real work does not look like a demo", async ({ page, orchard }) => {
  await orchard.open("projects/new");
  await expect(page.getByRole("textbox").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Demo", exact: true })).toHaveCount(0);
});

test("an answer of the Lead in an accepted phase is corrected by reopening that phase first", async ({ page, orchard }) => {
  const [request] = orchard.mock.request("req-sort");
  await orchard.open("answers");
  await expect(page.locator("h1")).toHaveText(request.ask);
  await expect(page.getByText("Build is accepted, so this answer is final for now. To correct it, reopen Build first.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Correct…" })).toHaveCount(0);

  // An old link leads to the same words, and to no form that could only be refused.
  await page.goto(`${orchard.url}#/tasks/t-index?phase=t-index-build&question=req-sort&correct=1`);
  const card = page.getByRole("article", { name: request.ask });
  await expect(card).toContainText("To correct it, reopen Build first.");
  await expect(card.getByRole("button")).toHaveText([/^r1$/]);
  await expect(card.getByRole("radio")).toHaveCount(0);

  const reopens = await more(page, "Reopen Build…");
  await reopens.getByLabel("What should change?").fill("Keep the order on disk.");
  await reopens.getByRole("button", { name: "Reopen Build" }).click();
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

test("what an earlier worker marked as handled is under what the next one gets, whole, until a result is accepted", async ({ page, orchard }) => {
  const [phase] = orchard.mock.phase("t-drafts-build");
  phase.waiting = [{ id: "m-2", kind: "decision", text: "Which counts?\n\nThe note", at: new Date().toISOString() }];
  phase.takenUp = [{ id: "m-1", kind: "note", text: "1. Ring the bell.\n2. Only once.", at: new Date().toISOString() }];
  await orchard.open("tasks/t-drafts");
  await page.getByRole("region", { name: "Continue Build" }).getByText("What it gets", { exact: true }).click();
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

test("every place that lets an agent start says if nobody can tell who is signed in", async ({ page, orchard }) => {
  const { mock } = orchard;
  const whoever = "Orchard cannot tell who is signed in to Codex, so it runs as whoever that is then.";
  mock.project("prj-pack").lead!.accountId = "acc-codex";
  for (const project of mock.world.projects) project.agent = { accountId: "acc-codex" };
  const main = page.getByRole("main");

  // It stands there before anybody opens the choices, and once.
  await orchard.open("tasks/t-guide?show=design");
  const approve = main.getByRole("region", { name: /^Approve r/ });
  await expect(approve.getByRole("radio")).toHaveCount(0);
  await expect(approve.getByText(whoever)).toHaveCount(1);

  await page.goto(`${orchard.url}#/tasks/t-logs`);
  const start = main.getByRole("region", { name: "Start Build" });
  await expect(start.getByText(whoever)).toHaveCount(1);
  await start.getByRole("button", { name: "Change" }).click();
  const agents = start.getByRole("group", { name: "Which agent?" });
  await agents.getByRole("radio", { name: "Claude Code" }).check();
  await expect(start).not.toContainText("cannot tell who is signed in");
  // A tool that names the person can stop doing so while the owner reads.
  mock.world.accounts.find((one) => one.id === "acc-claude")!.runsAs = whoever.replace("Codex", "Claude Code");
  mock.changed();
  await expect(dock(page)).toContainText("Changed while you were here: who is signed in to Claude Code");
  await expect(start).toContainText("Orchard cannot tell who is signed in to Claude Code");

  const [stopped] = mock.phase("t-names-build");
  stopped.status = "stopped";
  stopped.run!.accountId = "acc-codex";
  delete stopped.run!.signedIn;
  mock.changed(["t-names"]);
  await page.goto(`${orchard.url}#/tasks/t-names`);
  await expect(main.getByRole("region", { name: "Continue Build" }).getByText(whoever)).toHaveCount(1);

  const [asks] = mock.phase("t-aside-build");
  asks.run!.accountId = "acc-codex";
  delete asks.run!.signedIn;
  mock.changed(["t-aside"]);
  await page.goto(`${orchard.url}#/tasks/t-aside`);
  const card = main.getByRole("article");
  await expect(dock(page).getByRole("button", { name: "Answer and continue" })).toBeVisible();
  await expect(card.getByText(whoever)).toHaveCount(1);
  await audit(page);

  await page.goto(`${orchard.url}#/accounts`);
  await expect(main.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Codex", exact: true }) })).toContainText(whoever);
  await page.goto(`${orchard.url}#/projects/prj-pack/lead`);
  // Beside a conversation it stands there once a tap would send something.
  await expect(main.getByText(whoever)).toHaveCount(0);
  await main.getByRole("textbox", { name: "Write to the Lead" }).fill("What comes next?");
  await expect(main.getByText(whoever)).toBeVisible();
  await audit(page);

  // Saving this lets questions start the Lead without another tap.
  await page.goto(`${orchard.url}#/projects/prj-pack/settings`);
  await main.getByRole("button", { name: "Change the Lead" }).click();
  const settings = main.locator(".panel").filter({ hasText: "Who sees questions first?" });
  await settings.getByRole("radio", { name: /^Codex\b/ }).check();
  await expect(settings).toContainText(whoever);
});

test("what a start costs holds back no question to a Lead that is at work", async ({ page, orchard }) => {
  const { mock } = orchard;
  const { lead } = mock.project("prj-pack");
  Object.assign(lead!, { status: "working", run: { generation: 1, accountId: lead!.accountId, startedAt: new Date().toISOString(), publication: 0, revision: 0 } });
  await orchard.open("tasks/t-council");
  const card = page.getByRole("article", { name: /Is a change to a public contract/ });
  await card.getByText("Ask the Lead instead").click();
  const ask = card.getByRole("button", { name: "Ask the Lead", exact: true });
  await expect(ask).toHaveAttribute("aria-disabled", "false");
  await expect(card).toContainText("It is at work now and gets this question too. Nothing else starts.");
  await reads(page, "/api/accounts", () => {
    mock.world.accounts.find((one) => one.id === lead!.accountId)!.pays = "Your Claude plan, which has changed.";
    mock.changed();
  });
  await expect(ask).toHaveAttribute("aria-disabled", "false");
  await expect(card).not.toContainText("Changed while you were here");
});

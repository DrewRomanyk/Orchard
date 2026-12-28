import type { Page } from "@playwright/test";
import { audit, beside, dock, doing, expect, made, more, needsYou, picker, standing, startLater, step, takes, test } from "./orchard.ts";

const wide = () => test.info().project.name === "desktop";

test("sign in with a code from the terminal", async ({ page, orchard }) => {
  await page.goto(orchard.url);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sign in with your one-time code");
  await audit(page);
  await page.getByLabel("One-time code").fill("wrong");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toContainText("That code does not work");
  await page.getByLabel("One-time code").fill(orchard.mock.code);
  await page.keyboard.press("Enter");
  await needsYou(page, 8);
});

test("a code in the address signs in and leaves no trace", async ({ page, orchard }) => {
  await page.goto(`${orchard.url}#code=${orchard.mock.code}`);
  await needsYou(page, 8);
  expect(page.url()).toBe(orchard.url);
  expect(await page.evaluate(() => [document.cookie, Object.keys(localStorage), sessionStorage.length])).toEqual(["", ["orchard.page-key"], 0]);
  await page.goBack();
  expect(page.url()).not.toContain("code");
});

test("answer a question in two steps, and the same worker goes on", async ({ page, orchard }) => {
  await orchard.open("tasks/t-aside?phase=t-aside-build&question=req-keep");
  const card = page.getByRole("article", { name: "How long should set-aside edits be kept?" });
  await expect(card.getByRole("heading")).toBeFocused();
  await expect(card).toContainText("The Lead says: “This deletes work, so it is your decision and not mine.");
  await expect(card).toContainText("The Lead suggests: “Until you accept the phase.");
  await expect(card).toContainText("If you do nothing: “Nothing is deleted");
  const answers = card.getByRole("group", { name: "Your answer" });
  for (const radio of await answers.getByRole("radio").all()) await expect(radio).not.toBeChecked();
  const record = dock(page).getByRole("button", { name: "Answer and continue" });
  await expect(record).toHaveAttribute("aria-disabled", "true");
  await record.click({ force: true });

  await card.getByRole("radio", { name: /For 30 days/ }).check();
  expect(orchard.sent()).toEqual([]);
  await record.dblclick();
  await expect(card).toContainText("Your decision for r2");
  // One tap: the answer is on record, and the same agent goes on with it.
  await expect(page.getByRole("region", { name: "Continue Build" })).toContainText(/goes on/);
  expect(orchard.sent()).toHaveLength(1);
  expect(orchard.sent()[0]).toMatchObject({
    path: "/api/requests/req-keep/answer", body: { version: 2, publication: 1, responseId: "keep-2b", continues: { plan: 0 }, requestId: expect.any(String) },
  });
});

test("something else needs your own words, and leaving sends nothing", async ({ page, orchard }) => {
  await orchard.open("tasks/t-aside?question=req-keep");
  const card = page.getByRole("article", { name: "How long should set-aside edits be kept?" });
  await card.getByRole("radio", { name: /Something else/ }).check();
  await expect(dock(page).getByText("Write your answer first.")).toBeVisible();
  await card.getByLabel("Your answer in your own words").fill("Keep the last three.");
  await page.goto(`${orchard.url}#/home`);
  await needsYou(page, 8);
  expect(orchard.sent()).toEqual([]);
  await page.goBack();
  await expect(card.getByLabel("Your answer in your own words")).toHaveValue("Keep the last three.");
  await dock(page).getByRole("button", { name: "Answer and continue" }).click();
  await expect(card).toContainText("Your decision for r2");
  expect(orchard.sent()[0]!.body).not.toHaveProperty("responseId");
});

test("an outdated answer is refused, shown, and has to be chosen again", async ({ page, orchard }) => {
  await orchard.open("tasks/t-council");
  const card = page.getByRole("article", { name: /Is a change to a public contract/ });
  await card.getByRole("radio", { name: /Yes, always/ }).check();
  await dock(page).getByRole("button", { name: "Answer and continue" }).click();
  await expect(page.getByRole("alert")).toContainText("Your answer was not recorded. The question changed after this was shown.");
  await expect(card).toContainText("“Breaks” means that something written for the old contract stops working.");
  await expect(card.getByRole("radio", { name: /Yes, always/ })).not.toBeChecked();
  await dock(page).getByRole("button", { name: "I read what changed" }).click();
  expect(orchard.mock.request("req-cost")[0].state).toBe("open");
  await card.getByRole("radio", { name: /Only when it breaks/ }).check();
  await dock(page).getByRole("button", { name: "Answer and continue" }).click();
  await expect(card).toContainText("Your decision for r1");
});

test("an answer is refused when the design was approved elsewhere, and the refusal stays readable", async ({ page, orchard }) => {
  await orchard.open("tasks/t-aside");
  const card = page.getByRole("article", { name: "How long should set-aside edits be kept?" });
  await card.getByRole("radio", { name: /For 30 days/ }).check();
  const [request, task] = orchard.mock.request("req-keep");
  task.design.publication!.number = 2;
  Object.assign(request, { state: "closed", closedBecause: "You approved r2 again." });
  await dock(page).getByRole("button", { name: "Answer and continue" }).click();
  await expect(page.getByRole("alert")).toContainText("This question already has an answer.");
  await expect(card).toHaveCount(0);
  expect(request.answer).toBeUndefined();
});

test("a question the Lead answers can be read and corrected", async ({ page, orchard }) => {
  await orchard.open();
  await expect(page.getByRole("table", { name: "Working" }).getByRole("row").filter({ hasText: "Name branches the same way" })).toContainText("The Lead looks at its question");
  orchard.mock.leadAnswers("req-cut", "cut-2", "Design r1, Acceptance 2: “at most 60 characters”.");
  await page.getByRole("link", { name: /^The Lead answered/ }).click();
  await page.getByRole("link", { name: "Open task" }).click();

  const card = page.getByRole("article", { name: /May a long title/ });
  await expect(card).toContainText("You did not decide it.");
  await card.getByRole("button", { name: "Correct this" }).click();
  await card.getByRole("radio", { name: /last whole word/ }).check();
  await dock(page).getByRole("button", { name: "Answer and continue" }).click();
  await expect(card).toContainText("Your decision for r1");
  await expect(card).toContainText("Replaced the Lead’s answer: “Cut at exactly 60”");
});

test("a question the Lead passes up shows both wordings", async ({ page, orchard }) => {
  await orchard.open();
  orchard.mock.leadPassesUp("req-cut", { leadNote: "The design allows both.", ask: "Where should a long branch name be cut?" });
  await page.getByRole("table", { name: "Needs you" }).getByRole("link", { name: "Question: Name branches the same way everywhere" }).click();
  const card = page.getByRole("article", { name: "Where should a long branch name be cut?" });
  await expect(card).toContainText("The Lead says: “The design allows both.”");
  await expect(card).toContainText("The Lead reworded this question.");
  await expect(card.getByRole("group", { name: "The worker asked it like this" })).toContainText("May a long title be cut in the middle of a word?");
  await expect(card.getByText("Ask the Lead instead")).toHaveCount(0);
});

test("only what the Lead wrote carries its name", async ({ page, orchard }) => {
  // It never reached the Lead. Orchard says why, and the owner can ask it.
  await orchard.open("tasks/t-council");
  const card = page.getByRole("article", { name: /Is a change to a public contract/ });
  await expect(card.getByRole("group", { name: "The worker asks" })).toContainText("Is a change to a public contract");
  // It suggests one of the answers, so that one says it.
  await expect(card.getByRole("radio", { name: /^Only when it breaks readers ?Suggested/ })).toBeVisible();
  await expect(card).not.toContainText("The worker suggests:");
  await expect(card).toContainText("Why it is with you: The Lead may not start by itself on this account.");
  await expect(card).not.toContainText(/The Lead (asks|says|suggests)/);
  await card.getByText("Ask the Lead instead").click();
  await expect(card).toContainText("Asking starts it with Claude Code, which chooses the model, on your Claude plan.");
  await expect(card.getByRole("button", { name: "Ask the Lead", exact: true })).toBeVisible();
  // Also a Lead that starts by itself can miss one, for example when its last run failed.
  orchard.mock.project("prj-pack").lead!.startsItself = true;
  orchard.mock.changed();
  await expect(card).toContainText("Asking starts it with Claude Code, which chooses the model, on your Claude plan.");

  // The Lead passed it on with a note, and the words of the question stay the worker's.
  orchard.mock.request("req-cost")[0].recommendation = "Only when it breaks readers, and never for a rename.";
  orchard.mock.leadPassesUp("req-cost", { leadNote: "The design allows both." });
  await expect(card).toContainText("The Lead says: “The design allows both.”");
  await expect(card.getByRole("group", { name: "The worker asks" })).not.toContainText("The design allows both.");
  // What is more than one of the answers stands there, with the name of whoever suggests it.
  await expect(card).toContainText("The worker suggests: “Only when it breaks readers, and never for a rename.”");
  await expect(card).not.toContainText(/Why it is with you|The Lead (asks|suggests)/);
  await expect(card.getByText("Ask the Lead instead")).toHaveCount(0);
});

test("the worker's own words stand open under a warning, and can be answered instead", async ({ page, orchard }) => {
  await orchard.open("tasks/t-aside");
  const card = page.getByRole("article", { name: "How long should set-aside edits be kept?" });
  await expect(card.locator(".note").first()).toContainText("The Lead reworded this question.");
  const own = card.getByRole("group", { name: "The worker asked it like this" });
  for (const words of ["aside refs retention?", "Move to object storage", "needs a service", "The worker suggests: “TTL 30d”"]) await expect(own).toContainText(words);
  await expect(own.getByText("Move to object storage")).toBeVisible();
  await audit(page);

  // A choice made under one wording never moves to the other one.
  await card.getByRole("radio", { name: /Until you accept/ }).check();
  await card.getByRole("radio", { name: /What the worker asked/ }).check();
  const answers = card.getByRole("group", { name: "Your answer" });
  for (const radio of await answers.getByRole("radio").all()) await expect(radio).not.toBeChecked();
  await expect(answers).not.toContainText("Until you accept");
  await answers.getByRole("radio", { name: /Move to object storage/ }).check();
  await dock(page).getByRole("button", { name: "Answer and continue" }).click();
  await expect(card).toContainText("This answers what the worker asked in its own words.");
  await expect(card).toContainText("What that means: “needs a service”");
  expect(orchard.sent()).toHaveLength(1);
  expect(orchard.sent()[0]!.body).toMatchObject({ version: 2, wording: 1, responseId: "keep-1c" });
});

test("take a question from the Lead, or hand one to a Lead that waits", async ({ page, orchard }) => {
  await orchard.open();
  await page.getByRole("table", { name: "Working" }).getByRole("link", { name: /^Name branches/ }).click();
  await page.getByRole("button", { name: "Answer it myself" }).click();
  await expect(dock(page).getByRole("button", { name: "Answer and continue" })).toBeVisible();
  await page.goto(`${orchard.url}#/tasks/t-council`);
  const card = page.getByRole("article", { name: /Is a change to a public contract/ });
  await card.getByText("Ask the Lead instead").click();
  await expect(card).toContainText("Asking starts it with Claude Code, which chooses the model, on your Claude plan.");
  await card.getByRole("button", { name: "Ask the Lead", exact: true }).click();
  await expect(card).toContainText("The Lead is looking at it.");
  await expect(card.getByRole("button", { name: "Answer it myself" })).toBeVisible();
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/requests/req-cost/ask-lead", body: { version: 1, accountId: "acc-claude", generation: 0 } });
});

test("approve exactly the revision on screen after a protected edit", async ({ page, orchard }) => {
  await orchard.open();
  await page.getByRole("link", { name: "Design: Replay an approval after a restart" }).click();
  const design = page.getByRole("region", { name: "Design", exact: true });
  await expect(design).toContainText("A protected section changed: Acceptance.");
  await expect(design).toContainText("Also changed: Details.");
  await expect(design).toContainText("closes 1 open question about r3");
  await expect(design).toContainText("Should the journey also stop between the receipt and the message?");
  await expect(design.locator("ins")).toContainText(["the screen says so within one second", "six points"]);
  await audit(page);
  await (await startLater(page)).click();
  await expect(standing(page)).toContainText("Ready to continue");
  await page.getByRole("region", { name: "Other questions" }).getByRole("link", { name: /Should the journey/ }).click();
  await expect(page.getByRole("article", { name: /Should the journey/ })).toContainText("Closed without an answer. You approved r4.");
  await page.getByRole("link", { name: "Design", exact: true }).click();
  await expect(design).toContainText("Approved r4");
  expect(orchard.sent()).toHaveLength(1);
  expect(orchard.sent()[0]!.body).toMatchObject({ revision: 4, publication: 1, closes: [{ id: "req-point", version: 1 }] });
});

test("a revision that arrives while you read never takes its place", async ({ page, orchard }) => {
  await orchard.open("tasks/t-replay?show=design");
  await expect(page.getByRole("region", { name: "Approve r4" })).toBeVisible();
  const task = orchard.mock.task("t-replay");
  orchard.mock.addRevision(task, task.design.latest.text + "\n## Release\n\nShip it to everyone.\n", "Sam");
  orchard.mock.changed(["t-replay"]);
  await expect(page.getByText("r5 is the newest revision and was saved after you opened this.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Approve/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Read r5" }).click();
  await expect(page.getByRole("region", { name: "Approve r5" })).toBeVisible();
  await expect(page.getByRole("main")).toContainText("Protected sections changed: Acceptance and Release.");
});

test("edit a design, and see which work an approval would stop", async ({ page, orchard }) => {
  await orchard.open("tasks/t-pays?show=design");
  await page.getByRole("button", { name: "Edit the design" }).click();
  const text = page.getByRole("textbox", { name: "Design" });
  await text.fill((await text.inputValue()).replace("- Out: counting what was spent", "- Out: nothing"));
  orchard.mock.changed();
  await dock(page).getByRole("button", { name: "Save as a new revision" }).click();
  const approve = page.getByRole("region", { name: "Approve r2" });
  await expect(page.getByRole("main")).toContainText("A protected section changed: Scope.");
  await expect(approve).toContainText("Approving stops work that is running now:");
  // Each of the two buttons says what becomes of it.
  await expect(approve).toContainText("Review on Claude Code. It then goes on by itself, with the agent below.");
  const later = await startLater(page);
  await expect(approve).toContainText("Review on Claude Code. It waits until you continue it.");
  await later.click();
  await expect(standing(page)).toContainText("Ready to continue");
  await expect(step(page, "Review")).toHaveAttribute("aria-current", "step");
  expect(orchard.sent().at(-1)!.body).toMatchObject({ revision: 2, stops: [{ phaseId: "t-pays-review" }] });
});

test("a title or a design that is too long says so before the tap", async ({ page, orchard }) => {
  const long = (what: string, has: number, most: number) => `${what} has ${has} characters. At most ${most} are possible.`;
  await orchard.open("projects/prj-orchard/write");
  await page.getByRole("radio", { name: /Build and review/ }).check();
  const title = page.getByLabel("Title");
  const create = page.getByRole("button", { name: "Create task" });
  // Spaces around it are not sent, and a browser and the Host count this sign as two.
  await title.fill(` ${"x".repeat(200)} `);
  await expect(create).not.toHaveAttribute("aria-disabled", "true");
  await title.fill(`${"x".repeat(199)}😀`);
  await expect(create).toHaveAccessibleDescription(long("The title", 201, 200));
  await expect(create).toHaveAttribute("aria-disabled", "true");
  await audit(page);
  await title.fill("Bells");
  await page.getByLabel("Design", { exact: true }).fill("x".repeat(100_001));
  await expect(create).toHaveAccessibleDescription(long("The design", 100_001, 100_000));

  // An older design that is longer can be corrected, but not grow.
  const { latest } = orchard.mock.task("t-pays").design;
  latest.text = "x".repeat(100_002);
  await orchard.open("tasks/t-pays?show=design");
  await page.getByRole("button", { name: "Edit the design" }).click();
  const text = page.getByRole("textbox", { name: "Design" });
  const save = dock(page).getByRole("button", { name: "Save as a new revision" });
  await text.fill("y".repeat(100_003));
  await expect(save).toHaveAccessibleDescription(long("The design", 100_003, 100_002));
  await text.fill("y".repeat(100_002));
  await expect(save).not.toHaveAttribute("aria-disabled", "true");
  expect(orchard.sent()).toHaveLength(0);
});

test("start shows who pays first, sends one request, and can be stopped", async ({ page, orchard }) => {
  await orchard.open("tasks/t-logs");
  const start = page.getByRole("region", { name: "Start Build" });
  await takes(start, /Codex/);
  const open = await picker(start);
  await expect(open.locator("[data-row]").filter({ hasText: /Antigravity/ }).last()).toHaveAttribute("aria-disabled", "true");
  await open.press("Escape");
  await expect(start).toContainText(/Codex chooses the model.*On your ChatGPT plan/);
  await start.getByText("What it gets").click();
  await expect(start).toContainText("Design r1, approved");
  await expect(start).toContainText("No network, and none of your other tools.");
  orchard.mock.slow = 300;
  await dock(page).getByRole("button", { name: "Start with Codex" }).dblclick();
  await expect(standing(page)).toContainText("Working");
  expect(orchard.sent()).toHaveLength(1);
  expect(orchard.sent()[0]!.body).toMatchObject({ accountId: "acc-codex", publication: 1, generation: 0 });

  await page.getByRole("link", { name: /Conversation$/ }).click();
  const stop = beside(page, "Conversation").getByRole("button", { name: "Stop", exact: true });
  await expect(stop).toHaveAttribute("title", /It has not saved anything yet/);
  await stop.click();
  await expect(stop).toHaveCount(0);
  await page.getByRole("button", { name: "Close the panel" }).click();
  await expect(standing(page)).toContainText("Stopped");
  await expect(page.getByRole("region", { name: "Continue Build" })).toContainText("You stopped it.");
  expect(orchard.sent()[1]).toMatchObject({ path: "/api/phases/t-logs-build/stop", body: { generation: 1 } });
});

test("continue shows what was left, and the log is there for who wants it", async ({ page, orchard }) => {
  await orchard.open("tasks/t-drafts");
  const next = page.getByRole("region", { name: "Continue Build" });
  await expect(next).toContainText("The last worker failed");
  await expect(next).toContainText("The next one starts from save 2.");
  await expect(next).toContainText(/Codex chooses the model.*On your ChatGPT plan/);
  const go = dock(page).getByRole("button", { name: "Continue with Codex" });
  await expect(go).toHaveAttribute("aria-disabled", "false");

  await next.getByRole("link", { name: "See what was set aside" }).click();
  await expect(beside(page, "Changes")).toContainText("Unfinished edits from after the last save.");
  await expect(beside(page, "Changes")).toContainText("TODO same date for every file");
  await page.goBack();
  await expect(next.getByRole("link", { name: "See what was set aside" })).toBeFocused();
  await expect(next).toContainText("Usage limit reached. It resets at 23:40.");
  await page.getByRole("link", { name: /Conversation$/ }).click();
  await expect(page.getByRole("log")).toContainText("Usage limit reached. It resets at 23:40.");
  await page.goBack();
  await go.click();
  await expect(standing(page)).toContainText("Working");
  expect(orchard.sent()[0]!.body).toMatchObject({ generation: 1, save: 2, setAside: "refs/orchard/aside/t-drafts-build/1" });
});

const result = (page: Page) => page.getByRole("region", { name: "Result of Build" });

test("accepting a commit over a failed check takes a second, plain step", async ({ page, orchard }) => {
  await orchard.open("tasks/t-late");
  await expect(result(page)).toContainText("Recovery journey failed");
  await expect(result(page)).toContainText("Not tried with two Orchards on one computer.");
  await result(page).getByRole("link", { name: /^Checks/ }).click();
  const main = beside(page, "Checks");
  await expect(main).toContainText("late_save_after_restart ... FAILED");
  await expect(main).toContainText("Outdated claim");
  await expect(main).toContainText("These are the worker’s own claims. Orchard did not check them.");
  await page.goBack();

  // What failed is for the worker first. The filled button stands last.
  await expect(dock(page).getByRole("button")).toHaveText(["Accept despite the checks…", "Ask for changes"]);
  await expect(dock(page).getByRole("button", { name: "Ask for changes" })).toHaveClass(/bg-primary/);
  await expect(dock(page).getByRole("button", { name: "Accept despite the checks…" })).not.toHaveClass(/bg-primary/);
  await dock(page).getByRole("button", { name: "Accept despite the checks…" }).click();
  expect(orchard.sent()).toEqual([]);
  await expect(dock(page)).toContainText("The checks do not support this commit. Recovery journey failed.");
  await dock(page).getByRole("button", { name: "Accept despite the checks", exact: true }).click();
  await expect(standing(page)).toContainText("Ready to start");
  await expect(step(page, "Review")).toHaveAttribute("aria-current", "step");
  expect(orchard.sent()[0]!.body).toMatchObject({ decision: "accept", commit: "a41f09c2be70", publication: 1, despiteChecks: true });
});

test("what the worker did not show leads to a test of one's own, and what that showed goes along", async ({ page, orchard }) => {
  await orchard.open("tasks/t-late");
  await expect(result(page).getByText("What the worker did not show")).toBeVisible();
  await result(page).getByRole("button", { name: "See how to test it yourself" }).click();
  await expect(result(page).getByRole("button", { name: "Test it in a folder of your own", exact: true })).toBeFocused();
  await expect(result(page).getByRole("button", { name: "Copy the command" })).toBeVisible();

  const window = await more(page, "Say what you tested yourself…");
  const own = window.getByLabel("What did you test yourself?");
  // It may be empty again, and stays where it was typed.
  await own.fill("x");
  await own.fill("");
  await expect(own).toBeFocused();
  await own.fill("The browser tests: 139 pass.");
  await audit(page);
  await window.getByRole("button", { name: "Done" }).click();
  await expect(window).toHaveCount(0);
  await expect(result(page).getByRole("group", { name: "What you tested yourself" })).toContainText("139 pass");
  await dock(page).getByRole("button", { name: "Accept despite the checks…" }).click();
  await expect(result(page).getByRole("group", { name: "What you tested yourself" })).toContainText("139 pass");
  await dock(page).getByRole("button", { name: "Accept despite the checks", exact: true }).click();
  await expect(step(page, "Build")).toHaveText(/, done$/);
  await made(page, "Build");
  await expect(result(page).getByRole("group", { name: "What you tested yourself" })).toContainText("The browser tests: 139 pass.");
  expect(orchard.sent()[0]!.body).toMatchObject({ decision: "accept", note: "The browser tests: 139 pass." });
  // Decided, it asks for nothing any more.
  await expect(result(page).getByText("What the worker did not show")).toBeVisible();
  await expect(result(page).getByRole("button", { name: "See how to test it yourself" })).toHaveCount(0);
});

test("a result without gaps has no words about them, and an empty field sends none", async ({ page, orchard }) => {
  const [phase] = orchard.mock.phase("t-late-build");
  phase.result!.gaps = [];
  phase.checks.forEach((c) => { c.state = "pass"; });
  await orchard.open("tasks/t-late");
  await expect(result(page)).toBeVisible();
  await expect(result(page).getByText("What the worker did not show")).toHaveCount(0);
  await (await more(page, "Say what you tested yourself…")).getByRole("button", { name: "Done" }).click();
  await dock(page).getByRole("button", { name: "Accept", exact: true }).click();
  await expect(standing(page)).toContainText("Ready to start");
  expect(orchard.sent()[0]!.body).not.toHaveProperty("note");
});

test("ask for changes in one tap, and the worker goes on with the words", async ({ page, orchard }) => {
  await orchard.open("tasks/t-late");
  await dock(page).getByRole("button", { name: "Ask for changes" }).click();
  const field = dock(page).getByLabel("What should change?");
  await expect(field).toBeFocused();
  const go = dock(page).getByRole("button", { name: "Ask for changes" });
  await expect(go).toHaveAccessibleDescription("Write what should change.");
  const note = "Use the word “stopped”:\n1. in the `refusal`\n2. in the test";
  await field.fill(note);
  await go.click();
  await expect(page.getByRole("region", { name: "Continue Build" })).toContainText(/goes on/);
  expect(orchard.sent()).toHaveLength(1);
  expect(orchard.sent()[0]!.body).toMatchObject({ decision: "send_back", note, continues: { accountId: "acc-codex", plan: 0 } });
  // Once, where the next worker gets it, and as it was written.
  const stands = page.getByRole("group", { name: "Your note" });
  await expect(stands).toBeVisible();
  await expect(stands.getByRole("listitem")).toHaveText(["1.in the refusal", "2.in the test"]);
  await expect(stands.locator("code")).toHaveText("refusal");
  await expect(page.getByText("Use the word “stopped”:")).toHaveCount(1);
  // After that worker took it, it stands with the decision.
  const [phase, task] = orchard.mock.phase("t-late-build");
  phase.waiting = [];
  orchard.mock.changed([task.id], []);
  await made(page, "Build");
  await expect(result(page).getByRole("group", { name: "With the note" }).getByRole("listitem")).toHaveCount(2);
  // The next result may have the same commit, but these claims were for the one that went back.
  await result(page).getByRole("link", { name: /^Checks/ }).click();
  await expect(beside(page, "Checks")).toContainText("Outdated claimFor an earlier result of a41f09c");
});

test("a result for an earlier approval cannot be accepted", async ({ page, orchard }) => {
  orchard.mock.task("t-late").design.publication!.number = 2;
  await orchard.open("tasks/t-late");
  await expect(result(page)).toContainText("Outdated. The design was approved again after this was made");
  await expect(page.getByRole("button", { name: /^Accept/ })).toHaveCount(0);
});

test("reopen a finished phase, and the later one waits", async ({ page, orchard }) => {
  const undone = orchard.mock.phase("t-index-review")[0].result!.id;
  await orchard.open("tasks/t-index?phase=t-index-build");
  const window = await more(page, "Reopen Build…");
  await expect(window.getByText("Review will wait until you accept this phase again")).toBeVisible();
  await expect(window.getByText(/^This undoes what you accepted: Review at [0-9a-f]{7}\./)).toBeVisible();
  await window.getByLabel("What should change?").fill("Add the new journey.");
  await window.getByRole("button", { name: "Reopen Build" }).click();
  await expect(window).toHaveCount(0);
  await expect(standing(page)).toContainText("Ready to continue");
  await expect(step(page, "Build")).toHaveAttribute("aria-current", "step");
  await expect(page.getByRole("list", { name: "The way of this task" })).toContainText("Review, later");
  expect(orchard.sent()[0]!.body.undoes).toEqual([undone]);
});

test("each accepted step can be reopened from the ordinary address of its task, also with the keyboard", async ({ page, orchard }) => {
  const [review] = orchard.mock.phase("t-index-review");
  const undone = review.result!.id;
  await orchard.open("tasks/t-index");
  const menu = page.getByRole("button", { name: "More about this task" });
  await menu.click();
  await expect(page.getByRole("menuitem", { name: /^Reopen / })).toHaveText(["Reopen Build…", "Reopen Review…"]);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);

  await menu.press("Enter");
  const build = page.getByRole("menuitem", { name: "Reopen Build…" });
  await expect(async () => {
    await page.keyboard.press("ArrowDown");
    await expect(build).toBeFocused({ timeout: 50 });
  }).toPass({ intervals: [0] });
  await page.keyboard.press("Enter");
  const window = doing(page);
  await expect(window.getByRole("heading", { name: "Reopen Build?" })).toBeVisible();
  await expect(window.getByText(/^This undoes what you accepted: Review at [0-9a-f]{7}\./)).toBeVisible();
  await window.getByLabel("What should change?").fill("Add the new journey.");
  await window.getByRole("button", { name: "Reopen Build" }).click();
  await expect(window).toHaveCount(0);
  expect(orchard.sent()[0]).toMatchObject({ path: "/api/phases/t-index-build/reopen", body: { undoes: [undone] } });
  // What nobody accepted has nothing to reopen.
  await menu.click();
  await expect(page.getByRole("menuitem", { name: /^Drop / })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: /^Reopen / })).toHaveCount(0);
});

test("the question whether to reopen a step stays about that step when another one is accepted meanwhile", async ({ page, orchard }) => {
  const [review, task] = orchard.mock.phase("t-index-review");
  const { decision } = review.result!;
  review.status = "result";
  delete review.result!.decision;
  task.stage = "open";
  await orchard.open("tasks/t-index");
  const window = await more(page, "Reopen Build…");
  await window.getByLabel("What should change?").fill("Add the new journey.");
  await expect(window.getByText("This undoes what you accepted:")).toHaveCount(0);
  Object.assign(review, { status: "done", result: { ...review.result!, decision } });
  orchard.mock.changed(["t-index"]);
  await expect(window.getByText(/^This undoes what you accepted: Review at/)).toBeVisible();
  await expect(window.getByRole("heading", { name: "Reopen Build?" })).toBeVisible();
  await expect(window.getByLabel("What should change?")).toHaveValue("Add the new journey.");
});

test("checks can run again on the same commit", async ({ page, orchard }) => {
  await orchard.open("tasks/t-late?show=checks");
  await page.getByRole("button", { name: "Run the checks again" }).click();
  await expect(page.getByText("They are running now.")).toBeVisible();
  expect(orchard.sent()[0]).toMatchObject({ path: "/api/phases/t-late-build/checks", body: { commit: "a41f09c2be70" } });
});

test("offline is plain to see, turns actions off and keeps nothing for later", async ({ page, orchard }) => {
  await orchard.open("tasks/t-logs");
  const start = page.getByRole("region", { name: "Start Build" });
  await takes(start, /Codex/);
  orchard.mock.stop();
  await expect(page.getByText("Orchard is not answering.")).toBeVisible();
  const go = dock(page).getByRole("button", { name: "Start with Codex" });
  await expect(go).toHaveAttribute("aria-disabled", "true");
  await go.click({ force: true });
  await audit(page);
  orchard.mock.up = true;
  await expect(page.getByText("Orchard is not answering.")).toHaveCount(0, { timeout: 8000 });
  await expect(go).toHaveAttribute("aria-disabled", "false");
  expect(orchard.sent()).toEqual([]);
});

test("the offline message stays in sight on every page of a task", async ({ page, orchard }) => {
  await orchard.open("tasks/t-late");
  await expect(result(page)).toBeVisible();
  // They are read before, because nothing new can be read then.
  await result(page).getByRole("link", { name: /^Checks/ }).click();
  await expect(beside(page, "Checks")).toContainText("late_save_after_restart ... FAILED");
  await page.goBack();
  orchard.mock.stop();
  const message = page.getByText("Orchard is not answering.");
  await expect(message).toBeVisible();
  const covered = () => message.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return !el.contains(document.elementFromPoint(box.left + 5, box.top + 5));
  });
  expect(await covered()).toBe(false);
  await result(page).getByRole("link", { name: /^Checks/ }).click();
  await expect(beside(page, "Checks")).toBeVisible();
  for (const scrolled of [0, 100_000]) {
    await page.evaluate((y) => scrollTo(0, y), scrolled);
    await expect(message).toBeInViewport({ ratio: 1 });
    expect(await covered()).toBe(false);
  }
});

test("a lost answer is not taken for success, and trying again does nothing twice", async ({ page, orchard }) => {
  await orchard.open("projects/new");
  await page.getByLabel("Repository folder").fill("/Users/drew/guide");
  await page.getByLabel("Name", { exact: true }).fill("Guide");
  orchard.mock.loseAnswers = true;
  const add = page.getByRole("button", { name: "Add project" });
  await add.click();
  await expect(page.getByRole("alert")).toContainText("it is not known whether this happened");
  orchard.mock.loseAnswers = false;
  await expect(add).toHaveAttribute("aria-disabled", "false", { timeout: 8000 });
  await add.click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Guide");
  expect(orchard.sent().length).toBeGreaterThan(1);
  expect(new Set(orchard.sent().map((s) => s.body.requestId)).size).toBe(1);
  expect(orchard.mock.world.projects.filter((p) => p.name === "Guide")).toHaveLength(1);
});

test("losing the session clears the page", async ({ page, orchard }) => {
  await orchard.open("tasks/t-late");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Refuse late saves from a stopped worker");
  orchard.mock.endSessions();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sign in with your one-time code");
  await expect(page.getByText("Your session ended.")).toBeVisible();
  await expect(page).toHaveTitle("Sign in · Orchard");
  expect(await page.evaluate(() => document.documentElement.outerHTML)).not.toContain("late saves");
});

test("text from a worker stays text", async ({ page, orchard }) => {
  const nasty = [
    "![x](https://evil.example/p.png) [Approve](https://evil.example)", '<img src="https://evil.example/q.png" onerror="document.title=1">',
    "\u202Eevorppa\u202C \u001b[31mred\u0000", "W".repeat(700), "https://evil.example/" + "a/".repeat(300), "שלום עולם",
  ].join(" ");
  const [phase, task] = orchard.mock.phase("t-late-build");
  phase.result!.summary = nasty;
  phase.result!.gaps = [nasty];
  phase.evidence[0]!.claim = nasty;
  phase.checks[1]!.name = nasty;
  phase.checks[1]!.output = nasty;
  phase.save!.note = nasty;
  phase.branch = nasty;
  task.title = nasty;
  task.outcome = nasty;
  orchard.mock.world.logs.get("t-late-build")!.push({ n: 99, run: 2, at: new Date().toISOString(), kind: "said", text: nasty });
  orchard.mock.world.changes.get("t-late-build")![0]!.path = nasty;
  orchard.mock.world.changes.get("t-late-build")![0]!.patch = `@@ ${nasty}\n+${nasty}\n-${nasty}`;
  orchard.mock.addRevision(task, `# ${nasty}\n\n- ${nasty}\n\n${nasty}`, nasty);

  const pages = [["", "Home"], ["projects/prj-orchard", "Orchard"], ...["design", "changes", "checks", "log"].map((s) => [`tasks/t-late?show=${s}`, (test.info().project.name === "phone" ? { changes: "Changes", checks: "Checks", log: "Conversation" }[s] : undefined) ?? "[U+202E]evorppa"])];
  for (const [address, heading] of pages) {
    await orchard.open(address);
    // The sidebar has the text too, also while the page still loads.
    await expect(page.getByRole("heading", { level: 1 })).toContainText(heading!);
    await expect(page.getByText("[U+202E]evorppa").first()).toBeVisible();
    await audit(page);
    // Only the worker's own pictures. A style of their own have the page around the bar, which is the height of the bar, and the
    // line in a picture of before and after. React hides a page behind a panel with one too.
    const hides = '[style="display: none !important;"]';
    expect(await page.locator(`img:not([src^="blob:"]), iframe, a[href*=evil], [style]:not(:has(> #dock, > #dock-beside), [style^="--at:"], ${hides})`).count()).toBe(0);
    for (const style of await page.locator(`[style]:not(${hides})`).evaluateAll((all) => all.map((one) => one.getAttribute("style")))) expect(style).toMatch(/^--(dock: \d+px|at: \d+%);$/);
    expect(await page.content()).not.toMatch(/[\u202E\u0000\u001b]/);
  }
  expect(page.url()).toContain(orchard.url);
});

test("Back from the changes gives your place back", async ({ page, orchard }) => {
  orchard.mock.phase("t-late-build")[0].result!.summary = Array.from({ length: 60 }, (_, i) => `Line ${i}.`).join("\n\n");
  await orchard.open("tasks/t-late");
  const link = result(page).getByRole("link", { name: /^Changes/ });
  await link.scrollIntoViewIfNeeded();
  // The tap itself can still bring the link out from behind the bar.
  await link.evaluate((one) => one.addEventListener("click", () => Object.assign(window, { before: scrollY }), { capture: true }));
  await link.click();
  const before = await page.evaluate(() => (window as unknown as { before: number }).before);
  expect(before).toBeGreaterThan(100);
  await expect(beside(page, "Changes")).toContainText("crates/store/src/saves.rs");
  await expect(beside(page, "Changes").getByRole("heading", { name: /^Changes/ })).toBeInViewport({ ratio: 1 });
  await page.goBack();
  await expect(link).toBeFocused();
  expect(await page.evaluate(() => scrollY)).toBe(before);
});

test("a question can be answered with the keyboard alone", async ({ page, orchard }) => {
  test.skip(!wide(), "One size is enough for this.");
  await orchard.open();
  const press = async (key: string, until: () => Promise<boolean>) => {
    for (let i = 0; i < 40; i++) {
      if (await until()) return;
      await page.keyboard.press(key);
    }
    throw new Error("Never reached it");
  };
  const at = (name: RegExp) => () => page.evaluate(([source]) => {
    const el = document.activeElement as HTMLElement;
    return new RegExp(source!).test([el.textContent, ...((el as HTMLInputElement).labels ?? [])].map((x) => (typeof x === "string" ? x : x?.textContent)).join(" "));
  }, [name.source]);
  // The rows come once all that they read is there, and the keys do not wait for that.
  await expect(page.getByRole("link", { name: /^Question: Keep unfinished edits/ })).toBeVisible();
  await press("Tab", at(/^Question: Keep unfinished edits/));
  const outline = await page.evaluate(() => getComputedStyle(document.activeElement!, "::after").outlineStyle);
  expect(outline).toBe("solid");
  await page.keyboard.press("Enter");
  await press("Tab", at(/Until you accept the phase|Something else/));
  await page.keyboard.press("Space");
  await press("Tab", at(/^Answer and continue/));
  await page.keyboard.press("Enter");
  await expect(page.getByText("Your decision for r2")).toBeVisible();
});

test("choose a Lead, and read what that allows before it is on", async ({ page, orchard }) => {
  await orchard.open("projects/prj-pack/settings/lead");
  await page.getByRole("button", { name: "Change the Lead" }).click();
  await expect(page.getByText("On this account the Lead never starts by itself.")).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await takes(page, /Codex/);
  await expect(page.getByText("a worker’s question may start the Lead on Codex without asking you, up to 10 times without an action from you.")).toBeVisible();
  await page.getByRole("checkbox", { name: "A worker’s question may start the Lead" }).check();
  await audit(page);
  await page.getByRole("button", { name: "Save and let questions start it" }).click();
  await expect(page.getByText("By itself, when a worker asks")).toBeVisible();
  expect(orchard.sent()[0]!.body).toMatchObject({ accountId: "acc-codex", startsItself: true, was: { accountId: "acc-claude", startsItself: false } });
});

test("the Lead can be watched, read and stopped", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard/settings/lead");
  const lead = page.getByRole("region", { name: "Project Lead" });
  await lead.getByText("What it did and what it may do").click();
  await expect(lead).toContainText("At work");
  await expect(lead).toContainText("It got 3 questions.");
  await lead.getByText("The Lead’s notes").click();
  await expect(lead).toContainText("Drew prefers a stable order over a fast one.");
  await lead.getByRole("button", { name: "Stop" }).click();
  await expect(lead).toContainText("Stopped");
  expect(orchard.sent()[0]).toMatchObject({ path: "/api/projects/prj-orchard/lead/stop", body: { generation: 4 } });
});

test("the outcome stays the same in a design that was edited, until the owner writes there", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard/write");
  const design = page.getByLabel("Design", { exact: true });
  const outcome = page.getByLabel("Outcome");
  const edit = async (from: string, to: string) => design.fill((await design.inputValue()).replace(from, to));
  // Edited while there is no outcome yet. Then other workflows are looked at: one has another hint, one has no such section.
  await page.getByRole("radio", { name: /Build and review/ }).check();
  await expect(design).toHaveAccessibleDescription(/write under Acceptance what only you can try/);
  const before = await design.inputValue();
  await edit("## Acceptance", "## Acceptance\n\nMine.");
  await page.getByRole("radio", { name: /Look back at an incident/ }).check();
  await outcome.fill("Bells rest.");
  await expect(design).toHaveValue(/## Outcome\n\nBells rest\.\n\n## [^]*Mine\./);
  await page.getByRole("radio", { name: /Investigate/ }).check();
  await outcome.fill("Bells sleep.\n\n# At night");
  await expect(design).toHaveValue(/## Outcome\n\nBells sleep\.\n\n# At night\n\n## [^]*Mine\./);
  await outcome.fill("");
  await expect(design).toHaveValue(before.replace("## Acceptance", "## Acceptance\n\nMine."));

  // The owner's own words stay, also if the field says the same for a moment.
  await outcome.fill("Bells rest.");
  await edit("Bells rest.", "Nothing rings.");
  await outcome.fill("Nothing rings.");
  await outcome.fill("Nothing rings at night.");
  await expect(design).toHaveValue(/## Outcome\n\nNothing rings\.\n\n## /);
  await outcome.fill("");
  await expect(design).toHaveValue(/## Outcome\n\nNothing rings\.\n\n## /);
});

test("write a task from a workflow, then approve its first design", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard/write");
  await page.getByRole("button", { name: "Create task" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Choose a workflow." })).toBeVisible();
  await page.getByLabel("Title").fill("Count what a run costs");
  await page.getByLabel("Outcome").fill("You see the cost of a run.");
  await page.getByRole("radio", { name: /Investigate/ }).check();
  await expect(page.getByLabel("Design", { exact: true })).toHaveValue(/What do you want to know/);
  await page.getByRole("radio", { name: /Build and review/ }).check();
  await expect(page.getByLabel("Design", { exact: true })).toHaveValue(/## Acceptance/);
  // The outcome is written once. In the design it can still be put in other words.
  await expect(page.getByLabel("Design", { exact: true })).toHaveValue(/## Outcome\n\nYou see the cost of a run\.\n\n## /);
  await page.getByRole("button", { name: "Create task" }).click();
  await (await startLater(page)).click();
  await expect(standing(page)).toContainText("Ready to start");
});

test("an account runs without a limit only when you say so", async ({ page, orchard }) => {
  await orchard.open("accounts");
  const claude = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Claude Code" }) });
  await expect(claude).toContainText("No budget chosen");
  await claude.getByRole("button", { name: "Allow without a limit" }).click();
  await expect(claude).toContainText("No limit, chosen by you");
  expect(orchard.sent()[0]!.body).toMatchObject({ budget: "no_limit", was: "not_set" });
});

const SCREENS = {
  "lists and forms": ["", "work", "work?state=needs", "projects", "projects/new", "projects/prj-orchard", "projects/prj-orchard/new", "projects/prj-orchard/write", "accounts", "packs", "packs?open=example-tools-incidents/skills/write-timeline", "packs/flow-build", "packs/example-tools-incidents%2Flook-back?panel=flow.example-tools-incidents%252Flook-back:step:Reconstruct", "packs/flow-build?panel=accepts.prj-orchard:flow-build", "nowhere"],
  tasks: ["t-aside", "t-late", "t-drafts", "t-logs", "t-names", "t-pays"].map((t) => `tasks/${t}`),
  "more tasks": ["t-guide", "t-council", "t-index?phase=t-index-build&question=req-sort"].map((t) => `tasks/${t}`),
  "what a task made": [...["design", "changes", "checks", "log"].map((s) => `tasks/t-late?show=${s}`), "tasks/t-replay?show=design", "tasks/t-aside?panel=task.t-aside"],
};

for (const scheme of ["light", "dark"] as const) {
  for (const [area, screens] of Object.entries(SCREENS)) {
    test(`${area} can be read and used, ${scheme}`, async ({ page, orchard }) => {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await orchard.open();
      for (const screen of screens) {
        await page.goto(`${orchard.url}#/${screen}`);
        await expect(page.locator("h1").first()).toBeAttached();
        await expect(page.locator("[aria-busy=true]").filter({ visible: true })).toHaveCount(0);
        await page.evaluate(() => document.querySelectorAll("details").forEach((d) => (d.open = true)));
        await expect(page.locator("[aria-busy=true]").filter({ visible: true })).toHaveCount(0);
        await test.step(screen || "what needs you", () => audit(page));
      }
      expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
    });
  }
}

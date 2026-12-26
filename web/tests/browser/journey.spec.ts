import { audit, expect, opened, overview, test } from "./orchard.ts";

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
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("8 things need you");
});

test("a code in the address signs in and leaves no trace", async ({ page, orchard }) => {
  await page.goto(`${orchard.url}#code=${orchard.mock.code}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("8 things need you");
  expect(page.url()).toBe(orchard.url);
  expect(await page.evaluate(() => [document.cookie, Object.keys(localStorage), sessionStorage.length])).toEqual(["", ["orchard.page-key"], 0]);
  await page.goBack();
  expect(page.url()).not.toContain("code");
});

test("the page of what needs you puts that first, and then what the Lead takes care of", async ({ page, orchard }) => {
  await orchard.open();
  await expect(page.getByRole("table", { name: "Needs you" }).getByRole("rowheader")).toHaveCount(8);
  await expect(page.locator("main table").first()).toHaveAccessibleName("Needs you");
  await expect(page.getByRole("heading", { level: 2 })).toHaveText(["What the Lead takes care of"]);
  await expect(page).toHaveTitle("(8) Needs you · Orchard");
});

test("answer a question in two steps, and nothing starts", async ({ page, orchard }) => {
  await orchard.open();
  await page.getByRole("link", { name: "How long should set-aside edits be kept?" }).click();
  const card = page.getByRole("article", { name: "How long should set-aside edits be kept?" });
  await expect(card.getByRole("heading")).toBeFocused();
  await expect(card).toContainText("The Lead says: “This deletes work, so it is your decision and not mine.");
  await expect(card).toContainText("The Lead suggests: “Until you accept the phase.");
  await expect(card).toContainText("If you do nothing: “Nothing is deleted");
  const answers = card.getByRole("group", { name: "Your answer" });
  for (const radio of await answers.getByRole("radio").all()) await expect(radio).not.toBeChecked();
  const record = card.getByRole("button", { name: "Record for r2" });
  await expect(record).toHaveAttribute("aria-disabled", "true");
  await record.click({ force: true });

  await card.getByRole("radio", { name: /For 30 days/ }).check();
  expect(orchard.sent()).toEqual([]);
  await record.dblclick();
  await expect(card).toContainText("Your decision for r2");
  await expect(page.getByRole("button", { name: /Build Ready to continue/ })).toBeVisible();
  await expect(page.getByRole("region", { name: "Continue Build" })).toBeVisible();
  expect(orchard.sent()).toHaveLength(1);
  expect(orchard.sent()[0]).toMatchObject({
    path: "/api/requests/req-keep/answer", body: { version: 2, publication: 1, responseId: "keep-2b", requestId: expect.any(String) },
  });
  expect(orchard.mock.phase("t-aside-build")[0].run!.endedAt).toBeDefined();
});

test("none of these needs your own words, and not now sends nothing", async ({ page, orchard }) => {
  await orchard.open("tasks/t-aside?question=req-keep");
  const card = page.getByRole("article", { name: "How long should set-aside edits be kept?" });
  await card.getByRole("radio", { name: /None of these/ }).check();
  await expect(card.getByText("Write your answer first.")).toBeVisible();
  await card.getByLabel("Your answer in your own words").fill("Keep the last three.");
  await card.getByRole("link", { name: "Not now" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("8 things need you");
  expect(orchard.sent()).toEqual([]);
  await page.goForward();
  await expect(card.getByLabel("Your answer in your own words")).toHaveValue("Keep the last three.");
  await card.getByRole("button", { name: "Record for r2" }).click();
  await expect(card).toContainText("Your decision for r2");
  expect(orchard.sent()[0]!.body).not.toHaveProperty("responseId");
});

test("an outdated answer is refused, shown, and has to be chosen again", async ({ page, orchard }) => {
  await orchard.open("tasks/t-council");
  const card = page.getByRole("article", { name: /Is a change to a public contract/ });
  await card.getByRole("radio", { name: /Yes, always/ }).check();
  await card.getByRole("button", { name: "Record for r1" }).click();
  await expect(page.getByRole("alert")).toContainText("Your answer was not recorded. The question changed after this was shown.");
  await expect(card).toContainText("“Breaks” means that something written for the old contract stops working.");
  await expect(card.getByRole("radio", { name: /Yes, always/ })).not.toBeChecked();
  await card.getByRole("button", { name: "I read what changed" }).click();
  expect(orchard.mock.request("req-cost")[0].state).toBe("open");
  await card.getByRole("radio", { name: /Only when it breaks/ }).check();
  await card.getByRole("button", { name: "Record for r1" }).click();
  await expect(card).toContainText("Your decision for r1");
});

test("an answer is refused when the design was approved elsewhere, and the refusal stays readable", async ({ page, orchard }) => {
  await orchard.open("tasks/t-aside");
  const card = page.getByRole("article", { name: "How long should set-aside edits be kept?" });
  await card.getByRole("radio", { name: /For 30 days/ }).check();
  const [request, task] = orchard.mock.request("req-keep");
  task.design.publication!.number = 2;
  Object.assign(request, { state: "closed", closedBecause: "You approved r2 again." });
  await card.getByRole("button", { name: "Record for r2" }).click();
  await expect(page.getByRole("alert")).toContainText("This question already has an answer.");
  await expect(card).toHaveCount(0);
  expect(request.answer).toBeUndefined();
});

test("a question the Lead answers can be read and corrected", async ({ page, orchard }) => {
  await orchard.open();
  const waiting = page.getByRole("region", { name: "What the Lead takes care of" });
  await expect(waiting).toContainText("The Lead is looking at it");
  await expect(waiting.getByRole("button", { name: "Answer it myself" })).toBeVisible();
  orchard.mock.leadAnswers("req-cut", "cut-2", "Design r1, Acceptance 2: “at most 60 characters”.");
  const settled = page.getByRole("region", { name: "What the Lead takes care of" }).getByRole("row").filter({ hasText: "May a long title" });
  await expect(settled).toContainText("The Lead answered");
  await expect(settled).toContainText("Based on: “Design r1, Acceptance 2");
  await expect(settled).not.toContainText(/your decision/i);
  await settled.getByRole("link", { name: "Correct this" }).click();

  const card = page.getByRole("article", { name: /May a long title/ });
  await expect(card).toContainText("You did not decide it.");
  await card.getByRole("radio", { name: /last whole word/ }).check();
  await card.getByRole("button", { name: "Record my answer for r1" }).click();
  await expect(card).toContainText("Your decision for r1");
  await expect(card).toContainText("Replaced the Lead’s answer: “Cut at exactly 60”");
});

test("a question the Lead passes up shows both wordings", async ({ page, orchard }) => {
  await orchard.open();
  orchard.mock.leadPassesUp("req-cut", { leadNote: "The design allows both.", ask: "Where should a long branch name be cut?" });
  await page.getByRole("table", { name: "Needs you" }).getByRole("link", { name: "Where should a long branch name be cut?" }).click();
  const card = page.getByRole("article", { name: "Where should a long branch name be cut?" });
  await expect(card).toContainText("The Lead says: “The design allows both.”");
  await expect(card).toContainText("The Lead reworded this question.");
  await expect(card.getByRole("group", { name: "The worker asked it like this" })).toContainText("May a long title be cut in the middle of a word?");
  await expect(card.getByRole("button", { name: "Ask the Lead" })).toHaveCount(0);
});

test("only what the Lead wrote carries its name", async ({ page, orchard }) => {
  // It never reached the Lead. Orchard says why, and the owner can ask it.
  await orchard.open("tasks/t-council");
  const card = page.getByRole("article", { name: /Is a change to a public contract/ });
  await expect(card.getByRole("group", { name: "The worker asks" })).toContainText("Is a change to a public contract");
  await expect(card).toContainText("The worker suggests: “Only when it breaks readers.”");
  await expect(card).toContainText("Why it is with you: The Lead may not start by itself on this account.");
  await expect(card).not.toContainText(/The Lead (asks|says|suggests)/);
  await expect(card).toContainText("Who pays: Your Claude plan.");
  await expect(card.getByRole("button", { name: "Ask the Lead" })).toBeVisible();
  // Also a Lead that starts by itself can miss one, for example when its last run failed.
  orchard.mock.project("prj-pack").lead!.startsItself = true;
  orchard.mock.changed();
  await expect(card).toContainText("Or ask the project’s Lead. Asking starts it with Claude Code.");

  // The Lead passed it on with a note, and the words of the question stay the worker's.
  orchard.mock.leadPassesUp("req-cost", { leadNote: "The design allows both." });
  await expect(card).toContainText("The Lead says: “The design allows both.”");
  await expect(card.getByRole("group", { name: "The worker asks" })).not.toContainText("The design allows both.");
  await expect(card).toContainText("The worker suggests: “Only when it breaks readers.”");
  await expect(card).not.toContainText(/Why it is with you|The Lead (asks|suggests)/);
  await expect(card.getByRole("button", { name: "Ask the Lead" })).toHaveCount(0);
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
  await card.getByRole("button", { name: "Record for r2" }).click();
  await expect(card).toContainText("This answers what the worker asked in its own words.");
  await expect(card).toContainText("What that means: “needs a service”");
  expect(orchard.sent()).toHaveLength(1);
  expect(orchard.sent()[0]!.body).toMatchObject({ version: 2, wording: 1, responseId: "keep-1c" });
});

test("what needs you also shows all of what the Lead answered", async ({ page, orchard }) => {
  await orchard.open();
  orchard.mock.leadAnswers("req-cut", "cut-2", "Design r1, Acceptance 2.", "Also delete the old names while you are there.");
  const settled = page.getByRole("region", { name: "What the Lead takes care of" }).getByRole("row").filter({ hasText: "May a long title" });
  await expect(settled).toContainText("Its note: “Also delete the old names while you are there.”");
});

test("take a question from the Lead, or hand one to a Lead that waits", async ({ page, orchard }) => {
  await orchard.open();
  await page.getByRole("button", { name: "Answer it myself" }).click();
  await expect(page.getByRole("article", { name: /May a long title/ }).getByRole("button", { name: "Record for r1" })).toBeVisible();
  await page.goto(`${orchard.url}#/tasks/t-council`);
  const card = page.getByRole("article", { name: /Is a change to a public contract/ });
  await expect(card).toContainText("Asking starts it with Claude Code. Who pays: Your Claude plan.");
  await card.getByRole("button", { name: "Ask the Lead" }).click();
  await expect(card).toContainText("The Lead is looking at it.");
  await expect(card.getByRole("button", { name: "Answer it myself" })).toBeVisible();
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/requests/req-cost/ask-lead", body: { version: 1, accountId: "acc-claude", generation: 0, reviewed: false } });
});

test("approve exactly the revision on screen after a protected edit", async ({ page, orchard }) => {
  await orchard.open();
  const row = page.getByRole("row").filter({ hasText: "r4 changes Acceptance." });
  await row.getByRole("link", { name: "Read and approve the design Replay an approval after a restart" }).click();
  const approve = page.getByRole("region", { name: "Approve r4" });
  await expect(page.getByRole("tabpanel")).toContainText("A protected section changed: Acceptance.");
  await expect(page.getByRole("tabpanel")).toContainText("Also changed: Details.");
  await expect(approve).toContainText("closes 1 open question about r3");
  await expect(approve).toContainText("Should the journey also stop between the receipt and the message?");
  const inspector = page.getByRole("tabpanel");
  await expect(inspector.locator("ins")).toContainText(["the screen says so within one second", "six points"]);
  await audit(page);
  await approve.getByRole("button", { name: "Approve r4" }).click();
  await expect(inspector).toContainText("Approved r4");
  await overview(page);
  await expect(page.getByText("Design approved at r4")).toBeVisible();
  await page.getByText("1 earlier question").click();
  await expect(page.getByRole("article", { name: /Should the journey/ })).toContainText("Closed without an answer. You approved r4.");
  expect(orchard.sent()).toHaveLength(1);
  expect(orchard.sent()[0]!.body).toMatchObject({ revision: 4, publication: 1, closes: [{ id: "req-point", version: 1 }] });
});

test("a revision that arrives while you read never takes its place", async ({ page, orchard }) => {
  await orchard.open("tasks/t-replay?show=design");
  await expect(page.getByRole("button", { name: "Approve r4" })).toBeVisible();
  const task = orchard.mock.task("t-replay");
  orchard.mock.addRevision(task, task.design.latest.text + "\n## Release\n\nShip it to everyone.\n", "Sam");
  orchard.mock.changed(["t-replay"]);
  await expect(page.getByText("r5 is the newest revision and was saved after you opened this.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Approve/ })).toHaveCount(0);
  await page.getByRole("tabpanel").getByRole("button", { name: "Read r5" }).click();
  await expect(page.getByRole("region", { name: "Approve r5" })).toBeVisible();
  await expect(page.getByRole("tabpanel")).toContainText("Protected sections changed: Acceptance and Release.");
});

test("edit a design, and see which work an approval would stop", async ({ page, orchard }) => {
  await orchard.open("tasks/t-pays?show=design");
  const inspector = page.getByRole("tabpanel");
  await inspector.getByRole("button", { name: "Edit the design" }).click();
  const text = inspector.getByRole("textbox", { name: "Design" });
  await text.fill((await text.inputValue()).replace("- Out: counting what was spent", "- Out: nothing"));
  orchard.mock.changed();
  await inspector.getByRole("button", { name: "Save as a new revision" }).click();
  const approve = inspector.getByRole("region", { name: "Approve r2" });
  await expect(inspector).toContainText("A protected section changed: Scope.");
  await expect(approve).toContainText("Approving stops work that is running now:");
  await expect(approve).toContainText("Review on Claude Code.");
  await approve.getByRole("button", { name: "Approve r2" }).click();
  await expect(inspector).toContainText("Approved r2");
  await overview(page);
  await expect(page.getByRole("button", { name: /Review Ready to continue/ })).toBeVisible();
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
  const inspector = page.getByRole("tabpanel");
  await inspector.getByRole("button", { name: "Edit the design" }).click();
  const text = inspector.getByRole("textbox", { name: "Design" });
  const save = inspector.getByRole("button", { name: "Save as a new revision" });
  await text.fill("y".repeat(100_003));
  await expect(save).toHaveAccessibleDescription(long("The design", 100_003, 100_002));
  await text.fill("y".repeat(100_002));
  await expect(save).not.toHaveAttribute("aria-disabled", "true");
  expect(orchard.sent()).toHaveLength(0);
});

test("start shows who pays first, sends one request, and can be stopped", async ({ page, orchard }) => {
  await orchard.open("tasks/t-logs");
  const start = page.getByRole("region", { name: "Start Build" });
  await expect(start.getByText("Choose an agent first.")).toBeVisible();
  await expect(start.getByRole("radio", { name: /Antigravity/ })).toBeDisabled();
  await start.getByRole("radio", { name: /Codex/ }).check();
  await expect(start).toContainText("Design r1, approved");
  await expect(start.getByRole("definition").filter({ hasText: "Your ChatGPT plan." })).toBeVisible();
  await expect(start).toContainText("No network, and none of your other tools.");
  orchard.mock.slow = 300;
  await start.getByRole("button", { name: "Start with Codex" }).dblclick();
  await expect(page.getByRole("button", { name: /Build Working/ })).toBeVisible();
  expect(orchard.sent()).toHaveLength(1);
  expect(orchard.sent()[0]!.body).toMatchObject({ accountId: "acc-codex", publication: 1, generation: 0 });

  await page.getByRole("button", { name: "Stop this worker" }).click();
  await expect(page.getByText("It has not saved anything yet.")).toBeVisible();
  await page.getByRole("button", { name: "Stop now" }).click();
  await expect(page.getByRole("button", { name: /Build Stopped/ })).toBeVisible();
  expect(orchard.sent()[1]).toMatchObject({ path: "/api/phases/t-logs-build/stop", body: { generation: 1 } });
});

test("continue shows what was left and asks you to look first", async ({ page, orchard }) => {
  await orchard.open("tasks/t-drafts");
  const next = page.getByRole("region", { name: "Continue Build" });
  await expect(next).toContainText("The last worker failed at");
  await expect(next).toContainText("The next one starts from save 2, c90d224");
  await expect(next.getByRole("radio", { name: /Codex/ })).toBeChecked();
  const go = next.getByRole("button", { name: "Continue with Codex" });
  await expect(go).toHaveAttribute("aria-disabled", "true");

  await next.getByRole("button", { name: "See what was set aside" }).click();
  const inspector = opened(page);
  await expect(inspector).toContainText("Unfinished edits from after the last save.");
  await expect(inspector).toContainText("TODO same date for every file");
  if (!wide()) {
    await page.goBack();
    await expect(next.getByRole("button", { name: "See what was set aside" })).toBeFocused();
  }
  await next.getByRole("button", { name: "Open its log" }).click();
  await expect(inspector).toContainText("Usage limit reached. It resets at 23:40.");
  await inspector.getByRole("button", { name: "Go to the end" }).click();
  await overview(page);

  await next.getByRole("checkbox", { name: "I looked at what the last worker did" }).check();
  await go.click();
  await expect(page.getByRole("button", { name: /Build Working/ })).toBeVisible();
  expect(orchard.sent()[0]!.body).toMatchObject({ generation: 1, reviewed: true, save: 2, setAside: "refs/orchard/aside/t-drafts-build/1" });
});

test("accepting a commit over a failed check takes a second, plain step", async ({ page, orchard }) => {
  await orchard.open("tasks/t-late");
  const result = page.getByRole("article", { name: "Result of Build" });
  await expect(result).toContainText("Recovery journey Failed");
  await expect(result).toContainText("Not tried with two Orchards on one computer.");
  await result.getByRole("button", { name: "Check output and 2 claims, 1 outdated" }).click();
  const inspector = opened(page);
  await expect(inspector).toContainText("late_save_after_restart ... FAILED");
  await expect(inspector).toContainText("Outdated claim");
  await expect(inspector).toContainText("These are the worker’s own claims. Orchard did not check them.");
  await overview(page);

  await result.getByRole("button", { name: "Accept commit a41f09c" }).click();
  expect(orchard.sent()).toEqual([]);
  await expect(result).toContainText("The checks do not support this commit. Recovery journey failed.");
  await result.getByRole("button", { name: "Accept a41f09c despite the checks" }).click();
  await expect(page.getByRole("button", { name: /Build Done/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Review Ready to start/ })).toBeVisible();
  expect(orchard.sent()[0]!.body).toMatchObject({ decision: "accept", commit: "a41f09c2be70", publication: 1, despiteChecks: true });
});

test("what the worker did not show stands below the checks, leads to a test of one's own, and what that showed goes along", async ({ page, orchard }) => {
  await orchard.open("tasks/t-late");
  const result = page.getByRole("article", { name: "Result of Build" });
  const says = result.getByText("The worker did not show everything.");
  await expect(says).toBeVisible();
  const gaps = result.getByRole("group", { name: "Gaps the worker names" });
  await expect(gaps).toHaveCount(1);
  const top = async (one: typeof gaps) => (await one.boundingBox())!.y;
  expect(await top(gaps)).toBeGreaterThan(await top(result.getByText("Recovery journey")));
  await result.getByRole("button", { name: "See how to test it yourself" }).click();
  await expect(result.getByRole("button", { name: "Test it yourself", exact: true })).toBeFocused();
  await expect(result.getByRole("button", { name: "Copy the command" })).toBeVisible();

  await result.getByRole("button", { name: "Say what you tested yourself" }).click();
  const own = result.getByLabel("What did you test yourself?");
  await expect(own).toBeFocused();
  // It may be empty again, and stays where it was typed.
  await own.fill("x");
  await own.fill("");
  await expect(own).toBeFocused();
  await own.fill("The browser tests: 139 pass.");
  await audit(page);
  await result.getByRole("button", { name: "Accept commit a41f09c" }).click();
  await expect(result.getByRole("group", { name: "What you tested yourself" })).toContainText("139 pass");
  await result.getByRole("button", { name: "Accept a41f09c despite the checks" }).click();
  await page.getByRole("button", { name: /Build Done/ }).click();
  await expect(result.getByRole("group", { name: "What the owner tested" })).toContainText("The browser tests: 139 pass.");
  expect(orchard.sent()[0]!.body).toMatchObject({ decision: "accept", note: "The browser tests: 139 pass." });
  // Decided, it asks for nothing any more.
  await expect(says).toHaveCount(0);
  await expect(gaps).toBeVisible();
});

test("a result without gaps says so, and an empty field sends no words", async ({ page, orchard }) => {
  const [phase] = orchard.mock.phase("t-late-build");
  phase.result!.gaps = [];
  phase.checks.forEach((c) => { c.state = "pass"; });
  await orchard.open("tasks/t-late");
  const result = page.getByRole("article", { name: "Result of Build" });
  await expect(result).toContainText("The worker names no gaps.");
  await expect(result.getByText("The worker did not show everything.")).toHaveCount(0);
  await result.getByRole("button", { name: "Say what you tested yourself" }).click();
  await result.getByRole("button", { name: "Accept commit a41f09c" }).click();
  await expect(page.getByRole("button", { name: /Build Done/ })).toBeVisible();
  expect(orchard.sent()[0]!.body).not.toHaveProperty("note");
});

test("send a result back with a note", async ({ page, orchard }) => {
  await orchard.open("tasks/t-late");
  const result = page.getByRole("article", { name: "Result of Build" });
  await result.getByRole("button", { name: "Send back" }).click();
  await expect(result.getByText("Write the note first.")).toBeVisible();
  const note = "Use the word “stopped”:\n1. in the `refusal`\n2. in the test";
  await result.getByLabel("What should change?").fill(note);
  await result.getByRole("button", { name: "Send back" }).click();
  await expect(page.getByRole("button", { name: /Build Ready to continue/ })).toBeVisible();
  expect(orchard.sent()[0]!.body).toMatchObject({ decision: "send_back", note });
  // Once, where the next worker gets it, and as it was written.
  const stands = page.getByRole("group", { name: "Your note" });
  await expect(stands).toBeVisible();
  await expect(stands.getByRole("listitem")).toHaveText(["1.in the refusal", "2.in the test"]);
  await expect(stands.locator("code")).toHaveText("refusal");
  await expect(page.getByText("Use the word “stopped”:")).toHaveCount(1);
  await expect(result).toContainText("The note stands below.");
  // After that worker took it, it stands with the decision.
  const [phase, task] = orchard.mock.phase("t-late-build");
  phase.waiting = [];
  orchard.mock.changed([task.id], []);
  await expect(result.getByRole("group", { name: "With the note" }).getByRole("listitem")).toHaveCount(2);
  // The next result may have the same commit, but these claims were for the one that went back.
  await result.getByRole("button", { name: "Check output and 2 claims, 2 outdated" }).click();
  await expect(opened(page)).toContainText("Outdated claimFor an earlier result of a41f09c");
});

test("a result for an earlier approval cannot be accepted", async ({ page, orchard }) => {
  orchard.mock.task("t-late").design.publication!.number = 2;
  await orchard.open("tasks/t-late");
  const result = page.getByRole("article", { name: "Result of Build" });
  await expect(result).toContainText("Outdated. The design was approved again after this was made");
  await expect(result.getByRole("button", { name: /Accept/ })).toHaveCount(0);
});

test("reopen a finished phase, and the later one waits", async ({ page, orchard }) => {
  const undone = orchard.mock.phase("t-index-review")[0].result!.id;
  await orchard.open("tasks/t-index?phase=t-index-build");
  await page.getByText("Reopen this phase").click();
  await expect(page.getByText("Review will wait until you accept this phase again")).toBeVisible();
  await expect(page.getByText(/^This undoes what you accepted: Review at [0-9a-f]{7}\./)).toBeVisible();
  await page.getByLabel("What should change?").fill("Add the new journey.");
  await page.getByRole("button", { name: "Reopen Build" }).click();
  await expect(page.getByRole("button", { name: /Build Ready to continue/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Review Not yet/ })).toBeVisible();
  expect(orchard.sent()[0]!.body.undoes).toEqual([undone]);
});

test("checks can run again on the same commit", async ({ page, orchard }) => {
  await orchard.open("tasks/t-late?show=checks");
  await page.getByRole("button", { name: "Run the checks again" }).click();
  await expect(page.getByRole("tabpanel").getByText("They are running now.")).toBeVisible();
  expect(orchard.sent()[0]).toMatchObject({ path: "/api/phases/t-late-build/checks", body: { commit: "a41f09c2be70" } });
});

test("offline is plain to see, turns actions off and keeps nothing for later", async ({ page, orchard }) => {
  await orchard.open("tasks/t-logs");
  const start = page.getByRole("region", { name: "Start Build" });
  await start.getByRole("radio", { name: /Codex/ }).check();
  orchard.mock.stop();
  await expect(page.getByText("Orchard is not answering.")).toBeVisible();
  const go = start.getByRole("button", { name: "Start with Codex" });
  await expect(go).toHaveAttribute("aria-disabled", "true");
  await go.click({ force: true });
  await audit(page);
  orchard.mock.up = true;
  await expect(page.getByText("Orchard is not answering.")).toHaveCount(0, { timeout: 8000 });
  await expect(go).toHaveAttribute("aria-disabled", "false");
  expect(orchard.sent()).toEqual([]);
});

test("the offline message stays in sight in every tab of a task", async ({ page, orchard }) => {
  await orchard.open("tasks/t-replay?show=design");
  await expect(page.getByRole("button", { name: "Approve r4" })).toBeVisible();
  orchard.mock.stop();
  const message = page.getByText("Orchard is not answering.");
  await expect(message).toBeVisible();
  expect(await message.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(box.left + 5, box.top + 5));
  })).toBe(true);
  await page.getByRole("tab", { name: "Log" }).click();
  await expect(page.getByRole("tab", { name: "Log", selected: true })).toBeVisible();
  await expect(message).toBeInViewport();
});

test("the offline message stays in sight with something open beside the task", async ({ page, orchard }) => {
  test.skip(test.info().project.name === "phone", "There is no room on a phone.");
  await orchard.open("tasks/t-late?beside=log");
  const beside = page.getByRole("complementary");
  await expect(beside).toContainText("Oldest line first");
  orchard.mock.stop();
  const message = page.getByText("Orchard is not answering.");
  await expect(message).toBeVisible();
  for (const scrolled of [0, 100_000]) {
    await page.evaluate((y) => scrollTo(0, y), scrolled);
    await expect(message).toBeInViewport({ ratio: 1 });
    expect(await message.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(box.left + 5, box.top + 5));
    })).toBe(true);
    // Nor does it cover the row of tabs there.
    const [over, tabs] = [(await message.boundingBox())!, (await beside.getByRole("tablist").boundingBox())!];
    expect(tabs.y).toBeGreaterThanOrEqual(over.y + over.height);
  }
});

test("a lost answer is not taken for success, and trying again does nothing twice", async ({ page, orchard }) => {
  await orchard.open("projects/new");
  await page.getByLabel("Name", { exact: true }).fill("Guide");
  await page.getByLabel("Repository folder").fill("/Users/drew/guide");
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
  orchard.mock.world.logs.get("t-late-build")!.push({ n: 99, at: new Date().toISOString(), kind: "said", text: nasty });
  orchard.mock.world.changes.get("t-late-build")![0]!.path = nasty;
  orchard.mock.world.changes.get("t-late-build")![0]!.patch = `@@ ${nasty}\n+${nasty}\n-${nasty}`;
  orchard.mock.addRevision(task, `# ${nasty}\n\n- ${nasty}\n\n${nasty}`, nasty);

  const pages = [["", "need you"], ["projects/prj-orchard", "Orchard"], ...["design", "changes", "checks", "log"].map((s) => [`tasks/t-late?show=${s}`, "[U+202E]evorppa"])];
  for (const [address, heading] of pages) {
    await orchard.open(address);
    // The sidebar has the text too, also while the page still loads.
    await expect(page.getByRole("heading", { level: 1 })).toContainText(heading!);
    await expect(page.getByText("[U+202E]evorppa").first()).toBeVisible();
    await audit(page);
    expect(await page.locator("img, iframe, a[href*=evil], [style]").count()).toBe(0);
    expect(await page.content()).not.toMatch(/[\u202E\u0000\u001b]/);
  }
  expect(page.url()).toContain(orchard.url);
});

test("on a phone a tab takes the place of the overview, and Back gives your place back", async ({ page, orchard }) => {
  test.skip(wide(), "A link opens it beside the task here.");
  await orchard.open("tasks/t-late");
  const link = page.getByRole("article").getByRole("button", { name: "See changed files" });
  await link.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => scrollY);
  expect(before).toBeGreaterThan(100);
  await link.click();
  await expect(opened(page)).toContainText("crates/store/src/saves.rs");
  await expect(page.getByRole("tab", { name: "Changes", selected: true })).toBeInViewport({ ratio: 1 });
  await page.getByRole("tab", { name: "Log" }).click();
  await expect(opened(page)).toContainText("Oldest line first");
  await page.goBack();
  await expect(page.getByRole("tab", { name: "Overview", selected: true })).toBeAttached();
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
  await press("Tab", at(/^Question: How long should set-aside/));
  const outline = await page.evaluate(() => getComputedStyle(document.activeElement!, "::after").outlineStyle);
  expect(outline).toBe("solid");
  await page.keyboard.press("Enter");
  await press("Tab", at(/Until you accept the phase|None of these/));
  await page.keyboard.press("Space");
  await press("Tab", at(/^Record for r2/));
  await page.keyboard.press("Enter");
  await expect(page.getByText("Your decision for r2")).toBeVisible();
});

test("choose a Lead, and read what that allows before it is on", async ({ page, orchard }) => {
  await orchard.open("projects/prj-pack");
  await page.getByRole("button", { name: "Change the Lead" }).click();
  await expect(page.getByText("On this account the Lead never starts by itself.")).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await page.getByRole("radio", { name: /Codex/ }).check();
  await expect(page.getByText("a worker’s question may start the Lead on Codex without asking you, up to 10 times without an action from you.")).toBeVisible();
  await page.getByRole("checkbox", { name: "A worker’s question may start the Lead" }).check();
  await audit(page);
  await page.getByRole("button", { name: "Save and let questions start it" }).click();
  await expect(page.getByText("By itself, when a worker asks")).toBeVisible();
  expect(orchard.sent()[0]!.body).toMatchObject({ accountId: "acc-codex", startsItself: true, was: { accountId: "acc-claude", startsItself: false } });
});

test("the Lead can be watched, read and stopped", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard");
  const lead = page.getByRole("region", { name: "Project Lead" });
  await expect(lead).toContainText("At work");
  await expect(lead).toContainText("It got 3 questions.");
  await lead.getByText("The Lead’s log").click();
  await expect(lead).toContainText("Deleting kept edits is a decision.");
  await lead.getByText("The Lead’s notes").click();
  await expect(lead).toContainText("Drew prefers a stable order over a fast one.");
  await lead.getByRole("button", { name: "Stop the Lead" }).click();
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
  await page.getByRole("button", { name: "Approve r1" }).click();
  await overview(page);
  await expect(page.getByRole("button", { name: /Build Ready to start/ })).toBeVisible();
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
  "lists and forms": ["", "work", "work?state=needs", "projects", "projects/new", "projects/prj-orchard", "projects/prj-orchard/new", "projects/prj-orchard/write", "accounts", "packs", "packs?open=example-tools-incidents/look-back+example-tools-incidents/skills/write-timeline", "nowhere"],
  tasks: ["t-aside", "t-late", "t-drafts", "t-logs", "t-names", "t-pays"].map((t) => `tasks/${t}`),
  "more tasks": ["t-guide", "t-council", "t-index?phase=t-index-build&question=req-sort"].map((t) => `tasks/${t}`),
  "tabs of a task": [...["design", "changes", "checks", "log"].map((s) => `tasks/t-late?show=${s}`), "tasks/t-replay?show=design"],
  "what stands beside a task": [...["design", "changes", "checks", "log"].map((s) => `tasks/t-late?beside=${s}`), "tasks/t-late?show=changes&beside=design"],
};

for (const scheme of ["light", "dark"] as const) {
  for (const [area, screens] of Object.entries(SCREENS)) {
    test(`${area} can be read and used, ${scheme}`, async ({ page, orchard }) => {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await orchard.open();
      for (const screen of screens) {
        await page.goto(`${orchard.url}#/${screen}`);
        await expect(page.locator("h1").first()).toBeAttached();
        await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
        await page.evaluate(() => document.querySelectorAll("details").forEach((d) => (d.open = true)));
        await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
        await test.step(screen || "what needs you", () => audit(page));
      }
      expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
    });
  }
}

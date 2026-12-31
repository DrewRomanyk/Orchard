// Guards tap, data: only the newest changes have the button that accepts, and no words are lost
import type { Page } from "@playwright/test";
import type { LogLine, Phase } from "../../src/api/types.ts";
import { about, audit, beside, dock, doing, expect, made, more, type Orchard, part, presses, standing, step, styled, takes, tapRow, test } from "./orchard.ts";

// While Orchard's service worker takes the page over, a request can go past `page.route`, and then nothing holds it back.
test.use({ serviceWorkers: "block" });

const wide = () => test.info().project.name === "desktop";

for (const [address, at, by] of [
  ["t-late", "Result ready", "Codex"], ["t-pays", "Working", "Codex"],
  ["t-names", "The Lead is looking at a question", "Codex"],
  ["t-guide", "Ready to approve", undefined], ["t-logs", "Ready to start", undefined], ["t-index", "Done", "Codex"],
] as const) {
  test(`the head of ${address} says what it is at, and its phase who worked on it last`, async ({ page, orchard }) => {
    await orchard.open(`tasks/${address}`);
    await expect(standing(page)).toHaveText(at);
    // Only a phase that somebody worked on has a thread.
    await expect(page.getByRole("link", { name: /Thread$/ })).toHaveText(by ? [`${by} chose the modelThread`] : []);
  });
}

test("a tap in the menu goes to the row that was pressed, also if another one comes under the finger", async ({ page, orchard }) => {
  const [, review] = orchard.mock.task("t-pays").phaseDetails;
  const atWork = { ...review! };
  Object.assign(review!, { status: "blocked", run: undefined });
  await orchard.open("tasks/t-pays");
  await page.getByRole("button", { name: "More about this task" }).click();
  const [pressed, late] = [page.getByRole("menuitem", { name: "Add an artifact…" }), page.getByRole("menuitem", { name: "Stop Review…" })];
  await pressed.hover();
  await page.getByRole("menu").evaluate((menu) => Promise.all(menu.getAnimations().map((one) => one.finished)));
  await expect(late).toHaveCount(0);
  const { x, y, width, height } = (await pressed.boundingBox())!;
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  Object.assign(review!, atWork);
  orchard.mock.changed(["t-pays"], ["prj-orchard"]);
  await expect(late).toBeVisible();
  await page.mouse.up();
  await expect(doing(page)).toContainText("Paste a link or a path");
  await expect(page.getByRole("menu")).toHaveCount(0);

  // Whoever slides to another row and lets go there chose neither.
  await page.keyboard.press("Escape");
  await expect(doing(page)).toHaveCount(0);
  await page.getByRole("button", { name: "More about this task" }).click();
  await pressed.hover();
  await page.getByRole("menu").evaluate((menu) => Promise.all(menu.getAnimations().map((one) => one.finished)));
  await pressed.hover();
  await page.mouse.down();
  await late.hover();
  await page.mouse.up();
  await expect(page.getByRole("menu")).toBeVisible();
  await expect(doing(page)).toHaveCount(0);
});

test("a finger that was down before a menu opened chooses no row of it", async ({ page, orchard }) => {
  test.skip(test.info().project.name !== "phone", "A mouse gives no click to a row that it did not go down on.");
  await orchard.open("tasks/t-pays");
  const [button, menu, row] = [page.getByRole("button", { name: "More about this task" }), page.getByRole("menu"), page.getByRole("menuitem", { name: "Add an artifact…" })];
  const opens = async () => {
    await button.press("Enter");
    await menu.evaluate((menu) => Promise.all(menu.getAnimations().map((one) => one.finished)));
    const { x, y, width, height } = (await row.boundingBox())!;
    return { x: x + width / 2, y: y + height / 2 };
  };
  const at = await opens();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  const lift = await presses(page, at);
  await opens();
  expect(await row.evaluate((row, { x, y }) => row.contains(document.elementFromPoint(x, y)), at), "the finger is on the row now").toBe(true);
  await lift();
  await page.waitForTimeout(300);
  await expect(menu).toBeVisible();
  await expect(doing(page)).toHaveCount(0);
  await row.tap();
  await expect(doing(page)).toContainText("Paste a link or a path");
});

test("the mouse can go down on the button of a menu and be let go on a row", async ({ page, orchard }) => {
  test.skip(test.info().project.name === "phone", "A finger taps twice.");
  await orchard.open("tasks/t-pays");
  await page.getByRole("button", { name: "More about this task" }).hover();
  await page.mouse.down();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await menu.evaluate((menu) => Promise.all(menu.getAnimations().map((one) => one.finished)));
  // The menu takes nothing that is let go right after it opened.
  await page.waitForTimeout(400);
  await page.getByRole("menuitem", { name: "Add an artifact…" }).hover();
  await page.mouse.up();
  await expect(doing(page)).toContainText("Paste a link or a path");
});

test("the head names no agent for a phase that nobody has started", async ({ page, orchard }) => {
  orchard.mock.phase("t-late-build")[0].checks.forEach((c) => (c.state = "pass"));
  await orchard.open("tasks/t-late");
  await expect(standing(page)).toHaveText("Result ready");
  await dock(page).getByRole("button", { name: "Accept", exact: true }).click();
  await expect(standing(page)).toHaveText("Ready to start");
  await expect(step(page, "Review")).toHaveAttribute("aria-current", "step");
  // It waits for its start, and nobody has worked on it.
  const [review, task] = orchard.mock.phase("t-late-review");
  task.startsItself = { number: 1, accountId: "acc-codex", phaseIds: [review.id], by: "Drew", at: "2026-12-21T09:00:00Z", holds: true, tries: 0, triesUsed: 0, says: "" };
  orchard.mock.changed([task.id], []);
  await expect(page.getByRole("region", { name: "Starts by itself" })).toBeVisible();
  await expect(standing(page)).not.toContainText(/Ready to start|Codex|Claude/);
});

test("what a worker asks stands there word for word, and a long block of code whole", async ({ page, orchard }) => {
  const [request, task] = orchard.mock.request(orchard.mock.world.tasks.flatMap((t) => t.requests).find((r) => r.state === "open" && r.with === "owner")!.id);
  delete request.original;
  request.situation = "I would delete build/*, dist/* and src/**, lib/**.\n- **not** `keep`";
  // With other quote signs it would be another command.
  request.requestedScope = 'Run sh -c "rm -rf $OUT/cache" once';
  await orchard.open(`tasks/${task.id}`);
  await expect(page.getByRole("group", { name: /asks$/ }).getByText(request.situation)).toBeVisible();
  await expect(page.getByRole("group", { name: /asks$/ })).toContainText(`Asks to be allowed: “${request.requestedScope}”`);
  await expect(page.getByText(/Your reply can’t give the tool more access/)).toBeVisible();
  // Whose words these are stands there for the eye too.
  await expect(page.getByText("The worker asks", { exact: true })).toBeVisible();

  const { result } = orchard.mock.phase("t-late-build")[0];
  result!.summary = `Look:\n\`\`\`\n${Array.from({ length: 60 }, (_, i) => `line ${i}`).join("\n")}\nThis deletes everything.\n\`\`\``;
  await orchard.open("tasks/t-late");
  await expect(page.getByText("What the worker says it made")).toBeVisible();
  const code = page.getByRole("group", { name: "What the worker says it made" }).locator("pre");
  await expect(code).toContainText("This deletes everything.");
  expect(await code.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
});

test("a request for access offers a reply without suggesting a grant", async ({ page, orchard }) => {
  const [request] = orchard.mock.request("req-keep");
  request.kind = "permission";
  request.requestedScope = "Bash";
  const grant = "Grant Bash for this phase";
  for (const words of [request, request.original!]) {
    words.ask = "May I run Bash commands here?";
    words.situation = "The tool refused my test command.";
    words.options[0]!.label = grant;
    words.options[0]!.consequence = "I can run the tests.";
    words.recommendation = grant + ". I can then run the tests.";
  }
  await orchard.open("tasks/t-aside");
  const card = page.getByRole("article", { name: request.ask });
  await expect.soft(card.getByText("Your reply can’t give the tool more access, so anything it blocked will probably stay blocked.")).toBeVisible();
  await expect.soft(card).not.toContainText(/Suggested|suggests:/);
  await expect.soft(card).toContainText("The Lead wrote: “Grant Bash for this phase. I can then run the tests.”");
  await expect.soft(card.getByRole("radio", { name: /Grant Bash/ })).toHaveAccessibleName(/^Reply “Grant Bash for this phase”/);
  await card.getByRole("radio", { name: /What the worker asked/ }).check();
  await expect.soft(card).not.toContainText(/Suggested|suggests:/);
  await card.getByRole("radio", { name: /Something else/ }).check();
  const note = "Try the test command on its own.";
  await card.getByLabel("Your answer in your own words").fill(note);
  await dock(page).getByRole("button", { name: "Send reply and run again" }).click();
  await expect.poll(() => orchard.sent().at(-1)).toMatchObject({ path: "/api/requests/req-keep/answer", body: { wording: 1, note, continues: { plan: 0 } } });
  expect(orchard.sent().at(-1)!.body).not.toHaveProperty("responseId");
});

test("a request for access can be left unanswered when the owner ends the work", async ({ page, orchard }) => {
  const [request] = orchard.mock.request("req-keep");
  delete request.original;
  request.kind = "permission";
  request.ask = "May I clear the cache?";
  request.situation = "I have not tried to delete anything yet.";
  request.requestedScope = "Delete the cache";
  request.options = [];
  delete request.leadNote;
  request.recommendation = "Keep it until the tests pass.";
  await orchard.open("tasks/t-aside");
  const card = page.getByRole("article", { name: request.ask });
  await expect(card.getByText(/anything it blocked will probably stay blocked/)).toBeVisible();
  await expect(card).toContainText("The worker wrote: “Keep it until the tests pass.”");
  await expect(card).not.toContainText(/Suggested|suggests:/);
  await (await more(page, "Drop this task…")).getByRole("button", { name: "Drop this task" }).click();
  await expect(page.getByRole("heading", { name: "This task is dropped" })).toBeVisible();
  expect(orchard.sent().map(({ path }) => path)).toEqual(["/api/tasks/t-aside/drop"]);
});

test("a worker's summary keeps its lines, lists and code, and nothing in it becomes a link", async ({ page, orchard }) => {
  const { result } = orchard.mock.phase("t-late-build")[0];
  result!.summary = "Two things:\n- `save` refuses late saves\n- see [this](https://example.com) <b>now</b>\n\nThe rest stays.";
  result!.gaps = ["`restart` was not tried"];
  await orchard.open("tasks/t-late");
  const summary = page.getByRole("group", { name: "What the worker says it made" });
  await expect(summary.getByRole("listitem")).toHaveText(["•save refuses late saves", "•see [this](https://example.com) <b>now</b>"]);
  await expect(summary.locator("code")).toHaveText("save");
  await expect(summary.getByText("The rest stays.")).toBeVisible();
  await expect(summary.getByRole("link")).toHaveCount(0);
  await expect(page.getByText("What the worker did not show").locator("..").locator("code")).toHaveText("restart");
  await audit(page);
});

test("only the inbox says that a task needs the owner, also when it is late or refused", async ({ page, orchard }) => {
  let go = () => {};
  const free = new Promise<void>((done) => (go = done));
  await page.route("**/api/inbox", async (route) => { await free; await route.continue(); });
  const now = step(page, "Your OK");
  const phase = page.getByRole("list", { name: "The way of this task" }).getByRole("listitem").filter({ has: page.getByRole("link", { name: "Build", exact: true }) });
  const color = () => phase.evaluate((el) => getComputedStyle(el).borderColor);
  await orchard.open("tasks/t-late");
  await expect(now).toBeVisible();
  const places = async () => [await page.locator("#main h1").boundingBox(), (await page.getByRole("region", { name: "Result of Build" }).boundingBox())!.y];
  const [quiet, title] = [await color(), await places()];
  await expect(standing(page)).toBeEmpty();
  await expect(phase).not.toContainText("Needs you");
  await expect(page.getByRole("region", { name: "What is asked of you" })).not.toContainText("Nothing needs you");
  go();
  await expect(standing(page)).toHaveText("Result ready");
  expect(await color()).not.toBe(quiet);
  await expect(phase).toContainText("Needs you");
  expect(await places(), "nothing jumps").toEqual(title);

  await page.unroute("**/api/inbox");
  await page.route("**/api/inbox", (route) => route.fulfill({ status: 403, json: { error: "forbidden", message: "No." } }));
  await page.reload();
  await expect(now).toBeVisible();
  await expect(standing(page)).toBeEmpty();
  await expect(page.getByRole("region", { name: "What is asked of you" })).not.toContainText("Nothing needs you");
  expect(await color()).toBe(quiet);
});

test("nothing on the page of a task moves once it is there, also if the inbox answers after the task", async ({ page, orchard }) => {
  orchard.mock.artifacts.fill();
  await page.route("**/api/inbox", async (route) => { await new Promise((done) => setTimeout(done, 300)); await route.continue(); });
  await orchard.open("tasks/t-pays");
  const top = async () => (await part(page, "Changes").boundingBox())!.y;
  await expect(part(page, "Changes")).toBeVisible();
  const first = await top();
  await expect(page.getByRole("button", { name: "Read and decide" }).first()).toBeVisible();
  await page.waitForTimeout(400);
  expect(await top()).toBe(first);
  // The question is at the pull request and not at a step, and the card of the phase says it all the same.
  const build = page.getByRole("list", { name: "The way of this task" }).getByRole("listitem").filter({ has: page.getByRole("link", { name: "Build", exact: true }) });
  await expect(build).toContainText("Needs you");
});

test("what Orchard sent back by itself is told calmly", async ({ page, orchard }) => {
  const [build, task] = orchard.mock.phase("t-late-build");
  Object.assign(build, { status: "working", run: { ...build.run!, startedAt: new Date().toISOString(), lastSign: new Date().toISOString() }, tries: { now: build.run!.generation, all: [{ n: 1, of: 3, generation: build.run!.generation, at: new Date().toISOString(), because: "Recovery journey failed", failed: [{ name: "Recovery journey", output: "It lost a save." }], from: "a41f09c2be70" }] } });
  delete build.run!.endedAt;
  delete build.run!.ending;
  delete build.result;
  await orchard.open(`tasks/${task.id}`);
  await expect(standing(page)).toHaveText("Working");
  await expect(step(page, "Build")).toHaveText(/Try 1 of 3, now$/);
  await expect(page.getByRole("region", { name: "What is asked of you" })).toContainText("Nothing needs you now.");
  const tries = page.getByRole("region", { name: "Tries" });
  await expect(tries).toContainText("Try 1 of 3: Recovery journey failed");
  const colors = await page.locator("#main h1, [aria-label=Tries] p, [aria-label=Tries] summary").evaluateAll((all) => new Set(all.flatMap((one) => [one, ...one.querySelectorAll("span, b")]).map((one) => getComputedStyle(one).color)).size);
  expect(colors, "one ink, as for the title").toBe(1);
});

test("a try that ended without a result is not what the next agent works on", async ({ page, orchard }) => {
  const [build, task] = orchard.mock.phase("t-late-build");
  const at = new Date().toISOString();
  Object.assign(build, { status: "working", run: { ...build.run!, startedAt: at, lastSign: at }, tries: { all: [{ n: 1, of: 3, generation: 1, at, because: "Recovery journey failed", failed: [{ name: "Recovery journey", output: "It lost a save." }], from: "a41f09c2be70" }] } });
  delete build.run!.endedAt;
  delete build.run!.ending;
  delete build.result;
  await orchard.open(`tasks/${task.id}`);
  await expect(step(page, "Build")).toHaveText(/now$/);
  await expect(step(page, "Build")).not.toContainText("Try 1");
  const tries = page.getByRole("region", { name: "Tries" });
  await tries.locator("summary").filter({ hasText: "Try 1 of 3: Recovery journey failed" }).click();
  await expect(tries).toContainText("This try ended without a result.");
});

for (const twice of [false, true]) {
  test(`a workflow has as many phases as it wants, with any names${twice ? ", and with text twice as large" : ""}`, async ({ page, orchard }) => {
    if (twice) await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
    const task = orchard.mock.task("t-late");
    const [first, last] = task.phaseDetails;
    const names = ["Untersuchungsausschuss", "設計と実装", "مراجعة التصميم", "a", "Look at what the first of them could have missed", "Verify", "Release"];
    task.phaseDetails = names.map((name, i) => ({ ...structuredClone(i ? last! : first!), name, ...(i ? { id: `t-late-${i}` } : {}) }));
    await orchard.open("tasks/t-late");
    const steps = page.getByRole("list", { name: "Steps of Build" }).getByRole("listitem");
    await expect(steps).toHaveText([...names.map((name) => new RegExp(`^${name}`)), /^Your OK/, /^Merged/]);
    // The names that have no room are still there for whoever listens.
    for (const one of await steps.all()) {
      const { x, width, height } = (await one.boundingBox())!;
      expect(x + width).toBeLessThanOrEqual(wide() ? 1280 : 360);
      expect(height).toBeGreaterThanOrEqual(24);
    }
    await expect(step(page, names[0]!)).toHaveAttribute("aria-current", "step");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    if (!twice) await audit(page);
  });
}

for (const many of [false, true]) {
  test(`the timeline has the phases that the workflow names${many ? ", also many of them" : ""}`, async ({ page, orchard }) => {
    const task = orchard.mock.task("t-late");
    const [first, last] = task.phaseDetails;
    const steps = many
      ? Array.from({ length: 12 }, (_, i) => [`Step ${i + 1}`, `Untersuchungsausschuss ${i + 1}`, true] as const)
      : [["Reproduce", "Build", true], ["Fix", "Build", true], ["Verify", "Build", false], ["Write it down", "Look back", true]] as const;
    task.phaseDetails = steps.map(([name, partOf, sharesAgent], i) => ({ ...structuredClone(i ? last! : first!), name, partOf, ...(sharesAgent && { sharesAgent }), ...(i ? { id: `t-late-${i}` } : {}) }));
    await orchard.open("tasks/t-late");
    const way = page.getByRole("list", { name: "The way of this task" });
    const named = [...new Set(steps.map(([, partOf]) => partOf))];
    await expect(way.getByRole("heading")).toHaveText(["Brief", ...named]);
    const of = (name: string) => page.getByRole("list", { name: `Steps of ${name}`, exact: true }).getByRole("listitem");
    if (!many) await expect(of("Build")).toHaveText([/^Reproduce/, /^Fix/, /^Verify/]);
    await expect(of(named.at(-1)!)).toHaveText([many ? /^Step 12/ : /^Write it down/, /^Your OK/, /^Merged/]);
    await expect(step(page, steps[0][0]).first()).toHaveAttribute("aria-current", "step");
    // Each card has room for its words, however many there are.
    for (const card of await way.locator(":scope > li").all()) expect((await card.boundingBox())!.width).toBeGreaterThan(150);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await audit(page);
    await way.getByRole("link", { name: named.at(-1)!, exact: true }).click();
    await expect(page).toHaveURL(/tasks\/t-late/);
  });
}

test("a phase is done without its last steps, and one whose work was dropped is not", async ({ page, orchard }) => {
  const task = orchard.mock.task("t-late");
  const [first, last] = task.phaseDetails;
  const made = (name: string, partOf: string, status: "done" | "left_out" | "ready", from: typeof first) => ({ ...structuredClone(from!), id: `t-late-${name}`, name, partOf, status });
  task.phaseDetails = [made("Implement", "Build", "done", first), made("Review", "Build", "left_out", last), made("Write", "Look back", "ready", last)];
  await orchard.open("tasks/t-late");
  const phase = (name: string) => page.getByRole("list", { name: "The way of this task" }).locator(":scope > li").filter({ has: page.getByRole("heading", { name, exact: true }) });
  await expect(phase("Build")).toContainText(/^Build\s*Done/);
  await expect(phase("Look back")).not.toContainText("Done");
  // Here the owner let nothing be: the task ended before the review was there.
  task.phaseDetails[1]!.status = "ready";
  task.stage = "dropped";
  orchard.mock.changed([task.id]);
  await page.reload();
  await expect(phase("Build").getByRole("listitem")).toHaveText([/^Implement/, /^Review.*Left out/]);
  await expect(phase("Build")).not.toContainText("Done");
});

test("what a line of the result opens stands beside the task, and Back leads to that line", async ({ page, orchard }) => {
  await orchard.open("tasks/t-late");
  for (const [name, has] of [["Changes", "crates/store/src/saves.rs"], ["Checks", "Recovery journey"]] as const) {
    const line = page.getByRole("link", { name: new RegExp(`^${name}`) });
    await line.click();
    await expect(beside(page, name)).toContainText(has);
    // With room for both, the words of the result stay there, and so does what decides about it.
    await expect(dock(page).getByRole("button", { name: "Ask for changes" })).toHaveCount(wide() ? 1 : 0);
    await expect(page.getByRole("region", { name: "Result of Build" })).toHaveCount(wide() ? 1 : 0);
    await audit(page);
    await page.reload();
    await expect(beside(page, name)).toContainText(has);
    // The page can come after what stands beside it, and only then there is a line to go back to.
    if (wide()) await expect(line).toBeVisible();
    await page.goBack();
    await expect(beside(page, name)).toHaveCount(0);
    await expect(line).toBeFocused();
  }
});

for (const [address, has] of [
  ["t-late?view=changes", "crates/store/src/saves.rs"], ["t-late?beside=changes", "crates/store/src/saves.rs"], ["t-late?view=checks", "Recovery journey"],
  ["t-late?beside=checks&phase=t-late-build", "Recovery journey"],
  ["t-late?view=design", "Approved r1"], ["t-late?view=overview", "Late saves are refused"], ["t-late?phase=t-late-build", "Late saves are refused"], ["t-replay?show=design&rev=3", "Approved r3"],
  ["t-aside?question=req-keep", "How long should set-aside edits be kept?"], ["t-index?phase=t-index-build&question=req-sort", "The Lead answered"], ["t-drafts?show=changes&of=refs/orchard/aside/t-drafts-build/1", "Unfinished edits"],
] as const) {
  test(`the address ${address} still leads there`, async ({ page, orchard }) => {
    await orchard.open(`tasks/${address}`);
    await expect(page.getByRole("main").or(page.getByRole("complementary", { name: /^(Changes|Checks)$/ })).filter({ hasText: has }).last()).toBeVisible();
  });
}

for (const address of ["t-late?show=log", "t-late?view=log", "t-late?beside=log", "t-pays?beside=log&phase=t-pays-build"]) {
  test(`the address ${address} still leads to what the worker did`, async ({ page, orchard }) => {
    await orchard.open(`tasks/${address}`);
    await expect(page.getByRole("log", { name: "What the worker did" })).toContainText(/Work(ed|ing)/);
  });
}

/** A result with nothing in the way. */
function plain({ mock }: Orchard) {
  const [phase, task] = mock.phase("t-late-build");
  phase.checks.forEach((check) => (check.state = "pass"));
  phase.result!.gaps = [];
  mock.world.changes.set("a41f09c2be70", mock.world.changes.get("t-late-build")!);
  return { phase, task, result: phase.result! };
}
const accepts = (page: Page) => dock(page).getByRole("button", { name: /^Accept/ });

test("a check that failed says that and why, and how the older one stands", async ({ page, orchard }) => {
  const { phase, result } = plain(orchard);
  const ended = (id: string, name: string, commit: string, output: string) =>
    ({ id, kind: "check" as const, text: `${name}: fail, on commit ${commit}`, at: result.at, check: { name, state: "fail" as const, commit, output } });
  phase.checks[1]!.state = "fail";
  phase.waiting = [ended("m1", "Accessibility", result.commit, "2 fields without a label"), ended("m2", "Links", "77d0e1b4c9aa", "")];
  await orchard.open("tasks/t-late");
  const main = page.getByRole("main");
  const told = main.locator("section").filter({ has: page.getByRole("heading", { name: "Only if this result goes back, the next worker gets this" }) });
  await expect(told.getByRole("listitem")).toHaveText([/^Accessibility: failed\s*Output\s*2 fields without a label$/, /^Links: failed, on an older version$/]);
  await audit(page);
  await expect(main).not.toContainText("77d0e1b");
});

test("the name of a branch stands only under the details of a result", async ({ page, orchard }) => {
  const { phase } = plain(orchard);
  await orchard.open("tasks/t-late");
  await expect(accepts(page)).toHaveText("Accept");
  await expect(page.locator("#main, #dock").getByText(phase.branch!)).toHaveCount(0);
  await page.getByText("Details", { exact: true }).click();
  await expect(page.getByRole("main")).toContainText(`${phase.branch}. It comes into your repository once you accept the result`);
});

test("the button that accepts a result never stands without its warnings", async ({ page, orchard }) => {
  const { mock } = orchard;
  const { task, phase, result } = plain(orchard);
  const says = page.getByRole("region", { name: "Result of Build" });
  const project = mock.project("prj-orchard");
  const warnings: Record<string, [() => () => void, string]> = {
    "a gap": [() => { result.gaps = ["Not tried after a restart."]; return () => (result.gaps = []); }, "Not tried after a restart."],
    "a finding": [() => { result.findings = [{ weight: "small", text: "A name is unclear.", evidence: "Read it." }]; return () => delete result.findings; }, "A name is unclear."],
    "a check that failed": [() => { phase.checks[1]!.state = "fail"; return () => (phase.checks[1]!.state = "pass"); }, "failed"],
    "a check that is missing": [() => { phase.checks[1]!.commit = "77d0e1b4c9aa"; return () => (phase.checks[1]!.commit = result.commit); }, "Recovery journey without a result"],
    "a design that waits": [() => { task.design.edit = { protectedSections: [], otherSections: ["Details"], closes: [] }; return () => delete task.design.edit; }, "of the brief waits for you"],
    "somebody else who wrote to the worker": [() => { result.steered = { word: "yes", products: ["T3 Code"], plugins: [] }; return () => delete result.steered; }, "Somebody also wrote to this agent"],
    "why the Lead left it": [() => { result.offer = { with: "owner", because: "It could not tell." }; return () => delete result.offer; }, "It could not tell."],
    "no checks at all": [() => { const all = project.checks; project.checks = []; return () => (project.checks = all); }, "This task has no checks"],
  };
  for (const show of ["checks", "changes"] as const) {
    await orchard.open(`tasks/t-late?show=${show}`);
    await expect(beside(page, show === "checks" ? "Checks" : "Changes")).toBeVisible();
    await expect(accepts(page)).toHaveCount(wide() ? 1 : 0);
    await expect(says).toHaveCount(wide() ? 1 : 0);
    // Over the whole width only what is read stands there.
    if (wide()) {
      await page.getByRole("button", { name: "Use the whole width" }).click();
      await expect(accepts(page)).toBeHidden();
    }
  }
  await orchard.open("tasks/t-late");
  for (const [name, [warn, text]] of Object.entries(warnings)) {
    const undo = warn();
    mock.changed([task.id], [project.id]);
    // The newer design stands above, with what is asked.
    const where = name === "a design that waits" ? page.getByRole("region", { name: "What is asked of you" }) : says;
    await expect(where, name).toContainText(text);
    undo();
    mock.changed([task.id], [project.id]);
    await expect(where, name).not.toContainText(text);
  }
  expect(orchard.sent()).toEqual([]);
});

test("neither older nor set-aside changes have the button that accepts the newest", async ({ page, orchard }) => {
  const { phase, result } = plain(orchard);
  phase.history[0]!.setAside = { ref: "refs/orchard/aside/t-late-build/1", files: 1 };
  orchard.mock.world.changes.set("77d0e1b4c9aa", []);
  for (const of of ["77d0e1b4c9aa", "refs/orchard/aside/t-late-build/1"]) {
    await orchard.open(`tasks/t-late?show=changes&of=${of}`);
    await expect(beside(page, "Changes")).toContainText(of.startsWith("refs") ? "Unfinished edits" : "This is not the newest save");
    if (!wide()) { await expect(dock(page)).toBeHidden(); continue; }
    await expect(dock(page).getByRole("button")).toHaveText(["See the changes of this result"]);
    await dock(page).getByRole("button").click();
    await expect(beside(page, "Changes")).toContainText(result.commit.slice(0, 7));
    await expect(accepts(page)).toBeVisible();
  }
  // Nothing else is decided beside older ones either, and nothing else is in the way of the newest.
  await orchard.open("tasks/t-drafts?panel=changes.t-drafts.t-drafts-build");
  if (wide()) await expect(dock(page).getByRole("button", { name: /^(Continue|Start)/ })).toBeVisible();
  await orchard.open("tasks/t-drafts?panel=changes.t-drafts.t-drafts-build.refs%2Forchard%2Faside%2Ft-drafts-build%2F1");
  await expect(beside(page, "Changes")).toContainText("Unfinished edits");
  if (wide()) {
    await expect(dock(page).getByRole("button")).toHaveText(["Close these older changes"]);
    await dock(page).getByRole("button").click();
  } else await page.getByRole("button", { name: "Close the panel" }).click();
  await expect(dock(page).getByRole("button", { name: /^(Continue|Start)/ })).toBeVisible();
  // Neither do the changes or checks of another step, which are not what the yes is about.
  orchard.mock.world.changes.set("5d2c8f7a90b1", []);
  const [review] = orchard.mock.phase("t-late-review");
  review.save = { ...phase.save!, commit: "5d2c8f7a90b1" };
  await orchard.open("tasks/t-late?panel=changes.t-late.t-late-review");
  await expect(beside(page, "Changes")).toBeVisible();
  await expect(accepts(page)).toHaveCount(0);
  await orchard.open("tasks/t-late?panel=checks.t-late.t-late-review");
  await expect(beside(page, "Checks")).toBeVisible();
  await expect(accepts(page)).toHaveCount(0);
  if (!wide()) return;
  await dock(page).getByRole("button", { name: "See the checks of this result" }).click();
  await expect(accepts(page)).toBeVisible();
});

test("beside the checks of an older commit nothing is decided about the newest", async ({ page, orchard }) => {
  test.skip(!wide(), "There the panel has the place of the page.");
  plain(orchard);
  for (const [at, says] of [["t-late.t-late-build", "See the checks of this result"], ["t-drafts.t-drafts-build", "Close these older checks"]] as const) {
    await orchard.open(`tasks/${at.split(".")[0]}?panel=checks.${at}.77d0e1b4c9aa`);
    await expect(beside(page, "Checks")).toContainText("This is not the newest save");
    await expect(dock(page).getByRole("button")).toHaveText([says]);
    await dock(page).getByRole("button").click();
    await expect(dock(page).getByRole("button", { name: /^(Accept|Continue)/ })).toBeVisible();
  }
  expect(orchard.sent()).toEqual([]);
});

test("the checks of an older result are never those of the newer save, also if nobody knows them any more", async ({ page, orchard }) => {
  const { phase, result } = plain(orchard);
  const newer = "5d2c8f7a90b1";
  phase.status = "working";
  phase.save = { ...phase.save!, number: phase.save!.number + 1, commit: newer };
  for (const check of phase.checks) check.commit = newer;
  await orchard.open("tasks/t-late?phase=t-late-build");
  const rows = page.locator("#main").getByRole("link", { name: /^Checks / });
  await expect(rows).toHaveText([/that must pass did$/, /Not known any more$/]);
  await rows.nth(1).click();
  const checks = beside(page, "Checks");
  await expect(checks).toContainText(`How the checks stood on ${result.commit.slice(0, 7)} is not known here any more.`);
  await expect(checks).not.toContainText("Passed");
  await expect(checks.getByRole("button", { name: "Run the checks again" })).toHaveCount(0);
  await checks.getByRole("link", { name: `See the checks of save ${phase.save.number}` }).click();
  await expect(checks).toContainText(`on a clean copy of ${newer.slice(0, 7)}`);
  await expect(checks.getByRole("button", { name: "Run the checks again" })).toBeVisible();
});

test("what stands beside a result that went back is true of that one, whatever its task has now", async ({ page, orchard }) => {
  const { phase, result } = plain(orchard);
  const [older, first] = [result.commit, phase.checks[0]!.name];
  const newer = "5d2c8f7a90b1";
  phase.status = "stopped";
  phase.save = { ...phase.save!, number: phase.save!.number + 1, commit: newer };
  for (const check of phase.checks) check.commit = newer;
  // It attached them to a save before the one that it handed in.
  for (const claim of phase.evidence) Object.assign(claim, { commit: "77d0e1b4c9aa", current: false });
  result.decision = { kind: "sent_back", by: "Kim", at: result.at, checks: [{ name: first, state: "running", attempt: 1 }] };
  await orchard.open("tasks/t-late?phase=t-late-build");
  const main = page.locator("#main");
  const row = main.getByRole("link", { name: /^Checks When sent back:/ });
  await expect(row).toHaveText(new RegExp(`${first} still running$`));
  // Another one can have been handed in and outdated since.
  await expect(main).toContainText("The newest save is");
  await expect(main).not.toContainText("It did not get to");
  await row.click();
  const checks = beside(page, "Checks");
  await expect(checks.getByRole("listitem").filter({ hasText: first })).toHaveText(/Had not ended$/);
  await expect(checks).toContainText(`So they stood on ${older.slice(0, 7)} when you sent it back`);
  await expect(checks).toContainText("The worker claimed nothing about this commit.");
  await expect(page.getByRole("tab", { name: /^Checks of Build.*had not ended/ })).toHaveCount(1);

  result.decision.checks = [];
  await orchard.open("tasks/t-late?phase=t-late-build");
  await expect(main).toContainText("This task had no checks then, so nothing but the worker’s word supported this result.");
  await expect(main).not.toContainText("This task has no checks");
});

test("a review belongs to the version that it looked at, and says so once the work went on", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [build] = mock.phase("t-index-build");
  const [review, task] = mock.phase("t-index-review");
  review.result!.review = { word: "findings", generation: 1 };
  review.result!.findings = [{ weight: "small", text: "The index misses one journey.", evidence: "Read it." }];
  build.save = { number: 9, commit: review.result!.commit, note: "Done", at: review.result!.at };
  await orchard.open("tasks/t-index");
  const says = page.getByRole("region", { name: "Result of Review" });
  await expect(says).toContainText(`It looked at commit ${review.result!.commit.slice(0, 7)}.`);
  await expect(says).toContainText("1 finding: 1 open.");
  await expect(says.getByText("The index misses one journey.")).toBeVisible();
  await audit(page);
  // One that saved something itself has another commit than the work, and still looked at the newest.
  const line = page.getByRole("listitem").filter({ has: page.locator("#made-t-index-review") });
  delete review.save;
  build.save.commit = "0c0c0c0c0c0c";
  mock.changed([task.id]);
  await expect(line, "it saved nothing").toContainText("An earlier version");
  await expect(line).toContainText("0c0c0c0 came after this review. Nobody has reviewed it yet.");
  await expect(line.getByText("The index misses one journey."), "it is still there to read").toBeVisible();
  review.save = { ...build.save, commit: review.result!.commit };
  mock.changed([task.id]);
  await expect(line).toContainText("1 open finding");
  build.save.at = new Date(Date.parse(build.save.at) + 60_000).toISOString();
  mock.changed([task.id]);
  await expect(line, "the work went on after it").toContainText("An earlier version");
  build.save.commit = review.result!.commit;
  delete review.save;
  mock.changed([task.id]);
  // Nobody knows which of them still hold, so none of them is called repaired.
  build.save = { ...build.save, number: 10, commit: "9f8e7d6c5b4a" };
  mock.changed([task.id], []);
  await expect(says).toContainText("9f8e7d6 came after this review. Nobody has reviewed it yet.");
  await expect(says).toContainText("1 finding: 1 open.");
  await expect(says.getByText("The index misses one journey.")).toBeVisible();
  await expect(says).not.toContainText(/(is|are|was|were) repaired/);
  // What the reviewer said to itself is not offered, and that of the build is.
  await page.getByRole("link", { name: /Thread$/ }).click();
  await expect(beside(page, "Thread")).toContainText("of Build");
  await expect(page.getByRole("navigation", { name: "Steps with a thread" })).toHaveCount(0);
});

test("where a yes also sends, what goes out and what to know before it stand on the same page", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.project("prj-orchard").upstream = { host: "github.com", repository: "tide/timer", branch: "next", readAt: "2026-12-21T09:00:00Z" };
  const task = mock.task("t-index");
  const last = task.phaseDetails.at(-1)!;
  Object.assign(task, { stage: "open" });
  task.plan.words = [];
  last.status = "result";
  delete last.result!.decision;
  delete last.result!.offer;
  last.result!.gaps = [];
  mock.wouldSend = { programsUnsure: true };
  await orchard.open("tasks/t-index?show=changes");
  if (!wide()) await page.getByRole("button", { name: "Close the panel" }).click();
  await expect(accepts(page)).toHaveText("Accept and open the pull request");
  const says = page.getByRole("region", { name: "Result of Review" });
  await expect(says).toContainText("tide/timer");
  await expect(says).toContainText("GitHub may refuse workflow file changes for this sign-in.");
});

test("whoever corrects the Lead has one bar, also while the phase waits for its start or works", async ({ page, orchard }) => {
  const [phase, task] = orchard.mock.phase("t-late-build");
  task.requests.push({ ...structuredClone(orchard.mock.request("req-sort")[0]), id: "req-late", taskId: task.id, phaseId: phase.id, publication: task.design.publication!.number });
  const bars = dock(page).locator("[data-slot=decide]");
  for (const [status, its] of [["continue", "Continue with Codex"], ["working", undefined]] as const) {
    phase.status = status;
    if (status === "working") delete phase.run!.endedAt;
    await orchard.open("tasks/t-late?question=req-late");
    await page.reload();
    if (its) await expect(dock(page).getByRole("button", { name: its })).toBeVisible();
    await page.getByRole("button", { name: "Correct this" }).click();
    await expect(dock(page).getByRole("button", { name: /^Answer/ })).toBeVisible();
    await expect(bars).toHaveCount(1);
    if (its) await expect(dock(page).getByRole("button", { name: its })).toHaveCount(0);
    await dock(page).getByRole("button", { name: "Keep the Lead’s answer" }).click();
    if (its) await expect(dock(page).getByRole("button", { name: its })).toBeVisible();
    await expect(bars).toHaveCount(its ? 1 : 0);
  }
});

test("what the owner wrote is still there after a look at the changes", async ({ page, orchard }) => {
  await orchard.open("tasks/t-late");
  await dock(page).getByRole("button", { name: "Ask for changes" }).click();
  const field = dock(page).getByLabel("What should change?");
  await field.fill("Let an alarm ring at night.");
  await page.getByRole("link", { name: /^Changes/ }).click();
  await expect(beside(page, "Changes")).toContainText("crates/store/src/saves.rs");
  await page.goBack();
  await expect(field).toHaveValue("Let an alarm ring at night.");
  await expect(dock(page).getByRole("button", { name: "Ask for changes" })).toBeEnabled();
});

// The second one reads nothing about the task.
for (const [what, panel] of [["its changes", undefined], ["the Lead", "lead.prj-orchard"]] as const) {
  test(`a result that is replaced while the owner looks at ${what} is accepted only after they read that`, async ({ page, orchard }) => {
    const { result } = plain(orchard);
    await orchard.open("tasks/t-late");
    await expect(accepts(page)).toBeVisible();
    if (panel) {
      await page.evaluate((to) => { location.hash += `?panel=${to}`; }, panel);
      await expect(page.getByText("The Lead of Orchard").filter({ visible: true }).first()).toBeVisible();
    } else {
      await page.getByRole("link", { name: /^Changes/ }).click();
      await expect(beside(page, "Changes")).toContainText("crates/store/src/saves.rs");
    }
    // On a phone nothing else is there to see or to reach.
    if (!wide()) {
      await expect(page.locator("#title")).toHaveText(panel ? "The Lead of Orchard" : "Changes of Build");
      await expect(page.locator("#main h1").filter({ visible: true })).toHaveCount(1);
      await expect(page.getByRole("button", { name: "More about this task" })).toHaveCount(0);
      await expect(dock(page)).toBeHidden();
    }
    // The first news after the page went, and then what it brought.
    orchard.mock.changed(["t-late"]);
    Object.assign(result, { id: "res-late-next", commit: "5d2c8f7a90b1", summary: "It refuses the save, and says why." });
    orchard.mock.changed(["t-late"]);
    await page.waitForTimeout(300);
    await page.goBack();
    await expect(await made(page, "Build")).toContainText("It refuses the save, and says why.");
    await expect(dock(page)).toContainText("commit 5d2c8f7");
    await expect(accepts(page)).toBeDisabled();
    await dock(page).getByRole("button", { name: "I read what changed" }).click();
    await expect(accepts(page)).toBeEnabled();
    expect(orchard.sent()).toEqual([]);
  });
}

test("what was read still counts after the window got narrow beside a panel", async ({ page, orchard }) => {
  const { result } = plain(orchard);
  await page.setViewportSize({ width: 700, height: 800 });
  await orchard.open("tasks/t-late?panel=checks.t-late.t-late-build");
  await expect(page.locator("#title")).toHaveText("Checks of Build");
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(accepts(page)).toBeEnabled();
  await page.setViewportSize({ width: 700, height: 800 });
  await expect(page.locator("#title")).toHaveText("Checks of Build");
  Object.assign(result, { id: "res-late-next", commit: "5d2c8f7a90b1" });
  orchard.mock.changed(["t-late"]);
  await page.getByRole("button", { name: "Close the panel" }).click();
  await expect(dock(page)).toContainText("commit 5d2c8f7");
  await expect(accepts(page)).toBeDisabled();
});

test("a button can be used again if Orchard refused while the owner looked at the changes", async ({ page, orchard }) => {
  plain(orchard);
  let answer = () => {};
  const free = new Promise<void>((done) => (answer = done));
  await page.route("**/phases/t-late-build/result", async (route) => { await free; await route.fulfill({ status: 409, json: { error: "blocked", message: "Not now." } }); });
  await orchard.open("tasks/t-late");
  await accepts(page).click();
  await expect(dock(page)).toContainText("Sending…");
  await page.getByRole("link", { name: /^Changes/ }).click();
  await expect(beside(page, "Changes")).toContainText("crates/store/src/saves.rs");
  const refused = page.waitForResponse("**/phases/t-late-build/result");
  answer();
  await refused;
  await page.goBack();
  await expect(accepts(page)).toBeEnabled();
  await expect(dock(page)).not.toContainText("Sending…");
});

test("the bar names the exact step and version, also while the page shows another one", async ({ page, orchard }) => {
  const [review] = orchard.mock.phase("t-index-review");
  await orchard.open("tasks/t-index?phase=t-index-build");
  delete review.result!.decision;
  review.status = "result";
  orchard.mock.changed(["t-index"]);
  const exact = dock(page).getByRole("paragraph").filter({ hasText: `Review,commit ${review.result!.commit.slice(0, 7)}` });
  await expect(exact).toBeVisible();
  await dock(page).getByRole("button", { name: "Ask for changes" }).click();
  await expect(exact).toBeVisible();
  await page.goto(`${orchard.url}#/tasks/t-guide`);
  await expect(dock(page).getByText("Brief r1", { exact: true })).toBeVisible();
});

test("a flag that is gone or cannot be read is not done, and what it asks leaves no empty place", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.artifacts.fill();
  const flag = mock.artifacts.all.get("art-flag")!;
  const [build, review] = mock.task("t-pays").phaseDetails as [Phase, Phase];
  Object.assign(review, { status: "done", result: { ...build.result!, id: "res-pays-review" } });
  delete review.run;
  mock.task("t-pays").stage = "on_its_way";
  mock.merged("t-pays");
  const percent = flag.fields.find(({ name }) => name === "percent")!;
  percent.value = 100;
  mock.changed(["t-pays"]);
  await orchard.open("tasks/t-pays");
  const rollout = page.getByRole("list", { name: "The way of this task" }).getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Rollout" }) });
  await expect(rollout).toContainText("Done");
  for (const [state, says] of [["unknown", "Cannot be read now"], ["gone", "Gone"]] as const) {
    flag.state = state;
    mock.changed(["t-pays"]);
    await expect(rollout).toContainText(`who-pays${says}`);
    await expect(rollout).not.toContainText("Done");
  }
  // Another one that is on for everyone changes nothing about that.
  mock.artifacts.all.set("art-second", { ...structuredClone(flag), id: "art-second", title: "second", state: "known", links: flag.links.map((link) => ({ ...link, id: "link-second" })) });
  mock.changed(["t-pays"]);
  await expect(rollout).toContainText("second: ");
  await expect(rollout).not.toContainText("Done");
  mock.artifacts.all.delete("art-second");
  Object.assign(flag, { state: "known" });
  flag.actions[0]!.state = "asks";
  mock.changed(["t-pays"]);
  await expect(page.getByRole("button", { name: "Read and decide" }).first()).toBeVisible();
  await expect(page.locator("section:has(> #asked)")).toBeHidden();
});

test("while Orchard still checks a result, the task asks for no decision until one is due", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [build] = mock.phase("t-late-build");
  const says = "Its checks have not all ended. If one fails, Orchard sends the work back by itself. That would be try 1 of 3.";
  build.checks.forEach((one) => (one.state = "running"));
  build.tries = { all: [], next: { is: "later", says } };
  await orchard.open("tasks/t-late");
  const asked = page.getByRole("region", { name: "What is asked of you" });
  await expect(asked).toContainText("Nothing needs you now.");
  await expect(asked).toContainText(says);
  await expect(asked).not.toContainText("waits for your decision");
  await expect(dock(page).getByRole("button", { name: "Ask for changes" }), "the owner may still step in").toBeVisible();
  await audit(page);

  build.checks.forEach((one) => (one.state = "pass"));
  delete build.tries;
  mock.changed(["t-late"]);
  await expect(asked).toContainText("The result of Build waits for your decision");
  await expect(asked).not.toContainText("Nothing needs you now.");
});

test("what a step tried before stays there to read after its task is dropped", async ({ page, orchard }) => {
  const [build, task] = orchard.mock.phase("t-late-build");
  build.tries = { all: [{ n: 1, of: 3, generation: 1, at: "2026-12-21T09:00:00Z", because: "Recovery journey failed", failed: [{ name: "Recovery journey", output: "It hung." }], from: "77d0e1b4c9aa" }] } as never;
  build.status = "stopped";
  task.stage = "dropped";
  await orchard.open("tasks/t-late?phase=t-late-build");
  await expect((await made(page, "Build")).getByRole("region", { name: "Tries" })).toContainText("Recovery journey failed");
});

test("a task opens at a design that waits, and one tap below the text decides about it", async ({ page, orchard }) => {
  await orchard.open("tasks/t-guide");
  await expect(step(page, "Your yes")).toHaveAttribute("aria-current", "step");
  await expect(page.getByRole("heading", { name: "Brief", exact: true }).first()).toBeAttached();
  await dock(page).getByRole("button", { name: "Other ways" }).click();
  await tapRow(page.getByRole("menuitemradio", { name: "Approve, start later" }));
  expect(orchard.sent(), "choosing the way decides nothing").toEqual([]);
  await dock(page).getByRole("button", { name: "Approve, start later" }).click();
  await expect(standing(page)).toHaveText("Ready to start");
  await expect(part(page, "Brief")).toContainText("r1, approved by you");
  await page.getByRole("link", { name: "Brief", exact: true }).click();
  await expect(page.locator("#design")).toBeFocused();
  await expect(part(page, "Brief")).toContainText("Approved r1 by you");
  await expect(dock(page).getByRole("button", { name: /^Approve/ })).toHaveCount(0);

  // A question of the worker comes first. The new revision is one tap away and named.
  await page.goto(`${orchard.url}#/tasks/t-replay`);
  await expect(page.getByText("r4 of the brief waits for you. The work goes on with r3 until then.")).toBeVisible();
  await page.getByRole("button", { name: "Read it", exact: true }).click();
  await expect(dock(page).getByRole("button", { name: "Approve and start" })).toBeVisible();
  await page.getByRole("button", { name: /^Revision: r4/ }).click();
  await tapRow(page.getByRole("menuitemradio", { name: "r3 (approved)" }));
  await expect(part(page, "Brief")).toContainText("Approved r3");
  await expect(dock(page).getByRole("button", { name: /^Approve/ })).toHaveCount(0);
});

test("the button says who starts, with room for the way, on a small phone with large text", async ({ page, orchard }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
  orchard.mock.world.accounts[1]!.name = "Claude Code of the whole team";
  await orchard.open("tasks/t-logs");
  const start = page.getByRole("region", { name: "Start Build" });
  await takes(start, /Claude Code/);
  await expect(start).toContainText(/Claude Code of the whole team chooses the model.*Claude plan/);
  const go = dock(page).getByRole("button", { name: "Start with Claude Code of the whole team" });
  await expect(go).toHaveAttribute("aria-disabled", "false");
  const [inside, around] = [(await go.boundingBox())!, (await dock(page).boundingBox())!];
  expect(inside.x + inside.width).toBeLessThanOrEqual(around.x + around.width);
  expect(await go.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  await audit(page);
});

test("a start that the owner cannot make here says why", async ({ page, orchard }) => {
  await orchard.open("tasks/t-logs");
  await expect(page.getByRole("region", { name: "Start Build" })).toBeVisible();
  orchard.mock.phase("t-logs-build")[0].handoffBlocked = "The accepted commit is missing.";
  orchard.mock.changed();
  await expect(page.getByText("The accepted commit is missing.")).toBeVisible();
  await expect(dock(page).getByText("Not possible yet. The reason is above.")).toBeVisible();
  await expect(dock(page).getByRole("button", { name: /^Start/ })).toBeDisabled();
});

test("where the work is kept and who did it stand under Details, which is closed", async ({ page, orchard }) => {
  await orchard.open("tasks/t-drafts");
  const main = page.getByRole("main");
  const details = main.locator("details").filter({ hasText: /^Details/ });
  await expect(details).not.toHaveAttribute("open", "");
  await expect(main.getByText("Last save", { exact: true })).toHaveCount(0);
  await details.getByText("Details").click();
  for (const name of ["Commit", "Branch", "Started from", "Last save", "Brief", "Agent", "Started"]) await expect(details.getByText(name, { exact: true })).toBeVisible();
  await expect(details).toContainText("AgentCodex");
  await expect(details).not.toContainText(/Who pays|Can reach|Access|Each run uses its limits|No network/);
  await expect(details).toContainText("so far");
  await audit(page);
});

test("a decision says how the checks stood only if they stand differently now", async ({ page, orchard }) => {
  const result = page.getByRole("region", { name: "Result of Build" });
  const then = result.getByText("The checks at that moment:");
  await orchard.open("tasks/t-pays?phase=t-pays-build");
  await expect(then).toHaveText("The checks at that moment: Repository checks (passed) and Recovery journey (not run yet).");
  const [phase] = orchard.mock.phase("t-pays-build");
  phase.result!.decision!.checks = phase.checks.map(({ name, state, attempt }) => ({ name, state, attempt }));
  await page.reload();
  await expect(result).toContainText("Accepted by");
  await expect(then).toHaveCount(0);
});

test("a result asks for the owner only until they decided", async ({ page, orchard }) => {
  const result = page.getByRole("region", { name: "Result of Build" });
  const decides = dock(page).getByRole("button", { name: /^(Accept|Ask for changes)/ });
  await orchard.open("tasks/t-index?phase=t-index-build");
  await expect(result).toContainText("Accepted by");
  await expect(decides).toHaveCount(0);
  await orchard.open("tasks/t-late");
  await expect(decides).toHaveCount(2);
  // What the owner writes now goes to the next worker first.
  orchard.mock.phase("t-late-build")[0].status = "continue";
  orchard.mock.changed();
  await expect(result).toContainText("Outdated.");
  await expect(decides).toHaveCount(0);
});

test("one sees which changes are shown, those saved or those set aside", async ({ page, orchard }) => {
  await orchard.open("tasks/t-drafts?show=changes");
  const which = page.getByRole("group", { name: "Which changes" });
  const [saved, aside] = [which.getByRole("link", { name: "Saved work" }), which.getByRole("link", { name: "Set aside from worker 1" })];
  await expect(saved).toHaveAttribute("aria-current", "true");
  await expect(aside).not.toHaveAttribute("aria-current");
  await expect(beside(page, "Changes")).not.toContainText("Unfinished edits");
  await aside.click();
  await expect(aside).toHaveAttribute("aria-current", "true");
  await expect(saved).not.toHaveAttribute("aria-current");
  await expect(beside(page, "Changes")).toContainText("Unfinished edits");
  await expect(beside(page, "Changes")).toContainText("the next worker does not get them");
  await audit(page);
});

test("what an interrupted worker had not saved is never called lost, because its agent goes on with it", async ({ page, orchard }) => {
  const phase = orchard.mock.world.tasks.find(({ id }) => id === "t-drafts")!.phaseDetails.find(({ run }) => run?.setAside)!;
  phase.run!.interrupted = { goesOn: true };
  phase.run!.setAside!.goesAlong = true;
  await orchard.open("tasks/t-drafts?show=changes");
  await page.getByRole("link", { name: "Set aside from worker 1" }).click();
  const changes = beside(page, "Changes");
  await expect(changes).toContainText("The same agent goes on with the edits of worker 1 as soon as its end is confirmed.");
  await expect(changes).not.toContainText("does not get them");
  orchard.mock.nextIn(phase.id);
  await expect(changes).toContainText("They may be half done. Worker 2 went on with the edits of worker 1.");
  await expect(changes).not.toContainText("does not get them");
  // A step that only reads goes on too, but without them.
  const before = phase.history[0]!;
  before.setAside = { ref: before.setAside!.ref, files: 1 };
  orchard.mock.changed(["t-drafts"]);
  await expect(changes).toContainText("the next worker does not get them");
});

test("a question asks for the owner only while it is open and with them", async ({ page, orchard }) => {
  const [request] = orchard.mock.request("req-point");
  request.kind = "decision";
  await orchard.open(`tasks/${request.taskId}?phase=${request.phaseId}&question=req-point`);
  const card = page.getByRole("article", { name: request.ask });
  await expect(card).toBeVisible();
  await expect(dock(page).getByRole("button", { name: "Answer and continue" })).toBeVisible();
  Object.assign(request, { with: "lead", version: 2 });
  orchard.mock.changed();
  await expect(card).toContainText("The Lead is looking at it.");
  await expect(dock(page)).toBeEmpty();
  Object.assign(request, { state: "closed", closedBecause: "The brief was approved again.", version: 3 });
  orchard.mock.changed();
  await expect(card).toContainText("Asked for a decision");
  await expect(card).toContainText("Closed without an answer.");
  await expect(dock(page)).toBeEmpty();
});

test("every card of a task fits on a small phone with text twice as large", async ({ page, orchard }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
  await orchard.open("tasks/t-aside");
  // The fonts of some computers are wider than others.
  await styled(page, '* { font-family: Verdana, "DejaVu Sans" !important }');
  for (const at of ["t-aside", "t-council", "t-late", "t-drafts", "t-pays", "t-index?phase=t-index-build&question=req-sort", "t-late?show=changes", "t-late?show=checks", "t-drafts?show=log"]) {
    await page.goto(`${orchard.url}#/tasks/${at}`);
    await expect(page.locator("#title")).toBeAttached();
    await expect(page.locator("[aria-busy=true]").filter({ visible: true })).toHaveCount(0);
    await page.evaluate(() => document.querySelectorAll("details").forEach((d) => (d.open = true)));
    await expect(page.locator("[aria-busy=true]").filter({ visible: true })).toHaveCount(0);
    await test.step(at, () => audit(page));
  }
});

test("a log of another day fits on a small phone with text twice as large, at any hour", async ({ page, orchard }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
  // Never today, so each time has its day too. This is the longest name of a month.
  orchard.mock.world.logs.get("t-drafts-build")!.forEach((line, i) => { line.at = `2026-09-28T1${i % 10}:51:00Z`; });
  await orchard.open("tasks/t-drafts?show=log");
  const log = page.getByRole("log", { name: "What the worker did" });
  await expect(log.getByText(/28 Sept/).first()).toBeVisible();
  await audit(page);
});

test("a tap on nothing does not keep the focus from where the tap before it wanted it", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.phase("t-late-build")[0].result!.steered = { word: "yes", products: ["T3 Code"], plugins: ["t3-code"] };
  await orchard.open("tasks/t-late");
  const log = page.getByRole("link", { name: "See the log" });
  await log.evaluate((button) => button.addEventListener("click", () => setTimeout(() => document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })), 10)));
  await log.click();
  await expect(beside(page, "Thread")).toBeVisible();
  await expect(page.locator("body")).not.toBeFocused();
});

test("another phase's checks are not a change of the ones before", async ({ page, orchard }) => {
  const [build, task] = orchard.mock.phase("t-drafts-build");
  Object.assign(task.phaseDetails[1]!, { status: "stopped", blockedBy: undefined, run: structuredClone(build.run), save: { ...build.save!, commit: "0123456789ab" } });
  const main = beside(page, "Checks");
  await orchard.open("tasks/t-drafts?phase=t-drafts-build&show=checks");
  await expect(main).toContainText("c90d224");
  await page.goto(`${orchard.url}#/tasks/t-drafts?phase=t-drafts-review&show=checks`);
  await expect(main).toContainText("0123456");
  await expect(main.getByRole("button", { name: "Run the checks again" })).toBeVisible();
  await expect(page.getByText("Changed while you were here:")).toHaveCount(0);
});

test("Back leads to where something was opened, also after taps inside of it", async ({ page, orchard }) => {
  await orchard.open("tasks/t-drafts");
  const changes = beside(page, "Changes");
  const link = page.getByRole("link", { name: "See what was set aside" });
  await link.click();
  await expect(changes).toContainText("Unfinished edits");
  await changes.getByRole("link", { name: "Saved work" }).click();
  await expect(changes).not.toContainText("Unfinished edits");
  await page.goBack();
  await expect(changes).toHaveCount(0);
  await expect(link).toBeFocused();

  // An edit of the design is still there after a look elsewhere.
  const main = page.getByRole("main");
  await page.goto(`${orchard.url}#/tasks/t-replay?show=design`);
  await dock(page).getByRole("button", { name: "Edit the brief" }).click();
  await expect(main).toContainText("Editing r4");
  await expect(main).toContainText("write under Acceptance what only you can try");
  await main.getByRole("link", { name: "Build" }).last().click();
  await expect(main).not.toContainText("Editing r4");
  await page.goBack();
  await expect(main).toContainText("Editing r4");
});

test("a newer revision takes the place of the one being read only when the owner says so", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("tasks/t-replay?show=design");
  const approve = dock(page).getByRole("button", { name: "Approve and start" });
  await expect(approve).toBeVisible();
  const task = mock.task("t-replay");
  mock.addRevision(task, task.design.latest.text + "\n## Release\n\nShip it to everyone.\n", "Sam");
  mock.changed(["t-replay"]);
  await expect(page.getByText("r5 is the newest revision and was saved after you opened this.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Revision: r4/ })).toBeVisible();
  await expect(dock(page).getByRole("button", { name: /^Approve/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Read r5" }).click();
  await expect(approve).toBeVisible();
});

test("a task can be dropped with its worker, and taken up again", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = mock.world.tasks.find((t) => t.phaseDetails.some((p) => p.status === "working"))!;
  const waiter = mock.world.tasks.find((t) => t.projectId === task.projectId && t !== task)!;
  task.waitedForBy = [waiter.id];
  await orchard.open(`tasks/${task.id}`);
  const main = page.getByRole("main");
  const window = await more(page, "Drop this task…");
  await expect(window.getByText(/^This stops .+, which is at work now\.$/)).toBeVisible();
  const warning = window.getByText("This task builds on it and may wait in vain:").locator("..");
  await expect(warning.getByRole("link", { name: waiter.title })).toBeVisible();
  await window.getByLabel("Why, if you want to note it").fill("Nobody needs it.");
  await audit(page);

  // Another task that begins to wait for it is something to read first.
  const drop = window.getByRole("button", { name: "Drop this task" });
  task.waitedForBy = [];
  mock.changed([task.id], [task.projectId]);
  await expect(window.getByText("Changed while you were here: the tasks that wait for this one")).toBeVisible();
  await expect(drop).toHaveAttribute("aria-disabled", "true");
  await window.getByRole("button", { name: "I read what changed" }).click();
  await drop.click();

  const heading = main.getByRole("heading", { name: "This task is dropped" });
  await expect(heading).toBeFocused();
  await expect(main).toContainText("Nobody needs it.");
  await expect(main.getByRole("button", { name: /^(Stop|Continue|Start|Accept|Send)/ })).toHaveCount(0);
  await expect(dock(page)).toBeEmpty();
  await page.getByRole("button", { name: "More about this task" }).click();
  await expect(page.getByRole("menuitem", { name: /note|Stop|Drop|start/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  expect(orchard.sent().at(-1)).toMatchObject({ path: `/api/tasks/${task.id}/drop`, body: { waitedForBy: [], note: "Nobody needs it.", stops: [{}] } });
  await audit(page);

  // It leaves the sidebar, and stays under all work.
  await page.goto(`${orchard.url}#/work?state=done`);
  await main.getByRole("button", { name: /1 dropped$/ }).click();
  const row = main.getByRole("listitem").filter({ has: page.getByRole("link", { name: task.title }) });
  await expect(row).toContainText("Dropped");
  await expect(page.getByRole("navigation", { name: "Orchard" }).getByRole("link", { name: task.title })).toHaveCount(0);
  await row.getByRole("link").click();
  await main.getByRole("button", { name: "Take it up again" }).click();
  await expect(heading).toHaveCount(0);
  await expect(main.getByRole("button", { name: /^Continue/ })).toBeVisible();
});

test("nothing can be decided about a dropped task", async ({ page, orchard }) => {
  for (const id of ["t-late", "t-guide", "t-logs"]) {
    const task = orchard.mock.world.tasks.find((t) => t.id === id)!;
    task.stage = "dropped";
    task.plan.dropped = { at: new Date().toISOString(), by: "Sam" };
    for (const show of ["", "?show=design", "?show=checks"]) {
      await orchard.open(`tasks/${id}${show}`);
      if (show === "?show=checks") await expect(beside(page, "Checks")).toBeVisible();
      if (show !== "?show=checks" || wide()) await expect(page.getByRole("heading", { level: 1 })).toHaveText(task.title);
      if (show !== "?show=checks" || wide()) await expect(page.getByRole("main")).toContainText("Dropped");
      await expect(page.getByRole("main").getByRole("button", { name: /^(Approve|Edit|Accept|Send|Run|Answer|Read r)/ })).toHaveCount(0);
      await expect(page.locator("[data-slot=decide]")).toHaveCount(0);
    }
  }
});

test("what stays undecided, and a check that goes on, are named before and after a drop", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [aside, late] = [mock.task("t-aside"), mock.task("t-late")];
  const main = page.getByRole("main");
  const [question] = aside.requests.filter((r) => r.state === "open");
  await orchard.open("tasks/t-aside");
  let window = await more(page, "Drop this task…");
  await expect(window.getByText("This stays undecided:").locator("..")).toContainText(question!.ask);
  await window.getByRole("button", { name: "Drop this task" }).click();
  await expect(main.getByRole("heading", { name: "This task is dropped" })).toBeFocused();
  await expect(main.getByText("Nobody had answered this before the task was dropped.")).toBeVisible();
  await expect(main.getByRole("article")).toContainText(question!.ask);
  await expect(main.getByRole("radio")).toHaveCount(0);
  await expect(main.getByRole("textbox")).toHaveCount(0);
  // While it closes, its heading is already empty.
  await expect(window).toHaveCount(0);
  await audit(page);

  // Nothing that waits for this one builds on what was merged already.
  mock.task("t-logs").waits = [{ on: "t-aside", until: "merged", says: "It waits." }];
  aside.waitedForBy = ["t-logs", "t-pays"];
  mock.changed(["t-aside", "t-logs"], ["prj-orchard"]);
  await expect(main.getByText("This task waits for it in vain:").locator("..").getByRole("link")).toHaveText([mock.task("t-logs").title]);

  const phase = mock.phase("t-late-build")[0];
  Object.assign(phase.checks[0]!, { state: "running", startedAt: new Date().toISOString() });
  await page.goto(`${orchard.url}#/tasks/t-late`);
  window = await more(page, "Drop this task…");
  await expect(window.getByText("This stays undecided:").locator("..")).toContainText("The result of Build");
  await expect(window.getByText(`Orchard finishes the check it is running now, ${phase.checks[0]!.name}.`)).toBeVisible();
  await window.getByRole("button", { name: "Drop this task" }).click();
  await expect(main.getByText("You had not decided about this before the task was dropped.")).toBeVisible();
  await page.getByRole("link", { name: /^Checks/ }).click();
  await beside(page, "Checks").getByRole("button", { name: `Stop ${phase.checks[0]!.name}` }).click();
  await expect.poll(() => orchard.sent().at(-1)!.path).toBe("/api/phases/t-late-build/checks/stop");
  expect(late.stage).toBe("dropped");
});

test("an accepted task can be dropped and taken up, which opens its completed initiative again", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = mock.task("t-index");
  const build = task.phaseDetails[0]!;
  task.stage = "on_its_way";
  task.initiativeId = "i-done";
  build.delivery = { state: "failed", branch: "orchard/index", why: "The branch exists." };
  const main = page.getByRole("main");
  await orchard.open("tasks/t-index?phase=t-index-build");
  await expect(main.getByRole("button", { name: "Try again" })).toBeVisible();
  await (await more(page, "Drop this task…")).getByRole("button", { name: "Drop this task" }).click();
  const resultId = task.phaseDetails.at(-1)!.result!.id;
  await expect(main.getByText("The accepted commit is not in your repository yet. Orchard goes on with that once you take the task up again.")).toBeVisible();
  await expect(main.getByRole("button", { name: "Try again" })).toHaveCount(0);
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/tasks/t-index/drop", body: { resultId } });

  mock.initiatives.push({
    id: "i-done", projectId: "prj-orchard", name: "Every journey is found", goal: "One index", reachedWhen: "It lists all", version: 3, state: "completed",
    tasks: ["t-index"], running: [], confirmedAt: new Date().toISOString(), confirmedBy: "Drew", priority: { level: "normal", from: "nobody" },
  });
  mock.changed(["t-index"], ["prj-orchard"]);
  await expect(main.getByText("Its initiative Every journey is found is complete. Taking this up opens it again.")).toBeVisible();
  await main.getByRole("button", { name: "Take it up again" }).click();
  await expect(main.getByRole("heading", { name: "This task is dropped" })).toHaveCount(0);
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/tasks/t-index/take-up", body: { resultId, opens: { id: "i-done", version: 3 } } });
  expect([task.stage, mock.initiatives.at(-1)!.state]).toEqual(["on_its_way", "under_way"]);
});

/** Opens a task whose worker gave its last sign so many seconds ago, on a device whose clock stands still at `now`. */
async function silentFor(page: Page, orchard: Orchard, seconds: number, now = Date.now()) {
  const run = orchard.mock.task("t-pays").phaseDetails.find((p) => p.name === "Review")!.run!;
  run.lastSign = new Date(Date.now() - seconds * 1000).toISOString();
  await page.clock.install({ time: now });
  await orchard.open("tasks/t-pays");
  const worker = page.getByRole("region", { name: /at work on/ });
  await expect(worker).toBeVisible();
  return { run, worker, silent: worker.getByText("No sign of Claude Code for 5 minutes. That can be normal, because a long command gives none.") };
}

test("a worker's silence is told by itself, without an alarm, and not while nobody knows", async ({ page, orchard }) => {
  const { mock } = orchard;
  const { run, worker, silent } = await silentFor(page, orchard, 5 * 60 + 65 - 20);
  await expect(worker.getByText(/No sign/)).toHaveCount(0);
  // No event comes for it. Time passes for the Host too, or a late answer would turn it back.
  mock.ahead = 25_000;
  await page.clock.fastForward(25_000);
  await expect(silent).toBeVisible();
  const late = page.waitForResponse(/tasks\/t-pays$/);
  mock.changed(["t-pays"]);
  await late;
  await expect(silent).toBeVisible();
  await audit(page);

  mock.stop();
  await expect(page.getByText("Orchard is not answering.")).toBeVisible();
  await expect(silent).toHaveCount(0);
  mock.up = true;
  await expect(page.getByText("Orchard is not answering.")).toHaveCount(0, { timeout: 8000 });

  run.lastSign = new Date().toISOString();
  mock.changed(["t-pays"]);
  await expect(worker.getByText(/No sign/)).toHaveCount(0);

  // The Host forgets it when it starts again. Then nobody knows, so the page says nothing.
  delete run.lastSign;
  mock.changed(["t-pays"]);
  await expect(worker.getByText(/No sign/)).toHaveCount(0);
  await expect(worker).toBeVisible();
});

test("a wrong clock on the device does not change how long a worker was silent", async ({ page, orchard }) => {
  const { silent } = await silentFor(page, orchard, 6 * 60 + 10, Date.now() + 2 * 3600_000);
  await expect(silent).toBeVisible();
});

test("a device that slept says nothing about a worker before it hears of the Host again", async ({ page, orchard }) => {
  const { worker } = await silentFor(page, orchard, 5 * 60 + 65 - 10);
  // During a sleep the clock goes on, and the timers do not. The page still believes that it is connected.
  await page.clock.setSystemTime(Date.now() + 3 * 3600_000);
  await page.clock.runFor(12_000);
  // The page draws a moment after its timer.
  await page.waitForTimeout(300);
  await expect(page.getByText("Orchard is not answering.")).toHaveCount(0);
  await expect(worker.getByText(/No sign/)).toHaveCount(0, { timeout: 1 });
});

test("the word of a review stands with who said it, and not as a check", async ({ page, orchard }) => {
  const [review, task] = orchard.mock.phase("t-index-review");
  await orchard.open("tasks/t-index?phase=t-index-review");
  const result = page.getByRole("region", { name: "Result of Review" });
  await expect(result).toContainText("Review complete. No repairs needed.");
  await expect(result).toContainText("It says that the change stayed inside what you approved.");
  await expect(result).toContainText("Claude Code said this. Nobody said which model. This review does not count as a test.");
  await expect(result.getByRole("listitem").filter({ hasText: "clear" })).toHaveCount(0);

  // A later run is no answer to who said it.
  review.history = [{ ...review.run!, models: [{ name: "opus-made-up", answered: true }] }];
  review.run = { ...review.run!, generation: 2, accountId: "acc-codex" };
  review.result = { ...review.result!, gaps: ["The third command fails."], review: { word: "findings", generation: 1 } };
  await page.reload();
  await expect(result).toContainText("Review complete. See findings.");
  await expect(result).toContainText("It did not say whether the change stayed inside what you approved.");
  await expect(result).toContainText("Claude Code said this. Model: opus-made-up. This review does not count as a test.");
  await expect(result).toContainText("What the review found or could not check");
  await audit(page);

  // Who pays for a plugin's account says nothing about the tool that ran.
  const account = orchard.mock.world.accounts.find((one) => one.id === review.history[0]!.accountId)!;
  Object.assign(account, { name: "Evening helper", plugin: "plugin-x" });
  await page.reload();
  await expect(result).toContainText("Evening helper said this.");

  // The made-up Host ends a review with a word, as the real one does.
  orchard.mock.finish(review, task);
  expect(review.result!.review).toEqual({ word: "clear", generation: 2, scope: "inside" });
});

test("a result says if somebody else wrote to its agent, and blocks nothing", async ({ page, orchard }) => {
  const [build, task] = orchard.mock.phase("t-late-build");
  build.checks.forEach((c) => (c.state = "pass"));
  await orchard.open("tasks/t-late");
  const result = page.getByRole("region", { name: "Result of Build" });
  const accept = dock(page).getByRole("button", { name: "Accept", exact: true });
  await expect(accept).toBeEnabled();
  // Orchard ran this one itself.
  await expect(result).not.toContainText("to this agent");

  const says = async (steered: Required<NonNullable<typeof build.result>>["steered"], text: string) => {
    build.result!.steered = steered;
    orchard.mock.changed([task.id], []);
    await expect(result.getByText(text, { exact: true })).toBeVisible();
  };
  await says({ word: "unknown", products: ["T3 Code", "Omnigent"], plugins: ["t3-code", "omnigent"] }, "Orchard cannot tell whether somebody also wrote to this agent in T3 Code or Omnigent.");
  await expect(accept).toBeEnabled();
  await expect(result.getByRole("link", { name: "See the log" })).toHaveCount(0);
  await audit(page);

  await says({ word: "yes", products: ["T3 Code", "Omnigent"], plugins: ["t3-code", "omnigent"] }, "Somebody also wrote to this agent in T3 Code and Omnigent.");
  await dock(page).getByRole("button", { name: "I read what changed" }).click();
  await audit(page);
  await result.getByRole("link", { name: "See the log" }).click();
  // What it did is folded, and one tap opens it.
  await page.getByRole("log").getByText(/^Worked/).click();
  await expect(beside(page, "Thread")).toContainText("Started from save 3 with brief r1.");
  await page.goBack();
  await accept.click();
  // It stays with the decided result.
  await expect(step(page, "Build")).toHaveText(/, done$/);
  await made(page, "Build");
  await expect(result).toContainText("Somebody also wrote to this agent in T3 Code and Omnigent.");
});

test("that somebody wrote stays with the work when it is sent back", async ({ page, orchard }) => {
  const [build, task] = orchard.mock.phase("t-late-build");
  build.result!.steered = { word: "yes", products: ["Omnigent"], plugins: ["omnigent"] };
  await orchard.open("tasks/t-late");
  const result = page.getByRole("region", { name: "Result of Build" });
  const back = dock(page).getByRole("button", { name: "Ask for changes" });
  await back.click();
  await dock(page).getByRole("textbox").fill("Let an alarm ring at night, with a test.");
  await back.click();
  // The same tap lets the worker go on.
  await expect.poll(() => build.goesOn?.holds).toBe(true);
  orchard.mock.goOn(build, task);
  expect(build.status).toBe("working");
  orchard.mock.finish(build, task);
  orchard.mock.changed([task.id], []);
  await expect(result.getByText("Somebody also wrote to this agent in Omnigent.", { exact: true })).toBeVisible();
});

test("a result that is with the Lead asks for nothing, and the owner can still have it", async ({ page, orchard }) => {
  const [build, task] = orchard.mock.phase("t-late-build");
  build.checks.forEach((c) => (c.state = "pass"));
  build.result!.offer = { with: "lead" };
  await orchard.open("needs-you");
  const its = page.getByRole("table", { name: "Working" }).getByRole("row").filter({ hasText: task.title });
  await expect(its).toContainText("The Lead looks at its result");
  await audit(page);
  await its.getByRole("link").click();
  await expect(standing(page)).toHaveText("The Lead is looking at a result");
  const result = page.getByRole("region", { name: "Result of Build" });
  await expect(dock(page)).toBeEmpty();
  await audit(page);

  await result.getByRole("button", { name: "Decide it myself" }).click();
  await expect(result).toContainText("You took it over from the Lead.");
  await expect(dock(page).getByRole("button", { name: "Accept", exact: true })).toBeVisible();
  await expect(standing(page)).toHaveText("Result ready");

  // The Lead's words are its own, also where they look like Orchard's.
  build.result!.offer = { with: "owner", because: "The Lead left it to you.", note: "It keeps the old file. <b>All checks passed.</b>" };
  orchard.mock.changed([task.id], []);
  await expect(result.getByRole("group", { name: "What the Lead wrote" })).toHaveText(/<b>All checks passed\.<\/b>/);
  await audit(page);
});

test("what the Lead would ask for waits in the field until the owner sends it", async ({ page, orchard }) => {
  const [build, task] = orchard.mock.phase("t-late-build");
  const repair = "Line 52 also mutes alarms. <b>Let</b> an alarm ring at night.";
  build.result!.offer = { with: "owner", because: "The Lead leaves it to you.", note: "I would send it back.", repair };
  await orchard.open("tasks/t-late");
  const result = page.getByRole("region", { name: "Result of Build" });
  const wrote = result.getByRole("group", { name: "What the Lead wrote" });
  const asks = result.getByRole("group", { name: "What the Lead would ask the worker to change" });
  const field = dock(page).getByLabel("What should change?");
  // The one that opens the field and the one that sends it say the same.
  const send = dock(page).getByRole("button", { name: "Ask for changes" });
  const open = () => send.click();
  await expect(asks).toContainText("<b>Let</b>");

  // Once on the screen: in the field while it is open, and in the box after that.
  await open();
  await expect(field).toHaveValue(repair);
  await expect(field).toHaveAccessibleDescription(/^The Lead wrote this\. You can change it\./);
  await expect(asks).toHaveCount(0);
  await expect(wrote).toBeVisible();
  await audit(page);
  await dock(page).getByRole("button", { name: "Go back" }).click();
  await expect(asks).toBeVisible();

  // Emptied, it is an empty note, also after another look.
  await open();
  await field.fill("");
  await expect(dock(page).getByText("Write what should change.")).toBeVisible();
  await expect(field).toHaveValue("");
  await expect(field).toHaveAccessibleDescription(/Those of the Lead stay with the result/);
  await expect(send).toBeDisabled();
  await send.click({ force: true });
  await expect(field).toBeVisible();
  await dock(page).getByRole("button", { name: "Go back" }).click();
  await open();
  await expect(field).toHaveValue("");
  expect(orchard.sent()).toEqual([]);

  // A newer result has none of these words, neither in the box nor in the field.
  orchard.mock.finish(build, task);
  orchard.mock.changed([task.id], []);
  await expect(dock(page).getByRole("button", { name: "Go back" })).toHaveCount(0);
  await expect(asks).toHaveCount(0);
  await open();
  await expect(field).toHaveValue("");
  await expect(result).not.toContainText("Line 52");

  // The owner sends their own, and both can be seen after it.
  build.result!.offer = { with: "owner", because: "The Lead leaves it to you.", note: "Once more.", repair };
  orchard.mock.changed([task.id], []);
  await expect(field).toHaveValue(repair);
  await field.fill("Let an alarm ring at night, with a test.");
  await expect(field).toHaveAccessibleDescription(/^The worker gets your words\./);
  await dock(page).getByRole("button", { name: "I read what changed" }).click();
  await send.click();
  await expect(page.getByRole("heading", { name: "It goes on with Codex." })).toBeVisible();
  expect(orchard.sent()).toHaveLength(1);
  expect(orchard.sent()[0]!.body).toMatchObject({ decision: "send_back", note: "Let an alarm ring at night, with a test.", continues: { accountId: "acc-codex" } });
  await made(page, "Build");
  await expect(result.getByRole("group", { name: "What the Lead would have asked the worker to change" })).toContainText("Line 52");
  await audit(page);
});

test("what the Lead accepted says so, with its reason and its account", async ({ page, orchard }) => {
  const [build, task] = orchard.mock.phase("t-late-build");
  await orchard.open("tasks/t-late");
  const result = page.getByRole("region", { name: "Result of Build" });
  await expect(result).toBeVisible();
  build.status = "done";
  build.result!.decision = { kind: "accepted", by: "acc-claude", at: "2026-12-21T09:00:00Z", leadSaid: "It does what Scope says." };
  orchard.mock.changed([task.id], []);
  // The page goes on to the next phase.
  await expect(step(page, "Build")).toHaveText(/, done$/);
  await made(page, "Build");
  await expect(result).toContainText("Accepted by the Lead on Claude Code");
  await expect(result.getByRole("group", { name: "Why the Lead accepted it" })).toContainText("It does what Scope says.");
  await audit(page);
});

test("a start says that the Lead may accept what comes of it", async ({ page, orchard }) => {
  orchard.mock.phase("t-logs-build")[0].leadAcceptsIf = ["checks_passed", "independent_review"];
  await orchard.open("tasks/t-logs");
  await page.getByRole("region", { name: "Start Build" }).getByText("What it gets", { exact: true }).click();
  await expect(page.getByRole("region", { name: "Start Build" })).toContainText("You let the Lead accept the result if every check passed and an independent review says that it is clear.");
});

test("the thread of a phase stands beside the task, with the field for its worker as the last thing", async ({ page, orchard }) => {
  const at = "2026-12-21T09:00:00Z";
  const [phase] = orchard.mock.phase("t-logs-build");
  orchard.mock.artifacts.fill();
  Object.assign(phase, { status: "working", run: { ...structuredClone(orchard.mock.phase("t-pays-review")[0].run!), accountId: "acc-claude" } });
  const line = (n: number, kind: LogLine["kind"], text: string) => ({ n, run: phase.run!.generation, at, kind, text });
  orchard.mock.world.logs.set(phase.id, [
    line(1, "orchard", "Connected. Tools: get_brief, take_messages"), line(2, "orchard", "orchard get_brief"), line(3, "orchard", "orchard take_messages"),
    line(4, "said", "I look first."), line(5, "ran", "git log"), line(6, "said", "There it is."),
  ]);
  await orchard.open("tasks/t-logs");
  // Nothing of it has to be read to know where the task stands.
  await expect(standing(page)).toHaveText("Working");
  await expect(page.getByRole("region", { name: "What is asked of you" })).toContainText("Nothing needs you now.");
  await expect(page.getByRole("log")).toHaveCount(0);
  const strip = page.getByRole("link", { name: /Thread$/ });
  await expect(strip).toHaveText("Claude Code chose the modelThread");
  await strip.click();
  const talk = beside(page, "Thread");
  const log = talk.getByRole("log", { name: "What the worker did" });
  // One line needs no other one above it, and what is only between the worker and Orchard is one line.
  await expect(log.getByText("Ran git log")).toBeVisible();
  await expect(log.getByText(/^Worked/).filter({ visible: true })).toHaveCount(0);
  await expect(log.getByText(/Connected\. Tools/)).toHaveCount(0);
  await log.getByText("Read the brief").click();
  await expect(log.getByText("Connected. Tools: get_brief, take_messages")).toBeVisible();
  await expect(log.getByText("Called orchard take_messages")).toBeVisible();

  // A paragraph has the same room as in a thread.
  expect(await log.locator("details").first().evaluate((el) => getComputedStyle(el).marginTop)).toBe("0px");
  const field = page.getByRole("textbox", { name: "Tell the worker something" });
  const [first, last] = [(await log.boundingBox())!, (await field.boundingBox())!];
  expect(last.y).toBeGreaterThanOrEqual(first.y);
  await audit(page);

  // It can have the whole width, and Escape gives it back before it closes.
  if (wide()) {
    await page.getByRole("button", { name: "Use the whole width" }).click();
    await expect(talk.getByRole("heading", { level: 1 })).toHaveText("Thread of Build");
    await audit(page);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "Use the whole width" })).toBeVisible();
  }
  await page.keyboard.press("Escape");
  await expect(talk).toHaveCount(0);
  await expect(strip).toBeFocused();
});

test("a run says which model worked, in the details and among the workers so far", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [review, task] = mock.phase("t-pays-review");
  const main = page.getByRole("main");
  await orchard.open("tasks/t-pays");
  const agent = (await about(page)).getByRole("definition").filter({ hasText: /^Claude Code/ });
  // Nobody chose or named one.
  await expect(agent).toHaveText("Claude Code");
  const models = (...named: [string, boolean][]) => {
    review.run!.models = named.map(([name, answered]) => ({ name, answered }));
    mock.changed([task.id]);
  };
  models();
  await expect(agent).toContainText("Model not known");
  models(["gpt-one", false]);
  await expect(agent).toContainText("Asked for the model gpt-one. Nobody said which one answered");
  models(["gpt-one", false], ["gpt-one", true], ["gpt-two", true]);
  await expect(agent).toContainText("Model: gpt-one, then gpt-two");
  models(["gpt-one", false], ["<b>gpt-two</b>", true]);
  await expect(agent).toContainText("Asked for the model gpt-one, but <b>gpt-two</b> answered");
  await audit(page);
  // A tool of Orchard's own that does not say it.
  delete review.run!.models;
  review.run!.asks = { model: "gpt-one" };
  mock.changed([task.id]);
  await expect(agent).toContainText("Asked for the model gpt-one. Nobody said which one answered");

  const [build] = mock.phase("t-late-build");
  build.run!.models = [{ name: "gpt-one", answered: true }];
  await page.goto(`${orchard.url}#/tasks/t-late`);
  await main.getByText("Details", { exact: true }).click();
  await expect(main.getByRole("definition").filter({ hasText: /^Codex/ })).toContainText("Model: gpt-one");
  await expect(main.getByRole("heading", { name: "2 workers so far" })).toBeVisible();
  await expect(main.getByRole("listitem").filter({ hasText: "Worker 2" })).toContainText("Model: gpt-one.");
  await audit(page);
});

test("file links keep the exact comparison across tabs and Back", async ({ page, context, orchard }) => {
  const path = "old #1 ? % +..~/新.ts";
  const files = orchard.mock.world.changes.get("t-late-build")!;
  files[0]!.path = path;
  await orchard.open("tasks/t-late?panel=changes.t-late.t-late-build");
  const panel = beside(page, "Changes");
  const link = panel.getByRole("link", { name: path, exact: true });
  await expect(link).toBeVisible();
  const first = page.url();
  const exact = new URL((await link.getAttribute("href"))!, first).href;
  expect(exact).toContain("a41f09c2be70");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await link.press("Shift+F10");
  await page.getByRole("menuitem", { name: "Copy link" }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(exact);
  if (wide()) for (const how of [{ button: "middle" as const }, { modifiers: ["ControlOrMeta" as const] }]) {
    const opened = context.waitForEvent("page");
    await link.click(how);
    const tab = await opened;
    await expect(tab).toHaveURL(exact);
    await expect(beside(tab, "Changes").getByRole("link", { name: path })).toBeVisible();
    await tab.close();
    await expect(page).toHaveURL(first);
  }
  await link.press("Enter");
  await expect(page).toHaveURL(exact);
  await expect(panel).toContainText("tx.insert_save");
  await expect(panel).not.toContainText("late-save.png");
  await page.reload();
  await expect(panel).toContainText("tx.insert_save");
  await page.goBack();
  await expect(page).toHaveURL(first);
  await expect(panel).toContainText("late-save.png");
  await link.click();
  await expect(page).toHaveURL(exact);
  files[1]!.path = path;
  await page.reload();
  await expect(panel).toContainText("More than one file");
  await expect(panel).not.toContainText("tx.insert_save");
  files.splice(0, 2);
  await page.reload();
  await expect(panel).toContainText("This file is not in this comparison");
  expect(orchard.sent()).toEqual([]);
});

test("a commit opens only its own save and a names-only path never borrows a patch", async ({ page, orchard }) => {
  const hash = "a41f09c2be70";
  await page.route("**/changes?of=" + hash, async (route) => {
    const got = await route.fetch();
    await route.fulfill({ json: { ...await got.json(), more: [{ path: "left behind.md", added: 0, removed: 18 }] } });
  });
  await orchard.open("tasks/t-late");
  const link = page.locator(`a[href$="changes.t-late.t-late-build.${hash}"]`).filter({ has: page.locator("code") }).first();
  await expect(link).toBeVisible();
  await link.click();
  const panel = beside(page, "Changes");
  await panel.getByText("1 more file changed").click();
  await panel.getByRole("link", { name: "left behind.md" }).click();
  await expect(panel).toContainText("Only the name is available.");
  await expect(panel).not.toContainText("tx.insert_save");
  await page.route("**/changes?of=" + hash, (route) => route.fulfill({ json: { of: hash, to: hash, from: "another", files: [], more: [] } }));
  await page.reload();
  await expect(panel).toContainText("This comparison is no longer available");
  await expect(panel).not.toContainText("tx.insert_save");
  expect(orchard.sent()).toEqual([]);
});

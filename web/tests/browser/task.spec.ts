import type { Page } from "@playwright/test";
import { audit, expect, opened, overview, test, type Orchard } from "./orchard.ts";

const wide = () => test.info().project.name === "desktop";

for (const [address, at, by] of [
  ["t-late", "Build: result ready", "Codex"], ["t-pays", "Review: working", "Claude Code"],
  ["t-guide", "Design to approve", undefined], ["t-logs", "Build: ready to start", undefined], ["t-index", "Done", "Claude Code"],
] as const) {
  test(`the head of ${address} says what it is at and who worked on it last`, async ({ page, orchard }) => {
    await orchard.open(`tasks/${address}`);
    await expect(page.locator("#main header p").first()).toHaveText(at + (by ?? ""));
  });
}

test("the head names no agent for a phase that nobody has started", async ({ page, orchard }) => {
  orchard.mock.phase("t-late-build")[0].checks.forEach((c) => (c.state = "pass"));
  await orchard.open("tasks/t-late");
  await expect(page.locator("#main header p").first()).toHaveText("Build: result readyCodex");
  await page.getByRole("button", { name: /^Accept commit/ }).click();
  await expect(page.locator("#main header p").first()).toHaveText("Review: ready to start");
  // It waits for its start, and nobody has worked on it.
  const [review, task] = orchard.mock.phase("t-late-review");
  task.startsItself = { number: 1, accountId: "acc-codex", phaseIds: [review.id], by: "Drew", at: "2026-12-21T09:00:00Z", holds: true, says: "" };
  orchard.mock.changed([task.id], []);
  await expect(page.getByRole("region", { name: "Starts by itself" })).toBeVisible();
  await expect(page.locator("#main header p").first()).not.toContainText(/ready to start|Codex|Claude/);
});

test("what a worker asks stands there word for word, and a long block of code whole", async ({ page, orchard }) => {
  const [request, task] = orchard.mock.request(orchard.mock.world.tasks.flatMap((t) => t.requests).find((r) => r.state === "open" && r.with === "owner")!.id);
  request.situation = "I would delete build/*, dist/* and src/**, lib/**.\n- **not** `keep`";
  await orchard.open(`tasks/${task.id}`);
  await expect(page.getByRole("group", { name: /asks$/ }).getByText(request.situation)).toBeVisible();

  const { result } = orchard.mock.phase("t-late-build")[0];
  result!.summary = `Look:\n\`\`\`\n${Array.from({ length: 60 }, (_, i) => `line ${i}`).join("\n")}\nThis deletes everything.\n\`\`\``;
  await orchard.open("tasks/t-late");
  const code = page.getByRole("group", { name: "The worker’s summary" }).locator("pre");
  await expect(code).toContainText("This deletes everything.");
  expect(await code.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
});

test("a worker's summary keeps its lines, lists and code, and nothing in it becomes a link", async ({ page, orchard }) => {
  const { result } = orchard.mock.phase("t-late-build")[0];
  result!.summary = "Two things:\n- `save` refuses late saves\n- see [this](https://example.com) <b>now</b>\n\nThe rest stays.";
  result!.gaps = ["`restart` was not tried"];
  await orchard.open("tasks/t-late");
  const summary = page.getByRole("group", { name: "The worker’s summary" });
  await expect(summary.getByRole("listitem")).toHaveText(["•save refuses late saves", "•see [this](https://example.com) <b>now</b>"]);
  await expect(summary.locator("code")).toHaveText("save");
  await expect(summary.getByText("The rest stays.")).toBeVisible();
  await expect(summary.getByRole("link")).toHaveCount(0);
  await expect(page.getByRole("group", { name: "Gaps the worker names" }).locator("code")).toHaveText("restart");
  await audit(page);
});

test("only the inbox says that a task needs the owner, also when it is late or refused", async ({ page, orchard }) => {
  let go = () => {};
  const free = new Promise<void>((done) => (go = done));
  await page.route("**/api/inbox", async (route) => { await free; await route.continue(); });
  const build = page.getByRole("button", { name: "Build Result ready" });
  const piece = () => build.locator("span").first().evaluate((el) => getComputedStyle(el).backgroundColor);
  await orchard.open("tasks/t-late");
  await expect(build).toBeVisible();
  const [quiet, title] = [await piece(), await page.locator("#main h1").boundingBox()];
  await expect(page.locator("#main header p").first()).toHaveText("");
  go();
  await expect(page.locator("#main header p").first()).toHaveText("Build: result readyCodex");
  expect(await piece()).not.toBe(quiet);
  expect(await page.locator("#main h1").boundingBox(), "nothing jumps").toEqual(title);

  await page.unroute("**/api/inbox");
  await page.route("**/api/inbox", (route) => route.fulfill({ status: 403, json: { error: "forbidden", message: "No." } }));
  await page.reload();
  await expect(build).toBeVisible();
  await expect(page.locator("#main header p").first()).toHaveText("");
  expect(await piece()).toBe(quiet);
});

for (const twice of [false, true]) {
  test(`a workflow has as many phases as it wants, with any names${twice ? ", and with text twice as large" : ""}`, async ({ page, orchard }) => {
    if (twice) await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
    const task = orchard.mock.task("t-late");
    const [first, last] = task.phaseDetails;
    const names = ["Untersuchungsausschuss", "設計と実装", "مراجعة التصميم", "a", "Look at what the first of them could have missed", "Verify", "Release"];
    task.phaseDetails = names.map((name, i) => ({ ...structuredClone(i ? last! : first!), name, ...(i ? { id: `t-late-${i}` } : {}) }));
    await orchard.open("tasks/t-late");
    const phases = page.getByRole("list").filter({ has: page.getByRole("button", { name: "Verify" }) }).getByRole("button");
    await expect(phases).toHaveCount(names.length);
    for (const phase of await phases.all()) {
      const { x, width, height } = (await phase.boundingBox())!;
      expect(x + width).toBeLessThanOrEqual(wide() ? 1280 : 360);
      expect(height).toBeGreaterThanOrEqual(44);
      expect(await phase.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    }
    await phases.nth(5).click();
    await expect(phases.nth(5)).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("button", { expanded: true, name: "Untersuchungsausschuss" })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    if (!twice) await audit(page);
  });
}

test("what a link opens stands beside the task on a wide screen, and never twice", async ({ page, orchard }) => {
  test.skip(!wide(), "There is no room on a phone.");
  await orchard.open("tasks/t-late");
  const beside = page.getByRole("complementary");
  await expect(beside).toHaveCount(0);
  const link = page.getByRole("button", { name: "See changed files" });
  await link.click();
  await expect(beside).toContainText("crates/store/src/saves.rs");
  await expect(page.getByRole("heading", { name: "Build: changes" })).toBeFocused();
  await expect(page.getByRole("tabpanel", { name: "Overview" })).toBeVisible();
  await beside.getByRole("tab", { name: "Log" }).click();
  await expect(beside).toContainText("Oldest line first");

  // The same thing as a tab of the page takes it away from beside it.
  await page.getByRole("tablist", { name: "About this task" }).getByRole("tab", { name: "Log" }).click();
  await expect(beside).toHaveCount(0);
  await page.getByRole("button", { name: "Open something beside the task" }).click();
  await expect(beside.getByRole("tab", { selected: true })).toHaveText("Changes");
  await expect(beside.getByRole("tab", { name: "Log" })).toHaveCount(0);
  await page.reload();
  await expect(beside.getByRole("tab", { selected: true })).toHaveText("Changes");

  await beside.getByRole("button", { name: "Close what is beside the task" }).click();
  await expect(beside).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Open something beside the task" })).toBeFocused();
  await page.getByRole("tab", { name: "Overview" }).click();
  await link.click();
  await beside.getByRole("button", { name: "Close what is beside the task" }).click();
  await expect(link).toBeFocused();
});

test("what the owner chose and wrote in the overview is still there after another tab", async ({ page, orchard }) => {
  await orchard.open("tasks/t-logs");
  await page.getByRole("radio", { name: /Codex/ }).check();
  await page.getByRole("tab", { name: "Design" }).click();
  await expect(page.getByRole("tabpanel")).toContainText("Approved r1");
  await page.goBack();
  await expect(page.getByRole("radio", { name: /Codex/ })).toBeChecked();
  await expect(page.getByRole("button", { name: "Start with Codex" })).toBeEnabled();
});

test("tabs work with the arrow keys, and the chosen one is in sight with large text", async ({ page, orchard }) => {
  await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
  await orchard.open("tasks/t-late?show=log");
  const tab = (name: string) => page.getByRole("tab", { name });
  // Seen from the row, which can be scrolled sideways.
  await expect.poll(() => tab("Log").evaluate((el) => {
    const [row, one] = [el.parentElement!.getBoundingClientRect(), el.getBoundingClientRect()];
    return one.left >= row.left - 1 && one.right <= row.right + 1;
  })).toBe(true);
  await tab("Log").focus({ timeout: 1000 });
  await page.keyboard.press("ArrowLeft");
  await expect(tab("Checks")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(tab("Checks")).toHaveAttribute("aria-selected", "true");
  await expect(tab("Checks")).toBeFocused();
});

test("the overview asks for the approval of a design only while one waits, and then leads to it", async ({ page, orchard }) => {
  await orchard.open("tasks/t-guide");
  const waits = page.getByRole("region", { name: "The design is not approved yet" });
  await expect(page.getByText("The design is not approved yet")).toHaveCount(1);
  await waits.getByRole("button", { name: "Read r1" }).click();
  await expect(page.getByRole("tab", { name: "Design", selected: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Design", exact: true })).toBeFocused();
  // What is approved is what was read, so the decision stands below the text and nowhere else.
  await page.getByRole("tab", { name: "Overview" }).click();
  await expect(page.getByRole("button", { name: /^Approve/ })).toHaveCount(0);
  await page.getByRole("tab", { name: "Design" }).click();
  await page.getByRole("button", { name: "Approve r1" }).click();
  await expect(page.getByRole("tabpanel")).toContainText("Approved r1 by Drew");
  await page.getByRole("tab", { name: "Overview" }).click();
  await expect(waits).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Design" })).toContainText("Design approved at r1 by Drew");

  await page.goto(`${orchard.url}#/tasks/t-replay`);
  await expect(page.getByRole("region", { name: "r4 of the design needs your approval" })).toContainText("Work continues on r3 until you approve it.");
  await page.getByRole("button", { name: "Open r3" }).click();
  await expect(opened(page)).toContainText("Approved r3");
});

test("the button says who starts, with room for the way, on a small phone with large text", async ({ page, orchard }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
  orchard.mock.world.accounts[1]!.name = "Claude Code, through T3 Code";
  await orchard.open("tasks/t-logs");
  const start = page.getByRole("region", { name: "Start Build" });
  await start.getByRole("radio", { name: /Claude Code/ }).check();
  await expect(start).toContainText("An agent starts as soon as you tap.");
  const go = start.getByRole("button", { name: "Start with Claude Code, through T3 Code" });
  await expect(go).toHaveAttribute("aria-disabled", "false");
  const [inside, around] = [(await go.boundingBox())!, (await start.boundingBox())!];
  expect(inside.x + inside.width).toBeLessThanOrEqual(around.x + around.width);
  expect(await go.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  await audit(page);
});

test("a start that the owner cannot make here does not ask for them", async ({ page, orchard }) => {
  const edge = (name: string) => page.getByRole("region", { name }).evaluate((el) => getComputedStyle(el).borderTopColor);
  await orchard.open("tasks/t-logs");
  const asks = await edge("Start Build");
  orchard.mock.phase("t-logs-build")[0].handoffBlocked = "The accepted commit is missing.";
  orchard.mock.changed();
  await expect(page.getByText("Not possible yet. The reason is above.")).toBeVisible();
  expect(await edge("Start Build")).not.toBe(asks);
});

test("where the work is kept stands at the side, and below as soon as there is no room", async ({ page, orchard }) => {
  await orchard.open("tasks/t-drafts");
  const place = async () => {
    const [main, side] = [(await page.getByRole("region", { name: "Continue Build" }).boundingBox())!, (await page.getByRole("region", { name: "Where Build is kept" }).boundingBox())!];
    return side.x >= main.x + main.width ? "side" : side.y >= main.y + main.height ? "below" : "over it";
  };
  expect(await place()).toBe(wide() ? "side" : "below");
  if (!wide()) return;
  await page.getByRole("button", { name: "Open something beside the task" }).click();
  await expect(opened(page)).toBeVisible();
  expect(await place()).toBe("below");
});

test("a decision says how the checks stood only if they stand differently now", async ({ page, orchard }) => {
  const result = page.getByRole("article", { name: "Result of Build" });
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
  const result = page.getByRole("article", { name: "Result of Build" });
  const edge = () => result.evaluate((el) => getComputedStyle(el).borderTopColor);
  await orchard.open("tasks/t-index?phase=t-index-build");
  await expect(result).toContainText("Accepted by");
  const quiet = await edge();
  await orchard.open("tasks/t-late");
  await expect(result.getByRole("button", { name: /^Accept commit/ })).toBeVisible();
  expect(await edge()).not.toBe(quiet);
  // What the owner writes now goes to the next worker first.
  orchard.mock.phase("t-late-build")[0].status = "continue";
  orchard.mock.changed();
  await expect(result).toContainText("Outdated.");
  expect(await edge()).toBe(quiet);
});

test("one sees which changes are shown, those saved or those set aside", async ({ page, orchard }) => {
  await orchard.open("tasks/t-drafts?show=changes");
  const which = page.getByRole("group", { name: "Which changes" });
  const [saved, aside] = [which.getByRole("button", { name: "Saved work" }), which.getByRole("button", { name: "Set aside from worker 1" })];
  await expect(saved).toHaveAttribute("aria-pressed", "true");
  await expect(aside).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("tabpanel")).not.toContainText("Unfinished edits");
  await aside.click();
  await expect(aside).toHaveAttribute("aria-pressed", "true");
  await expect(saved).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("tabpanel")).toContainText("Unfinished edits");
  await audit(page);
});

test("a question asks for the owner only while it is open and with them", async ({ page, orchard }) => {
  const [request] = orchard.mock.request("req-point");
  request.kind = "decision";
  await orchard.open(`tasks/${request.taskId}?phase=${request.phaseId}&question=req-point`);
  const card = page.getByRole("article", { name: request.ask });
  const edge = () => card.evaluate((el) => getComputedStyle(el).borderTopColor);
  await expect(card).toContainText("Needs a decision");
  const asks = await edge();
  Object.assign(request, { with: "lead", version: 2 });
  orchard.mock.changed();
  await expect(card).toContainText("The Lead is looking at it.");
  expect(await edge()).not.toBe(asks);
  Object.assign(request, { state: "closed", closedBecause: "The design was approved again.", version: 3 });
  orchard.mock.changed();
  await expect(card).toContainText("Asked for a decision");
  await expect(card).not.toContainText("Needs a decision");
  expect(await edge()).not.toBe(asks);
});

test("every card of a task fits on a small phone with text twice as large", async ({ page, orchard }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
  await orchard.open("tasks/t-aside");
  for (const at of ["t-aside", "t-council", "t-late", "t-drafts", "t-pays", "t-index?phase=t-index-build&question=req-sort", "t-late?show=changes", "t-late?show=checks", "t-drafts?show=log"]) {
    await page.goto(`${orchard.url}#/tasks/${at}`);
    await expect(page.locator("#main h1")).toBeAttached();
    await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
    await page.evaluate(() => document.querySelectorAll("details").forEach((d) => (d.open = true)));
    await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
    await test.step(at, () => audit(page));
  }
});

test("a log of another day fits on a small phone with text twice as large, at any hour", async ({ page, orchard }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
  // Never today, so each time has its day too. This is the longest name of a month.
  orchard.mock.world.logs.get("t-drafts-build")!.forEach((line, i) => { line.at = `2026-09-28T1${i % 10}:51:00Z`; });
  await orchard.open("tasks/t-drafts?show=log");
  const log = page.getByRole("tabpanel", { name: "Log" });
  await expect(log.getByText(/^28 Sept/).first()).toBeVisible();
  await audit(page);
  // Neither is cut or stands over the other.
  const apart = await log.getByRole("listitem").evaluateAll((all) => all.every((line) => {
    const [time, word] = [...line.children].map((el) => { const range = document.createRange(); range.selectNodeContents(el); return range.getBoundingClientRect(); });
    return time!.right <= word!.left && word!.right <= line.getBoundingClientRect().right + 1;
  }));
  expect(apart).toBe(true);
});

test("a quick tap on Go to the end is not taken back by what the tap before it wanted", async ({ page, orchard }) => {
  await orchard.open("tasks/t-drafts");
  await expect(page.getByRole("button", { name: "Open its log" })).toBeVisible();
  // As soon as the button is there, which is before the page moves the focus to what it opened.
  await page.evaluate(() => {
    const look = new MutationObserver(() => {
      const end = [...document.querySelectorAll("button")].find((one) => one.textContent === "Go to the end");
      if (!end) return;
      look.disconnect();
      end.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      end.click();
    });
    look.observe(document.body, { childList: true, subtree: true });
  });
  await page.getByRole("button", { name: "Open its log" }).click();
  const end = page.getByText(/^The log of worker \d+ ends here\.$/);
  await expect(end).toBeFocused();
  await page.waitForTimeout(200);
  await expect(end).toBeFocused();
  await expect(end).toBeInViewport();
});

test("a tap on nothing does not keep the focus from where the tap before it wanted it", async ({ page, orchard }) => {
  const { mock } = orchard;
  const working = mock.world.tasks.find((one) => one.phaseDetails.some(({ status }) => status === "working"))!;
  const { id } = working.phaseDetails.find(({ status }) => status === "working")!;
  await orchard.open(`tasks/${working.id}`);
  const stop = page.getByRole("button", { name: "Stop this worker" });
  await stop.evaluate((button) => button.addEventListener("click", () => setTimeout(() => document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })), 10)));
  await stop.click();
  await expect(stop).toHaveCount(0);
  await expect(page.locator(`[id="stop-${id}"]`)).toBeFocused();
});

test("how far one phase's log was unfolded never makes another's look read", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [build, task] = mock.phase("t-drafts-build");
  const review = task.phaseDetails[1]!;
  Object.assign(review, { status: "stopped", needsReview: true, blockedBy: undefined, run: { ...structuredClone(build.run!), setAside: undefined } });
  const lines = (many: number, name: string) => Array.from({ length: many }, (_, i) => ({ n: i + 1, at: build.run!.startedAt, kind: "said" as const, text: `${name} ${i + 1}.` }));
  mock.world.logs.set(build.id, lines(1300, "Build")).set(review.id, lines(400, "Review"));
  await orchard.open("tasks/t-drafts?phase=t-drafts-review");
  const looked = page.getByRole("checkbox", { name: "I looked at what the last worker did", includeHidden: true });
  await page.getByRole("button", { name: "Open its log" }).click();
  await expect(opened(page).getByText("Review 400.", { exact: true })).toBeAttached();
  await expect(looked).toBeDisabled();
  await page.locator("#phase-t-drafts-build").click();
  await opened(page).getByRole("button", { name: "Show 500 of 1000 earlier lines" }).click();
  await expect(opened(page).getByText("Build 501.", { exact: true })).toBeAttached();
  await page.locator("#phase-t-drafts-review").click();
  await expect(opened(page).getByText("Review 400.", { exact: true })).toBeAttached();
  await expect(opened(page).getByText("Review 101.", { exact: true })).toBeAttached();
  await expect(looked).toBeDisabled();
  await opened(page).getByRole("button", { name: "Go to the end" }).click();
  await expect(looked).toBeEnabled();
});

test("another phase's checks are not a change of the ones before", async ({ page, orchard }) => {
  const [build, task] = orchard.mock.phase("t-drafts-build");
  Object.assign(task.phaseDetails[1]!, { status: "stopped", blockedBy: undefined, run: structuredClone(build.run), save: { ...build.save!, commit: "0123456789ab" } });
  await orchard.open(`tasks/t-drafts?phase=t-drafts-build&${wide() ? "beside" : "show"}=checks`);
  await expect(opened(page)).toContainText("c90d224");
  await page.locator("#phase-t-drafts-review").click();
  await expect(opened(page)).toContainText("0123456");
  await expect(opened(page).getByRole("button", { name: "Run the checks again" })).toBeVisible();
  await expect(page.getByText("Changed while you were here:")).toHaveCount(0);
});

test("Back and Close lead to where something was opened, also after taps inside of it", async ({ page, orchard }) => {
  const leave = () => (wide() ? page.getByRole("button", { name: "Close what is beside the task" }).click() : page.goBack());
  await orchard.open("tasks/t-drafts");
  const link = page.getByRole("button", { name: "See what was set aside" });
  await link.click();
  await expect(opened(page)).toContainText("Unfinished edits");
  await opened(page).getByRole("button", { name: "Saved work" }).click();
  await expect(opened(page)).not.toContainText("Unfinished edits");
  await expect(page.getByRole("heading", { name: "Build: changes" })).toBeFocused();
  await leave();
  await expect(link).toBeFocused();

  await page.goto(`${orchard.url}#/tasks/t-replay`);
  const design = page.getByRole("button", { name: "Open r3" });
  await design.click();
  await opened(page).getByLabel("Revision").selectOption("4");
  await opened(page).getByRole("button", { name: "Edit the design" }).click();
  await expect(opened(page)).toContainText("Editing r4");
  await expect(opened(page)).toContainText("write under Acceptance what only you can try");
  await leave();
  // Beside the task, its button is only drawn anew once the design is closed.
  await expect(wide() ? page.getByRole("button", { name: "Open something beside the task" }) : design).toBeFocused();

  // An address opened it, so there is no such place.
  await page.goto(`${orchard.url}#/tasks/t-drafts?${wide() ? "beside" : "show"}=changes`);
  await opened(page).getByRole("button", { name: "Set aside from worker 1" }).click();
  await expect(page.getByRole("heading", { name: "Build: changes" })).toBeFocused();
  if (wide()) await leave();
  else await page.getByRole("tab", { name: "Overview" }).click();
  await expect(wide() ? page.getByRole("button", { name: "Open something beside the task" }) : page.getByRole("tab", { name: "Overview" })).toBeFocused();
});

test("what stands beside the task becomes a tab without room, and goes back beside it", async ({ page, orchard }) => {
  test.skip(!wide(), "There is no room on a phone.");
  await orchard.open("tasks/t-late?beside=log");
  const beside = page.getByRole("complementary");
  const tab = (name: string) => page.getByRole("tablist", { name: "About this task" }).getByRole("tab", { name });
  await expect(beside).toContainText("Oldest line first");
  await page.setViewportSize({ width: 900, height: 800 });
  await expect(beside).toHaveCount(0);
  await expect(tab("Log")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel")).toContainText("Oldest line first");
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(beside).toContainText("Oldest line first");
  await expect(tab("Overview")).toHaveAttribute("aria-selected", "true");
  await page.setViewportSize({ width: 900, height: 800 });
  await tab("Checks").click();
  await expect(page.getByRole("tabpanel")).toContainText("Recovery journey");
  await tab("Overview").click();
  await expect(tab("Overview")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel", { name: "Overview" })).toBeVisible();
});

test("the revision one was reading is still there after a look at the overview", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("tasks/t-replay?show=design");
  await expect(page.getByRole("button", { name: "Approve r4" })).toBeVisible();
  const tab = (name: string) => page.getByRole("tab", { name });
  const task = mock.task("t-replay");
  const revise = () => {
    mock.addRevision(task, task.design.latest.text + "\n## Release\n\nShip it to everyone.\n", "Sam");
    mock.changed(["t-replay"]);
  };
  await tab("Overview").click();
  revise();
  await expect(page.getByRole("region", { name: "r5 of the design needs your approval" })).toBeVisible();
  await tab("Design").click();
  await expect(page.getByText("r5 is the newest revision and was saved after you opened this.")).toBeVisible();
  await expect(page.getByLabel("Revision")).toHaveValue("4");
  await expect(page.getByRole("button", { name: /^Approve/ })).toHaveCount(0);

  // Whoever asks for the newest by its name gets that one.
  await tab("Overview").click();
  await page.getByRole("button", { name: "Read r5" }).click();
  await expect(page.getByRole("button", { name: "Approve r5" })).toBeVisible();
});

test("a task can be dropped with its worker, and taken up again", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = mock.world.tasks.find((t) => t.phaseDetails.some((p) => p.status === "working"))!;
  const waiter = mock.world.tasks.find((t) => t.projectId === task.projectId && t !== task)!;
  task.waitedForBy = [waiter.id];
  await orchard.open(`tasks/${task.id}`);
  const main = page.getByRole("main");
  await main.getByText("What dropping means").click();
  await expect(main.getByText(/^This stops .+, which is at work now\.$/)).toBeVisible();
  const warning = main.getByText("This task builds on it and may wait in vain:").locator("..");
  await expect(warning.getByRole("link", { name: waiter.title })).toBeVisible();
  await main.getByLabel("Why, if you want to note it").fill("Nobody needs it.");
  await audit(page);

  // Another task that begins to wait for it is something to read first.
  const drop = main.getByRole("button", { name: "Drop this task" });
  task.waitedForBy = [];
  mock.changed([task.id], [task.projectId]);
  await expect(main.getByText("Changed while you were here: the tasks that wait for this one")).toBeVisible();
  await expect(drop).toHaveAttribute("aria-disabled", "true");
  await main.getByRole("button", { name: "I read what changed" }).click();
  await drop.click();

  const heading = main.getByRole("heading", { name: "This task is dropped" });
  await expect(heading).toBeFocused();
  await expect(main).toContainText("Nobody needs it.");
  await expect(main.getByRole("button", { name: /^(Stop|Continue|Start|Accept|Send)/ })).toHaveCount(0);
  await expect(main.getByText("Leave a note for the worker")).toHaveCount(0);
  expect(orchard.sent().at(-1)).toMatchObject({ path: `/api/tasks/${task.id}/drop`, body: { waitedForBy: [], note: "Nobody needs it.", stops: [{}] } });
  await audit(page);

  // It leaves the sidebar, and stays under all work.
  await page.goto(`${orchard.url}#/work?state=done`);
  const row = main.getByRole("listitem").filter({ has: page.getByRole("link", { name: task.title }) });
  await expect(row).toContainText("Dropped");
  await expect(main).toContainText(", 1 dropped");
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
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(task.title);
      await expect(page.getByRole("main")).toContainText("Dropped");
      await expect(page.getByRole("main").getByRole("button", { name: /^(Approve|Edit|Accept|Send|Run|Answer|Read r)/ })).toHaveCount(0);
      await expect(page.getByText("Let phases start by themselves")).toHaveCount(0);
    }
  }
});

test("what stays undecided, and a check that goes on, are named before and after a drop", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [aside, late] = [mock.task("t-aside"), mock.task("t-late")];
  const main = page.getByRole("main");
  const [question] = aside.requests.filter((r) => r.state === "open");
  await orchard.open("tasks/t-aside");
  await main.getByText("What dropping means").click();
  await expect(main.getByText("This stays undecided:").locator("..")).toContainText(question!.ask);
  await main.getByRole("button", { name: "Drop this task" }).click();
  await expect(main.getByRole("heading", { name: "This task is dropped" })).toBeFocused();
  await expect(main.getByText("Nobody had answered this before the task was dropped.")).toBeVisible();
  await expect(main.getByRole("article")).toContainText(question!.ask);
  await expect(main.getByRole("radio")).toHaveCount(0);
  await expect(main.getByRole("textbox")).toHaveCount(0);
  await audit(page);

  // Nothing that waits for this one builds on what was merged already.
  mock.task("t-logs").waits = [{ on: "t-aside", until: "merged", says: "It waits." }];
  aside.waitedForBy = ["t-logs", "t-pays"];
  mock.changed(["t-aside", "t-logs"], ["prj-orchard"]);
  await expect(main.getByText("This task waits for it in vain:").locator("..").getByRole("link")).toHaveText([mock.task("t-logs").title]);

  const phase = mock.phase("t-late-build")[0];
  Object.assign(phase.checks[0]!, { state: "running", startedAt: new Date().toISOString() });
  await page.goto(`${orchard.url}#/tasks/t-late`);
  await main.getByText("What dropping means").click();
  await expect(main.getByText("This stays undecided:").locator("..")).toContainText("The result of Build");
  await expect(main.getByText(`Orchard finishes the check it is running now, ${phase.checks[0]!.name}.`)).toBeVisible();
  await main.getByRole("button", { name: "Drop this task" }).click();
  await expect(main.getByText("You had not decided about this before the task was dropped.")).toBeVisible();
  await page.getByRole("tab", { name: "Checks" }).click();
  await main.getByRole("button", { name: `Stop ${phase.checks[0]!.name}` }).click();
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
  await main.getByText("What dropping means").click();
  await main.getByRole("button", { name: "Drop this task" }).click();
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
  const worker = page.getByRole("region", { name: "Worker of Review" });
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
  await expect(worker.getByRole("button", { name: "Stop this worker" })).toBeVisible();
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
  const result = page.getByRole("article", { name: "Result of Review" });
  await expect(result).toContainText("The review says: clear. It says that nothing has to be repaired before going on.");
  await expect(result).toContainText("Claude Code said this. Nobody said which model. It is no check of Orchard.");
  await expect(result.getByRole("listitem").filter({ hasText: "clear" })).toHaveCount(0);

  // A later run is no answer to who said it.
  review.history = [{ ...review.run!, models: [{ name: "opus-made-up", answered: true }] }];
  review.run = { ...review.run!, generation: 2, accountId: "acc-codex" };
  review.result = { ...review.result!, gaps: ["The third command fails."], review: { word: "findings", generation: 1 } };
  await page.reload();
  await expect(result).toContainText("The review says: findings.");
  await expect(result).toContainText("Claude Code said this. Model: opus-made-up. It is no check of Orchard.");
  await expect(result).toContainText("What the review found or could not check");
  await audit(page);

  // Who pays for a plugin's account says nothing about the tool that ran.
  const account = orchard.mock.world.accounts.find((one) => one.id === review.history[0]!.accountId)!;
  Object.assign(account, { name: "Evening helper", plugin: "plugin-x" });
  await page.reload();
  await expect(result).toContainText("Evening helper said this.");

  // The made-up Host ends a review with a word, as the real one does.
  orchard.mock.finish(review, task);
  expect(review.result!.review).toEqual({ word: "clear", generation: 2 });
});

test("a result says if somebody else wrote to its agent, and blocks nothing", async ({ page, orchard }) => {
  const [build, task] = orchard.mock.phase("t-late-build");
  build.checks.forEach((c) => (c.state = "pass"));
  await orchard.open("tasks/t-late");
  const result = page.getByRole("article", { name: "Result of Build" });
  const accept = result.getByRole("button", { name: /^Accept commit/ });
  await expect(accept).toBeEnabled();
  // Orchard ran this one itself, or its plugin said that nobody did.
  await expect(result).not.toContainText("to this agent");

  const says = async (steered: Required<NonNullable<typeof build.result>>["steered"], text: string) => {
    build.result!.steered = steered;
    orchard.mock.changed([task.id], []);
    await expect(result.getByText(text, { exact: true })).toBeVisible();
  };
  await says({ word: "not_yet", products: ["Omnigent"], plugins: ["omnigent"] }, "Orchard cannot tell yet whether somebody also wrote to this agent in Omnigent.");
  await says({ word: "unknown", products: ["T3 Code", "Omnigent"], plugins: ["t3-code", "omnigent"] }, "Orchard cannot tell whether somebody also wrote to this agent in T3 Code or Omnigent.");
  await expect(accept).toBeEnabled();
  await expect(result.getByRole("button", { name: "See the log" })).toHaveCount(0);
  await audit(page);

  await says({ word: "yes", products: ["T3 Code", "Omnigent"], plugins: ["t3-code", "omnigent"] }, "Somebody also wrote to this agent in T3 Code and Omnigent.");
  await result.getByRole("button", { name: "I read what changed" }).click();
  await audit(page);
  await result.getByRole("button", { name: "See the log" }).click();
  await expect(opened(page)).toContainText("Started from save 3 with design r1.");
  await overview(page);
  await accept.click();
  await expect(page.getByRole("button", { name: /Build Done/ })).toBeVisible();
  // It stays with the decided result.
  await page.getByRole("button", { name: /Build Done/ }).click();
  await expect(result).toContainText("Somebody also wrote to this agent in T3 Code and Omnigent.");
});

test("that somebody wrote stays with the work when it is sent back", async ({ page, orchard }) => {
  const [build, task] = orchard.mock.phase("t-late-build");
  build.result!.steered = { word: "yes", products: ["Omnigent"], plugins: ["omnigent"] };
  build.needsReview = false;
  await orchard.open("tasks/t-late");
  const result = page.getByRole("article", { name: "Result of Build" });
  await result.getByRole("button", { name: "Send back…" }).click();
  await result.getByRole("textbox").fill("Let an alarm ring at night, with a test.");
  await result.getByRole("button", { name: "Send back", exact: true }).click();
  await page.getByRole("button", { name: "Continue with Codex" }).click();
  await expect.poll(() => build.status).toBe("working");
  orchard.mock.finish(build, task);
  orchard.mock.changed([task.id], []);
  await expect(result.getByText("Somebody also wrote to this agent in Omnigent.", { exact: true })).toBeVisible();
});

test("a result that is with the Lead asks for nothing, and the owner can still have it", async ({ page, orchard }) => {
  const [build, task] = orchard.mock.phase("t-late-build");
  build.checks.forEach((c) => (c.state = "pass"));
  build.result!.offer = { with: "lead" };
  await orchard.open("needs-you");
  const its = page.getByRole("table", { name: "Being worked on" }).getByRole("row").filter({ hasText: task.title });
  await expect(its).toContainText("The Lead looks at its result");
  await audit(page);
  await its.getByRole("link").click();
  await expect(page.locator("#main header p").first()).toHaveText("The Lead is looking at a resultCodex");
  await expect(page.getByRole("button", { name: "Build With the Lead" })).toBeVisible();
  const result = page.getByRole("article", { name: "Result of Build" });
  await expect(result.getByRole("button", { name: /^Accept commit/ })).toHaveCount(0);
  await audit(page);

  await result.getByRole("button", { name: "Decide it myself" }).click();
  await expect(result).toContainText("You took it over from the Lead.");
  await expect(result.getByRole("button", { name: /^Accept commit/ })).toBeVisible();
  await expect(page.locator("#main header p").first()).toHaveText("Build: result readyCodex");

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
  const result = page.getByRole("article", { name: "Result of Build" });
  const wrote = result.getByRole("group", { name: "What the Lead wrote" });
  const asks = result.getByRole("group", { name: "What the Lead would ask the worker to change" });
  const field = result.getByLabel("What should change?");
  const send = result.getByRole("button", { name: "Send back", exact: true });
  const open = () => result.getByRole("button", { name: "Send back…" }).click();
  await expect(asks).toContainText("<b>Let</b>");

  // Once on the screen: in the field while it is open, and in the box after that.
  await open();
  await expect(field).toHaveValue(repair);
  await expect(field).toHaveAccessibleDescription(/^The Lead wrote this\. You can change it\./);
  await expect(asks).toHaveCount(0);
  await expect(wrote).toBeVisible();
  await audit(page);
  await result.getByRole("button", { name: "Go back" }).click();
  await expect(asks).toBeVisible();

  // Emptied, it is an empty note, also after another look.
  await open();
  await field.fill("");
  await expect(result.getByText("Write the note first.")).toBeVisible();
  await expect(field).toHaveValue("");
  await expect(field).toHaveAccessibleDescription(/Those of the Lead stay with the result/);
  await expect(send).toBeDisabled();
  await send.click({ force: true });
  await expect(field).toBeVisible();
  await result.getByRole("button", { name: "Go back" }).click();
  await open();
  await expect(field).toHaveValue("");
  expect(orchard.sent()).toEqual([]);

  // A newer result has none of these words, neither in the box nor in the field.
  orchard.mock.finish(build, task);
  orchard.mock.changed([task.id], []);
  await expect(result.getByRole("button", { name: "Send back…" })).toBeVisible();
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
  await result.getByRole("group", { name: "What changed, for: Send back" }).getByRole("button").click();
  await send.click();
  await expect(page.getByRole("button", { name: /Build Ready to continue/ })).toBeVisible();
  expect(orchard.sent()).toHaveLength(1);
  expect(orchard.sent()[0]!.body).toMatchObject({ decision: "send_back", note: "Let an alarm ring at night, with a test." });
  await expect(result.getByRole("group", { name: "What the Lead would have asked the worker to change" })).toContainText("Line 52");
  await audit(page);
});

test("what the Lead accepted says so, with its reason and its account", async ({ page, orchard }) => {
  const [build, task] = orchard.mock.phase("t-late-build");
  await orchard.open("tasks/t-late");
  const result = page.getByRole("article", { name: "Result of Build" });
  await expect(result).toBeVisible();
  build.status = "done";
  build.result!.decision = { kind: "accepted", by: "acc-claude", at: "2026-12-21T09:00:00Z", leadSaid: "It does what Scope says." };
  orchard.mock.changed([task.id], []);
  // The page goes on to the next phase.
  await page.getByRole("button", { name: "Build Done" }).click();
  await expect(result).toContainText("Accepted by the Lead on Claude Code");
  await expect(result.getByRole("group", { name: "Why the Lead accepted it" })).toContainText("It does what Scope says.");
  await audit(page);
});

test("a start says that the Lead may accept what comes of it", async ({ page, orchard }) => {
  orchard.mock.phase("t-logs-build")[0].leadAcceptsIf = ["checks_passed", "independent_review"];
  await orchard.open("tasks/t-logs");
  await expect(page.getByRole("region", { name: "Start Build" })).toContainText("You let the Lead accept the result if every check passed and an independent review says that it is clear.");
});

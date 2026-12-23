import { audit, expect, opened, test } from "./orchard.ts";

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

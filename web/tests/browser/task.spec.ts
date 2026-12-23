import { audit, expect, test } from "./orchard.ts";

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

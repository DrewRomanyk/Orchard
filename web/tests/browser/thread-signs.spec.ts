// Guards nothing
import type { Locator, Page } from "@playwright/test";
import { audit, expect, holdRequest, sidebar, test, type Orchard } from "./orchard.ts";

const row = async (page: Page) => (await sidebar(page)).locator("[data-thread=h2]");
const mark = (inRow: Locator) => inRow.locator("[data-unread]");
const shape = (inRow: Locator) => inRow.locator("[data-thread-state] svg").evaluate((svg) => svg.innerHTML);
const seen = (orchard: Orchard) => orchard.mock.posts.filter(({ path }) => path.endsWith("/h2/seen")).map(({ body }) => body.newest);
const closeDrawer = async (page: Page) => { if (test.info().project.name === "phone") await page.keyboard.press("Escape"); };

test("reading clears just the mark in the row, chip and tab", async ({ page, orchard }) => {
  const { mock } = orchard;
  const said = mock.world.leadTalk.get("prj-orchard")!;
  said.push({ ...said.at(-1)!, n: 3, at: new Date().toISOString(), text: orchard.url + "#/threads/h2" });
  const read = holdRequest(mock, "POST", "/api/threads/h2/seen");
  await orchard.open("projects/prj-orchard/lead");
  const chip = page.locator("[data-chip]").getByRole("link", { name: /^Thread Why/ });
  await expect(chip).toHaveAccessibleName(/Open, new answer/);
  await expect(mark(chip)).toBeVisible();
  const open = await shape(chip);
  await chip.click();
  const tab = page.getByRole("tab", { name: /^Thread: Why/ });
  await expect(tab).toHaveAccessibleName(/, open, new answer$/);
  await expect(mark(tab)).toBeVisible();
  expect(await shape(tab)).toBe(open);
  await read.asked;
  const thread = await row(page);
  await expect(thread).toHaveAccessibleDescription("Open");
  expect(await shape(thread)).toBe(open);
  await expect(mark(thread)).toBeVisible();
  read.release();
  await expect(mark(thread)).toHaveCount(0);
  expect(await shape(thread)).toBe(open);
  await closeDrawer(page);
  await expect(tab).toHaveAccessibleName(/, open$/);
  expect(await shape(tab)).toBe(open);
  await expect(mark(tab)).toHaveCount(0);
  await page.getByRole("tab", { name: /^The Lead/ }).click();
  await expect(chip).toHaveAccessibleName(/, Open$/);
  await expect(mark(chip)).toHaveCount(0);
  expect(await shape(chip)).toBe(open);
  expect(seen(orchard)).toEqual([4]);
  expect(orchard.sent()).toEqual([]);
  expect(mock.thread("h2").away).toBeUndefined();
});

test("each thread state has its own shape, even with an unread answer in a fold", async ({ page, orchard }) => {
  const { mock } = orchard;
  const one = mock.thread("h2");
  await orchard.open("settings");
  const nav = await sidebar(page);
  const thread = await row(page);
  const signs = new Set<string>();
  for (const state of ["yours", "working", "waiting", "snoozed", "settled"] as const) {
    one.status = state === "working" ? "working" : "idle";
    one.isEnding = state === "waiting";
    one.away = state === "settled" || state === "snoozed" ? { newest: 4, until: state === "snoozed" ? Date.now() + 3600000 : undefined } : undefined;
    mock.changed([], [], ["h2"]);
    if (state !== "yours" && state !== "waiting") {
      const fold = nav.locator(`[data-fold="threads ${state}"]`);
      await expect(mark(fold)).toBeVisible();
      await fold.click();
    }
    await expect(thread.locator("[data-thread-state]")).toHaveAttribute("data-thread-state", state);
    await expect(mark(thread)).toBeVisible();
    signs.add(await shape(thread));
  }
  expect(signs.size).toBe(5);
  one.away = undefined;
  one.back = new Date().toISOString();
  mock.changed([], [], ["h2"]);
  await expect(thread).toHaveAccessibleName(/new answer, back from a snooze/);
  mock.threads.see(one, 4);
  mock.changed([], [], ["h2"]);
  await expect(thread).toHaveAccessibleName(/back from a snooze/);
  await expect(thread).not.toHaveAccessibleName(/new answer/);
  await expect(mark(thread)).toBeVisible();
  const open = await shape(thread);
  mock.threads.see(one, 4, one.back);
  mock.changed([], [], ["h2"]);
  await expect(mark(thread)).toHaveCount(0);
  expect(await shape(thread)).toBe(open);
  await audit(page);
});

test("a refused read leaves the mark and a waiting message keeps its sign", async ({ page, orchard }) => {
  let refused = false;
  await page.route("**/h2/seen", (route) => {
    refused = true;
    return route.fulfill({ status: 409, json: { error: "outdated", message: "No." } });
  });
  await orchard.open("threads/h2");
  await expect.poll(() => refused).toBe(true);
  await page.goto(orchard.url + "#/settings");
  const thread = await row(page);
  await expect(mark(thread)).toBeVisible();
  const one = orchard.mock.thread("h2");
  one.talk[0]!.state = "waits";
  orchard.mock.changed([], [], ["h2"]);
  await expect(thread.locator(".fill-needs-fill")).toBeVisible();
  await expect(thread).toHaveAccessibleName(/your message waits, new answer/);
  await expect(mark(thread)).toBeVisible();
  expect(orchard.sent()).toEqual([]);
});

test("an answer after a quick visit stays unread while the older read arrives", async ({ page, orchard }) => {
  const read = holdRequest(orchard.mock, "POST", "/api/threads/h2/seen");
  await orchard.open("threads/h2");
  await read.asked;
  await page.goto(orchard.url + "#/settings");
  await expect(page.locator("h1")).toHaveText(/Settings/);
  orchard.mock.agentReplies("h2", "One more thing.");
  read.release();
  await expect.poll(() => seen(orchard)).toEqual([4]);
  const thread = await row(page);
  await expect(thread).toHaveAccessibleName(/new answer/);
  await expect(thread).toHaveAccessibleDescription("Open");
  await expect(mark(thread)).toBeVisible();
  expect(orchard.mock.thread("h2").seen).toBe(4);
  expect(orchard.sent()).toEqual([]);
});

test("a new answer below the first ten working threads marks the rest", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.thread("h2").status = "working";
  for (let i = 0; i < 11; i++) mock.threads.start({ text: `Think about ${i}`, accountId: "acc-codex" });
  await orchard.open("settings");
  const nav = await sidebar(page);
  const fold = nav.locator('[data-fold="threads working"]');
  await expect(fold).toHaveAccessibleDescription("With a new answer");
  await fold.click();
  const more = nav.locator('[data-fold="threads working more"]');
  await expect(more).toHaveAccessibleName(/^2 more threads ?, with a new answer ?, working$/);
  await expect(mark(more)).toBeVisible();
  await more.click();
  await expect(mark(await row(page))).toBeVisible();
  await expect(mark(more)).toHaveCount(0);
  await more.click();
  mock.threads.see(mock.thread("h2"), 4);
  mock.changed([], [], ["h2"]);
  await expect(mark(more)).toHaveCount(0);
  await expect(more).not.toHaveAccessibleName(/new answer/);
});

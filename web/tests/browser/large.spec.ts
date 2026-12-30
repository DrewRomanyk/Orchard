// Guards nothing
import type { Page } from "@playwright/test";
import { expect, test, tapRow } from "./orchard.ts";

// The browser's own text size, which also counts for the widths in the styles. Zoom only makes the window smaller.

const twice = async (page: Page) => (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
const only = (name: string) => test.skip(test.info().project.name !== name, `It is about the ${name}.`);

test("on a small phone with text twice as large, no page scrolls sideways", async ({ page, orchard }) => {
  only("phone");
  await twice(page);
  orchard.mock.proposes();
  orchard.mock.project("prj-orchard").upstream = { host: "github.com", repository: "tide/timer", branch: "next", readAt: "2026-12-21T09:00:00Z" };
  await orchard.open();
  for (const address of ["needs-you", "work", "tasks/t-late", "settings", "projects/prj-orchard/settings", "projects/prj-orchard/settings/work", "projects/prj-orchard/new", "new", "projects/prj-orchard?panel=lead.prj-orchard", "projects/prj-orchard/proposal", "projects/prj-orchard/review?link=https%3A%2F%2Fgithub.com%2Ftide%2Ftimer%2Fpull%2F12"]) {
    await page.goto(`${orchard.url}#/${address}`);
    await expect(page.locator("#main h1")).toBeVisible();
    await expect(page.locator("#main [aria-busy=true]")).toHaveCount(0);
    const over = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(await over(), address).toBeLessThanOrEqual(0);
    await page.evaluate(() => {
      const [sheet] = document.styleSheets;
      if (![...sheet!.cssRules].some(({ cssText }) => cssText.includes("Verdana"))) sheet!.insertRule("* { font-family: Verdana, 'DejaVu Sans' !important }", sheet!.cssRules.length);
    });
    expect(await over(), `${address}, with the wide letters of Linux`).toBeLessThanOrEqual(0);
  }
  const bar = page.locator("header[data-frame]");
  await expect(bar.getByRole("button")).toHaveCount(3);
  for (const button of await bar.locator("a, button").all()) {
    const { x, width, height } = (await button.boundingBox())!;
    expect(x + width).toBeLessThanOrEqual(360);
    expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
  }
});

test("on a small phone with text twice as large, a demo says so where there is room for it", async ({ page, orchard }) => {
  only("phone");
  await twice(page);
  orchard.mock.demo = true;
  await orchard.open();
  await page.goto(`${orchard.url}#/tasks/t-guide`);
  const bar = page.locator("header[data-frame]");
  await expect(bar.getByRole("link", { name: /^Next/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await bar.getByRole("button", { name: /^Open the sidebar/ }).click();
  const chip = page.getByRole("button", { name: "Demo", exact: true });
  await expect(chip).toBeInViewport({ ratio: 1 });
  await chip.click();
  await expect(page.getByRole("dialog", { name: "This is a demo" })).toBeInViewport({ ratio: 1 });
});

test("on a small phone with text twice as large, the bar names the page, and a decision keeps its signs apart", async ({ page, orchard }) => {
  only("phone");
  await twice(page);
  orchard.mock.artifacts.fill();
  orchard.mock.task("t-guide").waits = [{ on: "t-late", until: "merged", says: "Build waits until “Refuse late saves from a stopped worker” is merged." }];
  await orchard.open();
  const name = page.locator("header[data-frame] > p");
  for (const [address, says] of [["work", "All work"], ["projects/new", "New project"], ["threads/new", "New thread"], ["projects/prj-orchard/new", "New task"], ["projects/prj-orchard/new-initiative", "New initiative"]] as const) {
    await page.goto(`${orchard.url}#/${address}`);
    await expect(name).toHaveText(says);
    expect(await name.locator("span").first().evaluate((el) => Math.max(el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight)), says).toBeLessThanOrEqual(1);
  }
  // The title of a thread has no end, but more of it is in sight than a letter.
  await page.goto(`${orchard.url}#/threads/h1`);
  await expect(page.getByRole("button", { name: "More about this thread" })).toBeVisible();
  expect((await name.boundingBox())!.width).toBeGreaterThan(150);
  // Its signs are in the menu then, with all that they do.
  const more = page.getByRole("button", { name: "More about this thread" });
  await expect(page.getByRole("button", { name: "Settle", exact: true })).toBeHidden();
  await page.waitForTimeout(1100);
  await more.click();
  await tapRow(page.getByRole("menuitem", { name: "Snooze…" }));
  const until = page.getByRole("dialog", { name: "Snooze" }).getByRole("button", { name: /^Tomorrow morning/ });
  await expect(until).toBeInViewport({ ratio: 1 });
  await tapRow(until);
  await expect(page.getByText(/^Snoozed until .* before that\.$/)).toBeVisible();
  // Right after it changed, a tap would not be meant for how it stands now.
  await page.waitForTimeout(1100);
  await more.click();
  await tapRow(page.getByRole("menuitem", { name: "Settle" }));
  await expect(page.getByText("Settled. A message brings it back.")).toBeVisible();
  await more.click();
  await tapRow(page.getByRole("menuitem", { name: "Turn into a task" }));
  await expect(page.getByRole("heading", { name: "Turn into a task" })).toBeVisible();
  await page.goto(`${orchard.url}#/home`);
  const rows = page.getByRole("table", { name: "Needs you" }).getByRole("row").filter({ has: page.getByRole("link") });
  await expect(rows.filter({ hasText: "Brief" }).first()).toBeVisible();
  await expect(rows.filter({ hasText: "Blocks 1 task" })).toHaveCount(1);
  // The kind, the urgency and since when: none of them stands on another one.
  const touching = await rows.evaluateAll((all) => all.flatMap((row) => {
    // The word can stick out of its own box.
    const kind = document.createRange();
    kind.selectNodeContents(row.children[0]!);
    const boxes = [kind, ...[3, 4].flatMap((n) => [...row.children[n]!.querySelectorAll(":scope > :not(.sr-only)")])].map((el) => el.getBoundingClientRect());
    return boxes.some((a, i) => boxes.slice(i + 1).some((b) => a.left < b.right + 4 && b.left < a.right + 4 && a.top < b.bottom && b.top < a.bottom)) ? [row.textContent] : [];
  }));
  expect(touching).toEqual([]);
});

test("with text twice as large, nothing covers the title of the changes", async ({ page, orchard }) => {
  only("desktop");
  await twice(page);
  await page.setViewportSize({ width: 1024, height: 800 });
  await orchard.open("tasks/t-late");
  await page.getByRole("link", { name: /^Changes/ }).click();
  await expect(page.getByRole("complementary")).toHaveCount(0);
  const title = page.getByRole("heading", { level: 1 });
  await expect(title).toHaveText(/^Changes/);
  const covered = () => title.evaluate((el) => {
    const { x, y } = el.getBoundingClientRect();
    return !el.contains(document.elementFromPoint(x + 5, y + 5));
  });
  await expect(title).toBeInViewport({ ratio: 1 });
  await expect.poll(covered).toBe(false);
});

test("what stands beside a task fills the window, also below the message that Orchard is gone", async ({ page, orchard }) => {
  only("desktop");
  orchard.mock.artifacts.fill();
  const log = orchard.mock.world.logs.get("t-pays-review")!;
  for (let n = 0; n < 40; n++) log.push({ n: 100 + n, run: 1, at: new Date().toISOString(), kind: "said", text: `I looked at part ${n}.` });
  await orchard.open("tasks/t-pays?panel=artifact.t-pays.art-pull");
  const beside = page.getByRole("complementary");
  await expect(beside.getByRole("button", { name: "Close the panel" })).toBeVisible();
  const covered = () => beside.evaluate((el) => {
    const { top, bottom } = el.getBoundingClientRect();
    const tab = el.querySelector("button")!.getBoundingClientRect();
    // The page can end between two pixels, and then it scrolls one further.
    return { tab: !el.contains(document.elementFromPoint(tab.x + 5, tab.y + 5)), over: Math.max(0, bottom - innerHeight), top: Math.ceil(top / 4) * 4 };
  });
  for (const offline of [false, true]) {
    if (offline) {
      orchard.mock.stop();
      await expect(page.getByText("Orchard is not answering.")).toBeVisible();
    }
    // A page that is still opening can go back to its beginning.
    await expect.poll(() => page.evaluate(() => { scrollTo(0, 400); return scrollY; })).toBeGreaterThan(100);
    await expect.poll(covered).toEqual({ tab: false, over: 0, top: 0 });
  }
});

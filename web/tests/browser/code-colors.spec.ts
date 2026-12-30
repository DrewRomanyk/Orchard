// Guards nothing
import type { Page } from "@playwright/test";
import type { Mock } from "../../mock/server.ts";
import { expect, test } from "./orchard.ts";

const RUST = ["@@ -1,2 +1,3 @@ impl Store {", " // why it is so", "-let old = \"a\";", "+let new = 42;", "+let \u202Ehidden = 1;"];
const changes = (mock: Mock, path: string, lines: string[]) => mock.world.changes.set("t-late-build", [{ path, added: 2, removed: 1, patch: `--- a/${path}\n+++ b/${path}\n${lines.join("\n")}\n` }]);
const code = (page: Page) => page.locator("ins, del").first().locator("xpath=../..");
const kinds = (page: Page, kind: string) => page.locator(`.text-code-${kind}`);
/** What of the page was loaded for colors. */
const loaded = (page: Page) => page.evaluate(() => performance.getEntriesByType("resource").map(({ name }) => name).filter((name) => /code\.worker/.test(name)));

test("code in a change has the colors of its language, beside the green and red", async ({ page, orchard }) => {
  const wrong: string[] = [];
  page.on("console", (one) => { if (/Content Security Policy/i.test(one.text())) wrong.push(one.text()); });
  changes(orchard.mock, "src/lib.rs", RUST);
  await orchard.open("tasks/t-late");
  expect(await loaded(page), "nothing for colors comes before a change is shown").toEqual([]);
  await orchard.open("tasks/t-late?show=changes");
  await expect(kinds(page, "keyword").first()).toHaveText("let");
  await expect(kinds(page, "comment")).toHaveText("// why it is so");
  await expect(kinds(page, "string")).toHaveText('"a"');
  await expect(kinds(page, "value").first()).toHaveText("42");
  // The words that a reader hears, the signs and the mark at a hidden character stay.
  await expect(page.locator("ins").first()).toHaveText("Added: +let new = 42;");
  await expect(page.locator("del")).toHaveText('Removed: -let old = "a";');
  await expect(page.locator("ins .mark")).toHaveText("[U+202E]");
  const colors = (scheme: "light" | "dark") => page.emulateMedia({ colorScheme: scheme }).then(() => page.evaluate(() => {
    const of = (one: string) => getComputedStyle(document.querySelector(one)!);
    return [of("ins").backgroundColor, of("del").backgroundColor, of("ins .text-code-keyword").color, of("ins .text-code-value").color, of("ins").color];
  }));
  const [light, dark] = [await colors("light"), await colors("dark")];
  for (const all of [light, dark]) expect(new Set(all).size).toBe(5);
  expect(light.filter((one, i) => one === dark[i])).toEqual([]);
  expect(wrong).toEqual([]);
  expect(await page.locator("[style*=color]").count()).toBe(0);
});

test("without its colors every line of a change is still there", async ({ page, orchard }) => {
  await page.route(/code\.worker/, (route) => route.abort());
  changes(orchard.mock, "src/lib.rs", RUST);
  await orchard.open("tasks/t-late?show=changes");
  await expect(page.locator("ins")).toHaveText(["Added: +let new = 42;", "Added: +let [U+202E]hidden = 1;"]);
  await expect(page.locator("del")).toHaveText('Removed: -let old = "a";');
  await expect(page.locator("[class*=text-code-]")).toHaveCount(0);
});

test("what never ends in reading code is stopped, and the next change has colors", async ({ page, orchard }) => {
  let first = true;
  await page.route(/code\.worker/, (route) => {
    if (!first) return route.continue();
    first = false;
    return route.fulfill({ contentType: "text/javascript", body: "for (;;);" });
  });
  const patch = `${RUST.join("\n")}\n`;
  orchard.mock.world.changes.set("t-late-build", ["one.rs", "two.rs"].map((path) => ({ path, added: 2, removed: 1, patch })));
  await page.clock.install();
  await orchard.open("tasks/t-late?show=changes");
  await expect(page.locator("ins")).toHaveCount(4);
  await expect.poll(() => first).toBe(false);
  await expect.poll(async () => { await page.clock.runFor(11_000); return page.locator("details .text-code-comment").count(); }).toBe(1);
});

test("a file that is folded away or in another language loads nothing", async ({ page, orchard }) => {
  changes(orchard.mock, "script.py", ["@@ -0,0 +1 @@", "+def late(): return 1"]);
  await orchard.open("tasks/t-late?show=changes");
  await expect(page.locator("ins")).toHaveText("Added: +def late(): return 1");
  const patch = `${RUST.join("\n")}\n`;
  orchard.mock.world.changes.set("t-late-build", Array.from({ length: 5 }, (_, i) => ({ path: `${i}.rs`, added: 2, removed: 1, patch })));
  await page.reload();
  await expect(page.locator("details", { hasText: "4.rs" })).toBeVisible();
  expect(await loaded(page)).toEqual([]);
  await page.locator("summary", { hasText: "4.rs" }).click();
  await expect(kinds(page, "comment")).toHaveCount(1);
});

test("a change of 10,000 lines is there whole, has colors to its end and scrolls", async ({ page, orchard }) => {
  test.setTimeout(60_000);
  changes(orchard.mock, "src/long.ts", ["@@ -1,10000 +1,10000 @@", ...Array.from({ length: 10_000 }, (_, i) => `${i % 9 === 3 ? "-" : i % 9 === 4 ? "+" : " "}  const line${i} = call("${i}", ${i}); // line ${i}`)]);
  await orchard.open("tasks/t-late?show=changes");
  await page.getByRole("button", { name: "Show 9401 more lines" }).click();
  const all = code(page);
  await expect(all.locator(".text-code-comment")).toHaveCount(10_000, { timeout: 20_000 });
  expect(await all.evaluate((el) => (el.textContent!.match(/\/\/ line \d+/g) ?? []).length)).toBe(10_000);
  const end = all.getByText("// line 9999", { exact: true });
  await end.scrollIntoViewIfNeeded();
  await expect(end).toBeInViewport();
  // Only what is near the screen is laid out, or each step would cost as much as all of it.
  expect(await all.evaluate((el) => [...el.children].filter((block) => !block.querySelector("div, ins, del")!.checkVisibility({ contentVisibilityAuto: true })).length)).toBeGreaterThan(80);
});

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
  // Who copies a line gets it as in the file, with its sign.
  expect(await page.locator("del").evaluate((el) => { getSelection()!.selectAllChildren(el); return getSelection()!.toString(); })).toBe('-let old = "a";');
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

test("a page that is loaded again while a language still loads says nothing about it, and gets the colors then", async ({ page, orchard }) => {
  let held = 0;
  await page.route(/assets\/rust-/, (route) => held++ ? route.continue() : undefined);
  changes(orchard.mock, "src/lib.rs", RUST);
  await orchard.open("tasks/t-late?show=changes");
  await expect.poll(() => held).toBe(1);
  await page.reload();
  await expect(kinds(page, "comment")).toHaveCount(1);
});

test("a language that does not load leaves plain text, and whatever is shown next asks for it again", async ({ page, orchard }) => {
  await page.setViewportSize({ width: 600, height: 800 });
  let asked = 0;
  await page.route(/assets\/rust-/, (route) => asked++ ? route.continue() : route.abort());
  changes(orchard.mock, "src/late.rs", ["@@ -0,0 +1,12 @@", ...Array.from({ length: 12 }, (_, i) => `+line(${i});`)]);
  orchard.mock.phase("t-late-build")[0].result!.findings = [{ weight: "matters", place: { file: "src/late.rs", line: 6 }, text: "It is late.", evidence: "Line 6." }];
  await orchard.open("tasks/t-late");
  const code = page.getByLabel("Code context"), numbers = code.locator(".text-code-value");
  await code.scrollIntoViewIfNeeded();
  await expect.poll(() => asked).toBe(1);
  await expect(code).toContainText("line(5);");
  await expect(numbers).toHaveCount(0);
  await page.getByRole("region", { name: "Result of Build" }).getByRole("link", { name: /^Changes/ }).click();
  await expect(page.locator("ins[class*=block] .text-code-value")).toHaveCount(12);
  // What stayed plain has another chance too, once it is shown again.
  await page.goBack();
  await expect(numbers.first()).toBeVisible();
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
  // Only once: the worker for the next change can take a moment to load, and it has the same time.
  await page.clock.runFor(11_000);
  await expect(kinds(page, "comment")).toHaveCount(1);
});

test("a file that is folded away or in another language loads nothing", async ({ page, orchard }) => {
  changes(orchard.mock, "script.py", ["@@ -0,0 +1 @@", "+def late(): return 1"]);
  await orchard.open("tasks/t-late?show=changes");
  await expect(page.locator("ins")).toHaveText("Added: +def late(): return 1");
  await expect(page.locator("ins")).toBeInViewport();
  expect(await loaded(page)).toEqual([]);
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

test("a task that a panel hides while its colors come has the right ones when it is back", async ({ page, orchard }) => {
  await page.setViewportSize({ width: 600, height: 800 });
  // It answers the first question in two parts and holds the second one back. Each line gets a kind by its place.
  await page.route(/code\.worker/, (route) => route.fulfill({ contentType: "text/javascript", body: `
    let asked = 0;
    onmessage = ({ data: { lines } }) => {
      const parts = lines.map((line, i) => [1, 0, line.length - 1, 1 + i % 5]);
      postMessage({ parts: parts.slice(0, 3) });
      const rest = () => postMessage({ parts: parts.slice(3), end: "whole" });
      if (asked++) rest(); else new BroadcastChannel("go on").onmessage = rest;
    };` }));
  changes(orchard.mock, "src/late.ts", ["@@ -0,0 +1,12 @@", ...Array.from({ length: 12 }, (_, i) => `+line(${i});`)]);
  orchard.mock.phase("t-late-build")[0].result!.findings = [{ weight: "matters", place: { file: "src/late.ts", line: 6 }, text: "It is late.", evidence: "Line 6." }];
  await orchard.open("tasks/t-late");
  const code = page.getByLabel("Code context"), lines = code.locator("[class*=text-code-]");
  await code.scrollIntoViewIfNeeded();
  await expect(lines).toHaveCount(3);
  await page.getByRole("region", { name: "Result of Build" }).getByRole("link", { name: /^Changes/ }).click();
  await expect(lines.first()).toBeHidden();
  await page.evaluate(() => new BroadcastChannel("go on").postMessage(""));
  await expect(page.locator("ins[class*=block] [class*=text-code-]")).toHaveCount(12);
  await page.goBack();
  await expect(lines.first()).toBeVisible();
  await expect(lines).toHaveClass(["comment", "keyword", "string", "value", "name", "comment", "keyword"].map((kind) => `text-code-${kind}`));
});

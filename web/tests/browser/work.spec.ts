import { many } from "../../mock/many.ts";
import { audit, expect, sidebar, test } from "./orchard.ts";

const phone = () => test.info().project.name === "phone";

test("all work lists every task under its project, with what it is at", async ({ page, orchard }) => {
  await orchard.open();
  await (await sidebar(page)).getByRole("link", { name: "All work" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("All work");
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  const own = page.getByRole("region", { name: "Orchard", exact: true });
  await expect(own.getByRole("listitem")).toHaveCount(9);
  await expect(own).toContainText("1 of 9 done");
  const row = (title: string) => page.getByRole("main").getByRole("listitem").filter({ hasText: title });
  await expect(row("Refuse late saves")).toContainText("Build: result ready");
  await expect(row("Show who pays")).toContainText("Review: working");
  await expect(row("Name branches the same way")).toContainText("The Lead is looking at a question");
  await expect(row("Write the first-run guide")).toContainText("Design to approve");
  await expect(row("Show who pays").getByRole("img", { name: "Build: done, Review: working" })).toBeVisible();
});

test("only what needs the owner is amber", async ({ page, orchard }) => {
  await orchard.open("work");
  const pieces = (title: string) => page.getByRole("main").getByRole("listitem").filter({ hasText: title }).getByRole("img").locator("span")
    .evaluateAll((all) => all.map((one) => /bg-(\w+(?:-mark)?)/.exec(one.className)![1]));
  await expect(page.getByText("Show who pays").last()).toBeVisible();
  expect(await pieces("Refuse late saves")).toEqual(["needs-mark", "border"]);
  expect(await pieces("Show who pays")).toEqual(["done", "working"]);
  // Its phase asks something, but the Lead looks at that.
  expect(await pieces("Name branches the same way")).toEqual(["border", "border"]);
});

test("what one chose to see stands in the address and is there again after Back", async ({ page, orchard }) => {
  await orchard.open("work");
  const rows = page.getByRole("main").getByRole("listitem");
  await expect(rows).toHaveCount(10);
  await page.getByRole("radio", { name: "Needs you" }).check();
  await expect(rows).toHaveCount(7);
  await expect(page.getByRole("main").getByRole("status")).toHaveText("7 tasks");
  await page.getByRole("combobox", { name: "Project" }).focus();
  await page.getByRole("combobox", { name: "Project" }).selectOption("Engineering pack");
  await expect(rows).toHaveCount(1);
  await expect(page.getByRole("combobox", { name: "Project" })).toBeFocused();
  expect(page.url()).toMatch(/#\/work\?state=needs&project=/);
  await rows.getByRole("link").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Say when a council is worth it");
  await page.goBack();
  await expect(rows).toHaveCount(1);
  await expect(page.getByRole("radio", { name: "Needs you" })).toBeChecked();

  await page.getByRole("radio", { name: "Waiting" }).check();
  await expect(rows).toHaveCount(0);
  await page.getByRole("link", { name: "Show all work" }).click();
  await expect(rows).toHaveCount(10);
  // Nobody has to understand an address that is wrong.
  await page.goto(`${orchard.url}#/work?state=toString&project=gone`);
  await expect(rows).toHaveCount(10);
  await expect(page.getByRole("radio", { name: "All" })).toBeChecked();
});

test("by state, every row names its project", async ({ page, orchard }) => {
  await orchard.open("work");
  await page.getByRole("radio", { name: "By state" }).check();
  await expect(page.getByRole("heading", { level: 2 })).toHaveText(["Needs you", "Working", "Waiting", "Done"]);
  await expect(page.getByRole("region", { name: "Needs you" })).toContainText("7 tasks");
  const rows = page.getByRole("main").getByRole("listitem");
  await expect(rows).toHaveCount(10);
  for (const row of await rows.all()) await expect(row.getByRole("paragraph").first()).toHaveText(/^(Orchard|Engineering pack)$/);
  await expect(rows.filter({ hasText: "Say when a council is worth it" }).getByRole("paragraph").first()).toHaveText("Engineering pack");
  await audit(page);
  await rows.filter({ hasText: "Show who pays" }).getByRole("link").click();
  await page.goBack();
  await expect(page.getByRole("radio", { name: "By state" })).toBeChecked();
  await page.getByRole("radio", { name: "By project" }).check();
  await expect(rows.first().getByRole("paragraph")).toHaveText(["Build: has a question"]);
});

test("what needs you is a table that says where first", async ({ page, orchard }) => {
  await orchard.open();
  const table = page.getByRole("table", { name: "Needs you" });
  await expect(table.getByRole("columnheader")).toHaveText(["Where", "Task", "What you decide", "Waiting since"]);
  const row = table.getByRole("row").filter({ hasText: "Say when a council" });
  await expect(row.getByRole("cell").first()).toHaveText("Engineering pack");
  await expect(row.getByRole("rowheader")).toHaveText("Say when a council is worth it");
  await expect(row.getByRole("cell").last()).toHaveText(/\d\d:\d\d$/);
  const [where, task, decide] = await Promise.all([row.getByRole("cell").first(), row.getByRole("rowheader"), row.getByRole("link")].map((one) => one.boundingBox()));
  // Beside each other, or below each other on a phone.
  const [a, b, c] = [where!, task!, decide!].map((box) => (phone() ? box.y : box.x));
  expect(a!).toBeLessThan(b!);
  expect(b!).toBeLessThan(c!);
});

test("what needs you can be narrowed to a project and a kind, and Back finds it again", async ({ page, orchard }) => {
  await orchard.open("needs-you");
  const table = page.getByRole("table", { name: "Needs you" });
  const rows = table.getByRole("rowheader");
  const kind = (name: string) => page.getByRole("radiogroup", { name: "What it is" }).getByRole("radio", { name });
  const said = page.getByRole("main").getByRole("status");
  await expect(rows).toHaveCount(8);
  await expect(said).toHaveText("All 8");
  for (const [name, n] of [["Questions", 3], ["Results", 1], ["Designs", 2], ["Work to start", 2]] as const) {
    await kind(name).check();
    await expect(rows).toHaveCount(n);
    await expect(said).toHaveText(`${n} of 8`);
    await expect(page.getByRole("region", { name: "What the Lead takes care of" })).toHaveCount(name === "Questions" ? 1 : 0);
  }
  await kind("Questions").check();
  await page.getByRole("combobox", { name: "Project" }).selectOption("Engineering pack");
  await expect(rows).toHaveText(["Say when a council is worth it"]);
  await expect(page.getByRole("region", { name: "What the Lead takes care of" })).toHaveCount(0);
  expect(page.url()).toMatch(/#\/needs-you\?kind=question&project=/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("8 things need you");
  await audit(page);
  await table.getByRole("link").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Say when a council is worth it");
  await page.goBack();
  await expect(rows).toHaveCount(1);
  await expect(kind("Questions")).toBeChecked();
  await kind("Results").check();
  await expect(table).toHaveCount(0);
  await page.getByRole("link", { name: "Show everything that needs you" }).click();
  await expect(rows).toHaveCount(8);
  await page.goto(`${orchard.url}#/needs-you?kind=constructor&project=gone`);
  await expect(rows).toHaveCount(8);
});

test("a task moves when its state changes, and nothing says that the owner has to act", async ({ page, orchard }) => {
  await orchard.open("work?state=working");
  const rows = page.getByRole("main").getByRole("listitem");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Show who pays");
  const [phase] = orchard.mock.phase("t-pays-review");
  phase.status = "blocked";
  orchard.mock.changed();
  await expect(rows).toHaveCount(0);
  await expect(page.getByRole("main").getByRole("status")).toHaveText("0 tasks");
});

test("1200 tasks can be read and used", async ({ page, orchard }) => {
  many(orchard.mock);
  await orchard.open("work");
  await expect(page.getByRole("main").getByRole("status")).toHaveText("1200 tasks");
  await audit(page);
  const last = page.getByRole("main").getByRole("listitem").last();
  await last.scrollIntoViewIfNeeded();
  const there = await page.evaluate(() => scrollY);
  await last.getByRole("link").click();
  await expect(page.getByRole("heading", { level: 1 })).not.toHaveText("All work");
  await page.goBack();
  await expect(last).toBeInViewport();
  expect(Math.abs(await page.evaluate(() => scrollY) - there)).toBeLessThan(200);
  await page.goto(`${orchard.url}#/needs-you`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("60 things need you");
  await audit(page);
});

test("answers of the Lead come a few at a time", async ({ page, orchard }) => {
  many(orchard.mock, 2, 40);
  await orchard.open();
  const lead = page.getByRole("region", { name: "What the Lead takes care of" });
  const answers = lead.getByRole("row").filter({ hasText: "The Lead answered" });
  await expect(answers).toHaveCount(5);
  await lead.getByRole("button", { name: "Show 20 more of 66 answers" }).click();
  await expect(answers).toHaveCount(25);
  await expect(answers.nth(5).getByRole("link").first()).toBeFocused();
});

test("with nothing to do the page says where the rest is", async ({ page, orchard }) => {
  orchard.mock.world.tasks = orchard.mock.world.tasks.filter((task) => task.id === "t-pays");
  await orchard.open();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Nothing needs you");
  await page.getByRole("main").getByRole("link", { name: "All work" }).click();
  await expect(page.getByRole("main").getByRole("listitem")).toHaveCount(1);
});

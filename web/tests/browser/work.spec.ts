import { many } from "../../mock/many.ts";
import type { Locator, Page } from "@playwright/test";
import { asBefore, audit, expect, sidebar, test } from "./orchard.ts";

/** Chooses one row of a list that narrows another one. */
async function narrow(page: Page, list: "Project" | "Kind" | "Initiative", to: string | RegExp): Promise<void> {
  await page.getByRole("button", { name: `${list}: ` }).click();
  await page.getByRole("menu", { name: `${list}: ` }).getByRole("menuitemradio", { name: to, exact: true }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
}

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

test("what changed last stands first", async ({ page, orchard }) => {
  const own = orchard.mock.world.tasks.filter((task) => task.projectId === "prj-orchard");
  own.forEach((task, i) => (task.updatedAt = `2026-07-0${1 + (i % 3)}T09:00:00.000Z`));
  // Of those that changed at the same time, the Host gives the last ID first.
  const order = [2, 1, 0].flatMap((day) => own.filter((_, i) => i % 3 === day).sort((a, b) => (a.id < b.id ? 1 : -1)).map((task) => task.title));
  await orchard.open("work");
  // Also within an initiative, and within what belongs to none.
  const goal = orchard.mock.initiatives[0]!;
  const inGoal = (title: string) => own.find((task) => task.title === title)!.initiativeId === goal.id;
  await expect(page.getByRole("region", { name: goal.name }).getByRole("listitem").getByRole("link")).toHaveText(order.filter(inGoal));
  await expect(page.getByRole("region", { name: "No initiative" }).getByRole("listitem").getByRole("link")).toHaveText(order.filter((title) => !inGoal(title)));
  await page.goto(`${orchard.url}#/projects/prj-orchard`);
  await expect(page.getByRole("region", { name: "Tasks" }).locator("a.cover")).toHaveText(order);
});

test("inside a project the tasks stand by initiative, and those that are complete stand last", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [one] = mock.initiatives;
  const more = (id: string, name: string, rest: object) => mock.initiatives.push({ ...one!, id, name, tasks: [], ...rest });
  more("i-new", "Nothing planned yet", { state: "empty" });
  more("i-old", "Long complete", { state: "completed", confirmedAt: "2026-07-01T09:00:00.000Z", tasks: ["t-names"] });
  mock.task("t-names").initiativeId = "i-old";
  await orchard.open("work");
  const own = page.getByRole("region", { name: "Orchard", exact: true });
  const heads = own.getByRole("heading", { level: 3 });
  await expect(heads).toHaveText([one!.name, "Nothing planned yet", "No initiative", "Long complete"]);
  await expect(own.getByRole("region", { name: one!.name })).toContainText("Under way");
  await expect(own.getByRole("region", { name: one!.name }).getByRole("listitem")).toHaveCount(3);
  await expect(own.getByRole("region", { name: "Nothing planned yet" })).toContainText("No tasks yet");
  await expect(own.getByRole("region", { name: "Long complete" }).getByRole("listitem")).toHaveCount(1);
  // A project without an initiative says nothing about any.
  await expect(page.getByRole("region", { name: "Engineering pack" }).getByRole("heading", { level: 3 })).toHaveCount(0);
  await audit(page);
  // What has nothing to show of the chosen state is not named.
  await page.getByRole("radio", { name: "Done" }).check();
  await expect(heads).toHaveText([one!.name]);
  await own.getByRole("link", { name: one!.name }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(one!.name);
});

test("all work can be narrowed to one initiative or to none, and Back finds it again", async ({ page, orchard }) => {
  await orchard.open("work");
  const rows = page.getByRole("main").getByRole("listitem");
  const choice = page.getByRole("button", { name: "Initiative: " });
  await narrow(page, "Initiative", /^Nothing is lost when a worker stops ?Orchard$/);
  await expect(rows).toHaveCount(3);
  await expect(page.getByRole("main").getByRole("status")).toHaveText("3 tasks");
  await expect(choice).toBeFocused();
  // The same tasks, by state.
  await page.getByRole("radio", { name: "By state" }).check();
  await expect(rows).toHaveCount(3);
  await rows.first().getByRole("link").click();
  await page.goBack();
  await expect(choice).toHaveText("Nothing is lost when a worker stops");
  await expect(rows).toHaveCount(3);
  await narrow(page, "Initiative", "No initiative");
  await expect(rows).toHaveCount(7);
  // Another project has other initiatives. This one has none, so there is nothing to choose.
  await narrow(page, "Project", "Engineering pack");
  await expect(rows).toHaveCount(1);
  await expect(choice).toHaveCount(0);
  await page.goto(`${orchard.url}#/work?initiative=gone`);
  await expect(rows).toHaveCount(10);
});

test("two initiatives of the same name can be told apart, and a project without the chosen one says nothing", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [one] = mock.initiatives;
  const name = one!.name;
  mock.initiatives.push({ ...one!, id: "i-pack", projectId: "prj-pack", tasks: ["t-council"] }, { ...one!, id: "i-old", tasks: [], state: "completed", confirmedAt: "2026-07-01T09:00:00.000Z" });
  mock.task("t-council").initiativeId = "i-pack";
  await orchard.open("work");
  const main = page.getByRole("main");
  await expect(main.getByRole("region", { name: "No initiative Orchard" })).toBeVisible();
  await page.getByRole("button", { name: "Initiative: " }).click();
  const all = page.getByRole("menuitemradio");
  await expect(all).toHaveText(["Every initiative", `${name} Orchard`, `${name} Orchard, complete`, `${name} Engineering pack`, "No initiative"]);
  await all.nth(1).click();
  await expect(main.getByRole("heading", { level: 2 })).toHaveText(["Orchard"]);
  await expect(main, "nothing stands there for the project after it").not.toContainText(/\d$/);
  await page.getByRole("button", { name: "Initiative: " }).click();
  await all.nth(3).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(main.getByRole("listitem")).toHaveText(/Say when a council is worth it/);
  await expect(main.getByRole("heading", { level: 2 })).toHaveText(["Engineering pack"]);
  await expect(page.getByRole("button", { name: "Initiative: " })).toHaveAccessibleName(`Initiative: ${name}, Engineering pack`);
  await audit(page);
  // Inside one project its name says nothing.
  await narrow(page, "Project", "Orchard");
  await page.getByRole("button", { name: "Initiative: " }).click();
  await expect(all).toHaveText(["Every initiative", name, `${name} Complete`, "No initiative"]);
});

test("without a task there is nothing to narrow to an initiative", async ({ page, orchard }) => {
  orchard.mock.world.tasks.length = 0;
  await orchard.open("work");
  await expect(page.getByRole("main").getByText("No tasks yet.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Project: " })).toBeVisible();
  await expect(page.getByRole("button", { name: "Initiative: " })).toHaveCount(0);
});

test("no task is listed before it is known where, and without the initiatives the projects still say enough", async ({ page, orchard }) => {
  let go = () => {};
  const free = new Promise<void>((done) => (go = done));
  const others = Promise.all(["tasks", "inbox", "projects"].map((what) => page.waitForResponse(`**/api/${what}`)));
  await page.route("**/api/initiatives", async (route) => {
    await free;
    await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "internal", message: "Something failed." }) });
  });
  await orchard.open("work");
  // Everything else is here, as the sidebar shows, and only the initiatives are missing.
  await others;
  if (!phone()) await expect(page.getByRole("navigation", { name: "Orchard" }).getByRole("link", { name: /^Needs you/ })).toContainText("8");
  await expect(page.getByText("Loading all work…")).toBeVisible();
  await expect(page.getByRole("main").getByRole("listitem")).toHaveCount(0);
  go();
  await expect(page.getByRole("main").getByRole("listitem")).toHaveCount(10);
  await expect(page.getByRole("main").getByRole("heading", { level: 3 })).toHaveCount(0);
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
  await page.getByRole("button", { name: "Project: " }).focus();
  await narrow(page, "Project", "Engineering pack");
  await expect(rows).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Project: " })).toBeFocused();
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
  await expect(page.getByRole("heading", { level: 2 })).toHaveText(["Needs you", "Under way", "Waiting", "Done"]);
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
  await expect(rows.filter({ hasText: "Keep unfinished edits" }).getByRole("paragraph")).toHaveText(["Build: has a question"]);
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
  const kind = page.getByRole("button", { name: "Kind: " });
  const said = page.getByRole("main").getByRole("status");
  await expect(rows).toHaveCount(8);
  await expect(said).toHaveText("8 in all");
  for (const [name, n] of [["Questions", 3], ["Results", 1], ["Designs", 2], ["Work to start", 2]] as const) {
    await narrow(page, "Kind", `${name} (${n})`);
    await expect(rows).toHaveCount(n);
    await expect(said).toHaveText(`${n} of 8`);
    await expect(page.getByRole("region", { name: "What the Lead takes care of" })).toHaveCount(name === "Questions" ? 1 : 0);
  }
  await narrow(page, "Kind", "Questions (3)");
  await narrow(page, "Project", "Engineering pack");
  await expect(rows).toHaveText(["Say when a council is worth it"]);
  await expect(page.getByRole("region", { name: "What the Lead takes care of" })).toHaveCount(0);
  expect(page.url()).toMatch(/#\/needs-you\?kind=question&project=/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("8 things need you");
  await audit(page);
  await table.getByRole("link").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Say when a council is worth it");
  await page.goBack();
  await expect(rows).toHaveCount(1);
  await expect(kind).toHaveText("Questions (3)");
  await narrow(page, "Kind", "Results (1)");
  await expect(table).toHaveCount(0);
  await page.getByRole("link", { name: "Show everything that needs you" }).click();
  await expect(rows).toHaveCount(8);
  await page.goto(`${orchard.url}#/needs-you?kind=constructor&project=gone`);
  await expect(rows).toHaveCount(8);
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`each kind has the sign its rows have, also when it is chosen, ${colorScheme}`, async ({ page, orchard }) => {
    await page.emulateMedia({ colorScheme });
    await orchard.open("needs-you");
    const sign = (of: Locator) => of.locator("svg:has(circle) path").getAttribute("d");
    const row = (what: string) => page.getByRole("table", { name: "Needs you" }).getByRole("row").filter({ hasText: what });
    const kind = page.getByRole("button", { name: "Kind: " });
    const signs = { "Questions (3)": "How long should", "Results (1)": "Review the result", "Designs (2)": "r1 is ready to read", "Work to start (2)": "Start Build" };
    const expected = await Promise.all(Object.values(signs).map((what) => sign(row(what))));
    expect(new Set(expected).size).toBe(4);
    await kind.focus();
    await page.keyboard.press("Enter");
    const options = page.getByRole("menu", { name: "Kind: " }).getByRole("menuitemradio");
    await expect(options).toHaveText(["Every kind", ...Object.keys(signs)]);
    await audit(page);
    expect(await Promise.all(Object.keys(signs).map((name) => sign(options.filter({ hasText: name }))))).toEqual(expected);
    // By keyboard alone.
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(kind).toHaveText("Results (1)");
    await expect(kind).toBeFocused();
    expect(await sign(kind)).toBe(expected[1]);
  });
}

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
  // A long name is cut with its dots, inside the list.
  await page.getByRole("button", { name: "Project: " }).click();
  const long = page.getByRole("menuitemradio", { name: /^A project with a name/ });
  await expect(long).toBeVisible();
  const cut = await long.locator(".inert").evaluate((el) => [el.scrollWidth > el.clientWidth, el.getBoundingClientRect().right < el.closest("[role=menu]")!.getBoundingClientRect().right]);
  expect(cut).toEqual([true, true]);
});

test("a phase whose question the Lead looks at is not said to ask the owner", async ({ page, orchard }) => {
  const task = orchard.mock.task("t-aside");
  const [build, review] = task.phaseDetails;
  const request = task.requests.find((one) => one.phaseId === build!.id && one.state === "open")!;
  review!.status = "asks";
  task.requests.push({ ...structuredClone(request), id: "req-lead", phaseId: review!.id, with: "lead" });
  await orchard.open("work");
  const row = page.getByRole("main").getByRole("listitem").filter({ hasText: "Keep unfinished edits" });
  await expect(row.getByRole("paragraph")).toHaveText("Build: has a question");
});

test("the names of projects in a filter keep the marks of hidden characters and their direction", async ({ page, orchard }) => {
  const [one, two] = orchard.mock.world.projects;
  one!.name = "Orch\u202Eard";
  two!.name = "تطبيق المواعيد";
  await orchard.open("work");
  await page.getByRole("button", { name: "Project: " }).click();
  const rows = page.getByRole("menuitemradio");
  await expect(rows.nth(1).locator(".mark")).toHaveCount(1);
  await expect(rows.nth(2).locator(".inert")).toHaveCSS("direction", "rtl");
  await rows.nth(1).click();
  const filter = page.getByRole("button", { name: "Project: " });
  await expect(filter.locator(".mark")).toHaveCount(1);
  expect(await filter.getAttribute("aria-label")).not.toContain("\u202E");
});

test("answers of the Lead come a few at a time", async ({ page, orchard }) => {
  many(orchard.mock, 2, 40);
  await orchard.open();
  const lead = page.getByRole("region", { name: "What the Lead takes care of" });
  const answers = lead.getByRole("row").filter({ hasText: "The Lead answered" });
  // Those it still looks at come first, because there the owner can step in.
  const looks = lead.getByRole("row").filter({ hasText: "The Lead is looking at it" });
  await expect(looks).toHaveCount(4);
  await expect(answers).toHaveCount(1);
  await lead.getByRole("button", { name: "Show 20 more of 70" }).click();
  await expect(looks).toHaveCount(4);
  await expect(answers).toHaveCount(21);
  await expect(answers.nth(1).getByRole("link").first()).toBeFocused();
});

test("with nothing to do the page says where the rest is", async ({ page, orchard }) => {
  orchard.mock.world.tasks = orchard.mock.world.tasks.filter((task) => task.id === "t-pays");
  await orchard.open();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Nothing needs you");
  // There is nothing to narrow down.
  await expect(page.getByRole("main").getByRole("button")).toHaveCount(0);
  await expect(page.getByText("0 in all")).toHaveCount(0);
  await page.getByRole("main").getByRole("link", { name: "All work" }).click();
  await expect(page.getByRole("main").getByRole("listitem")).toHaveCount(1);
});

test("an initiative shows its goal and its tasks, and is found from its project, its tasks and the search", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard");
  const listed = page.getByRole("region", { name: "Initiatives" });
  await expect(listed.getByRole("listitem")).toHaveText(["Nothing is lost when a worker stopsUnder way3 tasks"]);
  await listed.getByRole("link", { name: "Nothing is lost when a worker stops" }).click();
  const title = page.getByRole("heading", { level: 1 });
  await expect(title).toHaveText("Nothing is lost when a worker stops");
  await expect(title).toBeFocused();
  const main = page.getByRole("main");
  await expect(main).toContainText("Whatever stops a worker, the next one goes on from what it saved.");
  await expect(main).toContainText("Every recovery journey passes, and no edit was lost for two weeks.");
  await expect(main).toContainText(/Wanted by.*2027/);
  await expect(page.getByText("Is this initiative complete?")).toHaveCount(0);
  await audit(page);
  await page.getByRole("region", { name: "Tasks" }).getByRole("link", { name: /Refuse late saves/ }).click();
  await expect(title).toHaveText("Refuse late saves from a stopped worker");
  await main.getByRole("link", { name: "Nothing is lost when a worker stops" }).click();
  await expect(title).toHaveText("Nothing is lost when a worker stops");
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("combobox").fill("nothing is lost");
  await expect(page.getByRole("group", { name: "Initiatives" }).getByRole("option")).toHaveText([/Nothing is lost when a worker stops/]);
});

test("an initiative that asks whether it is complete needs the owner, who completes it and opens it again", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [initiative] = mock.initiatives;
  for (const id of ["t-aside", "t-late"]) mock.task(id).stage = "dropped";
  await orchard.open();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("6 things need you");
  initiative!.state = "asks";
  // Neither a number nor "None" before the list of initiatives says which one it is.
  let go = () => {};
  const free = new Promise<void>((done) => (go = done));
  await page.route("**/api/initiatives", async (route) => { await free; await route.continue(); });
  await orchard.open("needs-you?kind=initiative");
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("7 things need you");
  await expect(page.getByText("Loading initiatives…")).toBeVisible();
  await expect(page.getByRole("main")).not.toContainText("None");
  await expect(page.getByText("0 of 7")).toHaveCount(0);
  go();
  await expect(page.getByRole("table", { name: "Needs you" }).getByRole("columnheader").nth(1)).toHaveText("Initiative");
  await page.unroute("**/api/initiatives");
  await page.getByRole("button", { name: "Kind: " }).click();
  await page.getByRole("menuitemradio", { name: "Every kind" }).click();
  await expect(page.getByRole("table", { name: "Needs you" }).getByRole("columnheader").nth(1)).toHaveText("Task or initiative");
  await expect((await sidebar(page)).getByRole("link", { name: /^Needs you/ })).toContainText("7");
  if (phone()) await page.keyboard.press("Escape");
  // It holds up nothing, so it comes last.
  await expect(page.getByRole("table", { name: "Needs you" }).getByRole("row").last()).toContainText("Is this initiative complete?");
  await narrow(page, "Kind", "Initiatives (1)");
  await expect(page.getByRole("status").filter({ hasText: "1 of 7" })).toBeVisible();
  await audit(page);
  await page.getByRole("link", { name: /^Is this initiative complete\?/ }).click();
  const card = page.getByRole("region", { name: "Is this initiative complete?" });
  await expect(card).toContainText("DoneList every journey in one index");
  await expect(card).toContainText(/Dropped.*Refuse late saves/);
  await audit(page);
  await card.getByRole("button", { name: "Complete it", exact: true }).click();
  const over = page.getByRole("region", { name: "This initiative is complete" });
  await expect(over).toContainText("Completed by Drew");
  await expect(over.getByRole("heading")).toBeFocused();
  // One for each task, that of its last phase.
  const result = mock.task("t-index").phaseDetails.at(-1)!.result!.id;
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/initiatives/i-handoff/complete", body: { version: 1, results: [result], open: [], unchecked: [], waitedForBy: [] } });
  await over.getByRole("button", { name: "Open it again" }).click();
  await expect(page.getByRole("region", { name: "You opened this again" })).toBeVisible();
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/initiatives/i-handoff/reopen", body: { version: 2 } });
});

test("a message that waits for the Lead needs the owner, whose tap starts it for exactly what they saw", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("8 things need you");
  mock.leftForLead("prj-pack", "Is the review skill still too long?");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("9 things need you");
  await expect((await sidebar(page)).getByRole("link", { name: /^Needs you/ })).toContainText("9");
  if (phone()) await page.keyboard.press("Escape");
  const table = page.getByRole("table", { name: "Needs you" });
  await expect(table.getByRole("columnheader").nth(1)).toHaveText("Task or Lead");
  await narrow(page, "Kind", "Messages to a Lead (1)");
  await expect(page.getByRole("status").filter({ hasText: "1 of 9" })).toBeVisible();
  const row = table.getByRole("row").last();
  await expect(row).toContainText("Your message to the Lead of “Engineering pack” waits.");
  await expect(row).toContainText("Start the Lead with Claude Code to get an answer.");
  await expect(row).toContainText("You wrote: “Is the review skill still too long?”");
  await expect(row).toContainText("This starts an agent, the Lead, on the account Claude Code. Who pays: Your Claude plan.");
  await audit(page);
  // A second one arrives, so the tap would send more than the owner read.
  mock.leftForLead("prj-pack", "And who uses it?");
  const button = row.getByRole("button", { name: "Start the Lead" });
  await expect(button).toHaveAccessibleDescription("Off until you have read what changed.");
  await expect(row).toContainText("The last of 2 that wait: “And who uses it?”");
  await row.getByRole("button", { name: "I read what changed" }).click();
  await button.click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("8 things need you");
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/projects/prj-pack/lead/messages", body: { accountId: "acc-claude", generation: 0, working: false, newest: 2, reviewed: false } });
  expect(orchard.sent().at(-1)!.body).not.toHaveProperty("text");
  // It ended without an answer, so the same messages wait again. Its log comes first now.
  const lead = mock.project("prj-pack").lead!;
  Object.assign(lead, { status: "stopped", needsReview: true });
  Object.assign(lead.run!, { endedAt: new Date().toISOString(), ending: "stopped", detail: "You stopped it." });
  for (const one of mock.world.leadTalk.get("prj-pack")!) one.state = "waits";
  mock.changed([], ["prj-pack"]);
  await expect(button).toHaveAccessibleDescription("First confirm that you looked at the Lead’s log.");
  await row.getByText("The log of its last run").click();
  await expect(row).toContainText("Started for your message.");
  await row.getByRole("checkbox", { name: "I looked at what the Lead did" }).scrollIntoViewIfNeeded();
  await row.getByRole("checkbox", { name: "I looked at what the Lead did" }).check();
  await button.click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("8 things need you");
  expect(orchard.sent().at(-1)!.body).toMatchObject({ generation: 1, reviewed: true });
});

test("the row of a Lead waits for the project, says how the last run ended and why nothing can start", async ({ page, orchard }) => {
  const { mock } = orchard;
  const lead = mock.project("prj-pack").lead!;
  const at = new Date().toISOString();
  const run = { generation: 3, accountId: "acc-claude", startedAt: at, publication: 0, revision: 0 };
  Object.assign(lead, { status: "working", run });
  mock.leftForLead("prj-pack", "Is the review skill still too long?");
  const { asked, hear } = await asBefore(page, "**/api/projects");
  await orchard.open("needs-you");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("8 things need you");
  await asked;
  // The run ends without an answer. The inbox says so first, and the project is late.
  Object.assign(lead, { status: "idle", run: { ...run, endedAt: at, ending: "failed", detail: "It broke." } });
  mock.changed([], ["prj-pack"]);
  const row = page.getByRole("row").filter({ hasText: "Your message to the Lead" });
  const button = row.getByRole("button", { name: "Start the Lead" });
  await expect(button).toHaveAccessibleDescription("Off until everything has loaded.");
  await expect(row).not.toContainText("The Lead is at work");
  await hear();
  mock.changed([], ["prj-pack"]);
  await expect(button).toHaveAccessibleDescription("");
  await expect(row.getByRole("group", { name: "What changed" })).toHaveCount(0);
  // It is not the first start.
  await expect(row).toContainText(/The Lead’s last run failed at \d\d:\d\d\. It broke\./);
  await audit(page);
  // Nothing can start while nobody is signed in there, and the Host says why.
  const claude = mock.world.accounts.find((one) => one.id === "acc-claude")!;
  Object.assign(claude, { available: false, why: "Claude Code is not signed in. Run claude in a terminal." });
  mock.changed();
  await row.getByRole("button", { name: "I read what changed" }).click();
  await expect(button).toHaveAccessibleDescription("Claude Code is not signed in. Run claude in a terminal.");
  // At its limit the owner may still try.
  Object.assign(claude, { limit: { until: new Date(Date.now() + 3_600_000).toISOString(), guessed: false } });
  mock.changed();
  await row.getByRole("button", { name: "I read what changed" }).click();
  await expect(row).toContainText("is at its usage limit");
  await row.getByRole("button", { name: "Try anyway with Claude Code" }).click();
  await expect(row).toHaveCount(0);
  expect(mock.project("prj-pack").lead!.run!.generation).toBe(4);
});

test("starting the Lead is refused if another window was first, and a lost answer never starts it twice", async ({ page, orchard }) => {
  const { mock } = orchard;
  const lead = mock.project("prj-pack").lead!;
  mock.leftForLead("prj-pack", "Is the review skill still too long?");
  const { asked, hear } = await asBefore(page, "**/api/projects");
  // Nothing but the refusal lets the page hear of it.
  await page.route("**/lead/messages", async (route) => { if (route.request().method() === "POST") await hear(); await route.fallback(); });
  await orchard.open("needs-you");
  await asked;
  const row = page.getByRole("row").filter({ hasText: "Your message to the Lead" });
  const button = row.getByRole("button", { name: "Start the Lead" });
  await expect(button).toHaveAccessibleDescription("");
  // Another window started it, it ended without an answer, and this page has not heard of it yet.
  const at = new Date().toISOString();
  lead.run = { generation: 1, accountId: "acc-claude", startedAt: at, endedAt: at, ending: "finished", publication: 0, revision: 0 };
  await button.click();
  await expect(page.getByRole("alert")).toContainText("This has changed since the page showed it.");
  await row.getByRole("button", { name: "I read what changed" }).click();
  await expect(row).toContainText("The Lead’s last run finished at");
  // The tap does not arrive, and then only its answer does not.
  mock.up = false;
  await button.click();
  await expect(page.getByRole("alert")).toContainText("not known whether this happened");
  mock.up = true;
  await expect(button).toHaveAccessibleDescription("");
  mock.loseAnswers = true;
  await button.click();
  await expect(row).toHaveCount(0);
  mock.loseAnswers = false;
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("8 things need you");
  // The row went by itself, and the focus is not lost with it.
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  expect(lead.run.generation).toBe(2);
});

test("an answer that is lost only after the row has gone leaves the focus on the heading", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.leftForLead("prj-pack", "Is the review skill still too long?");
  const heading = page.getByRole("heading", { level: 1 });
  await page.route("**/lead/messages", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await route.fetch();
    await expect(heading).toBeFocused();
    await route.abort();
  });
  await orchard.open("needs-you");
  await page.getByRole("row").filter({ hasText: "Your message to the Lead" }).getByRole("button", { name: "Start the Lead" }).click();
  await expect(page.getByRole("alert")).toContainText("not known whether this happened");
  await expect(heading).toBeFocused();
});

test("completing an initiative with open work names each task, stops their workers and needs a yes for exactly that", async ({ page, orchard }) => {
  const { mock } = orchard;
  const working = mock.world.tasks.find((t) => t.projectId === "prj-orchard" && t.phaseDetails.some((p) => p.status === "working"))!;
  mock.initiatives[0]!.tasks.push(working.id);
  working.initiativeId = "i-handoff";
  mock.task("t-late").waitedForBy = ["t-logs"];
  await orchard.open("initiatives/i-handoff");
  await page.getByText("Complete it now").click();
  const main = page.getByRole("main");
  await expect(main).toContainText("3 tasks are still open:");
  await expect(main).toContainText("“Refuse late saves from a stopped worker” is dropped. Its work so far is kept.");
  await expect(main).toContainText(`This stops the work at:${working.title}`);
  await expect(main).toContainText("Elsewhere, these would wait in vain:Keep long logs readable");
  const button = page.getByRole("button", { name: "Complete it and drop 3 tasks" });
  await expect(button).toHaveAccessibleDescription("First confirm that the open work is dropped.");
  const yes = page.getByRole("checkbox", { name: "Drop these 3 tasks" });
  await yes.check();
  await expect(button).toHaveAttribute("aria-disabled", "false");
  await audit(page);

  // A yes counts only for what was on screen.
  mock.phase("t-late-build")[0].status = "stopped";
  mock.changed(["t-late"], ["prj-orchard"]);
  await expect(main.getByText("Changed while you were here: the work that is still open")).toBeVisible();
  await expect(yes).not.toBeChecked();
  await expect(button).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("button", { name: "I read what changed" }).click();
  await yes.check();
  await button.click();
  // It is complete only once the worker that this stopped has ended.
  const being = page.getByRole("region", { name: "This initiative is being completed" });
  await expect(being.getByRole("heading")).toBeFocused();
  await expect(page.getByText("This worker is still being stopped:").locator("..")).toContainText(working.title);
  mock.workersStopped("i-handoff");
  await expect(page.getByRole("region", { name: "This initiative is complete" })).toBeVisible();
  await expect(page.getByText("This worker is still being stopped:")).toHaveCount(0);
  const { body } = orchard.sent().at(-1)!;
  expect(body).toMatchObject({ version: 1, waitedForBy: ["t-logs"] });
  expect((body.open as { taskId: string }[]).map((t) => t.taskId)).toEqual(["t-aside", "t-late", working.id]);
  expect(working.stage).toBe("dropped");
});

test("one that is still being completed says so, and an unknown one says that it is not there", async ({ page, orchard }) => {
  const [initiative] = orchard.mock.initiatives;
  Object.assign(initiative!, { state: "completing", confirmedAt: "2026-12-22T21:00:00Z", confirmedBy: "Drew", running: [{ phaseId: "t-late-build", generation: 1 }] });
  await orchard.open("initiatives/i-handoff");
  await expect(page.getByRole("region", { name: "This initiative is being completed" })).toBeVisible();
  await expect(page.getByText("This worker is still being stopped:").locator("..")).toContainText("Build of Refuse late saves from a stopped worker");
  await page.goto(`${orchard.url}#/initiatives/i-nowhere`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("This initiative does not exist");
});

test("the owner creates an initiative and changes its goal, and what they write is never lost", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("projects/prj-pack");
  const none = page.getByRole("region", { name: "Initiatives" });
  await expect(none).toContainText("None yet.");
  await none.getByRole("link", { name: "New initiative" }).click();
  const title = page.getByRole("heading", { level: 1 });
  await expect(title).toHaveText("New initiative");
  await expect(title).toBeFocused();
  const create = page.getByRole("button", { name: "Create initiative" });
  await expect(create).toHaveAccessibleDescription("Give the initiative a name.");
  await page.getByLabel("Name").fill(" Packs anyone can write ");
  await page.getByLabel("Goal").fill("A new author gets a pack accepted.");
  await expect(create).toHaveAccessibleDescription("Write how one can see that the goal is reached.");
  await page.getByLabel("Reached when").fill("Two people from outside did it.");
  await audit(page);

  // It waits while the owner looks at something else.
  await page.goto(`${orchard.url}#/work`);
  await page.goBack();
  await expect(page.getByLabel("Goal")).toHaveValue("A new author gets a pack accepted.");
  await page.getByLabel("Wanted by").fill("2027-03-01");
  await create.click();
  await expect(title).toHaveText("Packs anyone can write");
  await expect(page.getByRole("main")).toContainText("None yet.");
  const { path, body } = orchard.sent().at(-1)!;
  expect({ path, ...body, requestId: "" }).toEqual({
    path: "/api/projects/prj-pack/initiatives", requestId: "", name: "Packs anyone can write",
    goal: "A new author gets a pack accepted.", reachedWhen: "Two people from outside did it.", wantedBy: "2027-03-01",
  });

  await page.getByRole("link", { name: "Change it" }).click();
  await expect(title).toHaveText("Change Packs anyone can write");
  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect(save).toHaveAccessibleDescription("Nothing is changed.");
  await page.getByLabel("Goal").fill("A new author gets a pack accepted in a day.");
  // Somebody changes it on another device.
  const one = mock.initiatives.at(-1)!;
  Object.assign(one, { reachedWhen: "Three people did it.", version: 2 });
  mock.changed([], ["prj-pack"]);
  const newer = page.getByRole("group", { name: "Changed since you began" });
  await expect(newer).toContainText("Three people did it.");
  await expect(save).toHaveAttribute("aria-disabled", "true");
  await audit(page);
  await newer.getByRole("button", { name: "Go on with what I wrote" }).click();
  await expect(newer).toHaveCount(0);
  await expect(page.getByLabel("Goal")).toHaveValue("A new author gets a pack accepted in a day.");
  await page.getByLabel("Wanted by").fill("");
  await save.click();
  await expect(title).toHaveText("Packs anyone can write");
  await expect(page.getByRole("main")).toContainText("A new author gets a pack accepted in a day.");
  await expect(page.getByRole("main")).not.toContainText("Wanted by");
  expect(orchard.sent().at(-1)).toMatchObject({ path: `/api/initiatives/${one.id}`, body: { version: 2, reachedWhen: "Two people from outside did it." } });
  expect(orchard.sent().at(-1)!.body).not.toHaveProperty("wantedBy");

  Object.assign(one, { state: "completed", confirmedAt: new Date().toISOString(), confirmedBy: "Drew", version: 4 });
  mock.changed([], ["prj-pack"]);
  await expect(page.getByRole("link", { name: "Change it" })).toHaveCount(0);
  await page.goto(`${orchard.url}#/initiatives/${one.id}/change`);
  await expect(page.getByText("This initiative is complete. To change it,")).toBeVisible();
  await expect(page.getByLabel("Goal")).toHaveCount(0);
});

test("the owner moves a task between initiatives, but never out of a completed one", async ({ page, orchard }) => {
  const { mock } = orchard;
  const first = mock.initiatives.find((one) => one.id === "i-handoff")!;
  const made = (id: string, name: string) => ({ ...structuredClone(first), id, name, goal: `The goal of ${name}`, tasks: [], running: [], state: "empty" as const });
  mock.initiatives.push(made("i-packs", "Packs anyone can write"), { ...made("i-old", "An old one"), state: "completed", confirmedAt: "2026-12-01T10:00:00Z", confirmedBy: "Drew" });
  const id = first.tasks[0]!;
  const task = mock.task(id);
  await orchard.open(`tasks/${id}`);
  const main = page.getByRole("main");
  await main.getByText("Move it to another initiative").click();
  const place = main.getByRole("group", { name: "Where does this task belong?" });
  // One that is complete takes nothing, so it is no choice.
  await expect(place.getByRole("radio")).toHaveCount(3);
  await expect(place.getByRole("radio", { name: first.name })).toBeChecked();
  const move = main.getByRole("button", { name: "Move it there" });
  await expect(move).toHaveAccessibleDescription("It is there already.");
  await place.getByRole("radio", { name: "Packs anyone can write" }).check();
  await audit(page);

  // Its new name or goal is something to read before the tap.
  const packs = mock.initiatives.find((one) => one.id === "i-packs")!;
  packs.goal = "Another goal";
  mock.changed([], ["prj-orchard"]);
  await expect(main.getByText("Changed while you were here: the initiative you chose")).toBeVisible();
  await main.getByRole("button", { name: "I read what changed" }).click();
  packs.name = "Packs for our team";
  mock.changed([], ["prj-orchard"]);
  await expect(main.getByText("Changed while you were here: the initiative you chose")).toBeVisible();
  await expect(move).toHaveAttribute("aria-disabled", "true");
  await main.getByRole("button", { name: "I read what changed" }).click();
  mock.slow = 400;
  await move.click();
  // Another choice meanwhile would be about a button that is still sending.
  await expect(place.getByRole("radio", { name: "No initiative" })).toBeDisabled();
  await expect(main.getByRole("link", { name: "Packs for our team" })).toBeVisible();
  mock.slow = 0;
  await expect(place.getByRole("radio", { name: "No initiative" })).toBeEnabled();
  await expect(main.getByText(/^Changed while you were here/)).toHaveCount(0);
  await expect(move).toHaveAccessibleDescription("It is there already.");
  expect(orchard.sent().at(-1)).toMatchObject({ path: `/api/tasks/${id}/initiative`, body: { was: "i-handoff", initiativeId: "i-packs" } });
  expect(first.tasks).not.toContain(id);

  await place.getByRole("radio", { name: "No initiative" }).check();
  await main.getByRole("button", { name: "Take it out" }).click();
  await expect(main.getByRole("link", { name: "Packs for our team" })).toHaveCount(0);
  await expect(main.getByText("Put it into an initiative")).toBeVisible();
  await expect(move).toHaveAccessibleDescription("It is in no initiative.");
  // One that is completed while it is chosen is no choice any more.
  await place.getByRole("radio", { name: "Packs for our team" }).check();
  Object.assign(packs, { state: "completed", confirmedAt: "2026-12-22T10:00:00Z", confirmedBy: "Drew" });
  mock.changed([], ["prj-orchard"]);
  await expect(move).toHaveAccessibleDescription("Choose where it belongs.");
  await expect(place.getByRole("radio", { checked: true })).toHaveCount(0);
  const { body } = orchard.sent().at(-1)!;
  expect(body).toMatchObject({ was: "i-packs" });
  expect(body).not.toHaveProperty("initiativeId");

  task.initiativeId = "i-old";
  mock.initiatives.find((one) => one.id === "i-old")!.tasks.push(id);
  mock.changed([id], ["prj-orchard"]);
  await expect(main.getByText("is complete. Open that again first, then this task can be moved.")).toBeVisible();
  await expect(place).toHaveCount(0);

  // The Host moves no dropped task, so the page does not offer it.
  await page.goto(`${orchard.url}#/tasks/t-late`);
  await expect(main.getByText("Move it to another initiative")).toBeVisible();
  mock.task("t-late").stage = "dropped";
  mock.task("t-late").plan.dropped = { at: new Date().toISOString(), by: "Drew" };
  mock.changed(["t-late"], ["prj-orchard"]);
  await expect(main.getByRole("heading", { name: "This task is dropped" })).toBeVisible();
  await expect(main.getByText("Move it to another initiative")).toHaveCount(0);
});

test("what is accepted but not merged is on its way, and never called done or open", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("tasks/t-late");
  await expect(page.locator("#main header p").first()).toContainText("Build: result ready");
  Object.assign(mock.task("t-late"), { stage: "on_its_way" });
  const { phaseDetails } = mock.task("t-late");
  for (const phase of phaseDetails) phase.status = "done";
  phaseDetails.at(-1)!.result = { ...phaseDetails[0]!.result!, id: "res-late-r" };
  mock.changed(["t-late"], ["prj-orchard"]);
  await expect(page.locator("#main header p").first()).toContainText("Accepted, on its way");
  await page.goto(`${orchard.url}#/initiatives/i-handoff`);
  const main = page.getByRole("main");
  const row = main.getByRole("listitem").filter({ has: page.getByRole("link", { name: "Refuse late saves from a stopped worker" }) });
  await expect(row).toContainText("Accepted, on its way");
  await main.getByText("Complete it now").click();
  await expect(main).toContainText("One task is still open, and one task is accepted and still on the way:");
  await expect(main).toContainText("“Refuse late saves from a stopped worker” is accepted and not merged. Its result is kept.");
  await audit(page);
  await page.goto(`${orchard.url}#/work?state=working`);
  await expect(main.getByRole("listitem").filter({ hasText: "Refuse late saves" })).toContainText("Accepted, on its way");
  await expect(main).toContainText("1 of 9 done");
  mock.merged("t-late");
  await expect(main.getByRole("listitem").filter({ hasText: "Refuse late saves" })).toHaveCount(0);
  await expect(main).toContainText("2 of 9 done");
});

test("without the inbox an initiative says why it cannot be shown, and one with only dropped tasks says that", async ({ page, orchard }) => {
  const { mock } = orchard;
  await page.route("**/api/inbox", (route) => route.fulfill({ status: 403, json: { error: "forbidden", message: "The inbox cannot be read now." } }));
  await orchard.open("initiatives/i-handoff");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("This initiative cannot be shown");
  await expect(page.getByText("The inbox cannot be read now.")).toBeVisible();
  await page.unroute("**/api/inbox");
  mock.initiatives[0]!.state = "empty";
  for (const id of mock.initiatives[0]!.tasks) mock.task(id).stage = "dropped";
  await page.reload();
  await expect(page.getByRole("main")).toContainText("Everything in it was dropped");
  await expect(page.getByRole("main").getByRole("listitem")).toHaveCount(3);
});

test("reopening a phase in a completed initiative says that this opens the initiative again", async ({ page, orchard }) => {
  const { mock } = orchard;
  const one = mock.initiatives[0]!;
  Object.assign(one, { state: "completed", version: 3, confirmedAt: new Date().toISOString(), confirmedBy: "Drew" });
  await orchard.open("tasks/t-index?phase=t-index-review");
  const main = page.getByRole("main");
  await main.getByText("Reopen this phase").click();
  await expect(main.getByText(`Its initiative ${one.name} is complete. Reopening this phase opens it again.`)).toBeVisible();
  await main.getByLabel("What should change?").fill("Look at the last row again.");
  // Somebody opened it and completed it again.
  one.version = 5;
  mock.changed([], ["prj-orchard"]);
  await expect(main.getByText("Changed while you were here: the initiative that this opens again")).toBeVisible();
  await main.getByRole("button", { name: "I read what changed" }).click();
  await main.getByRole("button", { name: "Reopen Review" }).click();
  await expect(main.getByText("Reopen this phase")).toHaveCount(0);
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/phases/t-index-review/reopen", body: { opens: { id: "i-handoff", version: 5 } } });
  expect([one.state, one.version, mock.task("t-index").stage]).toEqual(["under_way", 6, "open"]);
});

test("a half-typed day is never lost without a word, and a text that is too long says so", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard/new-initiative");
  const create = page.getByRole("button", { name: "Create initiative" });
  await page.getByLabel("Name").fill("N".repeat(81));
  await page.getByLabel("Goal").fill("A goal");
  await page.getByLabel("Reached when").fill("One can see it");
  await expect(create).toHaveAccessibleDescription("The name has 81 characters. At most 80 are possible.");
  // The Host counts characters, and this one has two parts.
  await page.getByLabel("Name").fill("😀".repeat(80));
  await expect(create).toHaveAttribute("aria-disabled", "false");
  const day = page.getByLabel("Wanted by");
  await day.focus();
  await page.keyboard.type("03");
  await expect(create).toHaveAccessibleDescription("Finish the day or clear it.");
  await day.fill("");
  await expect(create).toHaveAttribute("aria-disabled", "false");

  await page.goto(`${orchard.url}#/initiatives/i-handoff/change`);
  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect(day).toHaveValue("2027-01-30");
  await day.focus();
  await page.keyboard.press("Backspace");
  await expect(save).toHaveAccessibleDescription("Finish the day or clear it.");
  await day.fill("2027-02-15");
  await expect(save).toHaveAttribute("aria-disabled", "false");
  await save.click();
  await expect(page.getByRole("main")).toContainText("15 February 2027");
  expect(orchard.sent().at(-1)!.body).toMatchObject({ wantedBy: "2027-02-15" });
});

test("while an initiative is sent its words are locked, and a lost answer to a change says once it was saved", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("projects/prj-orchard/new-initiative");
  const goal = page.getByLabel("Goal");
  await page.getByLabel("Name").fill("Only one of me");
  await goal.fill("A goal");
  await page.getByLabel("Reached when").fill("One can see it");
  mock.slow = 500;
  await page.getByRole("button", { name: "Create initiative" }).click();
  await expect(goal).toBeDisabled();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Only one of me");
  mock.slow = 0;

  await page.getByRole("link", { name: "Change it" }).click();
  await goal.evaluate((el: HTMLTextAreaElement) => { el.focus(); el.setSelectionRange(el.value.length, el.value.length); });
  // Also a space at the end stays while one types.
  await page.keyboard.type(" for all");
  await expect(goal).toHaveValue("A goal for all");
  mock.loseAnswers = true;
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("What you wrote is saved.")).toBeVisible();
  mock.loseAnswers = false;
  await expect(goal).toHaveValue("A goal for all");
  await expect(page.getByText("it is not known whether this happened")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveAccessibleDescription("Nothing is changed.");
  await audit(page);
  await goal.fill("A goal for most");
  await expect(page.getByText("What you wrote is saved.")).toHaveCount(0);

  // Somebody completes it meanwhile. The words stay in sight, and are there again once it is open.
  const one = mock.initiatives.at(-1)!;
  Object.assign(one, { state: "completed", confirmedAt: new Date().toISOString(), confirmedBy: "Drew", version: 3 });
  mock.changed([], ["prj-orchard"]);
  const yours = page.getByRole("region", { name: "What you wrote is not saved" });
  await expect(yours).toContainText("A goal for most");
  await audit(page);
  Object.assign(one, { state: "empty", version: 4 });
  delete one.confirmedAt;
  mock.changed([], ["prj-orchard"]);
  await expect(goal).toHaveValue("A goal for most");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("main")).toContainText("A goal for most");
});

test("the tasks of a project wait for the place of its initiatives, so nothing jumps", async ({ page, orchard }) => {
  let go = () => {};
  const free = new Promise<void>((done) => (go = done));
  await page.route("**/api/initiatives", async (route) => { await free; await route.continue(); });
  await orchard.open("projects/prj-pack");
  await expect(page.getByText("Loading tasks…")).toBeVisible();
  const tasks = page.getByRole("heading", { name: "Tasks", exact: true });
  const before = await tasks.boundingBox();
  go();
  await expect(page.getByRole("region", { name: "Initiatives" })).toContainText("None yet.");
  expect(await tasks.boundingBox()).toEqual(before);
});

test("a focused task row in all work keeps the focus when it moves to another initiative or group", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [first] = mock.initiatives;
  mock.initiatives.push({ ...structuredClone(first!), id: "i-packs", name: "Packs anyone can write", tasks: [], state: "empty" });
  await orchard.open("work");
  const from = page.getByRole("region", { name: first!.name });
  const to = page.getByRole("region", { name: "Packs anyone can write" });
  await from.getByRole("link", { name: "Refuse late saves from a stopped worker" }).focus();
  await page.evaluate(() => {
    (window as unknown as { __focuses: number }).__focuses = 0;
    document.addEventListener("focusin", () => { (window as unknown as { __focuses: number }).__focuses++; }, true);
  });
  first!.tasks = first!.tasks.filter((id) => id !== "t-late");
  mock.initiatives[1]!.tasks.push("t-late");
  mock.initiatives[1]!.state = "under_way";
  mock.task("t-late").initiativeId = "i-packs";
  mock.changed(["t-late"], ["prj-orchard"]);
  await expect(to.getByRole("link", { name: "Refuse late saves from a stopped worker" })).toBeFocused();
  expect(await page.evaluate(() => (window as unknown as { __focuses: number }).__focuses)).toBe(1);
  await expect(page.locator("p.unseen[role=status]")).toHaveText("");

  await page.getByRole("radio", { name: "By state" }).check();
  await page.getByRole("region", { name: "Under way" }).getByRole("link", { name: "Show who pays before every start" }).focus();
  await page.evaluate(() => { (window as unknown as { __focuses: number }).__focuses = 0; });
  mock.phase("t-pays-review")[0].status = "blocked";
  mock.changed(["t-pays"], ["prj-orchard"]);
  await expect(page.getByRole("region", { name: "Waiting" }).getByRole("link", { name: "Show who pays before every start" })).toBeFocused();
  expect(await page.evaluate(() => (window as unknown as { __focuses: number }).__focuses)).toBe(1);
  await expect(page.locator("p.unseen[role=status]")).toHaveText("");
});

test("a focused task row in all work hands focus to the heading when the filter no longer fits it", async ({ page, orchard }) => {
  await orchard.open("work?state=working");
  await page.getByRole("main").getByRole("link", { name: "Show who pays before every start" }).focus();
  orchard.mock.phase("t-pays-review")[0].status = "blocked";
  orchard.mock.changed(["t-pays"], ["prj-orchard"]);
  await expect(page.getByRole("main").getByRole("listitem")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1, name: "All work" })).toBeFocused();
});

test("keeping the focus in all work does not scroll the page and says nothing twice", async ({ page, orchard }) => {
  many(orchard.mock);
  await orchard.open("work?state=working");
  const middle = page.getByRole("main").locator("a[href='#/tasks/p15-2']");
  await middle.scrollIntoViewIfNeeded();
  await middle.focus();
  const before = await page.evaluate(() => window.scrollY);
  expect(before).toBeGreaterThan(0);
  await page.evaluate(() => {
    (window as unknown as { __focuses: number }).__focuses = 0;
    document.addEventListener("focusin", () => { (window as unknown as { __focuses: number }).__focuses++; }, true);
  });
  orchard.mock.phase("p15-2-review")[0].status = "blocked";
  orchard.mock.changed(["p15-2"], ["p15"]);
  await expect(page.getByRole("main").locator("a[href='#/tasks/p16-4']")).toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBe(before);
  expect(await page.evaluate(() => (window as unknown as { __focuses: number }).__focuses)).toBe(1);
  await expect(page.locator("p.unseen[role=status]")).toHaveText("");
});

test("moving a task in all work does not take the focus from elsewhere or after the owner moves it", async ({ page, orchard }) => {
  await orchard.open("work?state=working");
  const radio = page.getByRole("radio", { name: "Under way" });
  await radio.focus();
  orchard.mock.phase("t-pays-review")[0].status = "blocked";
  orchard.mock.changed(["t-pays"], ["prj-orchard"]);
  await expect(page.getByRole("main").getByRole("listitem")).toHaveCount(0);
  await page.waitForTimeout(150);
  await expect(radio).toBeFocused();

  orchard.mock.phase("t-pays-review")[0].status = "working";
  orchard.mock.changed(["t-pays"], ["prj-orchard"]);
  const row = page.getByRole("main").locator("a[href='#/tasks/t-pays']");
  await expect(row).toBeVisible();
  await row.focus();
  await page.evaluate(() => {
    const main = document.getElementById("main")!;
    const target = main.querySelector<HTMLElement>("input[type=radio][value=working]")!;
    const observer = new MutationObserver(() => {
      if (!main.querySelector("a[href='#/tasks/t-pays']")) {
        observer.disconnect();
        target.focus();
      }
    });
    observer.observe(main, { childList: true, subtree: true });
  });
  orchard.mock.phase("t-pays-review")[0].status = "blocked";
  orchard.mock.changed(["t-pays"], ["prj-orchard"]);
  await expect(page.getByRole("main").getByRole("listitem")).toHaveCount(0);
  await page.waitForTimeout(150);
  await expect(radio).toBeFocused();
});

test("an all work row that only changes its text or sign keeps focus without refocusing", async ({ page, orchard }) => {
  await orchard.open("work");
  const row = page.getByRole("main").locator("a[href='#/tasks/t-pays']");
  await row.focus();
  await page.evaluate(() => {
    (window as unknown as { __focuses: number }).__focuses = 0;
    document.addEventListener("focusin", () => { (window as unknown as { __focuses: number }).__focuses++; }, true);
  });
  orchard.mock.task("t-pays").title = "Show who pays first";
  orchard.mock.phase("t-pays-review")[0].status = "blocked";
  orchard.mock.changed(["t-pays"], ["prj-orchard"]);
  await expect(row).toHaveText("Show who pays first");
  await expect(row).toBeFocused();
  await page.waitForTimeout(150);
  expect(await page.evaluate(() => (window as unknown as { __focuses: number }).__focuses)).toBe(0);
});

test("mouse and touch interactions in all work are unchanged when tasks move", async ({ page, orchard }) => {
  await orchard.open("work");
  const row = page.getByRole("main").locator("a[href='#/tasks/t-pays']");
  await row.focus();
  const done = page.getByRole("radio", { name: "Done" });
  await done.click();
  await expect(row).toHaveCount(0);
  await page.waitForTimeout(150);
  await expect(done).toBeFocused();
  await page.getByRole("radio", { name: "All" }).click();
  await row.click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Show who pays before every start");
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
});

test("All work prefers the next neighbor on ties and Tab continues from there", async ({ page, orchard }) => {
  many(orchard.mock, 2, 8);
  await orchard.open("work?state=working");
  const rows = page.getByRole("main").locator("a[data-task]");
  await expect(rows).toHaveCount(6);
  const ids = await rows.evaluateAll((links) => links.map((link) => link.getAttribute("data-task")!));
  await rows.nth(1).focus();
  const block = (id: string) => {
    orchard.mock.phase(`${id}-review`)[0].status = "blocked";
    orchard.mock.changed([id], [id.split("-")[0]!]);
  };
  block(ids[1]!);
  await expect(rows.nth(1)).toHaveAttribute("data-task", ids[2]!);
  await expect(rows.nth(1)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(rows.nth(2)).toBeFocused();
  await rows.last().focus();
  block(ids[5]!);
  await expect(rows.last()).toHaveAttribute("data-task", ids[4]!);
  await expect(rows.last()).toBeFocused();
});

import { many } from "../../mock/many.ts";
import { related } from "../../mock/related.ts";
import type { Locator, Page } from "@playwright/test";
import { audit, expect, needsYou, sidebar, test } from "./orchard.ts";

/** Chooses one row of the list of initiatives. */
async function narrow(page: Page, to: string | RegExp): Promise<void> {
  await page.getByRole("button", { name: "Initiative: " }).click();
  await page.getByRole("menu", { name: "Initiative: " }).getByRole("menuitemradio", { name: to, exact: true }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
}

const phone = () => test.info().project.name === "phone";
const main = (page: Page) => page.getByRole("main");
const rows = (page: Page) => main(page).getByRole("listitem");
const row = (page: Page, title: string) => rows(page).filter({ hasText: title });
const group = (page: Page, name: string) => main(page).getByRole("region", { name: new RegExp(`^${name}`) });
const names = (of: Locator) => of.locator("a[data-task]");

test("all work lists every task by what it is at, and says what each one needs or does", async ({ page, orchard }) => {
  await orchard.open();
  await (await sidebar(page)).getByRole("link", { name: "All work" }).click();
  const title = page.getByRole("heading", { level: 1 });
  await expect(title).toHaveText("All work");
  await expect(title).toBeFocused();
  await expect(main(page).getByRole("heading", { level: 2 })).toHaveText(["Needs you 7", "Being worked on 2", "Done 1"]);
  await expect(rows(page)).toHaveCount(10);
  await expect(row(page, "Keep unfinished edits")).toContainText("Question: How long should set-aside edits be kept?");
  await expect(row(page, "Refuse late saves")).toContainText("Result: Late saves are refused");
  await expect(row(page, "Write the first-run guide")).toContainText("Design: Read it and approve it");
  await expect(row(page, "Say when a council is worth it")).toContainText("Engineering pack");
  // The Lead looks at that one, so it needs nothing from the owner.
  await expect(group(page, "Being worked on")).toContainText("The Lead looks at its question");
  await expect(row(page, "Show who pays").getByRole("img", { name: "Build: done, Review: working, Merged: not yet" })).toBeVisible({ visible: !phone() });
  await audit(page);
});

test("what needs the owner stands in the order of Home, and the rest by priority", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.home.own.set("t-names", "urgent");
  mock.home.own.set("t-council", "urgent");
  await orchard.open();
  await needsYou(page, 8);
  const home = await page.getByRole("table", { name: "Needs you" }).getByRole("link").allTextContents();
  const order = [...new Set(home.map((name) => name.replace(/^[^:]+: /, "")))];
  await page.goto(`${orchard.url}#/work`);
  await expect(names(group(page, "Needs you"))).toHaveText(order);
  await expect(names(group(page, "Being worked on"))).toHaveText(["Name branches the same way everywhere", "Show who pays before every start"]);
  await expect(row(page, "Name branches")).toContainText("Urgent");
});

test("what waits says for what, and with a merge or a flag also until when", async ({ page, orchard }) => {
  related(orchard.mock);
  await orchard.open("projects/prj-orchard");
  await expect(row(page, "Book for a group")).toContainText("After “Hold a place while someone pays”");
  await expect(row(page, "Book a whole course")).toContainText(/After “.+” and 2 more/);
  await expect(row(page, "Remind people")).toContainText("After “Renew monthly passes automatically” is merged");
});

test("a list of new tasks stands with what needs the owner, on the page of its project too", async ({ page, orchard }) => {
  orchard.mock.propose("prj-pack");
  await orchard.open("projects/prj-pack");
  await expect(group(page, "Needs you").getByRole("listitem")).toHaveCount(2);
  await group(page, "Needs you").getByRole("link", { name: "New tasks from the Lead" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/New tasks/);
});

test("each place keeps the view that the owner chose there", async ({ page, orchard }) => {
  related(orchard.mock);
  await orchard.open("work");
  const view = (name: string) => page.getByRole("radiogroup", { name: "View" }).getByRole("radio", { name });
  await expect(view("List")).toBeChecked();
  await view("Board").check();
  await page.goto(`${orchard.url}#/projects/prj-orchard`);
  await expect(view("List")).toBeChecked();
  await view("Dependencies").check();
  await page.goto(`${orchard.url}#/initiatives/i-renew`);
  await expect(view("List")).toBeChecked();
  await page.reload();
  await page.goto(`${orchard.url}#/work`);
  await expect(view("Board")).toBeChecked();
  await page.goto(`${orchard.url}#/projects/prj-orchard`);
  await expect(view("Dependencies")).toBeChecked();
});

test("the dependencies stand in an area for each initiative, from left to right", async ({ page, orchard }) => {
  related(orchard.mock);
  await orchard.open("projects/prj-orchard");
  await page.getByRole("radio", { name: "Dependencies" }).check();
  await expect(main(page).getByRole("heading", { level: 2 })).toHaveText(["Book in under a minute", "Passes renew by themselves", "Nobody waits at the front desk", "Without an initiative"]);
  const book = main(page).getByRole("region", { name: "Book in under a minute" });
  const left = async (name: string) => (await book.getByRole("listitem").filter({ has: page.getByRole("link", { name, exact: true }) }).boundingBox())!.x;
  const [home, hold, all, course] = [await left("Remember the home gym"), await left("Hold a place while someone pays"), await left("Book for a group of friends"), await left("Book a whole course at once")];
  expect(home).toBeLessThan(hold);
  expect(hold).toBeLessThan(all);
  expect(all).toBeLessThan(course);
  // What is missing in another area stands here too, and what waits for more than its end looks different.
  await expect(book.getByRole("listitem").filter({ hasText: "Right time zone" })).toContainText("Without an initiative");
  await expect(book.locator("path[data-tie=flag]")).toHaveCount(1);
  await expect(main(page).getByRole("region", { name: "Passes renew" }).locator("path[data-tie=merge]")).toHaveCount(1);
  await expect(book.locator("path[data-tie=over]")).toHaveCount(1);
  // “Hold a place” to the course says nothing that its way over the group does not say.
  await expect(book.locator("path")).toHaveCount(6);
  await audit(page);
  // To a screen reader it is a list, which says in words what the lines say.
  await expect(book.getByRole("listitem").filter({ has: page.getByRole("link", { name: "Book for a group of friends", exact: true }) })).toContainText("Waits. Waits for “Hold a place while someone pays”.");
  const link = book.getByRole("link", { name: "Book for a group of friends", exact: true });
  await link.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Book for a group of friends");
});

test("what is done and holds up nothing is only a number among the dependencies", async ({ page, orchard }) => {
  const { mock } = orchard;
  related(mock);
  for (const id of ["k-group", "k-course", "k-search", "k-zone", "k-qr"]) Object.assign(mock.task(id), { stage: "done", waits: [], initiativeId: undefined });
  await orchard.open("projects/prj-orchard");
  await page.getByRole("radio", { name: "Dependencies" }).check();
  const none = main(page).getByRole("region", { name: "Without an initiative" });
  await expect(none.getByRole("link")).toHaveCount(0);
  await none.getByText("5 done").click();
  await none.getByRole("link", { name: "Check in with a QR code" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Check in with a QR code");
});

test("the board has a column for each group, and nothing on it can be dragged", async ({ page, orchard }) => {
  await orchard.open("work");
  await page.getByRole("radio", { name: "Board" }).check();
  await expect(main(page).getByRole("heading", { level: 2 })).toHaveText(["Needs you 7", "Being worked on 2", "On its way 0", "Waits 0", "Done 1"]);
  await expect(rows(page)).toHaveCount(10);
  await expect(main(page).locator("[draggable]")).toHaveCount(0);
  await audit(page);
  await rows(page).getByRole("link", { name: "Write the first-run guide" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Write the first-run guide");
});

test("the work can be narrowed to one initiative or to none, and Back finds it again", async ({ page, orchard }) => {
  await orchard.open("work");
  const choice = page.getByRole("button", { name: "Initiative: " });
  await narrow(page, /^Nothing is lost when a worker stops ?Orchard$/);
  await expect(rows(page)).toHaveCount(3);
  await expect(main(page).getByRole("status").first()).toHaveText("3 tasks");
  await expect(choice).toBeFocused();
  // Every view shows the same tasks.
  await page.getByRole("radio", { name: "Board" }).check();
  await expect(rows(page)).toHaveCount(3);
  await names(main(page)).first().click();
  await page.goBack();
  await expect(choice).toHaveText("Nothing is lost when a worker stops");
  await expect(rows(page)).toHaveCount(3);
  await narrow(page, "Without an initiative");
  await expect(rows(page)).toHaveCount(7);
  await page.goto(`${orchard.url}#/work?initiative=gone`);
  await expect(rows(page)).toHaveCount(10);
  // It could once be narrowed to a project, which has its own page.
  await page.goto(`${orchard.url}#/work?project=prj-orchard&initiative=i-handoff&state=needs`);
  await expect(page).toHaveURL(/#\/projects\/prj-orchard\?initiative=i-handoff$/);
  await expect(rows(page)).toHaveCount(3);
  await page.getByRole("link", { name: "Its page" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Nothing is lost when a worker stops");
});

test("two initiatives of the same name can be told apart", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [one] = mock.initiatives;
  const name = one!.name;
  mock.initiatives.push({ ...one!, id: "i-pack", projectId: "prj-pack", tasks: ["t-council"] }, { ...one!, id: "i-old", tasks: [], state: "completed", confirmedAt: "2026-07-01T09:00:00.000Z" });
  mock.task("t-council").initiativeId = "i-pack";
  await orchard.open("work");
  await page.getByRole("button", { name: "Initiative: " }).click();
  const all = page.getByRole("menuitemradio");
  await expect(all).toHaveText(["Every initiative", `${name} Orchard`, `${name} Orchard, complete`, `${name} Engineering pack`, "Without an initiative"]);
  await all.nth(3).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(rows(page)).toHaveText(/Say when a council is worth it/);
  await expect(page.getByRole("button", { name: "Initiative: " })).toHaveAccessibleName(`Initiative: ${name}, Engineering pack`);
  await audit(page);
  // Inside one project its name says nothing.
  await page.goto(`${orchard.url}#/projects/prj-orchard`);
  await page.getByRole("button", { name: "Initiative: " }).click();
  await expect(all).toHaveText(["Every initiative", name, `${name} Complete`, "Without an initiative"]);
  await all.nth(2).click();
  await main(page).getByRole("link", { name: "Show every initiative" }).click();
  await expect(rows(page)).toHaveCount(9);
});

test("without a task there is nothing to narrow to an initiative", async ({ page, orchard }) => {
  orchard.mock.world.tasks.length = 0;
  await orchard.open("work");
  await expect(main(page).getByText("No tasks yet.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Initiative: " })).toHaveCount(0);
});

test("no task is listed before it is known where, and without the initiatives the rest is still there", async ({ page, orchard }) => {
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
  if (!phone()) await expect(page.getByRole("navigation", { name: "Orchard" }).getByRole("link", { name: /^Home/ })).toContainText("8");
  await expect(page.getByText("Loading the work…")).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  go();
  await expect(rows(page)).toHaveCount(10);
});

test("only what needs the owner is amber", async ({ page, orchard }) => {
  await orchard.open("work");
  await page.getByRole("radio", { name: "Board" }).check();
  const dots = (title: string) => row(page, title).getByRole("img").locator("span").evaluateAll((all) => all.map((one) => /border-(\w+)/.exec(one.className)![1]));
  await expect(row(page, "Show who pays")).toBeVisible();
  expect(await dots("Refuse late saves")).toEqual(["needs", "input", "input"]);
  expect(await dots("Show who pays")).toEqual(["done", "working", "input"]);
  // Its phase asks something, but the Lead looks at that.
  expect(await dots("Name branches the same way")).toEqual(["input", "input", "input"]);
});

test("a task moves when its state changes, and nothing says that the owner has to act", async ({ page, orchard }) => {
  await orchard.open("work");
  await expect(group(page, "Being worked on")).toContainText("Show who pays");
  const link = row(page, "Show who pays").getByRole("link");
  await link.focus();
  const [phase] = orchard.mock.phase("t-pays-review");
  phase.status = "blocked";
  orchard.mock.changed();
  await expect(group(page, "Waits")).toContainText("Show who pays");
  await expect(link).toBeFocused();
  await expect(group(page, "Being worked on")).not.toContainText("Show who pays");
});

test("1200 tasks can be read and used", async ({ page, orchard }) => {
  many(orchard.mock, 30, 40, 2);
  await orchard.open("work");
  await expect(main(page).getByRole("status").first()).toHaveText("1200 tasks");
  // What is long over is one tap away, and stays there after Back.
  const done = group(page, "Done");
  await expect(done.getByRole("listitem")).toHaveCount(10);
  await audit(page);
  await done.getByRole("button", { name: /^\d+ more$/ }).click();
  const last = rows(page).last();
  await last.scrollIntoViewIfNeeded();
  const there = await page.evaluate(() => scrollY);
  await last.getByRole("link").click();
  await expect(page.getByRole("heading", { level: 1 })).not.toHaveText("All work");
  await page.goBack();
  await expect(last).toBeInViewport();
  expect(Math.abs(await page.evaluate(() => scrollY) - there)).toBeLessThan(200);
  for (const view of ["Board", "Dependencies"]) {
    await page.getByRole("radio", { name: view }).check();
    await expect(names(main(page)).first()).toBeVisible();
  }
  await page.goto(`${orchard.url}#/needs-you`);
  await needsYou(page, 60);
  await audit(page);
});

test("the names in a filter keep the marks of hidden characters and their direction", async ({ page, orchard }) => {
  const [one] = orchard.mock.initiatives;
  orchard.mock.initiatives.push({ ...one!, id: "i-ar", name: "تطبيق المواعيد", tasks: [] });
  one!.name = "Orch\u202Eard";
  await orchard.open("work");
  await page.getByRole("button", { name: "Initiative: " }).click();
  const all = page.getByRole("menuitemradio");
  await expect(all.nth(1).locator(".mark")).toHaveCount(1);
  await expect(all.nth(2).locator(".inert").first()).toHaveCSS("direction", "rtl");
  await all.nth(1).click();
  const filter = page.getByRole("button", { name: "Initiative: " });
  await expect(filter.locator(".mark")).toHaveCount(1);
  expect(await filter.getAttribute("aria-label")).not.toContain("\u202E");
});

test("with nothing to do the page says where the rest is", async ({ page, orchard }) => {
  orchard.mock.world.tasks = orchard.mock.world.tasks.filter((task) => task.id === "t-pays");
  await orchard.open();
  await needsYou(page, 0);
  await expect(page.getByRole("table", { name: "Needs you" })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "What should be done?" })).toBeVisible();
  await expect(page.getByRole("table", { name: "Being worked on" }).getByRole("link")).toHaveText("Show who pays before every start");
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
  await needsYou(page, 6);
  initiative!.state = "asks";
  mock.changed();
  await needsYou(page, 7);
  await expect((await sidebar(page)).getByRole("link", { name: /^Home/ })).toContainText("7");
  if (phone()) await page.keyboard.press("Escape");
  // It holds up nothing, so it comes last.
  await page.getByRole("table", { name: "Needs you" }).getByRole("row").last().getByRole("link", { name: /^Initiative: / }).click();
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

test("a message that waits for the Lead needs the owner, who starts it beside the list", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open();
  await needsYou(page, 8);
  mock.leftForLead("prj-pack", "Is the review skill still too long?");
  await needsYou(page, 9);
  await expect((await sidebar(page)).getByRole("link", { name: /^Home/ })).toContainText("9");
  if (phone()) await page.keyboard.press("Escape");
  await page.getByRole("table", { name: "Needs you" }).getByRole("link", { name: "Lead: Your message to the Lead waits" }).click();
  await expect(page.getByText("Is the review skill still too long?")).toBeVisible();
  await page.getByRole("button", { name: "Start the Lead" }).click();
  await expect.poll(() => orchard.sent().at(-1)).toMatchObject({ path: "/api/projects/prj-pack/lead/messages", body: { accountId: "acc-claude", newest: 1 } });
  if (phone()) await page.goBack();
  await needsYou(page, 8);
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

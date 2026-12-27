import type { Page } from "@playwright/test";
import { many } from "../../mock/many.ts";
import { audit, expect, needsYou, newThings, sidebar, test } from "./orchard.ts";

const phone = () => test.info().project.name === "phone";
const title = (page: Page) => page.getByRole("heading", { level: 1 });

for (const colorScheme of ["light", "dark"] as const) {
  test(`the sidebar can be read, named and touched, ${colorScheme}`, async ({ page, orchard }) => {
    await page.emulateMedia({ colorScheme });
    await orchard.open("tasks/t-index");
    const nav = await sidebar(page);
    await expect(nav.getByRole("link", { name: "List every journey in one index" })).toBeVisible();
    await audit(page);
  });
}

test("what needs you is listed, and what is quiet is folded into one row that counts it, unless it is a single task", async ({ page, orchard }) => {
  await orchard.open();
  const nav = await sidebar(page);
  await expect(nav.getByRole("link", { name: /^Home/ })).toHaveText("Home8");
  const project = nav.getByRole("listitem").filter({ has: page.getByRole("link", { name: "Orchard", exact: true }) });
  await expect(project.getByRole("link")).toHaveText([
    "Orchard", "Write the first-run guide, design to approve", "Keep long logs readable, ready to start",
    "Replay an approval after a restart, question",
    "Package skills without their drafts, stopped",
    // Its initiatives come after what belongs to none.
    "Nothing is lost when a worker stops1 of 3 tasks done", "Keep unfinished edits when a worker stops, question", "Refuse late saves from a stopped worker, result ready",
    // A row that says "1 more task" would take the place of the task itself.
    "List every journey in one index, done",
  ]);
  const fold = project.locator("button[data-fold]");
  await expect(fold).toHaveText("2 more tasks · 1 working of Orchard");
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await expect(fold).toHaveAttribute("title", "1 working, 1 waiting");
});

test("a fold opens by keyboard and stays as it is while things change", async ({ page, orchard }) => {
  await orchard.open();
  const nav = await sidebar(page);
  const fold = nav.locator("button[data-fold=prj-orchard]");
  const task = nav.getByRole("link", { name: /, working$/ });
  await expect(fold).toHaveText(/^2 more tasks · 1 working/);
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await expect(task).toHaveCount(0);
  await fold.focus();
  await page.keyboard.press("Enter");
  await expect(nav.getByRole("list", { name: "More tasks" }).getByRole("link", { name: /, (working|waiting)$/ })).toHaveCount(2);
  await expect(fold).toHaveText(/^Show fewer/);
  await expect(fold).toHaveAttribute("aria-expanded", "true");
  orchard.mock.world.projects.find((p) => p.id === "prj-orchard")!.name = "Orchard two";
  orchard.mock.changed();
  await expect(nav.getByRole("link", { name: "Orchard two" })).toBeVisible();
  await expect(task).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(task).toHaveCount(0);
});

test("what opens is unfolded, marked and in sight, from any page", async ({ page, orchard }) => {
  many(orchard.mock);
  const open = async (address: string) => {
    await page.goto(`${orchard.url}#/${address}`);
    const nav = await sidebar(page);
    const row = nav.locator("[aria-current]");
    await expect(row).toHaveCount(1);
    await expect(row).toHaveAttribute("href", `#/${address}`);
    await expect(row).toBeInViewport({ ratio: 1 });
    // The bar below the list does not hide it either.
    expect(await row.evaluate((el) => { const box = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(box.left + 30, box.top + box.height / 2)); })).toBe(true);
    if (phone()) await page.keyboard.press("Escape");
    return nav;
  };
  await orchard.open();
  await open("tasks/p29-39");
  await open("projects/p0");
  await open("tasks/p14-20");
  await open("tasks/p3-3");
  await page.goBack();
  await expect(title(page)).toContainText("15.21");
  await expect((await sidebar(page)).locator("[aria-current]")).toHaveAttribute("href", "#/tasks/p14-20");
  await expect((await sidebar(page)).locator("[aria-current]")).toBeInViewport();
});

test("a task that is open moves with its state, and can be folded away", async ({ page, orchard }) => {
  await orchard.open("tasks/t-pays");
  const nav = await sidebar(page);
  const row = nav.locator("a[aria-current]");
  await expect(row).toHaveAccessibleName(/, working$/);
  const fold = nav.locator("button[data-fold=prj-orchard]");
  await fold.click();
  await expect(row).toHaveCount(0);
  await expect(fold).toHaveAttribute("aria-current", "true");
  orchard.mock.changed();
  await expect(row).toHaveCount(0);
  const { phaseDetails } = orchard.mock.task("t-pays");
  for (const phase of phaseDetails) phase.status = "done";
  phaseDetails.at(-1)!.result = { ...phaseDetails[0]!.result!, id: "res-pays-r" };
  orchard.mock.task("t-pays").stage = "on_its_way";
  orchard.mock.changed();
  await expect(row).toHaveAccessibleName(/, accepted, not finished yet$/);
  // It opened the fold again, and stands where its state belongs.
  const listed = nav.getByRole("list", { name: "More tasks" }).getByRole("link");
  await expect(listed).toHaveCount(2);
  await expect(listed.first()).toHaveAttribute("aria-current", "page");
  orchard.mock.merged("t-pays");
  await expect(row).toHaveAccessibleName(/, done$/);
  // What waits comes before what is done.
  await expect(listed).toHaveCount(2);
  await expect(listed.first()).toHaveAccessibleName(/, waiting$/);
});

test("thirty projects with forty tasks each stay usable, with long names and in other scripts", async ({ page, orchard }) => {
  many(orchard.mock);
  await orchard.open("tasks/p2-20");
  const nav = await sidebar(page);
  await expect(nav.locator("button[data-fold]").filter({ hasText: "38 more tasks · 3 working" })).toHaveCount(29);
  await expect(nav.locator("button[data-fold]:not([data-fold^=threads])").first()).toHaveAttribute("title", "3 working, 2 waiting, 33 done");
  await expect(nav.getByRole("list", { name: "More tasks" }).getByRole("link")).toHaveCount(38);
  // Every row is one line inside the sidebar.
  const wrong = await nav.evaluate((el) => {
    const { right } = el.getBoundingClientRect();
    return [...el.querySelectorAll("a, button")].filter((row) => row.getBoundingClientRect().right > right || row.getBoundingClientRect().height > 46).map((row) => row.textContent);
  });
  expect(wrong).toEqual([]);
  // A name from right to left is cut off at its own end.
  const arabic = nav.getByRole("link", { name: /^تطبيق/ }).locator(".inert");
  await expect(arabic).toHaveCSS("direction", "rtl");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("back and forward go through Orchard and never out of it, and stand only where the browser has none", async ({ page, orchard }) => {
  await orchard.open("tasks/t-late");
  await expect((await sidebar(page)).getByRole("button", { name: "Back", exact: true })).toHaveCount(0);
  // No browser under test can stand in for the installed app here.
  await page.addInitScript(() => {
    const real = window.matchMedia.bind(window);
    window.matchMedia = (query) => real(query.replace("(display-mode: browser)", "not all"));
  });
  await page.reload();
  if (phone()) await page.keyboard.press("Escape");
  await orchard.open("tasks/t-late");
  await expect(title(page)).toHaveText("Refuse late saves from a stopped worker");
  const button = async (name: string) => (await sidebar(page)).getByRole("button", { name, exact: true });
  await page.goto(`${orchard.url}#/settings`);
  await expect(await button("Forward")).toHaveAttribute("aria-disabled", "true");
  await (await button("Back")).click();
  await expect(title(page)).toHaveText("Refuse late saves from a stopped worker");
  await page.reload();
  await expect(await button("Forward")).not.toHaveAttribute("aria-disabled", "true");
  await (await button("Forward")).click();
  await expect(title(page)).toHaveText("Settings");
  await expect(await button("Forward")).toHaveAttribute("aria-disabled", "true");
  for (let i = 0; i < 9 && await (await button("Back")).getAttribute("aria-disabled") !== "true"; i++) {
    const before = page.url();
    await (await button("Back")).click();
    await expect.poll(() => page.url()).not.toBe(before);
  }
  if (phone()) await page.keyboard.press("Escape");
  await needsYou(page, 8);
  expect(page.url()).toBe(orchard.url);
});

test("what is written in the form for a task can go to another project", async ({ page, orchard }) => {
  await orchard.open("projects/prj-pack/write");
  await expect(title(page)).toHaveText("Write a task");
  const project = page.getByLabel("Project", { exact: true });
  await expect(project).toHaveValue("prj-pack");
  await page.getByLabel("Title").fill("Quiet hours");
  await page.getByLabel("Title").press("Alt+KeyN");
  await expect(project).toHaveValue("prj-pack");
  await project.focus();
  await project.selectOption({ label: "Orchard" });
  await expect(page).toHaveURL(/#\/projects\/prj-orchard\/write$/);
  await expect(page.getByLabel("Title")).toHaveValue("Quiet hours");
  await expect(project).toBeFocused();

  // Words that are already there are not lost.
  await page.goto(`${orchard.url}#/projects/prj-pack/write`);
  await expect(page.getByLabel("Title")).toHaveValue("");
  await page.getByLabel("Title").fill("Another one");
  await project.selectOption({ label: "Orchard" });
  await expect(page.getByLabel("Title")).toHaveValue("Quiet hours");
  await project.selectOption({ label: "Engineering pack" });
  await expect(page.getByLabel("Title")).toHaveValue("Another one");
  // Words that were deleted again are none.
  await page.getByLabel("Title").fill("");
  await project.selectOption({ label: "Orchard" });
  await project.selectOption({ label: "Engineering pack" });
  await expect(page.getByLabel("Title")).toHaveValue("Quiet hours");
  // A link leads to a new page, also to the project that was picked before.
  await page.goto(`${orchard.url}#/projects/prj-orchard/write`);
  await expect(title(page)).toBeFocused();
  await page.goto(`${orchard.url}#/projects/prj-pack/write`);
  await expect(title(page)).toBeFocused();
  expect(orchard.sent()).toEqual([]);
});

test("the key for a new task does nothing behind something that covers the page", async ({ page, orchard }) => {
  await orchard.open("tasks/t-late?show=design");
  // Until the projects are here the key does nothing anywhere. The title can be there before.
  await expect((await newThings(page)).getByRole("menuitem", { name: "Task" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Alt+KeyN");
  // Also in the moment before the focus is inside.
  await page.evaluate(() => document.body.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyN", altKey: true, bubbles: true })));
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(title(page)).toHaveText("Refuse late saves from a stopped worker");
  await page.keyboard.press("Alt+KeyN");
  await expect(title(page)).toHaveText("New task");
});

test.describe("while a page loads", () => {
  // A request can go past `page.route` while the service worker takes the page over.
  test.use({ serviceWorkers: "block" });

  test("on a phone nothing stands for a moment where a page puts its own bar", async ({ page, orchard }) => {
    test.skip(!phone(), "Elsewhere both have room.");
    let free = () => undefined as void;
    const late = new Promise<void>((resolve) => { free = resolve; });
    await page.route("**/api/tasks/t-late", async (route) => { await late; await route.continue(); });
    await orchard.open("settings");
    const bar = page.getByRole("banner");
    await expect(bar.getByRole("button", { name: "New", exact: true })).toBeVisible();
    await page.goto(`${orchard.url}#/tasks/t-late`);
    await expect(bar.getByText("Settings")).toHaveCount(0);
    await expect(bar.getByRole("button", { name: /^(New|Search)$/ })).toHaveCount(0);
    free();
    await expect(bar.getByRole("button", { name: "More about this task" })).toBeVisible();
    await expect(bar.getByRole("button", { name: /^(New|Search)$/ })).toHaveCount(0);
  });
});

test("without a project there is no way to a task yet", async ({ page, orchard }) => {
  Object.assign(orchard.mock.world, { projects: [], tasks: [] });
  orchard.mock.world.threads.length = 0;
  await orchard.open();
  const nav = await sidebar(page);
  await expect(nav.getByRole("link", { name: "Add a project" })).toBeVisible();
  await expect(nav.getByRole("link")).toHaveText(["Orchard", "Home", "All work", "New thread", "Add a project", "Settings"]);
  if (phone()) await page.keyboard.press("Escape");
  await expect((await newThings(page)).getByRole("menuitem")).toHaveText(["Thread", "Project"]);
});

test("a new task from Home goes to a project whose Lead can begin", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.project("prj-pack").lead = structuredClone(mock.project("prj-orchard").lead)!;
  mock.project("prj-orchard").paused = { number: 1, at: new Date().toISOString(), by: "Drew", goesOn: [] };
  await orchard.open("");
  await (await sidebar(page)).getByRole("button", { name: "New", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: /^Task/ })).toHaveAttribute("href", "#/projects/prj-pack/new");
});

test("each initiative stands under its project with its tasks, and leaves the sidebar once it is complete", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [one] = mock.initiatives;
  let go = () => {};
  const free = new Promise<void>((done) => (go = done));
  await page.route("**/api/initiatives", async (route) => { await free; await route.continue(); });
  await orchard.open("tasks/t-index");
  const nav = await sidebar(page);
  // What needs the owner is listed already, under its project. A quiet one waits until it is known where, or it would jump.
  await expect(nav.getByRole("link", { name: /^Refuse late saves from a stopped worker ?, result ready$/ })).toBeVisible();
  await expect(nav.locator("a[href^='#/initiatives/']")).toHaveCount(0);
  await expect(nav.locator("button[data-fold]")).toHaveCount(0);
  go();
  const row = nav.getByRole("link", { name: /^Nothing is lost when a worker stops/ });
  await expect(row).toHaveAccessibleName("Nothing is lost when a worker stops 1 of 3 tasks done");
  const its = nav.locator("li:has(> a[href='#/initiatives/i-handoff'])");
  // It stands there, and nothing opens at the project.
  await expect(its.getByRole("link", { name: /, done$/ })).toHaveAttribute("aria-current", "page");
  await expect(nav.locator("button[data-fold]")).toHaveAttribute("aria-expanded", "false");
  await expect(nav.getByRole("list", { name: "More tasks" })).toHaveCount(0);
  await audit(page);
  await row.click();
  await expect(title(page)).toHaveText("Nothing is lost when a worker stops");
  await expect((await sidebar(page)).locator("[aria-current=page]")).toHaveAttribute("href", "#/initiatives/i-handoff");
  // What is on its way is not done yet.
  mock.task("t-late").stage = "on_its_way";
  for (const phase of mock.task("t-late").phaseDetails) phase.status = "done";
  mock.changed();
  await expect(its.locator("button[data-fold]")).toHaveAttribute("title", "1 accepted, not finished yet, 1 done");
  await expect(row).toHaveAccessibleName("Nothing is lost when a worker stops 1 of 3 tasks done");
  mock.task("t-late").stage = "done";
  mock.changed();
  await expect(row).toHaveAccessibleName("Nothing is lost when a worker stops 2 of 3 tasks done");
  // Dropped tasks count for nothing, and nothing is open any more.
  for (const id of ["t-aside", "t-late"]) mock.task(id).stage = "dropped";
  one!.state = "asks";
  mock.changed();
  await expect(row).toHaveAccessibleName(/^Nothing is lost when a worker stops ?, ready to complete$/);
  await expect(page.locator("main")).toContainText("1 of 1 task done");
  one!.state = "completed";
  one!.confirmedAt = new Date().toISOString();
  mock.changed();
  await expect(row).toHaveCount(0);
  await expect(nav.locator("a[href^='#/tasks/t-index']")).toHaveCount(0);
  // Its page is still open, so the project it belongs to is marked.
  await expect(nav.locator("[aria-current]")).toHaveText("Orchard");
  if (phone()) await page.keyboard.press("Escape");
  await page.getByRole("main").getByRole("button", { name: "1 done, 2 dropped" }).click();
  await page.getByRole("main").getByRole("link", { name: /^List every journey/ }).click();
  await expect((await sidebar(page)).locator("[aria-current]")).toHaveText("Orchard");
});

test("many initiatives stay usable, and without their list each task stands under its project", async ({ page, orchard }) => {
  many(orchard.mock, 30, 40, 3);
  await orchard.open("tasks/p2-22");
  const nav = await sidebar(page);
  await expect(nav.locator("a[href^='#/initiatives/']")).toHaveCount(90);
  const row = nav.locator("[aria-current]");
  await expect(row).toHaveAttribute("href", "#/tasks/p2-22");
  await expect(row).toBeInViewport({ ratio: 1 });
  await audit(page);
  await page.route("**/api/initiatives", (route) => route.fulfill({ status: 403, json: { error: "forbidden", message: "No." } }));
  await page.reload();
  await expect((await sidebar(page)).locator("[aria-current]")).toHaveAttribute("href", "#/tasks/p2-22");
  await expect(nav.locator("a[href^='#/initiatives/']")).toHaveCount(0);
});

test("a new task goes to the project of the initiative one is in", async ({ page, orchard }) => {
  many(orchard.mock, 3, 40, 1);
  await orchard.open("initiatives/p2-i1");
  await expect(title(page)).toBeVisible();
  await expect((await newThings(page)).getByRole("menuitem", { name: "Task" })).toHaveAttribute("href", "#/projects/p2/new");
});

test("what needs the owner is listed without the initiatives, and what is open stays in sight when they arrive", async ({ page, orchard }) => {
  many(orchard.mock, 12, 40, 3);
  await orchard.open();
  let go = () => {};
  let free = Promise.resolve();
  await page.route("**/api/initiatives", async (route) => { await free; await route.continue(); });
  for (const address of ["projects/p9", "tasks/p9-22"]) {
    free = new Promise((done) => (go = done));
    await page.goto(`${orchard.url}#/${address}`);
    await page.reload();
    const nav = await sidebar(page);
    await expect(nav.locator("a[href='#/tasks/p9-0']")).toHaveCount(1);
    await expect(nav.locator("a[href^='#/initiatives/']")).toHaveCount(0);
    await expect(nav.locator("button[data-fold]")).toHaveCount(0);
    go();
    await expect(nav.locator("a[href^='#/initiatives/']")).toHaveCount(36);
    const row = nav.locator("[aria-current]");
    await expect(row).toHaveAttribute("href", `#/${address}`);
    await expect(row).toBeInViewport({ ratio: 1 });
  }
});

test("no fold opens for a task whose initiative is not known yet", async ({ page, orchard }) => {
  const { mock } = orchard;
  const made = { ...structuredClone(mock.initiatives[0]!), id: "i-made", name: "Made a moment ago", tasks: ["t-index", "t-names"] };
  for (const id of made.tasks) mock.task(id).initiativeId = made.id;
  await orchard.open("tasks/t-index");
  const nav = await sidebar(page);
  const fold = nav.locator("button[data-fold=prj-orchard]");
  await expect(fold).toHaveText(/^3 more tasks/);
  await expect(fold).toHaveAttribute("aria-current", "true");
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  mock.world.initiatives.push(made);
  mock.changed();
  await expect(nav.locator("li:has(> a[href='#/initiatives/i-made'])").getByRole("list", { name: "More tasks" }).getByRole("link", { name: /^List every journey/ })).toHaveAttribute("aria-current", "page");
  await expect(nav.getByRole("list", { name: "More tasks" })).toHaveCount(1);
});

test("on a phone the sidebar is a drawer", async ({ page, orchard }) => {
  test.skip(!phone(), "It stands beside the page here.");
  await orchard.open("settings");
  const button = page.getByRole("button", { name: "Open the sidebar, needs you: 8" });
  await button.click();
  const drawer = page.getByRole("dialog", { name: "Orchard" });
  for (let i = 0; i < 20; i++) {
    await page.keyboard.press("Tab");
    expect(await drawer.evaluate((el) => el.contains(document.activeElement)), `after ${i + 1} tabs`).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(button).toBeFocused();

  await button.click();
  await drawer.getByRole("link", { name: /^Refuse late saves/ }).click();
  await expect(drawer).toHaveCount(0);
  await expect(title(page)).toHaveText("Refuse late saves from a stopped worker");
  await expect(title(page)).toBeFocused();

  // The phone's own Back closes it too.
  await button.click();
  await page.goBack();
  await expect(drawer).toHaveCount(0);
  await expect(title(page)).toHaveText("Settings");
  await page.goForward();
  await expect(title(page)).toHaveText("Refuse late saves from a stopped worker");

  // Also if it is the page that is open already.
  await button.click();
  await drawer.locator("a[aria-current]").click();
  await expect(drawer).toHaveCount(0);
  await expect(title(page)).toBeFocused();
  // Nothing of it stays, and the page can be scrolled.
  await page.mouse.move(150, 400);
  await page.mouse.wheel(0, 200);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
  await expect(button).toBeInViewport();
});

test("a focused task row in the sidebar keeps the focus when it moves under another initiative", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [first] = mock.initiatives;
  mock.initiatives.push({ ...structuredClone(first!), id: "i-packs", name: "Packs anyone can write", tasks: [], state: "empty" });
  await orchard.open();
  const nav = await sidebar(page);
  const from = nav.locator("li:has(> a[href='#/initiatives/i-handoff'])");
  const to = nav.locator("li:has(> a[href='#/initiatives/i-packs'])");
  await from.getByRole("link", { name: /^Refuse late saves/ }).focus();
  await page.evaluate(() => {
    (window as unknown as { __focuses: number }).__focuses = 0;
    document.addEventListener("focusin", (event) => {
      if (event.target instanceof Element && event.target.matches("[role=dialog]")) return;
      (window as unknown as { __focuses: number }).__focuses++;
    }, true);
  });
  first!.tasks = first!.tasks.filter((id) => id !== "t-late");
  mock.initiatives[1]!.tasks.push("t-late");
  mock.initiatives[1]!.state = "under_way";
  mock.task("t-late").initiativeId = "i-packs";
  mock.changed(["t-late"], ["prj-orchard"]);
  await expect(to.getByRole("link", { name: /^Refuse late saves/ })).toBeFocused();
  expect(await page.evaluate(() => (window as unknown as { __focuses: number }).__focuses)).toBe(1);
  await expect(page.locator("p.unseen[role=status]")).toHaveText("");
});

test("a focused task row in the sidebar hands focus to a closed fold without opening it", async ({ page, orchard }) => {
  await orchard.open();
  const nav = await sidebar(page);
  const its = nav.locator("li:has(> a[href='#/initiatives/i-handoff'])");
  const row = its.getByRole("link", { name: /^Refuse late saves/ });
  await row.focus();
  await nav.evaluate((el) => {
    el.dataset.focuses = "0";
    el.addEventListener("focusin", () => { el.dataset.focuses = String(Number(el.dataset.focuses) + 1); });
  });
  orchard.mock.phase("t-late-build")[0].status = "working";
  orchard.mock.changed(["t-late"], ["prj-orchard"]);
  const fold = its.locator("button[data-fold]");
  await expect(fold).toBeFocused();
  await expect(fold).toHaveAttribute("title", "1 working, 1 done");
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await expect(row).toHaveCount(0);
  await expect(nav).toHaveAttribute("data-focuses", "1");
  orchard.mock.phase("t-late-build")[0].status = "blocked";
  orchard.mock.changed(["t-late"], ["prj-orchard"]);
  await expect(fold).toHaveAttribute("title", "1 waiting, 1 done");
  await page.waitForTimeout(200);
  await expect(nav).toHaveAttribute("data-focuses", "1");
});

test("a focused task row hands the focus on only once all the news is there", async ({ page, orchard }) => {
  await orchard.open();
  const nav = await sidebar(page);
  const its = nav.locator("li:has(> a[href='#/initiatives/i-handoff'])");
  const row = its.getByRole("link", { name: /^Refuse late saves/ });
  await row.focus();
  let hear = () => {};
  const held = new Promise<void>((done) => (hear = done));
  await page.route("**/api/tasks", async (route) => { await held; await route.continue(); });
  await nav.evaluate((el) => {
    el.dataset.focuses = "0";
    el.addEventListener("focusin", () => { el.dataset.focuses = String(Number(el.dataset.focuses) + 1); });
  });
  orchard.mock.phase("t-late-build")[0].status = "working";
  orchard.mock.changed(["t-late"], ["prj-orchard"]);
  // The inbox does not name it any more, and nobody knows yet that a worker has it.
  const fold = its.locator("button[data-fold]");
  await expect(fold).toHaveAttribute("title", "1 waiting, 1 done");
  await page.waitForTimeout(300);
  await expect(nav).toHaveAttribute("data-focuses", "0");
  hear();
  await expect(fold).toHaveAttribute("title", "1 working, 1 done");
  await expect(fold).toBeFocused();
  await expect(nav).toHaveAttribute("data-focuses", "1");
});

test("the open task gets focus once after its new sidebar fold opens", async ({ page, orchard }) => {
  await orchard.open("tasks/t-late");
  const nav = await sidebar(page);
  const its = nav.locator("li:has(> a[href='#/initiatives/i-handoff'])");
  const row = its.getByRole("link", { name: /^Refuse late saves/ });
  await row.focus();
  await nav.evaluate((el) => {
    el.dataset.focuses = "0";
    el.addEventListener("focusin", () => { el.dataset.focuses = String(Number(el.dataset.focuses) + 1); });
  });
  orchard.mock.phase("t-late-build")[0].status = "working";
  orchard.mock.changed(["t-late"], ["prj-orchard"]);
  await expect(its.locator("button[data-fold]")).toHaveAttribute("aria-expanded", "true");
  await expect(row).toBeFocused();
  await expect(nav).toHaveAttribute("data-focuses", "1");
});

test("a focused task row in the sidebar hands focus to its project when its initiative is completed", async ({ page, orchard }) => {
  await orchard.open();
  const nav = await sidebar(page);
  const its = nav.locator("li:has(> a[href='#/initiatives/i-handoff'])");
  await its.getByRole("link", { name: /^List every journey/ }).focus();
  const [one] = orchard.mock.initiatives;
  one!.state = "completed";
  one!.confirmedAt = new Date().toISOString();
  orchard.mock.changed();
  await expect(its).toHaveCount(0);
  await expect(nav.locator("a[href='#/projects/prj-orchard']")).toBeFocused();
});

test("keeping the focus in the sidebar does not scroll it or the page, and says nothing twice", async ({ page, orchard }) => {
  many(orchard.mock, 30, 40, 3);
  await orchard.open("work");
  if (!phone()) await expect(page.getByRole("main").getByRole("status")).toHaveText("1200 tasks");
  const nav = await sidebar(page);
  const list = nav.locator("[data-slot=projects]");
  const group = nav.locator("li:has(> a[href='#/initiatives/p20-i2'])");
  await group.locator("button[data-fold]").click();
  const stayed = nav.locator("a[href='#/initiatives/p20-i2']");
  const row = nav.locator("a[href='#/tasks/p20-2']");
  await stayed.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await row.focus();
  if (!phone()) await page.evaluate(() => window.scrollTo(0, 400));
  expect(await list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  const before = { row: await stayed.evaluate((el) => el.getBoundingClientRect().top), page: await page.evaluate(() => window.scrollY) };
  if (!phone()) expect(before.page).toBeGreaterThan(0);
  expect(await nav.locator("a[href='#/projects/p20']").evaluate((el) => el.getBoundingClientRect().top < el.closest("[data-slot=projects]")!.getBoundingClientRect().top)).toBe(true);
  await page.evaluate(() => {
    (window as unknown as { __focuses: number }).__focuses = 0;
    document.addEventListener("focusin", (event) => {
      if (event.target instanceof Element && event.target.matches("[role=dialog]")) return;
      (window as unknown as { __focuses: number }).__focuses++;
    }, true);
  });
  orchard.mock.task("p20-2").stage = "dropped";
  orchard.mock.changed(["p20-2"], ["p20"]);
  await expect(stayed).toBeFocused();
  expect({ row: await stayed.evaluate((el) => el.getBoundingClientRect().top), page: await page.evaluate(() => window.scrollY) }).toEqual(before);
  expect(await page.evaluate(() => (window as unknown as { __focuses: number }).__focuses)).toBe(1);
  await expect(page.locator("p.unseen[role=status]")).toHaveText("");
  await page.keyboard.press("Tab");
  await expect(group.getByRole("list", { name: "More tasks" }).getByRole("link").first()).toBeFocused();
});

test("moving a task in the sidebar does not take the focus from elsewhere or after the owner moves it", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [first] = mock.initiatives;
  mock.initiatives.push({ ...structuredClone(first!), id: "i-packs", name: "Packs anyone can write", tasks: [], state: "empty" });
  await orchard.open();
  const nav = await sidebar(page);
  const elsewhere = nav.getByRole("link", { name: "All work" });
  await elsewhere.focus();
  // With another quiet one beside it, it is folded away once a worker has it.
  const both = ["t-late", "t-index"];
  first!.tasks = first!.tasks.filter((id) => !both.includes(id));
  mock.initiatives[1]!.tasks.push(...both);
  mock.initiatives[1]!.state = "under_way";
  for (const id of both) mock.task(id).initiativeId = "i-packs";
  mock.changed(both, ["prj-orchard"]);
  const moved = nav.locator("li:has(> a[href='#/initiatives/i-packs'])").getByRole("link", { name: /^Refuse late saves/ });
  await expect(moved).toBeVisible();
  await page.waitForTimeout(150);
  await expect(elsewhere).toBeFocused();

  await moved.focus();
  await page.evaluate(() => {
    const list = document.querySelector("[data-slot=projects]")!;
    const other = document.querySelector<HTMLElement>("nav[aria-label='Orchard'] a[href='#/work']")!;
    const observer = new MutationObserver(() => {
      if (!list.querySelector("a[href='#/tasks/t-late']")) {
        observer.disconnect();
        other.focus();
      }
    });
    observer.observe(list, { childList: true, subtree: true });
  });
  mock.phase("t-late-build")[0].status = "working";
  mock.changed(["t-late"], ["prj-orchard"]);
  await expect(moved).toHaveCount(0);
  await page.waitForTimeout(150);
  await expect(elsewhere).toBeFocused();
});

test("a sidebar row that only changes its text or sign keeps focus without refocusing", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open();
  const nav = await sidebar(page);
  const row = nav.locator("a[href='#/tasks/t-aside']");
  await row.focus();
  await page.evaluate(() => {
    (window as unknown as { __focuses: number }).__focuses = 0;
    document.addEventListener("focusin", () => { (window as unknown as { __focuses: number }).__focuses++; }, true);
  });
  const task = mock.task("t-aside");
  task.title = "Keep every unsaved edit";
  task.requests[0]!.state = "answered";
  const [build] = mock.phase("t-aside-build");
  build.status = "result";
  build.result = { id: "res-aside", commit: "5be19c07aa31", publication: 1, revision: 2, at: new Date().toISOString(), summary: "Done.", gaps: [] };
  mock.changed(["t-aside"], ["prj-orchard"]);
  await expect(row).toHaveAccessibleName(/^Keep every unsaved edit ?, result ready$/);
  await expect(row).toBeFocused();
  await page.waitForTimeout(150);
  expect(await page.evaluate(() => (window as unknown as { __focuses: number }).__focuses)).toBe(0);
});

test("mouse and touch interactions in the sidebar are unchanged when tasks move", async ({ page, orchard }) => {
  await orchard.open();
  const nav = await sidebar(page);
  const fold = nav.locator("button[data-fold=prj-orchard]");
  await fold.click();
  const row = nav.locator("a[href='#/tasks/t-pays']");
  await row.focus();
  await fold.click();
  await expect(row).toHaveCount(0);
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await nav.locator("a[href='#/tasks/t-late']").click();
  await expect(title(page)).toHaveText("Refuse late saves from a stopped worker");
  await expect(title(page)).toBeFocused();
});

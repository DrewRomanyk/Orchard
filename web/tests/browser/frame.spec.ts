// Guards nothing
import type { Page } from "@playwright/test";
import { audit, expect, needsYou, newThings, projectChoice, sidebar, standing, tapRow, test, type Orchard } from "./orchard.ts";

const phone = () => test.info().project.name === "phone";
const title = (page: Page) => page.getByRole("heading", { level: 1 });
const panel = (page: Page) => page.getByRole("complementary", { name: "The Lead" });
const field = (page: Page) => page.getByRole("textbox", { name: "Write to the Lead" });
const BESIDE = "projects/prj-orchard?panel=lead.prj-orchard";
const wide = (page: Page) => panel(page).evaluate((it) => Math.round(it.getBoundingClientRect().width));

test("the sidebar folds with its button and its key, and stays folded on this computer", async ({ page, orchard }) => {
  test.skip(phone(), "It is a drawer there.");
  await orchard.open("tasks/t-late");
  const nav = page.getByRole("navigation", { name: "Orchard" });
  const tasks = nav.getByRole("link", { name: /^Write the first-run guide/ });
  await expect(tasks).toBeVisible();
  await nav.getByRole("button", { name: "Hide the sidebar" }).click();
  await expect(tasks).toHaveCount(0);
  // Whoever folded it with the keyboard goes on with the same button.
  await expect(nav.getByRole("button", { name: "Show the sidebar" })).toBeFocused();
  await expect(nav.getByRole("link")).toHaveCount(3);
  await expect(nav.getByRole("link", { name: /^Home/ })).toHaveText("8");
  await audit(page);
  await page.reload();
  await expect(title(page)).toHaveText("Refuse late saves from a stopped worker");
  await expect(nav.getByRole("button", { name: "Show the sidebar" })).toBeVisible();
  expect((await nav.boundingBox())!.width).toBeLessThan(60);
  await page.keyboard.press("ControlOrMeta+b");
  await expect(tasks).toBeVisible();
  await page.keyboard.press("ControlOrMeta+b");
  await expect(tasks).toHaveCount(0);
  // The threads have no page of their own, so their sign unfolds it.
  await nav.getByRole("button", { name: "Threads", exact: true }).click();
  await expect(nav.getByRole("list", { name: "Your turn" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+b");
  await expect(tasks).toHaveCount(0);
  await nav.getByRole("link", { name: "Settings" }).click();
  await expect(title(page)).toHaveText("Settings");
  await expect(title(page)).toBeFocused();
});

test("everything new begins in one menu, and a task goes to the project one is in", async ({ page, orchard }) => {
  await orchard.open("tasks/t-council");
  await expect(title(page)).toHaveText("Say when a council is worth it");
  const menu = await newThings(page);
  await expect(menu.getByRole("menuitem")).toHaveCount(3);
  await expect(menu.getByRole("menuitem", { name: "Task" })).toHaveAttribute("href", "#/projects/prj-pack/new");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "New", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(menu.getByRole("menuitem", { name: "Task" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(title(page)).toHaveText("New task");
  await expect(page.getByLabel("What should be done?")).toBeFocused();
  await newThings(page);
  await audit(page);
  await tapRow(menu.getByRole("menuitem", { name: "Project" }));
  // A new project begins with the words for its first task too, and those that stand there stay.
  await expect(page).toHaveURL(/#\/new$/);
  await expect(projectChoice(page)).toHaveAccessibleName("Project: New project");
  await expect(page.getByLabel("What should be done?")).toBeFocused();
});

test("the Lead opens beside its project, and Back, Escape and its button close it", async ({ page, orchard }) => {
  test.skip(phone(), "There is no room beside a page.");
  await orchard.open("projects/prj-orchard");
  const link = page.getByRole("link", { name: /^Lead\b/ });
  await link.scrollIntoViewIfNeeded();
  const shut = async () => {
    await expect(panel(page)).toHaveCount(0);
    await expect(page).toHaveURL(/#\/projects\/prj-orchard$/);
    await expect(link).toBeFocused();
    await expect(link).toBeInViewport();
  };
  for (const close of [() => page.keyboard.press("Escape"), () => page.goBack(), () => page.getByRole("button", { name: "Close the panel" }).click()]) {
    await link.click();
    await expect(page).toHaveURL(/panel=lead\.prj-orchard$/);
    await expect(field(page)).toBeFocused();
    await expect(title(page)).toHaveText("Orchard");
    await expect(link).toBeInViewport();
    await close();
    await shut();
  }
  // Closing takes the panel's own step back, so Back afterwards does not open it again.
  await page.goBack();
  await expect(panel(page)).toHaveCount(0);
});

test("the Lead says beside its name whether it needs the owner, works or rests, as in the sidebar", async ({ page, orchard }) => {
  const { mock } = orchard;
  const both = async (says: string, title: string) => {
    await expect(page.locator("#bar-end").getByRole("link", { name: new RegExp(`^Lead ?${says}$`) })).toHaveAttribute("title", title);
    const beside = (await sidebar(page)).getByRole("link", { name: new RegExp(`^Ask the Lead ?${says}$`) });
    await expect(beside).toHaveAttribute("title", title);
    if (phone()) await page.keyboard.press("Escape");
  };
  await orchard.open("projects/prj-orchard");
  await both(", working", "The Lead is working");
  await audit(page);
  mock.project("prj-orchard").lead!.status = "idle";
  mock.changed([], ["prj-orchard"]);
  await both("", "Ask the Lead");
  // On the page of an initiative it is the same Lead.
  await page.goto(`${orchard.url}#/initiatives/i-handoff`);
  mock.proposes();
  await both(", needs you", "The Lead needs you");
  await audit(page);
});

test("an address with a panel opens both, also after loading it again, and the page is still the page", async ({ page, orchard }) => {
  await orchard.open(BESIDE);
  for (let i = 0; i < 2; i++) {
    await expect(field(page)).toBeVisible();
    await expect(title(page)).toHaveText(phone() ? "The Lead of Orchard" : "Orchard");
    await expect(title(page)).toBeFocused();
    await audit(page);
    await page.reload();
  }
  await field(page).fill("Only by day");
  await page.goto(`${orchard.url}#/tasks/t-late?panel=lead.prj-orchard`);
  await expect(field(page)).toHaveValue("Only by day");
  await page.getByRole("button", { name: "Close the panel" }).click();
  await expect(title(page)).toHaveText("Refuse late saves from a stopped worker");
  await expect(page).toHaveURL(/#\/tasks\/t-late$/);
  for (const odd of ["panel=", "panel=lead", "panel=lead.", "panel=other.prj-orchard", "panel=constructor.x"]) {
    await page.goto(`${orchard.url}#/projects/prj-orchard?${odd}`);
    await expect(title(page)).toHaveText("Orchard");
    await expect(panel(page)).toHaveCount(0);
  }
  await page.goto(`${orchard.url}#/projects/prj-orchard?panel=lead.gone`);
  await expect(page.getByText("This project does not exist")).toBeVisible();
});

test("Escape leaves the panel open for whoever writes on the page or has something above it", async ({ page, orchard }) => {
  test.skip(phone(), "There is no room beside a page.");
  await orchard.open("projects/prj-orchard/new-initiative?panel=lead.prj-orchard");
  await expect(field(page)).toBeVisible();
  await page.getByLabel("Name of the initiative").fill("Quiet hours");
  await page.keyboard.press("Escape");
  await expect(panel(page)).toBeVisible();
  await newThings(page);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(panel(page)).toBeVisible();
  // What was written in the panel is there again.
  await field(page).fill("Not at night");
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  await expect(page.getByLabel("Name of the initiative")).toHaveValue("Quiet hours");
  await page.goForward();
  await page.goto(`${orchard.url}#/projects/prj-orchard/new-initiative?panel=lead.prj-orchard`);
  await expect(field(page)).toHaveValue("Not at night");
});

test("the panel is as wide as one drags it, within the window, and stays so", async ({ page, orchard }) => {
  test.skip(phone(), "It is as wide as the page there.");
  await orchard.open(BESIDE);
  await expect(field(page)).toBeVisible();
  const edge = page.getByRole("separator", { name: "Width of the panel" });
  const first = await wide(page);
  const box = (await edge.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, 300);
  await page.mouse.down();
  await page.mouse.move(box.x - 60, 320, { steps: 4 });
  await page.mouse.up();
  const dragged = await wide(page);
  expect(dragged).toBeGreaterThan(first + 40);
  await page.reload();
  await expect(field(page)).toBeVisible();
  expect(await wide(page)).toBe(dragged);
  await edge.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => wide(page)).toBe(dragged - 24);
  await expect(edge).toHaveAttribute("aria-valuenow", String(dragged - 24));
  // The page keeps its room, and the panel its own.
  for (let i = 0; i < 40; i++) await page.keyboard.press("ArrowLeft");
  expect(await page.locator("#main").evaluate((it) => it.getBoundingClientRect().width)).toBeGreaterThanOrEqual(399);
  for (let i = 0; i < 40; i++) await page.keyboard.press("ArrowRight");
  expect(await wide(page)).toBe(352);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("news in the panel and its end never move the page", async ({ page, orchard }) => {
  test.skip(phone(), "There is no room beside a page.");
  for (let i = 0; i < 12; i++) orchard.mock.leadReplies("prj-orchard", `Line ${i}\n\n${"More of it. ".repeat(20)}`);
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 400 });
  await orchard.open("projects/prj-orchard");
  await expect(page.getByRole("link", { name: /^Lead\b/ })).toBeVisible();
  // Before the page is long enough, the wheel turns for nothing.
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeGreaterThan(250);
  await page.mouse.wheel(0, 250);
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(250);
  await (await sidebar(page)).getByRole("link", { name: "Ask the Lead" }).click();
  // One reads the newest first, and writes below it.
  await expect(field(page)).toBeInViewport();
  await expect(field(page)).toBeFocused();
  // The narrower page has longer lines above this place, so the browser keeps the place and not the number.
  const at = await page.evaluate(() => scrollY);
  expect(Math.abs(at - 250)).toBeLessThan(80);
  orchard.mock.leadReplies("prj-orchard", "One more.");
  await expect(panel(page).getByText("One more.")).toBeVisible();
  expect(await page.evaluate(() => scrollY)).toBe(at);
});

test("the page stays where it is while the focus goes through the frame", async ({ page, orchard }) => {
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 400 });
  await orchard.open("projects/prj-orchard");
  if (!phone()) await page.getByRole("link", { name: /^Lead\b/ }).click();
  if (!phone()) await expect(field(page)).toBeFocused();
  await expect(page.locator("#main [aria-busy=true]")).toHaveCount(0);
  await page.evaluate(() => scrollTo(0, 300));
  const moved = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-frame], [data-panel], nav[aria-label='Where you are']")].filter((part) => getComputedStyle(part).position !== "static")
    .flatMap((part) => [...part.querySelectorAll<HTMLElement>("a[href], button, textarea, [tabindex='0']")]).map((one) => { one.focus(); return scrollY; }));
  expect(moved.length).toBeGreaterThan(2);
  expect(new Set(moved)).toEqual(new Set([300]));
});

test("the Lead and an artifact stand beside the task as two tabs, and what is opened again keeps its own", async ({ page, orchard }) => {
  test.skip(phone(), "There is no room beside a page.");
  orchard.mock.artifacts.fill();
  await orchard.open("tasks/t-pays?panel=artifact.t-pays.art-flag");
  const beside = page.getByRole("complementary", { name: "Artifact" });
  await expect(beside).toBeVisible();
  await (await sidebar(page)).getByRole("link", { name: "Ask the Lead" }).click();
  await expect(field(page)).toBeFocused();
  await expect(title(page)).toHaveText("Show who pays before every start");
  await expect(beside).toHaveCount(0);
  const tabs = page.getByRole("tablist", { name: "Open beside the page" }).getByRole("tab");
  await expect(tabs).toHaveText(["Flag", "Lead"]);
  await page.getByRole("region", { name: "Rollout" }).getByRole("link", { name: /who-pays/ }).click();
  await expect(panel(page)).toHaveCount(0);
  await expect(beside).toBeVisible();
  await expect(tabs).toHaveText(["Flag", "Lead"]);
  // Escape closes the panel with all of them.
  await page.keyboard.press("Escape");
  await expect(beside).toHaveCount(0);
  await expect(tabs).toHaveCount(0);
});

for (const list of ["projects", "tasks"]) {
  test(`the page does not jump when its way has loaded, with late ${list}`, async ({ page, orchard }) => {
    let come = () => {};
    const late = new Promise<void>((done) => (come = done));
    await page.route(`**/api/${list}`, async (route) => { await late; await route.fallback(); });
    await orchard.open("tasks/t-late");
    await expect(title(page)).toHaveText("Refuse late saves from a stopped worker");
    const y = async () => (await title(page).boundingBox())!.y;
    const before = await y();
    come();
    await expect(page.getByRole("navigation", { name: "Where you are" }).getByRole("link", { name: "Orchard" })).toBeVisible();
    expect(await y()).toBe(before);
  });
}

test("a page with little on it does not scroll", async ({ page, orchard }) => {
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 4000 });
  await orchard.open("tasks/t-late");
  await expect(page.locator("#main [aria-busy=true]")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(4000);
});

test("a project folds away with its tasks, says how many need the owner, and stays so", async ({ page, orchard }) => {
  await orchard.open("settings");
  const nav = await sidebar(page);
  const row = nav.getByRole("link", { name: /^Orchard/ }).and(nav.locator("[data-project]"));
  const task = nav.getByRole("link", { name: /^Write the first-run guide/ });
  await expect(task).toBeVisible();
  const fold = nav.getByRole("button", { name: "Tasks of Orchard" });
  await expect(fold).toHaveAttribute("aria-expanded", "true");
  await fold.click();
  await expect(task).toHaveCount(0);
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await expect(row).toHaveAccessibleName(/^Orchard ?, needs you: ?6$/);
  // An initiative that asks whether it is complete counts too.
  for (const id of ["t-aside", "t-late"]) orchard.mock.task(id).stage = "dropped";
  orchard.mock.initiatives[0]!.state = "asks";
  orchard.mock.changed(["t-aside", "t-late"], ["prj-orchard"]);
  await expect(row).toHaveAccessibleName(/^Orchard ?, needs you: ?5$/);
  await page.reload();
  await sidebar(page);
  await expect(row).toHaveAccessibleName(/needs you: ?5$/);
  await expect(task).toHaveCount(0);
  await audit(page);
  // Whatever is open there is still marked, at its project.
  await page.goto(`${orchard.url}#/tasks/t-logs`);
  // The drawer closes with its page, a moment after the address changed.
  if (phone()) await expect(page.locator("[role=dialog]")).toHaveCount(0);
  await sidebar(page);
  await expect(row).toHaveAttribute("aria-current", "true");
  await fold.click();
  await expect(nav.locator("[aria-current]")).toHaveAttribute("href", "#/tasks/t-logs");
});

test("the bar on top says where one is, with the way up", async ({ page, orchard }) => {
  await orchard.open("tasks/t-late");
  const way = page.getByRole("navigation", { name: "Where you are" });
  if (phone()) {
    // The task itself stands right below, with its name.
    await expect(page.getByRole("banner")).not.toContainText("Refuse late saves from a stopped worker");
    await expect(way.getByRole("link")).toHaveText(["Orchard"]);
    await audit(page);
    // Between the buttons is room for one name. The other one is a tap away.
    await page.getByRole("link", { name: "About this task" }).click();
    await page.getByRole("link", { name: "Nothing is lost" }).click();
    return expect(title(page)).toHaveText("Nothing is lost when a worker stops");
  }
  // The task itself stands right below, with its name.
  await expect(way.getByRole("listitem")).toContainText(["Orchard", "Nothing is lost when a worker stops"]);
  await way.getByRole("link", { name: "Orchard", exact: true }).click();
  await expect(title(page)).toHaveText("Orchard");
  await expect(way.getByRole("listitem")).toHaveText(["Orchard"]);
  for (const [address, last] of [["accounts", "Agents and plans"], ["threads/h2/task", "Why do people leave the first run?"], ["projects/prj-orchard/accepts", "Who accepts results"], ["initiatives/i-handoff/change", "Change"], ["needs-you", "Home"]] as const) {
    await page.goto(`${orchard.url}#/${address}`);
    await expect(way.locator("[aria-current=page]")).toHaveText(last);
  }
  await page.goto(`${orchard.url}#/nowhere`);
  await expect(way.getByRole("listitem")).toHaveCount(0);
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`one amber says that something needs the owner, ${colorScheme}`, async ({ page, orchard }) => {
    await page.emulateMedia({ colorScheme });
    await orchard.open("tasks/t-late");
    const main = page.getByRole("main");
    const state = standing(page).getByText("Result ready");
    await expect(state).toBeVisible();
    // The sign is a disc whose edge has the color of the words beside it, and the number is the same disc.
    const amber = await state.evaluate((it) => getComputedStyle(it).color);
    const sign = standing(page).locator("svg.text-needs");
    await expect(sign).toHaveCSS("color", amber);
    const fill = await sign.locator("circle").evaluate((it) => getComputedStyle(it).fill);
    const drawn = await sign.innerHTML();
    const nav = await sidebar(page);
    const row = nav.getByRole("link", { name: /^Refuse late saves/ }).locator("svg");
    await expect(row).toHaveCSS("color", amber);
    // The same icon for a question, a stop or a design.
    for (const one of await nav.locator("svg.text-needs").all()) expect(await one.innerHTML()).toBe(drawn);
    await expect(nav.getByRole("link", { name: /^Home/ }).getByText("8")).toHaveCSS("background-color", fill);
    if (phone()) await page.keyboard.press("Escape");
    await page.goto(`${orchard.url}#/needs-you`);
    await needsYou(page, 8);
    for (const one of await main.locator("svg.text-needs").all()) expect(await one.innerHTML()).toBe(drawn);
    await expect(main.locator("svg.text-needs")).toHaveCount(8);
  });
}

test("the Lead can have the whole place of the page, and gives it back with the button or Escape", async ({ page, orchard }) => {
  const [more, less] = [page.getByRole("button", { name: "Use the whole width" }), page.getByRole("button", { name: "Back beside the page" })];
  if (phone()) {
    // There it has the whole place anyway.
    await orchard.open(`${BESIDE}&full=1`);
    await expect(field(page)).toBeVisible();
    await expect(more.or(less)).toHaveCount(0);
    return;
  }
  await orchard.open("projects/prj-orchard");
  await page.getByRole("link", { name: /^Lead\b/ }).click();
  await expect(field(page)).toBeFocused();
  const beside = await wide(page);
  await page.keyboard.type("Only by day");
  await more.click();
  await expect(page).toHaveURL(/panel=lead\.prj-orchard&full=1$/);
  await expect(less).toBeFocused();
  await expect(title(page).filter({ visible: true })).toHaveText("The Lead of Orchard");
  await expect(field(page)).toHaveValue("Only by day");
  const side = (await page.getByRole("navigation", { name: "Orchard" }).boundingBox())!;
  expect(await wide(page)).toBeGreaterThan(1280 - side.width - 40);
  await audit(page);
  // One writes on, and Escape gives the page its place back before it closes anything.
  await field(page).focus();
  await page.keyboard.press("End");
  await page.keyboard.type(", please");
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/panel=lead\.prj-orchard$/);
  expect(await wide(page)).toBe(beside);
  await expect(title(page)).toHaveText("Orchard");
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue("Only by day, please");
  await more.click();
  await less.click();
  await expect(more).toBeFocused();
  await more.click();
  // The address keeps it, and the keyboard begins in what one sees.
  await page.reload();
  await expect(field(page)).toBeVisible();
  await expect(title(page).filter({ visible: true })).toHaveText("The Lead of Orchard");
  await expect.poll(() => panel(page).evaluate((it) => it.contains(document.activeElement))).toBe(true);
  // It was one step, so Back closes it.
  await page.goBack();
  await expect(panel(page)).toHaveCount(0);
  await expect(page).toHaveURL(/#\/projects\/prj-orchard$/);
});

test("whoever has the Lead in the whole place still reads that Orchard does not answer", async ({ page, orchard }) => {
  test.skip(phone(), "It is a page there.");
  await orchard.open(`${BESIDE}&full=1`);
  await expect(field(page)).toBeVisible();
  orchard.mock.up = false;
  orchard.mock.dropStreams();
  await expect(panel(page).getByText("Orchard is not answering.")).toBeVisible({ timeout: 15_000 });
});

test.describe("while one answer is still missing", () => {
  // A request can go past `page.route` while the service worker takes the page over, and then nothing is missing.
  test.use({ serviceWorkers: "block" });
  const message = (page: Page) => page.locator(".offline").filter({ hasText: "Orchard is not answering.", visible: true });

  /** Opens the Lead, on a computer in the whole place, while the answer about what needs the owner is held back. */
  const half = async (page: Page, orchard: Orchard) => {
    await page.route("**/api/inbox", () => {});
    await orchard.open(`${BESIDE}&full=1`);
    await expect(field(page)).toBeVisible();
    await expect(message(page)).toHaveCount(0);
  };

  test("an Orchard that goes away is said all the same, with no time at which all was here, and it goes again", async ({ page, orchard }) => {
    await half(page, orchard);
    orchard.mock.stop();
    await expect(message(page)).toBeVisible();
    await expect(message(page)).toContainText("Not everything here has loaded.");
    await expect(message(page)).not.toContainText("This is how things were");
    await audit(page);
    await page.unroute("**/api/inbox");
    orchard.mock.up = true;
    await expect(message(page)).toHaveCount(0, { timeout: 8000 });
    await field(page).fill("Is it there again?");
    await expect(page.getByRole("button", { name: "Send", exact: true })).toHaveAttribute("aria-disabled", "false");
  });

  test("a slow start is not taken for an Orchard that is gone", async ({ page, orchard }) => {
    let answer = () => {};
    const late = new Promise<void>((done) => (answer = done));
    await page.addInitScript(() => {
      new MutationObserver(() => {
        if (document.querySelector(".offline")) document.documentElement.dataset.saidGone = "";
      }).observe(document, { childList: true, subtree: true });
    });
    await page.route("**/api/inbox", async (route) => {
      await late;
      await route.continue();
    });
    await orchard.open(`${BESIDE}&full=1`);
    await expect(field(page)).toBeVisible();
    // Longer than the page waits before it tries again after a loss.
    await page.waitForTimeout(1500);
    answer();
    await field(page).fill("Is all of it here?");
    await expect(page.getByRole("button", { name: "Send", exact: true })).toHaveAttribute("aria-disabled", "false");
    expect(await page.evaluate(() => document.documentElement.dataset.saidGone)).toBeUndefined();
  });
});

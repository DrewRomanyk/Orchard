// Guards tap, data: a row of a menu takes no tap that was meant for another one, and no answer reads as not sent
import { audit, choices, dock, doing, expect, holdRequest, more, NOTHING_SENT, presses, reads, tapsBeside, test, UNCLEAR } from "./orchard.ts";
import type { Locator, Page } from "@playwright/test";

// What the owner chooses on a task: a list opens on its button, and what needs words beside the task. Nothing opens in the middle.

const WAIT = "Let it wait for another task…";
const LATE = "Refuse late saves from a stopped worker";
const menuButton = (page: Page) => page.getByRole("button", { name: "More about this task" });
const phone = () => test.info().project.name === "phone";
const row = (menu: Locator, name: string | RegExp) => menu.getByRole("option", { name });

test("one tap lets a task wait for another one, from the step it is at", async ({ page, orchard }) => {
  await orchard.open("tasks/t-logs");
  const menu = await choices(page, WAIT);
  await expect(menu).toContainText("Build and every step after it wait until the task you tap is merged. What you set counts as yours");
  // Which project, and the short name.
  await expect(row(menu, /worth it/)).toHaveText(/^EP-1 .* Engineering pack$/);
  await audit(page);
  await row(menu, new RegExp(LATE)).click();
  await expect(menu).toHaveCount(0);
  await expect(menuButton(page)).toBeFocused();
  await expect(page.getByRole("region", { name: "Waits for this" })).toContainText(LATE);
  expect(orchard.sent()).toMatchObject([{ path: "/api/tasks/t-logs/waits", body: { waits: [{ on: "t-late", step: "phase", phase: "Build", until: "merged" }] } }]);
});

test("a choice opens on its button, and Escape or a tap beside it closes it and changes nothing", async ({ page, orchard }) => {
  await orchard.open("tasks/t-logs");
  const at = (await menuButton(page).boundingBox())!;
  for (const name of [WAIT, "Put it into an initiative…"]) {
    for (const way of ["Escape", "beside", "Close"]) {
      // Behind the list a screen reader finds nothing, so this is no search for a heading.
      const title = page.locator("#title");
      const before = await title.boundingBox();
      const menu = await choices(page, name);
      await expect.poll(async () => Math.abs((await menu.boundingBox())!.y - at.y - at.height), "right below its button").toBeLessThan(12);
      const box = (await menu.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
      expect(await title.boundingBox(), "the page stays where it is").toEqual(before);
      // On a small screen the keyboard would cover half of the rows, so it comes only for whoever taps the field.
      if (!phone()) await expect(menu.getByRole("combobox")).toBeFocused();
      if (way === "Escape") await page.keyboard.press("Escape");
      else if (way === "Close") await menu.getByRole("button", { name: "Close" }).click();
      else await page.mouse.click(20, page.viewportSize()!.height - 20);
      await expect(menu).toHaveCount(0);
      await expect(menuButton(page)).toBeFocused();
    }
  }
  expect(orchard.sent()).toEqual([]);
});

test("a tap beside a menu only closes it, also where the page has a button right there", async ({ page, orchard }) => {
  await orchard.open("tasks/t-logs");
  const start = dock(page).getByRole("button", { name: /^Start with/ });
  await expect(start).toHaveAttribute("aria-disabled", "false");
  const { x, y, width, height } = (await start.boundingBox())!;
  const menu = page.getByRole("menu");
  await menuButton(page).click();
  await expect(menu).toBeVisible();
  for (const open of [menu, page.getByRole("dialog")]) {
    if (open !== menu) await choices(page, WAIT);
    await page.mouse.click(x + width / 2, y + height / 2);
    await expect(open).toHaveCount(0);
    await expect(menuButton(page)).toBeFocused();
  }
  await expect(start).toBeVisible();
  expect(orchard.sent()).toEqual([]);
});

/** Where it stands once it no longer moves. */
async function still(one: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  let was = "";
  await expect.poll(async () => {
    await one.evaluate(() => new Promise<void>((done) => setTimeout(done, 100)));
    const before = was;
    was = JSON.stringify(await one.boundingBox());
    return was === before;
  }).toBe(true);
  return JSON.parse(was) as { x: number; y: number; width: number; height: number };
}

test("a tap right beside a row counts for it, unless it began on another one", async ({ page, orchard }) => {
  await orchard.open("tasks/t-logs");
  await menuButton(page).click();
  const opens = page.getByRole("menu").getByRole("menuitem", { name: WAIT });
  const another = page.getByRole("menu").getByRole("menuitem").first();
  await expect(opens).toBeVisible();
  // The browser's own tap on the row. Only where the finger went down, the page is told as Safari tells it.
  const tapsRow = async (at: { x: number; y: number }) => {
    await page.evaluate(({ x, y }) => addEventListener("pointerdown", (event) => {
      event.stopImmediatePropagation();
      const { pointerId, pointerType } = event;
      document.elementFromPoint(x, y)!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId, pointerType, clientX: x, clientY: y }));
    }, { capture: true, once: true }), at);
    const { x, y, width, height } = (await opens.boundingBox())!;
    if (phone()) await page.touchscreen.tap(x + width / 2, y + height / 2);
    else await page.mouse.click(x + width / 2, y + height / 2);
  };
  const [on, off] = [await still(opens), (await another.boundingBox())!];
  await tapsRow({ x: off.x + off.width / 2, y: off.y + off.height / 2 });
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await expect(opens).toBeVisible();
  await tapsRow({ x: on.x - 2, y: on.y + on.height / 2 });

  // The same in a list in which one tap decides. Nothing changes here, and it says so.
  const menu = page.getByRole("dialog");
  const late = row(menu, new RegExp(LATE));
  await expect(late).toBeVisible();
  await expect(menu.locator("[data-moved]")).toHaveCount(0);
  // It first looks for the side with more room.
  const its = await still(row(menu, /worth it/));
  await tapsBeside(page, { x: its.x + its.width / 2, y: its.y + its.height / 2 }, late);
  await expect(menu.getByText(UNCLEAR)).toBeVisible();
  await expect(menu.getByText(NOTHING_SENT)).toHaveCount(0);
  expect(orchard.sent()).toEqual([]);
  // The sentence leaves less room for the list.
  await late.scrollIntoViewIfNeeded();
  const mine = await still(late);
  await tapsBeside(page, { x: mine.x - 2, y: mine.y + mine.height / 2 }, late);
  await expect.poll(() => orchard.sent()).toMatchObject([{ path: "/api/tasks/t-logs/waits", body: { waits: [{ on: "t-late" }] } }]);
});

test("the keys alone find and take a row, and Enter takes none before that", async ({ page, orchard }) => {
  await orchard.open("tasks/t-logs");
  const menu = await choices(page, WAIT);
  await expect(menu.getByRole("option").first()).toBeVisible();
  await menu.getByRole("combobox").focus();
  // It can still be held down from the menu that led here.
  await page.keyboard.press("Enter");
  await expect(menu).toBeVisible();
  expect(orchard.sent()).toEqual([]);
  await page.keyboard.type("late saves");
  await expect(menu.getByRole("option")).toHaveCount(2);
  await page.keyboard.press("Enter");
  await expect(menu).toHaveCount(0);
  await expect(menuButton(page)).toBeFocused();
  expect(orchard.sent()).toHaveLength(1);

  const moves = await choices(page, "Put it into an initiative…");
  await moves.getByRole("combobox").focus();
  await page.keyboard.press("ArrowDown");
  await expect(moves.locator("[data-highlighted]")).toHaveText("Nothing is lost when a worker stops");
  await page.keyboard.press("Enter");
  await expect(moves).toHaveCount(0);
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/tasks/t-logs/initiative", body: { initiativeId: "i-handoff" } });
});

test("a key that is held down, and the second tap of a double tap, choose nothing", async ({ page, orchard }) => {
  await orchard.open("tasks/t-logs");
  const menu = await choices(page, WAIT);
  // What an arrow key does before the list is there has a test of its own.
  await expect(menu.getByRole("option").first()).toBeVisible();
  await menu.getByRole("combobox").focus();
  await page.keyboard.press("ArrowDown");
  await expect(menu.locator("[data-highlighted]")).toHaveCount(1);
  // Only the repeats of a key that went down before this opened. In an empty field a space takes the row as Enter does.
  await menu.getByRole("combobox").evaluate((field) => { for (const key of ["Enter", " ", "Enter", " "]) field.dispatchEvent(new KeyboardEvent("keydown", { key, repeat: true, bubbles: true, cancelable: true })); });
  await row(menu, new RegExp(LATE)).evaluate((one) => { one.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 2 })); });
  await page.waitForTimeout(100);
  await expect(menu).toBeVisible();
  expect(orchard.sent()).toEqual([]);
});

for (const [what, press] of [["an arrow key", (page: Page) => page.keyboard.press("ArrowDown")], ["words", (page: Page) => page.keyboard.type("late saves")]] as const) {
  test(`${what} from before the list came: its first row is marked, and Enter takes that only once one could read it`, async ({ page, orchard }) => {
    await orchard.open("tasks/t-logs");
    let come = () => {};
    const held = new Promise<void>((done) => (come = done));
    const { mock } = orchard;
    const { handle } = mock;
    mock.handle = async (req, res) => {
      if (req.url === "/api/tasks/t-logs/waits") await held;
      return handle.call(mock, req, res);
    };
    const menu = await choices(page, WAIT);
    await expect(menu).toContainText("Loading the other tasks…");
    await menu.getByRole("combobox").focus();
    await press(page);
    // Enter in the very moment in which a row is marked, however fast the computer is.
    const early = await menu.evaluateHandle((box) => ({
      marked: new Promise<string>((done) => {
        const look = new MutationObserver(() => {
          const row = box.querySelector("[data-highlighted]");
          if (!row) return;
          look.disconnect();
          box.querySelector("[role=combobox]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
          done(row.textContent!);
        });
        look.observe(box, { subtree: true, childList: true, attributes: true });
      }),
    }));
    come();
    expect(await early.evaluate(({ marked }) => marked)).toBe(await menu.getByRole("option").first().textContent());
    await expect(menu).toContainText("The list had just moved, so nothing was sent.");
    await expect(menu.locator("[data-highlighted]")).toHaveCount(1);
    expect(orchard.sent()).toEqual([]);
    // Only the time itself lets Enter through.
    await page.waitForTimeout(600);
    await page.keyboard.press("Enter");
    await expect(menu).toHaveCount(0);
    expect(orchard.sent()).toHaveLength(1);
  });
}

test("what would close a circle says why it cannot be chosen", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.task("t-late").plan.waits = [{ on: "t-logs", step: "phase", phase: "Build", until: "merged", why: "", byOwner: true, reads: "not_yet", notInBase: false }];
  await orchard.open("tasks/t-logs");
  const menu = await choices(page, WAIT);
  const circle = row(menu, new RegExp(LATE));
  await expect(circle).toContainText("It waits for this task, so both would wait for ever.");
  await expect(circle).toHaveAttribute("aria-disabled", "true");
  await circle.click({ force: true });
  await menu.getByRole("combobox").fill("late saves");
  await page.keyboard.press("Enter");
  await expect(menu).toBeVisible();
  expect(orchard.sent()).toEqual([]);
  await expect(row(menu, /first-run guide/)).toHaveCount(0);
  await menu.getByRole("combobox").fill("");
  await expect(row(menu, /first-run guide/)).not.toHaveAttribute("aria-disabled");
});

/** Taps the middle of a row in the very moment in which the rows came, however fast the computer is. Says whether the row was what lay there. */
const asTheyCome = (menu: Locator, name: string) => menu.evaluateHandle((box, name) => ({
  hit: new Promise<boolean>((done) => {
    const look = new MutationObserver(() => {
      if (!box.querySelector("[data-moved]")) return;
      look.disconnect();
      const row = [...box.querySelectorAll("[role=option]")].find((one) => one.textContent!.includes(name))!;
      const { x, y, width, height } = row.getBoundingClientRect();
      const there = document.elementFromPoint(x + width / 2, y + height / 2);
      there?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
      done(row.contains(there));
    });
    look.observe(box, { subtree: true, childList: true, attributes: true });
  }),
}), name);

// The first row is in sight whatever the size of the letters is, and so is the last one, which only opens a form.
for (const [which, name] of [["first", "Write the first-run guide"], ["last", "Set the step and the point yourself…"]] as const) {
  test(`a list that comes late says so, and its ${which} row takes no tap that was on its way before it came`, async ({ page, orchard }) => {
    await orchard.open("tasks/t-logs");
    let come = () => {};
    const held = new Promise<void>((done) => (come = done));
    const { mock } = orchard;
    const { handle } = mock;
    mock.handle = async (req, res) => {
      if (req.url === "/api/tasks/t-logs/waits") await held;
      return handle.call(mock, req, res);
    };
    const menu = await choices(page, WAIT);
    await expect(menu).toContainText("Loading the other tasks…");
    await expect(menu.getByRole("option")).toHaveCount(0);
    // Nobody aims at anything in a menu that opened just now. Longer does no harm.
    await page.waitForTimeout(400);
    const tap = await asTheyCome(menu, name);
    come();
    expect(await tap.evaluate(({ hit }) => hit), "the row was in sight").toBe(true);
    await expect(menu).toContainText("The list had just moved, so nothing was sent.");
    await expect(doing(page)).toHaveCount(0);
    expect(orchard.sent()).toEqual([]);
    await expect(menu.locator("[data-moved]")).toHaveCount(0);
    await row(menu, new RegExp(name)).click();
    await expect(menu).toHaveCount(0);
    await expect(doing(page)).toHaveCount(which === "last" ? 1 : 0);
    expect(orchard.sent()).toHaveLength(which === "last" ? 0 : 1);
  });
}

test("typing while a late list settles still lets a tap choose a filtered row afterwards", async ({ page, orchard }) => {
  await orchard.open("tasks/t-logs");
  const list = holdRequest(orchard.mock, "GET", "/api/tasks/t-logs/waits");
  const menu = await choices(page, WAIT);
  await list.asked;
  const field = menu.getByRole("combobox");
  await field.focus();
  // Type as soon as the rows arrive, even when the test runner is busy.
  await menu.evaluate((box, name) => {
    let typed = false;
    const look = new MutationObserver(() => {
      if (!typed) {
        if (!box.querySelector("[data-moved]")) return;
        typed = true;
        document.execCommand("insertText", false, "late saves");
        return;
      }
      const rows = [...box.querySelectorAll("[role=option]")];
      if (rows.some((one) => one.textContent!.includes("first-run guide"))) return;
      look.disconnect();
      const choice = rows.find((one) => one.textContent!.includes(name))!;
      choice.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
    });
    look.observe(box, { subtree: true, attributes: true, childList: true });
  }, LATE);
  await page.waitForTimeout(400);
  list.release();
  await expect(field).toHaveValue("late saves");
  await expect(row(menu, /first-run guide/)).toHaveCount(0);
  await expect(menu).toContainText("The list had just moved, so nothing was sent.");
  expect(orchard.sent()).toEqual([]);
  // Give the guard its full half second. A single tap must work now.
  await page.waitForTimeout(600);
  const { x, y, width, height } = (await row(menu, new RegExp(LATE)).boundingBox())!;
  await page.mouse.click(x + width / 2, y + height / 2);
  await expect(menu).toHaveCount(0);
  expect(orchard.sent()).toMatchObject([{ path: "/api/tasks/t-logs/waits", body: { waits: [{ on: "t-late" }] } }]);
});

test("a finger that was down before the list came chooses no row by going up, however long it rests", async ({ page, orchard }) => {
  await orchard.open("tasks/t-logs");
  const { mock } = orchard;
  const { handle } = mock;
  let come = () => {};
  /** Opens the list as if the page had just loaded. Nothing comes into it before `come`. */
  const opens = async () => {
    const held = new Promise<void>((done) => (come = done));
    mock.handle = async (req, res) => {
      if (req.url === "/api/tasks/t-logs/waits") await held;
      return handle.call(mock, req, res);
    };
    const menu = await choices(page, WAIT);
    await expect(menu).toContainText("Loading the other tasks…");
    await menu.evaluate((el) => Promise.all(el.getAnimations().map((one) => one.finished)));
    return menu;
  };
  // Once to see where a row comes in what the menu covers already.
  let menu = await opens();
  const first = () => menu.getByRole("option").first();
  const early = (await menu.boundingBox())!;
  come();
  await expect(first()).toBeVisible();
  const row = (await first().boundingBox())!;
  const [from, to] = [Math.max(early.y, row.y), Math.min(early.y + early.height, row.y + row.height)];
  expect(to - from, "a row comes where the menu is").toBeGreaterThan(6);
  await page.reload();
  menu = await opens();
  const at = { x: row.x + row.width / 2, y: (from + to) / 2 };
  const lift = await presses(page, at);
  come();
  await expect(first()).toBeVisible();
  await expect(menu.locator("[data-moved]")).toHaveCount(0);
  expect(await first().evaluate((el, { x, y }) => el.contains(document.elementFromPoint(x, y)), at), "a row is under the finger").toBe(true);
  await lift();
  // A mouse taps only where it went down as well.
  if (phone()) await expect(menu).toContainText("The list had just moved, so nothing was sent.");
  await expect(menu).toBeVisible();
  expect(orchard.sent()).toEqual([]);
  await first().click();
  await expect(menu).toHaveCount(0);
  expect(orchard.sent()).toHaveLength(1);
});

test("a tap counts for what was on the screen, also if the task went on meanwhile", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = mock.task("t-logs");
  await orchard.open("tasks/t-logs");
  let menu = await choices(page, WAIT);
  // Somebody else moved on what the owner reads here.
  task.plan.version++;
  mock.changed(["t-logs"], ["prj-orchard"]);
  await expect(menu).toContainText("Changed while you were here: what this task waits for. Nothing was sent.");
  await expect(row(menu, new RegExp(LATE))).toHaveAttribute("aria-disabled", "true");
  await row(menu, new RegExp(LATE)).click({ force: true });
  expect(orchard.sent()).toEqual([]);
  await menu.getByRole("button", { name: "I read what changed" }).click();
  await expect(menu.getByText("Changed while you were here")).toHaveCount(0);
  // A task that is dropped meanwhile stays in its place and says so. That moves the rows below it, or all of them where the list is at its end, so none takes a tap at once.
  const order = () => menu.getByRole("option").evaluateAll((rows) => rows.map((one) => /t-council|worth it/.test(one.textContent!)));
  const before = await order();
  // Nobody aims at anything in a menu that opened just now.
  await page.waitForTimeout(400);
  await row(menu, /Show who pays/).scrollIntoViewIfNeeded();
  mock.task("t-council").stage = "dropped";
  mock.changed(["t-council"], ["prj-pack"]);
  await menu.locator("[data-moved]").waitFor();
  const { x, y, width, height } = (await row(menu, /Show who pays/).boundingBox())!;
  await page.mouse.click(x + width / 2, y + height / 2);
  await expect(menu).toContainText("The list had just moved, so nothing was sent.");
  expect(orchard.sent()).toEqual([]);
  expect(await order()).toEqual(before);
  await expect(row(menu, /worth it/)).toContainText("It was dropped.");
  await page.keyboard.press("Escape");

  // Where the task belongs changed, and the page has not heard of it yet. Then the Host says no, and the menu says why.
  mock.initiatives.push({ ...structuredClone(mock.initiatives[0]!), id: "i-packs", name: "Packs", tasks: [] });
  mock.changed([], ["prj-orchard"]);
  await page.reload();
  menu = await choices(page, "Put it into an initiative…");
  await expect(row(menu, "Packs")).toBeVisible();
  task.initiativeId = "i-handoff";
  mock.initiatives[0]!.tasks.push("t-logs");
  await row(menu, "Packs").click();
  await expect(menu.getByRole("alert")).toContainText("This task belongs to another initiative now.");
  expect(task.initiativeId).toBe("i-handoff");
});

test("a new initiative is made beside the task and takes it at once", async ({ page, orchard }) => {
  await orchard.open("tasks/t-logs");
  const menu = await choices(page, "Put it into an initiative…");
  await menu.getByRole("combobox").fill("nothing like it");
  await expect(menu).toContainText("No initiative fits. Try fewer words.");
  await row(menu, "New initiative…").click();
  const form = doing(page);
  // The task says it already, so one tap is enough. Its name is only a guess.
  const name = form.getByLabel("Name");
  const guessed = await name.inputValue();
  expect(orchard.mock.task("t-logs").title).toContain(guessed);
  await expect(form.getByRole("button", { name: "Create initiative" })).toHaveAttribute("aria-disabled", "false");
  await form.getByLabel("What is it about?").fill("Logs that people read, so that nobody scrolls for an error.");
  await expect(name).toHaveValue("Logs");
  for (const label of ["Reached when", "Wanted by"]) await expect(form.getByLabel(label)).toHaveCount(0);
  await form.getByText("More, if you like").click();
  await form.getByLabel("Reached when").fill("A month without a question.");
  await form.getByRole("button", { name: "Wanted by: No day" }).click();
  const calendar = page.getByRole("dialog", { name: "Wanted by" });
  await calendar.getByRole("button", { name: "The next month" }).click();
  await calendar.locator("[data-day]", { hasText: /^15$/ }).click();
  await expect(calendar).toHaveCount(0);
  await audit(page);
  const pendingChange = orchard.mock.holdChange();
  await form.getByRole("button", { name: "Create initiative" }).click();
  await pendingChange.asked;
  for (const one of [name, form.getByLabel("What is it about?"), form.getByLabel("Reached when")]) await expect(one).toBeDisabled();
  pendingChange.release();
  await expect(form).toHaveCount(0);
  if (phone()) await page.getByRole("link", { name: "About this task" }).click();
  await expect((phone() ? page : page.getByRole("navigation", { name: "Where you are" })).getByRole("link", { name: "Logs", exact: true })).toBeVisible();
  const { initiativeId } = orchard.mock.task("t-logs");
  expect(orchard.sent().map(({ path }) => path)).toEqual(["/api/projects/prj-orchard/initiatives", "/api/tasks/t-logs/initiative"]);
  expect(orchard.sent()[0]!.body).toMatchObject({ name: "Logs", reachedWhen: "A month without a question.", wantedBy: expect.stringMatching(/^\d{4}-\d\d-15$/) });
  expect(orchard.sent()[1]!.body).toMatchObject({ initiativeId });
});

test("a new initiative needs nothing but the tap, because its task says what it is for", async ({ page, orchard }) => {
  await orchard.open("tasks/t-logs?panel=do.t-logs.initiative");
  const form = doing(page);
  const name = await form.getByLabel("Name").inputValue();
  await form.getByRole("button", { name: "Create initiative" }).click();
  await expect(form).toHaveCount(0);
  expect(orchard.sent()[0]!.body).toMatchObject({ name, goal: "", reachedWhen: "" });
  await page.goto(`${orchard.url}#/initiatives/${orchard.mock.task("t-logs").initiativeId}`);
  await expect(page.locator("h1")).toHaveText(name);
  await expect(page.getByText("Reached when")).toHaveCount(0);
});

test("if a new initiative is there but the task did not go into it, the page says so and has the button for it", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("tasks/t-logs?panel=do.t-logs.initiative");
  const form = doing(page);
  await form.getByLabel("Name").fill("Logs that people read");
  await form.getByLabel("What is it about?").fill("Nobody scrolls for an error.");
  await page.route("**/api/tasks/t-logs/initiative", (route) => {
    mock.task("t-logs").initiativeId = "i-handoff";
    mock.initiatives[0]!.tasks.push("t-logs");
    void route.continue();
  }, { times: 1 });
  await form.getByRole("button", { name: "Create initiative" }).click();
  await expect(form.getByRole("alert")).toContainText("This task belongs to another initiative now.");
  await expect(form).toContainText("The initiative Logs that people read is there.");
  mock.changed(["t-logs"], ["prj-orchard"]);
  await form.getByRole("button", { name: "I read what changed" }).click();
  await form.getByRole("button", { name: "Put this task into it" }).click();
  await expect(form).toHaveCount(0);
  expect(orchard.sent().at(-1)!.body).toMatchObject({ was: "i-handoff" });
});

test("what needs words stands beside the task, and the focus goes back to its button", async ({ page, orchard }) => {
  await orchard.open("tasks/t-index");
  const scrolled = () => page.evaluate(() => scrollY);
  for (const way of ["Escape", "Close the panel", "Back"]) {
    const form = await more(page, "Reopen Build…");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(form.getByRole("heading", { name: "Reopen Build?" })).toBeVisible();
    if (!phone()) await expect(page.getByRole("heading", { level: 1 }), "the task stays in sight").toBeInViewport();
    await form.getByLabel("What should change?").fill("Add the new journey.");
    if (way === "Escape") await page.keyboard.press("Escape");
    else if (way === "Back") await page.goBack();
    else await page.getByRole("button", { name: way }).click();
    await expect(form).toHaveCount(0);
    await expect(menuButton(page)).toBeFocused();
    expect(await scrolled()).toBe(0);
  }
  // What was written is still there, and nothing was sent.
  await expect((await more(page, "Reopen Build…")).getByLabel("What should change?")).toHaveValue("Add the new journey.");
  expect(orchard.sent()).toEqual([]);
});

/** Without room for both, a panel hides the page. So the owner goes back to the task, opens this there, and goes forward to the panel again. */
async function hides(page: Page, panel: string, open: () => Promise<unknown>) {
  const task = page.url();
  await page.goto(`${task}${task.includes("?") ? "&" : "?"}panel=${panel}`);
  await expect(menuButton(page)).toHaveCount(0);
  await page.goBack();
  await open();
  await page.goForward();
  await expect(page).toHaveURL(/panel=/);
  await expect(page.locator("#more")).toBeHidden();
}

const ABOVE = "[role=menu], [role=dialog]";

for (const [where, width, height] of [["in a narrow window", 900, 800], ["on a phone", 360, 740]] as const) {
  test(`what was open on a page that a panel hides holds up nothing, and is gone when the page comes back, ${where}`, async ({ page, orchard }) => {
    await page.setViewportSize({ width, height });
    await orchard.open("tasks/t-logs");
    for (const open of [
      async () => { await menuButton(page).click(); await expect(page.getByRole("menu")).toBeVisible(); },
      () => choices(page, "Put it into an initiative…"),
      () => choices(page, WAIT),
    ]) {
      await hides(page, "task.t-logs", open);
      await expect(page.locator(ABOVE).first(), "the page behind keeps it as it was").toBeHidden();
      // What comes takes the focus, as if nothing lay above it.
      await expect.soft(page.locator("#main h1").first()).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(page).toHaveURL(/#\/tasks\/t-logs$/);
      await expect(menuButton(page)).toBeVisible();
      await expect(page.locator(ABOVE)).toHaveCount(0);
      // It would come a moment later.
      await reads(page, "/api/inbox", () => orchard.mock.changed());
      await expect(page.locator(ABOVE)).toHaveCount(0);
    }
    // It opens as ever.
    await menuButton(page).click();
    await expect(page.getByRole("menu")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(menuButton(page)).toBeFocused();
    expect(orchard.sent()).toEqual([]);
  });
}

test("a window that gets too narrow for both closes the menu of the page, and a wider one does not bring it back", async ({ page, orchard }) => {
  await page.setViewportSize({ width: 1300, height: 800 });
  await orchard.open("tasks/t-logs?panel=task.t-logs");
  await menuButton(page).click();
  await expect(page.getByRole("menu")).toBeVisible();
  await page.setViewportSize({ width: 900, height: 800 });
  await expect(page.locator("#more")).toBeHidden();
  await page.setViewportSize({ width: 1300, height: 800 });
  await expect(menuButton(page)).toBeVisible();
  await expect(page.locator(ABOVE)).toHaveCount(0);
});

test("a picture that was large on a page that a panel hides is gone when the page comes back", async ({ page, orchard }) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await orchard.open("tasks/t-late");
  await hides(page, "task.t-late", async () => {
    await page.getByRole("button", { name: /^See it large/ }).first().click();
    await expect(page.getByRole("dialog")).toBeVisible();
  });
  await page.keyboard.press("Escape");
  await expect(menuButton(page)).toBeVisible();
  await expect(page.locator(ABOVE)).toHaveCount(0);
});

test("nobody sees a list fade out as its page comes back", async ({ page, orchard }) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await orchard.open("tasks/t-logs");
  await hides(page, "task.t-logs", () => choices(page, WAIT));
  // Counts the frames that show it, from going back until long after it would have faded out.
  const frames = await page.evaluate((above) => new Promise<number>((done) => {
    let [shown, after] = [0, 0];
    const look = () => {
      if ([...document.querySelectorAll(above)].some((one) => one.checkVisibility())) shown++;
      if (document.querySelector("#more")?.checkVisibility()) after++;
      if (after < 30) requestAnimationFrame(look);
      else done(shown);
    };
    requestAnimationFrame(look);
    history.back();
  }), ABOVE);
  expect(frames).toBe(0);
});

test("another panel gets the focus and J leads on to the next decision, also if a menu is open on the page behind it", async ({ page, orchard }) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await orchard.open();
  await page.getByRole("main").getByRole("link", { name: /Write the first-run guide/ }).first().click();
  await expect(page).toHaveURL(/#\/tasks\/t-guide\?/);
  await hides(page, "task.t-guide", async () => { await menuButton(page).click(); await expect(page.getByRole("menu")).toBeVisible(); });
  // The title of another panel takes the focus as it comes.
  await page.goto(page.url().replace("task.t-guide", "do.t-guide.waits"));
  await expect.soft(page.getByRole("heading", { name: "What it waits for" })).toBeFocused();
  await expect(page.getByRole("button", { name: /^Next: / })).toBeVisible();
  await page.keyboard.press("j");
  await expect(page).not.toHaveURL(/t-guide/);
});

test("a panel for something that is over by now says so", async ({ page, orchard }) => {
  await orchard.open("tasks/t-logs?panel=do.t-logs.reopen.t-logs-build");
  await expect(doing(page)).toContainText("That cannot be done now. The task went on since.");
  await page.goto(`${orchard.url}#/tasks/t-logs?panel=do.t-logs.what-nobody-knows`);
  await expect(doing(page)).toContainText("That cannot be done now.");
});

test("an answer that comes late closes only its own panel", async ({ page, orchard }) => {
  await orchard.open("tasks/t-aside");
  const form = await more(page, "Drop this task…");
  const pendingChange = orchard.mock.holdChange();
  await form.getByRole("button", { name: "Drop this task" }).click();
  await pendingChange.asked;
  await page.goto(`${orchard.url}#/tasks/t-aside?panel=task.t-aside`);
  pendingChange.release();
  await expect.poll(() => orchard.mock.task("t-aside").stage).toBe("dropped");
  await page.waitForTimeout(700);
  await expect(page).toHaveURL(/panel=task\.t-aside/);
});

/** The Host does what it is asked, and its answer never arrives. */
async function losesAnswers(page: Page, path: string) {
  await page.route(`**${path}`, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await route.fetch();
    return route.abort();
  });
}

for (const [name, task, open, button, path] of [
  ["Reopen", "t-index", "Reopen Build…", "Reopen Build", "/api/phases/t-index-build/reopen"],
  ["Drop", "t-aside", "Drop this task…", "Drop this task", "/api/tasks/t-aside/drop"],
] as const) {
  test(`${name}: once it happened and its answer is lost, the panel goes and the page says that nobody knows`, async ({ page, orchard }) => {
    await losesAnswers(page, path);
    await orchard.open(`tasks/${task}`);
    const form = await more(page, open);
    if (name === "Reopen") await form.getByLabel("What should change?").fill("Add the new journey.");
    await form.getByRole("button", { name: button, exact: true }).click();
    await expect(page.getByText(/it is not known whether this happened/)).toBeVisible();
    await expect(form).toHaveCount(0);
    await expect(page.getByText("That cannot be done now.")).toHaveCount(0);
  });
}

for (const [open, name, path] of [[WAIT, new RegExp(LATE), "waits"], ["Put it into an initiative…", "Nothing is lost when a worker stops", "initiative"]] as const) {
  test(`a lost answer of the menu for ${path} never says that nothing was sent`, async ({ page, orchard }) => {
    await losesAnswers(page, `/api/tasks/t-logs/${path}`);
    await orchard.open("tasks/t-logs");
    const menu = await choices(page, open);
    await row(menu, name).click();
    // It failed once and nobody knows why. So a failure says whether the tap or the words were lost, and what stood on the page instead.
    const said = async () => (await page.locator("[role=status], [role=alert]").allInnerTexts()).filter(Boolean).join(" | ");
    await expect.poll(async () => (orchard.sent().length === 1 ? "sent once" : `sent ${orchard.sent().length} times. The page says: ${await said()}`)).toBe("sent once");
    await expect.poll(async () => (await page.getByText(/it is not known whether this happened/).isVisible() ? "not known" : `The page says: ${await said()}`)).toBe("not known");
    expect(orchard.sent()).toHaveLength(1);
    // What the owner chose is there, so there is nothing left to choose.
    await expect(menu).toHaveCount(0);
    await expect(page.getByText("Nothing was sent.")).toHaveCount(0);
  });
}

test("a new initiative whose task went into it says so, also if that answer is lost", async ({ page, orchard }) => {
  await losesAnswers(page, "/api/tasks/t-logs/initiative");
  await orchard.open("tasks/t-logs?panel=do.t-logs.initiative");
  const form = doing(page);
  await form.getByLabel("Name").fill("Logs that people read");
  await form.getByLabel("What is it about?").fill("Nobody scrolls for an error.");
  await form.getByRole("button", { name: "Create initiative" }).click();
  await expect(page.getByText(/it is not known whether this happened/)).toBeVisible();
  await expect(form).toContainText("The initiative Logs that people read is there, and this task is in it.");
  await expect(form.getByRole("button", { name: "Put this task into it" })).toHaveCount(0);
  await expect(page.getByText("Nothing was sent.")).toHaveCount(0);
});

test("however much a menu has to say, none of its rows lies over the words", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("tasks/t-logs");
  const menu = await choices(page, WAIT);
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 420 });
  mock.task("t-logs").plan.version++;
  await row(menu, new RegExp(LATE)).click();
  await expect(menu.getByRole("alert")).toBeVisible();
  mock.changed(["t-logs"], ["prj-orchard"]);
  await expect(menu).toContainText("Changed while you were here");
  const last = row(menu, "Set the step and the point yourself…");
  const words = menu.getByText(/^Build and every step after it/);
  const [above, below] = [(await last.boundingBox())!, (await words.boundingBox())!];
  expect(above.y + above.height).toBeLessThanOrEqual(below.y);
  // All of it can be reached.
  await menu.getByRole("button", { name: "I read what changed" }).click();
  await expect(menu.getByText("Changed while you were here")).toHaveCount(0);
  await last.click();
  await expect(doing(page)).toBeVisible();
});

test("an answer that comes late closes only its own menu", async ({ page, orchard }) => {
  await orchard.open("tasks/t-logs");
  const pendingChange = orchard.mock.holdChange();
  let menu = await choices(page, WAIT);
  await row(menu, new RegExp(LATE)).click();
  await pendingChange.asked;
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  menu = await choices(page, "Put it into an initiative…");
  pendingChange.release();
  await expect.poll(() => orchard.mock.task("t-logs").plan.waits.length).toBe(1);
  await page.waitForTimeout(1700);
  await expect(row(menu, "New initiative…")).toBeVisible();
});

test("a new initiative takes the task also if the panel is closed before it is there", async ({ page, orchard }) => {
  await orchard.open("tasks/t-logs?panel=do.t-logs.initiative");
  const form = doing(page);
  await form.getByLabel("Name").fill("Logs that people read");
  await form.getByLabel("What is it about?").fill("Nobody scrolls for an error.");
  const pendingChange = orchard.mock.holdChange();
  await form.getByRole("button", { name: "Create initiative" }).click();
  await pendingChange.asked;
  await page.getByRole("button", { name: "Close the panel" }).click();
  await expect(form).toHaveCount(0);
  pendingChange.release();
  await expect.poll(() => orchard.mock.task("t-logs").initiativeId).not.toBe(undefined);
});

test("the menu says until when it waits and what counts, and its last row is always in sight", async ({ page, orchard }) => {
  orchard.mock.task("t-council").onlyReads = true;
  await orchard.open("tasks/t-logs");
  const menu = await choices(page, WAIT);
  await expect(menu).toContainText("wait until the task you tap is merged, or accepted if it only reads. What you set counts as yours, so the Lead cannot loosen it. Saving starts nothing.");
  const last = row(menu, "Set the step and the point yourself…");
  await expect(last).toBeInViewport({ ratio: 1 });
  // The keys go through all of them, and each is in sight.
  await menu.getByRole("combobox").focus();
  for (let i = await menu.getByRole("option").count(); i > 0; i--) {
    await page.keyboard.press("ArrowDown");
    await expect(menu.locator("[data-highlighted]")).toBeInViewport({ ratio: 0.9 });
  }
  await expect(last).toBeInViewport({ ratio: 1 });
  await row(menu, /worth it/).click();
  await expect(menu).toHaveCount(0);
  expect(orchard.sent()[0]!.body).toMatchObject({ waits: [{ on: "t-council", until: "accepted" }] });
});

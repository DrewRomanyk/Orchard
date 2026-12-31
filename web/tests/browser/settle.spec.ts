// Guards tap: no tap puts away an answer that nobody has read
import type { Locator, Page } from "@playwright/test";
import { audit, expect, presses, sidebar, styled, tapRow, test, type Orchard } from "./orchard.ts";

// The owner settles a thread or snoozes it. Both only take it out of sight.

const row = async (page: Page, id: string) => (await sidebar(page)).locator(`[data-thread="${id}"]`);
const group = async (page: Page, name: "Working" | "Snoozed" | "Settled") => (await sidebar(page)).getByRole("button", { name: new RegExp(`^${name} ?,`) });
const closeDrawer = async (page: Page) => { if (test.info().project.name === "phone") await page.keyboard.press("Escape"); };
const tool = (page: Page, name: "Settle" | "Snooze" | "Snoozed" | "Take it back") => page.getByRole("button", { name, exact: true }).and(page.locator(":not([type=submit])"));
const choices = (page: Page) => page.getByRole("dialog", { name: "Snooze" });
const awayOf = (orchard: Orchard) => orchard.sent().filter(({ path }) => path.endsWith("/away")).map(({ body }) => body as { newest: number; away: boolean; until?: number });
const SETTLED = "Settled. A message brings it back.";
/** So long a message has to stand there before a tap is meant for it too. */
const stood = (page: Page) => page.waitForTimeout(1100);
const HOUR = 3_600_000;
/** Goes on in the frame in which `words` stand on the page, there if a place is given. `expect` looks only now and then, and what a test does at once after that would come too late. */
const asSoonAs = (page: Page, words: string, at?: { x: number; y: number }) => page.waitForFunction(([words, at]) => {
  const all = at ? [document.elementFromPoint(at.x, at.y)?.closest("button")] : document.querySelectorAll("[role=log]");
  return [...all].some((one) => one?.textContent.includes(words));
}, [words, at] as const, { polling: "raf" });

test("the owner settles a thread, finds it again, and takes it back", async ({ page, orchard }) => {
  await orchard.open("threads/h1");
  await stood(page);
  await tool(page, "Settle").click();
  await expect(page.getByText(SETTLED)).toBeVisible();
  await audit(page);
  expect(awayOf(orchard)).toEqual([expect.objectContaining({ newest: 2, away: true })]);
  expect(awayOf(orchard)[0]).not.toHaveProperty("until");
  // What the owner just did themselves is no news to them, so they can change their mind right there.
  await expect(page.getByText("Changed while you were here")).toHaveCount(0);
  await tool(page, "Take it back").click();
  await expect(page.getByText(SETTLED)).toHaveCount(0);
  await tool(page, "Settle").click();
  await expect(page.getByText(SETTLED)).toBeVisible();
  expect(awayOf(orchard).map(({ away }) => away)).toEqual([true, false, true]);
  // The group is folded, but the thread that is open stands in sight.
  await expect(await group(page, "Settled")).toHaveAttribute("aria-expanded", "false");
  await expect(await group(page, "Settled")).toHaveText(/1$/);
  await expect(await row(page, "h1")).toHaveAttribute("aria-current", "page");
  await closeDrawer(page);
  await page.goto(`${orchard.url}#/settings`);
  await expect(await row(page, "h2")).toBeVisible();
  await expect(await row(page, "h1")).toHaveCount(0);
  await (await group(page, "Settled")).click();
  await audit(page);
  await (await row(page, "h1")).click();
  await tool(page, "Take it back").click();
  await expect(page.getByText(SETTLED)).toHaveCount(0);
  await expect(await group(page, "Settled")).toHaveCount(0);
  await expect((await sidebar(page)).getByRole("list", { name: "Your turn" }).locator('[data-thread="h1"]')).toBeVisible();
});

const CHANGED = "The thread had just changed, so nothing was sent.";
/** On another device the owner settles it, or snoozes it. */
const elsewhere = ({ mock }: Orchard, until?: number) => {
  expect(mock.threads.put(mock.thread("h1"), { newest: 2, away: true, ...(until !== undefined && { until }) })).toBeUndefined();
  mock.changed([], [], ["h1"]);
};
const middle = async (one: Locator) => { const box = (await one.boundingBox())!; return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; };
/** One tap and no second one. `click` taps again when the first one was refused, and by then the news can have stood long enough. */
const tapOnce = async (page: Page, one: Locator) => { const lift = await presses(page, await middle(one)); await lift(); };

// In the menu the space bar chooses as it goes down, so there it leaves no time for anything.
for (const [where, by] of [["the bar", "a finger or the mouse"], ["the bar", "the space bar"], ["the menu", "a finger or the mouse"]] as const) {
  test(`letting ${by} go on "Settle" in ${where} does not take back what was settled elsewhere meanwhile`, async ({ page, orchard }) => {
    const inMenu = where === "the menu";
    if (inMenu) await page.setViewportSize({ width: 300, height: 700 });
    await orchard.open("threads/h1");
    const menu = async () => { if (inMenu) await page.getByRole("button", { name: "More about this thread" }).click(); };
    const one = (name: "Settle" | "Take it back") => (inMenu ? page.getByRole("menuitem", { name, exact: true }) : tool(page, name));
    await menu();
    await expect(one("Settle")).toBeVisible();
    await one("Settle").evaluate((el) => Promise.all((el.closest("[role=menu]") ?? el).getAnimations().map(({ finished }) => finished)));
    let ends = () => page.keyboard.up(" ");
    if (by === "the space bar") {
      await one("Settle").focus();
      await page.keyboard.down(" ");
    } else ends = await presses(page, await middle(one("Settle")));
    elsewhere(orchard);
    await expect(one("Take it back")).toBeVisible();
    await ends();
    await expect(page.getByRole("alert")).toContainText(CHANGED);
    expect(awayOf(orchard)).toEqual([]);
    expect(orchard.mock.thread("h1").away).toEqual({ newest: 2, until: undefined });
    await expect(page.getByText(SETTLED)).toBeVisible();
    // The next tap means what it says.
    await stood(page);
    await menu();
    await one("Take it back").click();
    await expect(page.getByText(SETTLED)).toHaveCount(0);
    expect(awayOf(orchard).map(({ away }) => away)).toEqual([false]);
    await expect(page.getByText(CHANGED)).toHaveCount(0);
  });
}

test("a double tap settles a thread once, and a tap right after it was settled elsewhere does not take it back", async ({ page, orchard }) => {
  await orchard.open("threads/h1");
  await stood(page);
  const at = await middle(tool(page, "Settle"));
  /** The sign and its word are not equally wide, but both buttons are there. */
  const taps = async () => { const lift = await presses(page, at); await lift(); };
  await taps();
  await asSoonAs(page, "Take it back", at);
  await taps();
  await expect(page.getByRole("alert")).toContainText(CHANGED);
  expect(awayOf(orchard).map(({ away }) => away)).toEqual([true]);
  await stood(page);
  await tool(page, "Take it back").click();
  await expect(tool(page, "Settle")).toBeVisible();
  await stood(page);
  elsewhere(orchard);
  await asSoonAs(page, "Take it back", at);
  await taps();
  await expect(page.getByRole("alert")).toContainText(CHANGED);
  expect(awayOf(orchard).map(({ away }) => away)).toEqual([true, false]);
  await expect(page.getByText(SETTLED)).toBeVisible();
});

test("an answer that comes while the owner holds a key on \"Settle\" does not go out of sight with it", async ({ page, orchard }) => {
  await orchard.open("threads/h1");
  await stood(page);
  await tool(page, "Settle").focus();
  await page.keyboard.down(" ");
  orchard.mock.agentReplies("h1", "Or not at all.");
  await expect(page.getByRole("log").getByText("Or not at all.")).toBeVisible();
  // By now a new tap would be meant for it too.
  await stood(page);
  await page.keyboard.up(" ");
  await expect(page.getByRole("alert")).toContainText(CHANGED);
  expect(awayOf(orchard)).toEqual([]);
  await expect(page.getByText(SETTLED)).toHaveCount(0);
});

for (const from of ["its page", "the list"]) test(`letting the space bar go on "Take it back now", from ${from}, does not end a snooze that was moved elsewhere meanwhile`, async ({ page, orchard }) => {
  elsewhere(orchard, Date.now() + HOUR);
  await orchard.open(from === "its page" ? "threads/h1" : "settings");
  if (from === "its page") await tool(page, "Snoozed").click();
  else {
    await (await group(page, "Snoozed")).click();
    await (await row(page, "h1")).click({ button: "right" });
    await tapRow(page.getByRole("menuitem", { name: "Snoozed…" }));
  }
  const until = choices(page).getByText(/^Snoozed until/);
  const was = (await until.textContent())!;
  await stood(page);
  await choices(page).getByRole("button", { name: "Take it back now" }).focus();
  await page.keyboard.down(" ");
  elsewhere(orchard, Date.now() + 100 * HOUR);
  await expect(until).not.toHaveText(was);
  await page.keyboard.up(" ");
  await expect(choices(page).getByRole("alert")).toContainText(CHANGED);
  expect(awayOf(orchard)).toEqual([]);
  expect(orchard.mock.thread("h1").away).toBeDefined();
  await stood(page);
  await page.keyboard.press(" ");
  await expect.poll(() => awayOf(orchard).map(({ away }) => away)).toEqual([false]);
});

test("Enter that is still held down settles and takes back nothing more", async ({ page, orchard }) => {
  await orchard.open("threads/h1");
  await stood(page);
  const holds = async () => { for (let i = 0; i < 4; i++) await page.keyboard.down("Enter"); };
  const back = choices(page).getByRole("button", { name: "Take it back now" });
  await tool(page, "Snooze").click();
  await choices(page).getByRole("button", { name: /^Tomorrow morning/ }).focus();
  await page.keyboard.down(" ");
  elsewhere(orchard, Date.now() + HOUR);
  await expect(back).toBeVisible();
  await page.keyboard.up(" ");
  await stood(page);
  // The focus goes from there to the first button.
  await choices(page).getByRole("button", { name: "Dismiss" }).focus();
  await page.keyboard.down("Enter");
  await expect(back).toBeFocused();
  await holds();
  await page.keyboard.up("Enter");
  await expect(choices(page).getByRole("alert")).toHaveCount(0);
  expect(awayOf(orchard)).toEqual([]);
  // A new press means it, and only once.
  await page.keyboard.press("Enter");
  await expect(choices(page)).toHaveCount(0);
  await stood(page);
  await tool(page, "Settle").focus();
  await page.keyboard.down("Enter");
  await expect(tool(page, "Take it back")).toBeFocused();
  await holds();
  await page.keyboard.up("Enter");
  expect(awayOf(orchard).map(({ away }) => away)).toEqual([false, true]);
  await expect(page.getByText(CHANGED)).toHaveCount(0);
});

test("software that taps by itself, without any press, settles a thread that a tap opened", async ({ page, orchard }) => {
  await orchard.open("settings");
  await (await row(page, "h1")).click();
  await expect(tool(page, "Settle")).toBeVisible();
  await stood(page);
  await tool(page, "Settle").evaluate((el: HTMLElement) => el.click());
  await expect(page.getByText(SETTLED)).toBeVisible();
  expect(awayOf(orchard).map(({ away }) => away)).toEqual([true]);
});

test("a choice of a time does not say what was refused for another thread", async ({ page, orchard }) => {
  await orchard.open("threads/h1");
  await stood(page);
  await tool(page, "Settle").focus();
  await page.keyboard.down(" ");
  elsewhere(orchard);
  await expect(tool(page, "Take it back")).toBeVisible();
  await page.keyboard.up(" ");
  await expect(page.getByRole("alert")).toContainText(CHANGED);
  await (await row(page, "h2")).click({ button: "right" });
  await tapRow(page.getByRole("menuitem", { name: "Snooze…" }));
  await expect(choices(page)).toBeVisible();
  await expect(page.getByText(CHANGED)).toHaveCount(1);
  await expect(choices(page).getByText(CHANGED)).toHaveCount(0);
});

test("while the answer to one tap is still to come, the menu of the same thread takes none", async ({ page, orchard }) => {
  await orchard.open("threads/h1");
  await stood(page);
  let answers = () => {};
  const held = new Promise<void>((done) => { answers = done; });
  await page.route("**/api/threads/h1/away", async (route) => {
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  }, { times: 1 });
  await tool(page, "Settle").click();
  await expect(page.getByText(SETTLED)).toBeVisible();
  await (await row(page, "h1")).click({ button: "right" });
  const back = page.getByRole("menuitem", { name: "Take it back", exact: true });
  await expect(back).toHaveAttribute("aria-disabled", "true");
  answers();
  await expect(back).not.toHaveAttribute("aria-disabled", "true");
  await stood(page);
  await tapRow(back);
  await expect(page.getByText(SETTLED)).toHaveCount(0);
  expect(awayOf(orchard).map(({ away }) => away)).toEqual([true, false]);
});

test("a click that comes with the press of another button does not take a thread back", async ({ page, orchard }) => {
  await orchard.open("threads/h1");
  await expect(tool(page, "Settle")).toBeVisible();
  // In Safari the click of a finger has another pointer and time than its press. On a busy page it can come after a later press.
  const does = (name: "Settle" | "Take it back" | "Snooze" | "Snoozed", ...kinds: string[]) => tool(page, name).evaluate((el, kinds) => {
    for (const kind of kinds) el.dispatchEvent(kind === "click" ? new MouseEvent(kind, { bubbles: true, cancelable: true, detail: 1 }) : new PointerEvent(kind, { bubbles: true, pointerId: 77 }));
  }, kinds);
  await does("Settle", "pointerdown", "pointerup");
  elsewhere(orchard);
  await expect(tool(page, "Take it back")).toBeVisible();
  await stood(page);
  await does("Snooze", "pointerdown", "pointerup");
  await does("Take it back", "click");
  await expect(page.getByRole("alert")).toContainText(CHANGED);
  expect(awayOf(orchard)).toEqual([]);
  await does("Take it back", "pointerdown", "pointerup", "click");
  await expect(page.getByText(SETTLED)).toHaveCount(0);
});

test("the mouse can go down on the button of the menu and settle a thread by being let go on that row", async ({ page, orchard }) => {
  test.skip(test.info().project.name === "phone", "A finger taps twice.");
  await page.setViewportSize({ width: 300, height: 700 });
  await orchard.open("threads/h1");
  await stood(page);
  await page.getByRole("button", { name: "More about this thread" }).hover();
  await page.mouse.down();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await menu.evaluate((menu) => Promise.all(menu.getAnimations().map((one) => one.finished)));
  // The menu takes nothing that is let go right after it opened.
  await page.waitForTimeout(400);
  await page.getByRole("menuitem", { name: "Settle", exact: true }).hover();
  await page.mouse.up();
  await expect(page.getByText(SETTLED)).toBeVisible();
  expect(awayOf(orchard).map(({ away }) => away)).toEqual([true]);
});

for (const from of ["its page", "the list"]) test(`a finger on a time to snooze until, from ${from}, does not take back what was snoozed elsewhere meanwhile`, async ({ page, orchard }) => {
  await orchard.open("threads/h1");
  const back = choices(page).getByRole("button", { name: "Take it back now" });
  if (from === "its page") await tool(page, "Snooze").click();
  else {
    await (await row(page, "h1")).click({ button: "right" });
    await tapRow(page.getByRole("menuitem", { name: "Snooze…" }));
  }
  await expect(choices(page)).toBeVisible();
  await choices(page).evaluate((el) => Promise.all(el.getAnimations().map(({ finished }) => finished)));
  // Once to see where it comes, and back.
  elsewhere(orchard, Date.now() + HOUR);
  const at = await middle(back);
  orchard.mock.threads.put(orchard.mock.thread("h1"), { newest: 2, away: false });
  orchard.mock.changed([], [], ["h1"]);
  await expect(back).toHaveCount(0);
  expect(await choices(page).evaluate((el, { x, y }) => el.contains(document.elementFromPoint(x, y)), at)).toBe(true);
  const lift = await presses(page, at);
  elsewhere(orchard, Date.now() + HOUR);
  await expect(back).toBeVisible();
  expect(await back.evaluate((el, { x, y }) => el.contains(document.elementFromPoint(x, y)), at), "it is under the finger").toBe(true);
  await lift();
  // A mouse taps only where it went down as well.
  if (test.info().project.name === "phone") await expect(choices(page).getByRole("alert"), "the choice does not cover it").toContainText(CHANGED);
  else await page.waitForTimeout(300);
  expect(awayOf(orchard)).toEqual([]);
  expect(orchard.mock.thread("h1").away).toBeDefined();
});

test("the words that a tap on a time was refused can move the rows, so the next tap at once chooses none", async ({ page, orchard }) => {
  await orchard.open("settings");
  const one = await row(page, "h1");
  // So low that the choice stands above the row, with room to grow also by day, when it has "Later today" as well.
  await styled(page, 'li:has([data-thread="h1"]):not(:has(li)) { margin-top: 200px; }');
  await page.setViewportSize({ width: page.viewportSize()!.width, height: Math.ceil((await one.boundingBox())!.y) + 60 });
  await one.evaluate((el) => el.scrollIntoView({ block: "end" }));
  // `click` would scroll the row up as soon as anything is in its way, such as the drawer that still comes in, and then there is room below it.
  if (test.info().project.name === "phone") await tapRow(one.locator("xpath=ancestor::li[1]").locator('[data-more="thread.h1"]'));
  else {
    const { x, y } = await middle(one);
    await page.mouse.click(x, y, { button: "right" });
  }
  await tapRow(page.getByRole("menuitem", { name: "Snooze…" }));
  await expect(choices(page)).toBeVisible();
  await choices(page).evaluate((el) => Promise.all(el.getAnimations().map(({ finished }) => finished)));
  await stood(page);
  await expect(page.locator("[data-slot=popover-content]").and(page.locator("[data-side=top]"))).toBeVisible();
  const morning = choices(page).getByRole("button", { name: /^Tomorrow morning/ });
  const at = await middle(morning);
  const lift = await presses(page, at);
  elsewhere(orchard, Date.now() + HOUR);
  await expect(choices(page).getByRole("button", { name: "Take it back now" })).toBeVisible();
  // By now a new tap would be meant for that too.
  await stood(page);
  await lift();
  // In the frame in which the words have moved the rows, or on a busy computer the half second would be over.
  const moved = await page.waitForFunction((y) => {
    const [morning, next] = ["Tomorrow morning", "Next week"].map((name) => [...document.querySelectorAll("[data-slot=popover-content] button")].find((one) => one.textContent.startsWith(name))?.getBoundingClientRect());
    return document.querySelector("[data-slot=popover-content] [role=alert]") && morning && next && morning.y + morning.height / 2 < y - 8 && { x: next.x + next.width / 2, y: next.y + next.height / 2 };
  }, at.y, { polling: "raf", timeout: 4000 });
  await (await presses(page, (await moved.jsonValue()) as { x: number; y: number }))();
  await expect(choices(page).getByRole("alert")).toContainText(CHANGED);
  expect(awayOf(orchard)).toEqual([]);
  // Whoever has seen where they stand now can choose.
  await page.waitForTimeout(600);
  await tapOnce(page, morning);
  await expect(choices(page)).toHaveCount(0);
  expect(awayOf(orchard)).toHaveLength(1);
});

test("a time that is refused says so in sight, also where the choice has no room to grow", async ({ page, orchard }) => {
  await orchard.open("settings");
  const one = await row(page, "h1");
  await page.setViewportSize({ width: page.viewportSize()!.width, height: Math.ceil((await one.boundingBox())!.y) + 60 });
  await one.scrollIntoViewIfNeeded();
  if (test.info().project.name === "phone") await one.locator("xpath=ancestor::li[1]").locator('[data-more="thread.h1"]').click();
  else await one.click({ button: "right" });
  await tapRow(page.getByRole("menuitem", { name: "Snooze…" }));
  await expect(choices(page)).toBeVisible();
  await choices(page).evaluate((el) => Promise.all(el.getAnimations().map(({ finished }) => finished)));
  const other = choices(page).getByRole("button", { name: /^Another day or time/ });
  const isSeen = (words: Locator) => words.evaluate((el) => {
    const { x, y, width, height } = el.getBoundingClientRect();
    return [0.1, 0.9].every((down) => el.contains(document.elementFromPoint(x + width / 2, y + height * down)));
  });
  const refused = async (name: RegExp) => {
    const lift = await presses(page, await middle(choices(page).getByRole("button", { name })));
    await stood(page);
    elsewhere(orchard, Date.now() + HOUR);
    await expect(choices(page).getByRole("button", { name: "Take it back now" })).toBeAttached();
    await lift();
    await expect.poll(() => isSeen(choices(page).getByText(CHANGED))).toBe(true);
  };
  await refused(/^Tomorrow morning/);
  expect(awayOf(orchard)).toEqual([]);
  // The last row can be reached under the words, and with the calendar open they are still in sight.
  await stood(page);
  await other.click();
  await expect(choices(page).getByRole("button", { name: "The month before" })).toBeAttached();
  expect(await isSeen(choices(page).getByText(CHANGED))).toBe(true);
});

test("a group stands there only if something is in it, folded, with its number", async ({ page, orchard }) => {
  await orchard.open("settings");
  const nav = await sidebar(page);
  await expect(nav.getByRole("list", { name: "Your turn" }).getByRole("link")).toHaveCount(2);
  for (const name of ["Working", "Snoozed", "Settled"] as const) await expect(await group(page, name)).toHaveCount(0);
  const { threads } = orchard.mock;
  const one = threads.start({ text: "Think about it", accountId: "acc-codex" });
  threads.put(orchard.mock.thread("h1"), { newest: 2, away: true });
  threads.put(orchard.mock.thread("h2"), { newest: 4, away: true, until: Date.now() + HOUR });
  orchard.mock.changed([], [], ["h1", "h2", one.id]);
  await expect(nav.getByRole("list", { name: "Your turn" })).toHaveCount(0);
  for (const [name, id] of [["Working", one.id], ["Snoozed", "h2"], ["Settled", "h1"]] as const) {
    const fold = await group(page, name);
    await expect(fold).toHaveAttribute("aria-expanded", "false");
    await expect(fold).toHaveText(/1$/);
    await expect(await row(page, id)).toHaveCount(0);
    // With the keyboard alone.
    await fold.focus();
    await page.keyboard.press("Enter");
    await expect(await row(page, id)).toBeVisible();
    await expect(fold).toBeFocused();
  }
  // Nothing waits for something else to happen, so nothing says that it does.
  await expect(nav.getByText("Waiting", { exact: true })).toHaveCount(0);
  await audit(page);
  // Once its agent is through, it is the owner's turn.
  orchard.mock.agentReplies(one.id, "Fine.");
  await expect(nav.getByRole("list", { name: "Your turn" }).locator(`[data-thread="${one.id}"]`)).toBeVisible();
  await expect(await group(page, "Working")).toHaveCount(0);
});

test("the owner snoozes a thread until a usual time, and it comes back then by itself", async ({ page, orchard }) => {
  await orchard.open("threads/h1");
  await stood(page);
  await tool(page, "Snooze").click();
  await expect(choices(page).getByRole("button", { name: /^Tomorrow morning/ })).toBeVisible();
  await expect(choices(page).getByRole("button", { name: /^Next week/ })).toBeVisible();
  await expect(choices(page).getByRole("button", { name: "Take it back now" })).toHaveCount(0);
  await audit(page);
  await choices(page).getByRole("button", { name: /^Tomorrow morning/ }).click();
  await expect(choices(page)).toHaveCount(0);
  await expect(page.getByText(/^Snoozed until .*\. A message brings it back before that\.$/)).toBeVisible();
  const [tap] = awayOf(orchard);
  const morning = await page.evaluate(() => { const now = new Date(); return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9).getTime(); });
  expect(tap).toEqual(expect.objectContaining({ newest: 2, away: true, until: morning }));
  await expect(await group(page, "Snoozed")).toHaveText(/1$/);
  await expect(await row(page, "h1")).toHaveAccessibleName(/, back at /);
  await closeDrawer(page);
  // Another time in its place, and then no time at all.
  await tool(page, "Snoozed").click();
  await expect(choices(page).getByText(/^Snoozed until/)).toBeVisible();
  await choices(page).getByRole("button", { name: /^Next week/ }).click();
  await expect.poll(() => awayOf(orchard).length).toBe(2);
  expect(awayOf(orchard)[1]!.until).toBeGreaterThan(morning);
  await expect(choices(page)).toHaveCount(0);
  await tool(page, "Snoozed").click();
  await choices(page).getByRole("button", { name: "Take it back now" }).click();
  await expect(page.getByText(/^Snoozed until .* before that\.$/)).toHaveCount(0);
  await expect(tool(page, "Snooze")).toBeVisible();
  expect(awayOf(orchard)[2]).toEqual(expect.objectContaining({ away: false }));
  expect(awayOf(orchard)[2]).not.toHaveProperty("until");

  orchard.mock.threads.put(orchard.mock.thread("h2"), { newest: 4, away: true, until: Date.now() + HOUR });
  orchard.mock.changed([], [], ["h2"]);
  await expect(await group(page, "Snoozed")).toBeVisible();
  const generation = orchard.mock.thread("h2").run.generation;
  orchard.mock.threads.wakes(orchard.mock.thread("h2"));
  orchard.mock.changed([], [], ["h2"]);
  await expect(await group(page, "Snoozed")).toHaveCount(0);
  await expect((await sidebar(page)).getByRole("list", { name: "Your turn" }).locator('[data-thread="h2"]')).toBeVisible();
  // It says so until a page showed it, on every device.
  await expect(await row(page, "h2")).toHaveAccessibleName(/, (new answer|back from a snooze)/);
  // Nothing starts because of it.
  expect(orchard.mock.thread("h2").run.generation).toBe(generation);
});

test("a time of the owner's own is taken only if it is to come", async ({ page, orchard }) => {
  await orchard.open("threads/h1");
  await stood(page);
  await tool(page, "Snooze").click();
  await expect(choices(page).locator("input")).toHaveCount(0);
  await choices(page).getByRole("button", { name: "Another day or time" }).click();
  const named = (days: number) => page.evaluate((days) => {
    const then = new Date();
    then.setDate(then.getDate() + days);
    then.setHours(16, 30, 0, 0);
    return { day: then.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" }), at: then.getTime() };
  }, days);
  const day = (name: string) => choices(page).getByRole("button", { name, exact: true });
  const time = async (which: number) => {
    await choices(page).getByRole("button", { name: /^Time: / }).click();
    await page.getByRole("menuitemradio").nth(which).click();
  };
  const snooze = choices(page).getByRole("button", { name: "Snooze", exact: true });
  const today = await named(0), then = await named(3), gone = await named(-1);
  const back = choices(page).getByRole("button", { name: "The month before" });
  if (!await day(today.day).count()) await back.click();
  // What is over cannot be chosen, neither a day nor a month.
  await expect(back).toBeDisabled();
  if (await day(gone.day).count()) await expect(day(gone.day)).toBeDisabled();
  await day(today.day).click();
  await time(0);
  await expect(choices(page).getByRole("alert")).toHaveCount(0);
  await snooze.click();
  await expect(choices(page).getByRole("alert")).toHaveText("This time is over already.");
  await expect(snooze).toHaveAccessibleDescription("This time is over already.");
  await audit(page);
  expect(awayOf(orchard)).toEqual([]);
  // The arrow keys go on into the next month.
  await day(today.day).focus();
  for (const _ of [1, 2, 3]) await page.keyboard.press("ArrowRight");
  await expect(day(then.day)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(day(then.day)).toHaveAttribute("aria-pressed", "true");
  await time(33);
  await expect(choices(page).getByRole("alert")).toHaveCount(0);
  await snooze.click();
  await expect(page.getByText(/^Snoozed until .* before that\.$/)).toBeVisible();
  expect(awayOf(orchard)).toEqual([expect.objectContaining({ away: true, until: then.at })]);
});

test("the choice of a time opens and closes with the keyboard, and the focus goes back", async ({ page, orchard }) => {
  await orchard.open("threads/h1");
  await tool(page, "Snooze").focus();
  await page.keyboard.press("Enter");
  await expect(choices(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(choices(page)).toHaveCount(0);
  await expect(tool(page, "Snooze")).toBeFocused();
  expect(awayOf(orchard)).toEqual([]);
});

test("a message without an answer asks for nothing while its thread is settled, and an agent at work keeps it here", async ({ page, orchard }) => {
  const one = orchard.mock.threads.start({ text: "Think about it", accountId: "acc-codex" });
  await orchard.open(`threads/${one.id}`);
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
  for (const name of ["Settle", "Snooze"] as const) {
    await expect(tool(page, name)).toHaveAttribute("aria-disabled", "true");
    await expect(tool(page, name)).toHaveAccessibleDescription(/^Not while an agent is at work/);
  }
  await page.getByRole("button", { name: "More about this thread" }).click();
  await page.getByRole("menuitem", { name: "The log of its runs" }).click();
  await expect(page).toHaveURL(new RegExp(`panel=log\\.${one.id}`));
  await expect(page.getByRole("heading", { name: "The log of its runs" })).toBeVisible();
  await expect(page.getByRole("dialog"), "it opens beside the thread").toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "More about this thread" })).toBeFocused();
  orchard.mock.threads.ends(one, "lost", "Orchard ended while it ran.");
  orchard.mock.changed([], [], [one.id]);
  await expect((await sidebar(page)).getByRole("link", { name: /^Home/ })).toHaveText("Home9");
  await closeDrawer(page);
  await stood(page);
  await tool(page, "Settle").click();
  await expect(page.getByText(SETTLED)).toBeVisible();
  await expect((await sidebar(page)).getByRole("link", { name: /^Home/ })).toHaveText("Home8");
});

for (const until of [undefined, HOUR]) {
  test(`whatever is written later brings a ${until ? "snoozed" : "settled"} thread back at once`, async ({ page, orchard }) => {
    await orchard.open("threads/h1");
    orchard.mock.agentReplies("h1", "Or not at all.");
    await expect(page.getByRole("log").getByText("Or not at all.")).toBeVisible();
    await stood(page);
    if (until) {
      await tool(page, "Snooze").click();
      await choices(page).getByRole("button", { name: /^Tomorrow morning/ }).click();
    } else await tool(page, "Settle").click();
    const away = await group(page, until ? "Snoozed" : "Settled");
    await expect(away).toBeVisible();
    // An answer that had come before the tap goes along with it.
    expect(awayOf(orchard)).toEqual([expect.objectContaining({ newest: orchard.mock.thread("h1").talk.at(-1)!.n })]);
    await closeDrawer(page);
    await page.goto(`${orchard.url}#/settings`);
    orchard.mock.agentReplies("h1", "One more thought.");
    await expect(await group(page, until ? "Snoozed" : "Settled")).toHaveCount(0);
    await expect(await row(page, "h1")).toHaveAccessibleName(/, new answer/);
  });
}

test("an answer that comes right before the tap does not go out of sight with it", async ({ page, orchard }) => {
  await orchard.open("threads/h1");
  await expect(page.getByRole("log").getByText(orchard.mock.thread("h1").talk[1]!.text)).toBeVisible();
  await stood(page);
  const at = await middle(tool(page, "Settle"));
  orchard.mock.agentReplies("h1", "Or not at all.");
  await asSoonAs(page, "Or not at all.");
  await (await presses(page, at))();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByText(SETTLED)).toHaveCount(0);
  expect(orchard.mock.thread("h1").away).toBeUndefined();
  await expect(await group(page, "Settled")).toHaveCount(0);
  await closeDrawer(page);
  // Now it stood there for a while.
  await stood(page);
  await tool(page, "Settle").click();
  await expect(page.getByText(SETTLED)).toBeVisible();
});

test("a tap without any press, soon after an answer came, says to the Host what stood there before", async ({ page, orchard }) => {
  await orchard.open("threads/h1");
  await expect(page.getByRole("log").getByText(orchard.mock.thread("h1").talk[1]!.text)).toBeVisible();
  await stood(page);
  const taps = page.evaluate(async () => {
    const isThere = () => [...document.querySelectorAll("[role=log]")].some((one) => one.textContent.includes("Or not at all."));
    while (!isThere()) await new Promise((done) => requestAnimationFrame(done));
    // Half of the second for which it has to stand there. The page counts both, so a busy computer changes nothing.
    await new Promise((done) => setTimeout(done, 500));
    [...document.querySelectorAll<HTMLElement>("button")].find((one) => one.textContent === "Settle")!.click();
  });
  orchard.mock.agentReplies("h1", "Or not at all.");
  await taps;
  await expect(page.getByRole("alert")).toBeVisible();
  expect(awayOf(orchard).map(({ newest }) => newest)).toEqual([2]);
  expect(orchard.mock.thread("h1").away).toBeUndefined();
});

test("a thread that was read long ago comes back in sight, however many are newer", async ({ page, orchard }) => {
  const { threads } = orchard.mock;
  const h1 = orchard.mock.thread("h1");
  threads.put(h1, { newest: 2, away: true, until: Date.now() + HOUR });
  for (let i = 1; i <= 9; i++) orchard.mock.agentReplies(threads.start({ text: `Thought ${i}`, accountId: "acc-codex" }).id, "Fine.");
  await orchard.open();
  await expect(await group(page, "Snoozed")).toBeVisible();
  await expect(await row(page, "h1")).toHaveCount(0);
  threads.wakes(h1);
  orchard.mock.changed([], [], ["h1"]);
  const turn = (await sidebar(page)).getByRole("list", { name: "Your turn" });
  await expect(turn.getByRole("link").first()).toHaveAccessibleName(/^Should a finished task still show its log\? ?, back from a snooze/);
  // Newer answers go above it, and it stays in sight until a page showed it.
  for (let i = 1; i <= 6; i++) orchard.mock.agentReplies(threads.start({ text: `Later ${i}`, accountId: "acc-codex" }).id, "Fine.");
  orchard.mock.changed([], [], ["h1"]);
  await expect(turn.getByRole("link").first()).toHaveAccessibleName(/^Later 6/);
  await (await row(page, "h1")).click();
  await expect.poll(() => orchard.mock.posts.filter(({ path }) => path.endsWith("/h1/seen")).length).toBe(1);
  await expect(await row(page, "h1")).not.toHaveAccessibleName(/back from a snooze/);
});

test("a run that failed without a word is news to a tap as well", async ({ page, orchard }) => {
  const one = orchard.mock.threads.start({ text: "Think about it", accountId: "acc-codex" });
  orchard.mock.threads.ends(one, "lost", "Orchard ended while it ran.");
  await orchard.open(`threads/${one.id}`);
  await stood(page);
  await tool(page, "Snooze").click();
  await expect(choices(page)).toBeVisible();
  // On another device they ask for one more try, and that fails too. No message says so.
  const { generation } = one.run;
  expect(orchard.mock.threads.write(one, { accountId: "acc-codex", generation, working: false, newest: one.talk.at(-1)!.n })).toBeUndefined();
  orchard.mock.threads.ends(one, "failed", "It crashed.");
  orchard.mock.changed([], [], [one.id]);
  await expect(page.getByText(/It crashed\./)).toBeAttached();
  await tapOnce(page, choices(page).getByRole("button", { name: /^Tomorrow morning/ }));
  await expect(page.getByRole("alert")).toBeVisible();
  expect(one.away).toBeUndefined();
  await stood(page);
  await tool(page, "Settle").click();
  await expect(page.getByText(SETTLED)).toBeVisible();
});

test("many threads leave the projects in sight, and none that waits for the owner is behind the rest", async ({ page, orchard }) => {
  const old = orchard.mock.threads.start({ text: "The oldest of them", accountId: "acc-codex" });
  orchard.mock.threads.ends(old, "lost", "Orchard ended while it ran.");
  for (let i = 1; i <= 12; i++) {
    const { id } = orchard.mock.threads.start({ text: `Thought ${i}`, accountId: "acc-codex" });
    orchard.mock.agentReplies(id, "Fine.");
  }
  await orchard.open("settings");
  const nav = await sidebar(page);
  const turn = nav.getByRole("list", { name: "Your turn" });
  await expect(turn.getByRole("link")).toHaveCount(6);
  await expect(turn.locator(`[data-thread="${old.id}"]`)).toBeVisible();
  await expect(turn.getByRole("link").first()).toHaveText(/^Thought 12/);
  const more = nav.getByRole("button", { name: /more threads/ });
  await expect(more).toHaveAccessibleName(/^9 more threads ?, with a new answer$/);
  await more.click();
  await expect(turn.getByRole("link")).toHaveCount(15);
  await audit(page);
  // Only the list scrolls, and not the drawer around it.
  const drawer = page.getByRole("dialog").filter({ has: nav });
  if (test.info().project.name === "phone") expect(await drawer.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
  await nav.getByRole("button", { name: "Show fewer" }).click();
  await expect(turn.getByRole("link")).toHaveCount(6);
});

test("a sidebar without the threads says so, and still has the projects", async ({ page, orchard }) => {
  await page.route("**/api/threads", (route) => route.fulfill({ status: 500, json: { error: "internal", message: "No." } }));
  await orchard.open();
  const nav = await sidebar(page);
  await expect(nav.getByText("Your threads could not be read.")).toBeVisible();
  await expect(nav.locator('[data-project="prj-orchard"]')).toBeVisible();
});

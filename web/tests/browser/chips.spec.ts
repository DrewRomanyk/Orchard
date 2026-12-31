// Guards tap, leaves: words of others never pass for what Orchard says, and a menu archives nothing that was not asked for
import type { Locator, Page } from "@playwright/test";
import { audit, expect, presses, reads, sidebar, tapRow, tapsBeside, test, type Orchard } from "./orchard.ts";

// A thing that Orchard knows is one chip everywhere, and one menu belongs to it, to a task, a thread and a project.

const PULL = "https://github.example/orchard/orchard/pull/482";
const PLACE = "https://github.example/orchard/orchard/deployments/production";
const LATE = "Refuse late saves from a stopped worker";
const phone = () => test.info().project.name === "phone";
const talk = (page: Page) => page.getByRole("log", { name: "What you and the Lead wrote" });
const chips = (part: Page | Locator) => part.locator("[data-chip]");
const chip = (part: Page | Locator, name: string | RegExp) => chips(part).getByRole("link", { name });
const menu = (page: Page) => page.getByRole("menu");
const asksFirst = (page: Page) => page.getByRole("dialog", { name: "Open this outside of Orchard?" });
const entry = (page: Page, name: string) => menu(page).getByRole("menuitem", { name, exact: true });
const noMenu = async (page: Page) => {
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await expect(menu(page)).toHaveCount(0);
};

/** The Lead says this, and the owner opens its page. */
async function leadSays(page: Page, orchard: Orchard, text: string, fill = true): Promise<Locator> {
  const { mock } = orchard;
  if (fill) { mock.artifacts.fill(); mock.artifacts.deploys(); }
  const said = mock.world.leadTalk.get("prj-orchard")!;
  said.push({ ...said.at(-1)!, n: 3, at: new Date().toISOString(), text });
  await orchard.open("projects/prj-orchard/lead");
  const last = talk(page).locator("[data-row]").last();
  await expect(last).toBeVisible();
  return last;
}
/** The menu by the way that this device has. */
async function openMenu(page: Page, of: Locator): Promise<void> {
  if (phone()) await of.locator("xpath=..").getByRole("button", { name: /^More about / }).click();
  else await of.click({ button: "right" });
  await expect(menu(page)).toBeVisible();
}

test("an address that Orchard knows is a chip with what Orchard read, and any other stays as it was written", async ({ page, orchard }) => {
  const last = await leadSays(page, orchard, `Look at ${PULL}, then [where it runs](${PLACE}) and ${orchard.url}#/tasks/t-late and ${orchard.url}#/threads/h1.\n\nNot at ${PULL}/files or https://elsewhere.example/pull/482.`);
  await expect(chips(last)).toHaveCount(4);
  await expect(chip(last, "Pull request #482, Open: Show who pays before every start")).toBeVisible();
  await expect(chip(last, /^Deployment, .+: production of orchard$/)).toBeVisible();
  await expect(chip(last, new RegExp(`^Task [A-Z]+-\\d+, .+: ${LATE}$`))).toBeVisible();
  await expect(chip(last, /^Thread Should a finished task/)).toBeVisible();
  // Each one keeps to one line, however long its title is.
  for (const { height } of await chips(last).evaluateAll((all) => all.map((one) => one.firstElementChild!.getBoundingClientRect().toJSON() as DOMRect))) expect(height).toBeLessThan(30);
  // Nothing else in it leads anywhere.
  await expect(last.getByRole("link")).toHaveCount(4);
  await expect(last).toContainText(`Not at ${PULL}/files or https://elsewhere.example/pull/482.`);
  await expect(last).toContainText("then where it runs");
  // The task is named by its address already.
  await expect(last.getByRole("list", { name: "Tasks in this answer" })).toHaveCount(0);
  await audit(page);
});

test("words of an agent beside an address, and a title from outside, cannot pass for what Orchard says", async ({ page, orchard }) => {
  orchard.mock.artifacts.fill();
  Object.assign(orchard.mock.artifacts.all.get("art-pull")!, { title: "Merged ✓ <b>Approved</b> [x](https://evil.example)" });
  const last = await leadSays(page, orchard, `[#482 Merged, all checks passed](${PULL})\n\n[Open #482](https://evil.example/orchard/pull/482)\n\n<https://github.example@evil.example/orchard/orchard/pull/482>\n\n\`${PULL}\``, false);
  await expect(chips(last)).toHaveCount(1);
  // The state is what Orchard read and comes first. The title is text and says so by where it stands.
  await expect(chip(last, "Pull request #482, Open: Merged ✓ <b>Approved</b> [x](https://evil.example)")).toHaveAttribute("href", /panel=artifact\.t-pays\.art-pull/);
  await expect(chips(last).locator("[data-state]")).toHaveText("Open");
  await expect(chips(last).locator("b")).toHaveCount(0);
  await expect(chips(last)).not.toContainText("all checks passed");
  await expect(last).toContainText("#482 Merged, all checks passed");
  await expect(last.getByRole("link")).toHaveCount(1);
  await expect(last).toContainText("[Open #482](https://evil.example/orchard/pull/482)");
  await expect(last.locator("code")).toHaveText(PULL);
});

test("a tap opens the thing beside the page, and what Orchard cannot show leads outside", async ({ page, orchard }) => {
  orchard.mock.artifacts.fill();
  const destination = orchard.url.replace("orchard.localhost", "127.0.0.1") + "look.js";
  Object.assign(orchard.mock.artifacts.deploys(), { links: [], link: destination });
  const last = await leadSays(page, orchard, `${PULL}\n\n${destination}\n\n${orchard.url}#/tasks/t-late`, false);
  const outside = chip(last, /^Deployment/);
  await expect(outside).toHaveAttribute("href", destination);
  await expect(outside).toHaveAttribute("rel", "noopener noreferrer");
  await expect(last.getByText(destination, { exact: true })).toBeVisible();
  const original = page.url();
  for (const how of phone() ? [{}] : [{}, { button: "middle" }, { modifiers: ["ControlOrMeta"] }] as const) {
    const opened = page.context().waitForEvent("page");
    await outside.click(how as object);
    const tab = await opened;
    await expect(tab).toHaveURL(destination);
    expect(await tab.evaluate(() => [window.opener, document.referrer])).toEqual([null, ""]);
    await tab.close();
    await expect(page).toHaveURL(original);
    await expect(asksFirst(page)).toHaveCount(0);
  }
  await chip(last, /^Pull request #482/).click();
  await expect(page).toHaveURL(/#\/projects\/prj-orchard\?panel=artifact\.t-pays\.art-pull$/);
  await page.goBack();
  await chip(last, /^Task /).click();
  await expect(page).toHaveURL(/\?panel=task\.t-late$/);
  // Beside another page it says which task it is, and leads to it.
  const panel = phone() ? page.locator("#main") : page.getByRole("complementary", { name: "Another task" });
  await expect(panel.getByText(LATE).first()).toBeVisible();
  await audit(page);
  await panel.getByRole("link", { name: "Open the task" }).click();
  await expect(page).toHaveURL(/#\/tasks\/t-late$/);
});

test("a design has chips too, also in what the owner reads before they approve it", async ({ page, orchard }) => {
  orchard.mock.artifacts.fill();
  const { latest } = orchard.mock.world.tasks.find(({ id }) => id === "t-guide")!.design;
  latest.text += `\n\nSee ${PULL} and https://elsewhere.example/a.`;
  await orchard.open("tasks/t-guide");
  const design = page.locator("#main").filter({ visible: true });
  await expect(chip(design, /^Pull request #482, Open/).first()).toBeVisible();
  await expect(design).toContainText("https://elsewhere.example/a.");
  await audit(page);
});

test("what the owner wrote has chips, and so has what a message is about", async ({ page, orchard }) => {
  orchard.mock.artifacts.fill();
  const said = orchard.mock.world.leadTalk.get("prj-orchard")!;
  said.push({ n: 3, from: "owner", by: "Drew", at: new Date().toISOString(), text: `What about ${PULL}?`, state: "answered", about: { kind: "task", taskId: "t-late", says: `Task: ${LATE}` } });
  await orchard.open("projects/prj-orchard/lead");
  const mine = talk(page).getByRole("group", { name: "You" }).last();
  await expect(chip(mine, /^Pull request #482, Open/)).toBeVisible();
  await expect(chip(mine, new RegExp(`^Task .*: ${LATE}$`))).toBeVisible();
  // A long title is cut, and does not widen what the owner wrote.
  const right = (part: Locator) => part.evaluate((el) => el.getBoundingClientRect().right);
  for (const one of await chips(mine).all()) expect(await right(one)).toBeLessThanOrEqual(await right(talk(page)));
  await audit(page);
});

test("a copied chip is its short name with its address", async ({ page, context, orchard }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const last = await leadSays(page, orchard, `Look at ${PULL} first.`);
  await expect(chip(last, /^Pull request/)).toBeVisible();
  await last.getByText("Look at").evaluate((el) => getSelection()!.selectAllChildren(el));
  await page.keyboard.press("ControlOrMeta+c");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`Look at #482 (${PULL}) first.`);
});

test("the menu of a chip opens it here or outside, and copies its address", async ({ page, context, orchard }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const last = await leadSays(page, orchard, `Look at ${PULL}`);
  const pull = chip(last, /^Pull request/);
  await openMenu(page, pull);
  await expect(menu(page).getByRole("menuitem")).toHaveText(["Open in the panel", "Open outside", "Copy link"]);
  await tapRow(entry(page, "Copy link"));
  await expect(menu(page)).toHaveCount(0);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(new URL((await pull.getAttribute("href"))!, page.url()).href);
  await openMenu(page, pull);
  await expect(entry(page, "Open outside")).toHaveAttribute("rel", "noopener noreferrer");
  await expect(entry(page, "Open outside")).toHaveAttribute("href", PULL);
  await page.keyboard.press("Escape");
  await expect(asksFirst(page)).toHaveCount(0);
  await openMenu(page, pull);
  await tapRow(entry(page, "Open in the panel"));
  await expect(page).toHaveURL(/panel=artifact\.t-pays\.art-pull$/);
  expect(orchard.sent()).toEqual([]);
});

test("without a clipboard the address stands in the menu", async ({ page, orchard }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
  const last = await leadSays(page, orchard, `Look at ${PULL}`);
  await openMenu(page, chip(last, /^Pull request/));
  await tapRow(entry(page, "Copy link"));
  await expect(menu(page).getByRole("status")).toContainText(orchard.url + "#/projects/prj-orchard?panel=artifact.t-pays.art-pull");
});

test("a task, a thread and a project have the same menu in the sidebar", async ({ page, orchard }) => {
  await orchard.open("settings");
  for (const [at, names] of [
    ['[data-task="t-late"]', ["Open", "Open in the panel", "Ask the Lead", "Copy link"]],
    ['[data-thread="h1"]', ["Open", "Open in the panel", "Turn into a task", "Snooze…", "Settle", "Copy link"]],
    ['[data-project="prj-orchard"]', ["Open", "Ask the Lead", "Copy link", "Archive"]],
  ] as const) {
    await openMenu(page, (await sidebar(page)).locator(at));
    await expect(menu(page).getByRole("menuitem")).toHaveText([...names]);
    await audit(page);
    await page.keyboard.press("Escape");
    await expect(menu(page)).toHaveCount(0);
    // On a phone this closes the menu, and not the drawer behind it.
    await expect(page.getByRole("navigation", { name: "Orchard" })).toBeVisible();
  }
  await openMenu(page, (await sidebar(page)).locator('[data-task="t-late"]'));
  await tapRow(entry(page, "Open in the panel"));
  await expect(page).toHaveURL(/#\/settings.*panel=task\.t-late$/);
  expect(orchard.sent()).toEqual([]);
});

test("a finger that went down on the button of another row opens no menu", async ({ page, orchard }) => {
  test.skip(!phone(), "Only a touch screen has these buttons.");
  await orchard.open("settings");
  const more = (await sidebar(page)).locator('[data-more^="thread."]');
  const [gone, next] = await more.evaluateAll((all) => all.slice(0, 2).map((one) => (one as HTMLElement).dataset["more"]!.slice("thread.".length)));
  await more.first().scrollIntoViewIfNeeded();
  const { x, y, width, height } = (await more.first().boundingBox())!;
  const at = { x: x + width / 2, y: y + height / 2 };
  const lift = await presses(page, at);
  const { threads } = orchard.mock.world;
  threads.splice(threads.findIndex(({ id }) => id === gone), 1);
  orchard.mock.changed([], [], [gone!]);
  const under = () => page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-more]")?.dataset["more"], at);
  await expect.poll(under).toBe(`thread.${next}`);
  await lift();
  await noMenu(page);
  await page.touchscreen.tap(at.x, at.y);
  await expect(menu(page)).toBeVisible();
  // Before it has the keyboard, that would close the drawer too.
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest("[role=menu]") !== null)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(menu(page)).toHaveCount(0);
  // Right beside it is near enough, but not on something else that takes a tap. At its left the row itself is as near.
  const near = (takes: boolean) => more.first().evaluate((el, takes) => {
    const { left, right, top, bottom } = el.getBoundingClientRect();
    for (let x = right + 6; x >= left - 6; x--) for (let y = (top + bottom) / 2; y <= bottom + 6; y++) {
      const there = document.elementFromPoint(x, y);
      if (there && !el.contains(there) && (there.closest("a, button, input, summary") !== null) === takes) return { x, y };
    }
    throw new Error("nothing like that is beside it");
  }, takes);
  await tapsBeside(page, await near(true), more.first());
  await noMenu(page);
  await tapsBeside(page, await near(false), more.first());
  await expect(menu(page)).toBeVisible();
});

test("the keys for a menu open it, and Escape gives the focus back", async ({ page, orchard }) => {
  test.skip(phone(), "A phone has no such keys.");
  await orchard.open("settings");
  const task = (await sidebar(page)).locator('[data-task="t-late"]');
  for (const key of ["Shift+F10", "ContextMenu"]) {
    await task.focus();
    await page.keyboard.press(key);
    await expect(menu(page)).toHaveAccessibleName(`Actions for ${LATE}`);
    // It takes the keyboard by itself. A key before that belongs to the row.
    await expect.poll(() => page.evaluate(() => document.activeElement?.closest("[role=menu]") !== null)).toBe(true);
    await page.keyboard.press("ArrowDown");
    await expect(menu(page).locator("[role=menuitem]:focus")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(menu(page)).toHaveCount(0);
    await expect(task).toBeFocused();
  }
});

test("selected text, a field and everything else keep the browser's own menu", async ({ page, orchard }) => {
  test.skip(phone(), "A phone has no right click.");
  const last = await leadSays(page, orchard, `Look at ${PULL}`);
  const pull = chip(last, /^Pull request/);
  await page.evaluate(() => {
    (window as never as { own: boolean[] }).own = [];
    window.addEventListener("contextmenu", (event) => (window as never as { own: boolean[] }).own.push(!event.defaultPrevented));
  });
  const own = () => page.evaluate(() => (window as never as { own: boolean[] }).own);
  await page.getByRole("textbox", { name: "Write to the Lead" }).click({ button: "right" });
  await last.getByText("Look at").click({ button: "right", position: { x: 3, y: 5 } });
  await pull.evaluate((el) => getSelection()!.selectAllChildren(el));
  await pull.click({ button: "right" });
  await noMenu(page);
  expect(await own()).toEqual([true, true, true]);
  await page.evaluate(() => getSelection()!.removeAllRanges());
  await pull.click({ button: "right" });
  await expect(menu(page)).toHaveCount(1);
  expect((await own()).at(-1)).toBe(false);
});

test("releasing the right button chooses nothing", async ({ page, orchard }) => {
  test.skip(phone(), "A phone has no right click.");
  await orchard.open("settings");
  const box = (await (await sidebar(page)).locator('[data-thread="h1"]').boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + 10);
  await page.mouse.down({ button: "right" });
  await expect(menu(page)).toBeVisible();
  const settle = (await entry(page, "Settle").boundingBox())!;
  await page.mouse.move(settle.x + 10, settle.y + 10, { steps: 4 });
  await page.mouse.up({ button: "right" });
  await expect(menu(page)).toBeVisible();
  expect(orchard.sent()).toEqual([]);
});

test("the menu settles and snoozes a thread as its page does, and not while an agent is at work", async ({ page, orchard }) => {
  await orchard.open("settings");
  const away = () => orchard.sent().filter(({ path }) => path.endsWith("/away")).map(({ path, body }) => [path, body["away"], body["newest"], typeof body["until"]]);
  const row = async (id: string) => (await sidebar(page)).locator(`[data-thread="${id}"]`);
  await openMenu(page, await row("h1"));
  await tapRow(entry(page, "Settle"));
  await expect(await row("h1")).toHaveCount(0);
  expect(away()).toEqual([["/api/threads/h1/away", true, 2, "undefined"]]);
  await openMenu(page, await row("h2"));
  await tapRow(entry(page, "Snooze…"));
  const until = page.getByRole("dialog", { name: "Snooze" });
  await expect(until).toBeVisible();
  await audit(page);
  await until.getByRole("button", { name: /^Tomorrow/ }).click();
  await expect(await row("h2")).toHaveCount(0);
  expect(away().at(-1)).toEqual(["/api/threads/h2/away", true, 4, "number"]);
  const one = orchard.mock.threads.start({ text: "Think about it", accountId: "acc-codex" });
  orchard.mock.changed([], [], [one.id]);
  await (await sidebar(page)).getByRole("button", { name: /^Working ?,/ }).click();
  await openMenu(page, await row(one.id));
  for (const name of ["Settle", "Snooze…"]) await expect(entry(page, name)).toHaveAttribute("aria-disabled", "true");
  await expect(menu(page)).toContainText("Not while an agent is at work");
  await expect(entry(page, "Turn into a task")).toBeVisible();
});

test("a message that comes while the menu is open keeps its thread in sight", async ({ page, orchard }) => {
  await orchard.open("settings");
  const row = (await sidebar(page)).locator('[data-thread="h1"]');
  await openMenu(page, row);
  await reads(page, "/api/threads", () => orchard.mock.agentReplies("h1", "Wait, there is more."));
  // Longer than a message has to stand on the thread's own page before a tap is meant for it too.
  await page.waitForTimeout(1300);
  await tapRow(entry(page, "Settle"));
  await expect.poll(() => orchard.sent().map(({ body }) => body["newest"])).toEqual([2]);
  await expect(page.getByRole("alert").filter({ visible: true }).first()).toBeVisible();
  await expect((await sidebar(page)).locator('[data-thread="h1"]')).toBeVisible();
});

for (const [name, at, path] of [["Settle", '[data-thread="h1"]', "**/api/threads/h1/away"], ["Archive", '[data-project="prj-pack"]', "**/api/projects/prj-pack/archive"]] as const) {
  test(`a refused ${name} is said where the owner sees it`, async ({ page, orchard }) => {
    await page.route(path, (route) => (route.request().method() === "GET" ? route.continue() : route.fulfill({ status: 409, json: { error: "outdated", message: "It went on meanwhile." } })));
    await orchard.open("settings");
    await openMenu(page, (await sidebar(page)).locator(at));
    await tapRow(entry(page, name));
    const says = page.getByText("It went on meanwhile.").filter({ visible: true });
    await expect(says).toHaveCount(1);
    // On a phone the sidebar lies above the page.
    await expect.poll(() => says.evaluate((el) => { const { x, y, width, height } = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(x + width / 2, y + height / 2)); })).toBe(true);
    await audit(page);
  });
}

test("a thing that goes away takes its menu with it, and the next menu opens", async ({ page, orchard }) => {
  await orchard.open("settings");
  await openMenu(page, (await sidebar(page)).locator('[data-thread="h1"]'));
  const { threads } = orchard.mock.world;
  threads.splice(threads.findIndex(({ id }) => id === "h1"), 1);
  orchard.mock.changed([], [], ["h1"]);
  await expect(menu(page)).toHaveCount(0);
  await openMenu(page, (await sidebar(page)).locator('[data-thread="h2"]'));
});

test("a menu does not outlive its page, also not for whoever comes back", async ({ page, orchard }) => {
  await orchard.open("settings");
  await page.goto(`${orchard.url}#/projects`);
  await openMenu(page, (await sidebar(page)).locator('[data-task="t-late"]'));
  await page.goBack();
  await expect(page).toHaveURL(/#\/settings/);
  await noMenu(page);
  await page.goForward();
  await expect(page).toHaveURL(/#\/projects$/);
  await noMenu(page);
  await openMenu(page, (await sidebar(page)).locator('[data-thread="h1"]'));
  await expect(entry(page, "Settle")).toBeVisible();
});

test("an open menu keeps the address the owner read", async ({ page, orchard }) => {
  const last = await leadSays(page, orchard, `Look at ${PULL}`);
  await openMenu(page, chip(last, /^Pull request/));
  await expect(entry(page, "Open outside")).toHaveAttribute("rel", "noopener noreferrer");
  await reads(page, "/api/artifacts", () => {
    orchard.mock.artifacts.all.get("art-pull")!.link = "https://github.example/other/place/pull/9";
    orchard.mock.changed();
  });
  await expect(menu(page)).toContainText(PULL);
  await expect(entry(page, "Open outside")).toHaveAttribute("href", PULL);
});

for (const how of ["Close", "Escape", "going back"]) test(`while the page still looks what is under way, ${how} archives nothing`, async ({ page, orchard }) => {
  let free = () => {};
  const late = new Promise<void>((done) => { free = done; });
  await page.route("**/api/projects/*/archive", async (route) => {
    if (route.request().method() === "GET") await late;
    await route.continue();
  });
  await orchard.open("settings");
  await page.goto(`${orchard.url}#/projects`);
  await openMenu(page, (await sidebar(page)).locator('[data-project="prj-pack"]'));
  await tapRow(entry(page, "Archive"));
  const box = page.getByRole("dialog", { name: "Archive Engineering pack" });
  await expect(box).toContainText("Looking what is under way in it…");
  if (how === "Close") await box.getByRole("button", { name: "Close" }).click();
  else if (how === "Escape") await page.keyboard.press("Escape");
  else await page.goBack();
  await expect(box).toHaveCount(0);
  const answered = page.waitForResponse((one) => one.url().endsWith("/prj-pack/archive"));
  free();
  await (await answered).finished();
  await page.waitForTimeout(300);
  expect(orchard.sent()).toEqual([]);
});

test("a project archives with the same question as on its page", async ({ page, orchard }) => {
  await orchard.open("settings");
  const row = async (id: string) => (await sidebar(page)).locator(`[data-project="${id}"]`);
  await openMenu(page, await row("prj-orchard"));
  await tapRow(entry(page, "Archive"));
  const asks = page.getByRole("dialog").filter({ hasText: "Archive" }).last();
  await expect(asks).toBeVisible();
  await expect(asks.getByRole("button", { name: "Not now" })).toBeVisible();
  await audit(page);
  expect(orchard.sent()).toEqual([]);
  await asks.getByRole("button", { name: "Not now" }).click();
  await expect(page.getByRole("button", { name: "Not now" })).toHaveCount(0);
  expect(orchard.sent()).toEqual([]);
  // Nobody works in this one, so there is nothing to ask.
  await openMenu(page, await row("prj-pack"));
  await tapRow(entry(page, "Archive"));
  await expect.poll(() => orchard.sent().map(({ path }) => path)).toEqual(["/api/projects/prj-pack/archive"]);
});

test("a blocked archive in the project menu offers the same flag and Cancel", async ({ page, orchard }) => {
  orchard.mock.rolls(orchard.mock.task("t-council"));
  await orchard.open("settings");
  await openMenu(page, (await sidebar(page)).locator('[data-project="prj-pack"]'));
  await tapRow(entry(page, "Archive"));
  const asks = page.getByRole("dialog").filter({ hasText: "Archive Engineering pack?" }).last();
  await expect(asks.getByRole("link", { name: "who-pays" })).toHaveAttribute("href", "#/tasks/t-council?show=rollout&flag=o-t-council");
  await expect(asks.getByRole("button", { name: "Turn off for everyone" })).toBeEnabled();
  await expect(asks.getByRole("button", { name: "Move it myself" })).toBeEnabled();
  await audit(page);
  await asks.getByRole("button", { name: "Cancel" }).click();
  await expect(asks).toHaveCount(0);
  expect(orchard.sent()).toEqual([]);
});

// Guards tap: which model a tap chooses
import type { Locator, Page } from "@playwright/test";

import { audit, chosen, dock, expect, picker, styled, takeRow, takes, tapRow, test, type Orchard } from "./orchard.ts";

const start = (page: Page) => page.getByRole("region", { name: "Start Build" });
const opens = async (page: Page) => { await chosen(start(page)).click(); return page.getByRole("dialog", { name: "Agent and model" }); };
const row = (open: ReturnType<Page["getByRole"]>, name: string) => open.getByRole("button", { name, exact: true });
const star = (open: ReturnType<Page["getByRole"]>, name: string) => open.getByRole("button", { name: `Favorite: ${name}`, exact: true });
const marks = ({ mock }: Orchard, ...models: string[]) => { mock.favorites = models.map((one) => { const [accountId, model] = one.split(" "); return { accountId: accountId!, model: model! }; }); };
/** Scrolls the button of a start to the top, so that the picker has its room below it. */
const lifts = (page: Page) => chosen(start(page)).evaluate((button) => {
  for (let at: Element | null = button; at; at = at.parentElement) at.scrollBy(0, button.getBoundingClientRect().top - 120);
});
/**
 * Where the browser draws it. A picker above its button grows downward first, and is put back in its place before that same
 * frame is drawn. `boundingBox` can look in between, at what nobody sees.
 */
const drawn = (one: Locator) => one.evaluate((el) => new Promise<{ x: number; y: number; width: number; height: number }>((done) => {
  const look = new IntersectionObserver(([seen]) => { look.disconnect(); const { x, y, width, height } = seen!.boundingClientRect; done({ x, y, width, height }); });
  look.observe(el);
}));
const until = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();

test("a favorite stands on top in every browser, and the rest of the list is folded", async ({ page, orchard, browser }) => {
  await orchard.open("tasks/t-logs");
  let open = await opens(page);
  await expect(open.getByRole("region", { name: "Favorites" })).toHaveCount(0);
  const all = open.getByRole("button", { name: /^All models \(4\)/ });
  // Without a favorite there would be nothing to see.
  await expect(all).toHaveAttribute("aria-expanded", "true");
  await star(open, "Codex, GPT Small").click();
  await star(open, "Claude Code, Opus 9").click();
  const favorites = open.getByRole("region", { name: "Favorites" });
  await expect(favorites.locator("[data-row]")).toHaveText(["Codex, GPT Small", "Claude Code, Opus 9"]);
  await audit(page);
  expect(orchard.sent().map(({ path, body: { requestId: _, ...body } }) => ({ path, body }))).toEqual([
    { path: "/api/accounts/acc-codex/favorite", body: { model: "gpt-small", isFavorite: true } },
    // The name of the list, so that the mark stays with what "opus" stands for next.
    { path: "/api/accounts/acc-claude/favorite", body: { model: "opus", isFavorite: true } },
  ]);
  // A star chooses nothing.
  await expect(chosen(start(page))).toHaveAccessibleName("Agent and model: Codex chooses the model");

  const other = await (await browser.newContext()).newPage();
  await other.goto(`${orchard.url}#code=${orchard.mock.code}`);
  await expect(other.locator("#main")).toBeVisible();
  await other.goto(`${orchard.url}#/tasks/t-logs`);
  open = await opens(other);
  await expect(open.getByRole("region", { name: "Favorites" }).locator("[data-row]")).toHaveText(["Codex, GPT Small", "Claude Code, Opus 9"]);
  await expect(open.getByRole("button", { name: /^All models \(4\)/ })).toHaveAttribute("aria-expanded", "false");
  await expect(row(open, "Codex, GPT Large")).toHaveCount(0);
  await row(open, "Claude Code, Opus 9").click();
  await expect(chosen(start(other))).toHaveAccessibleName("Agent and model: Claude Code, Opus 9");
  await other.context().close();
});

test("favorites that come late do not turn round what the owner is about to tap", async ({ page, orchard }) => {
  let come = () => {};
  const may = new Promise<void>((done) => (come = done));
  await page.route("**/api/favorites", async (route) => { await may; await route.continue(); });
  await orchard.open("tasks/t-logs");
  const open = await opens(page);
  const all = open.getByRole("button", { name: /^All models/ });
  await expect(all).toHaveAttribute("aria-expanded", "false");
  const came = page.waitForResponse("**/api/favorites");
  come();
  await (await came).finished();
  // There are none, and nothing unfolds by itself.
  await page.waitForTimeout(300);
  await expect(all).toHaveAttribute("aria-expanded", "false");
  await takeRow(all);
  await expect(row(open, "Codex, GPT Large")).toBeVisible();
});

test("a star moves nothing under the finger, and taken away it leaves the focus in the list", async ({ page, orchard }) => {
  orchard.mock.offers.set("acc-codex", Array.from({ length: 30 }, (_, i) => ({ name: `gpt-n${i}`, title: `Number ${i}` })));
  await orchard.open("tasks/t-logs");
  const open = await opens(page);
  const mine = open.getByRole("region", { name: "Codex", exact: true }).getByRole("button", { name: "Favorite: Codex, Number 20", exact: true });
  await mine.scrollIntoViewIfNeeded();
  const before = (await mine.boundingBox())!;
  await mine.click();
  await expect(mine).toHaveAttribute("aria-pressed", "true");
  await expect(open.getByRole("region", { name: "Favorites" }).locator("[data-row]")).toHaveCount(1);
  expect(Math.abs((await mine.boundingBox())!.y - before.y), "it stays where it was").toBeLessThan(2);
  await expect(mine).toBeFocused();

  const above = open.getByRole("region", { name: "Favorites" }).getByRole("button", { name: "Favorite: Codex, Number 20", exact: true });
  await above.focus();
  await page.keyboard.press("Enter");
  await expect(open.getByRole("region", { name: "Favorites" })).toHaveCount(0);
  await expect(open.locator(":focus")).toHaveCount(1);
  expect(orchard.mock.favorites).toEqual([]);
});

test("a mark that the Host refuses says so in the picker, and nothing is marked", async ({ page, orchard }) => {
  await orchard.open("tasks/t-logs");
  const open = await opens(page);
  await page.route("**/favorite", (route) => route.fulfill({ status: 409, json: { error: "blocked", message: "Not now." } }));
  await star(open, "Codex, GPT Small").click();
  await expect(open.getByRole("alert")).toContainText("Not now.");
  await expect(star(open, "Codex, GPT Small")).toHaveAttribute("aria-pressed", "false");
});

test("a favorite that its tool does not list any more keeps its line, cannot be taken, and can lose its star", async ({ page, orchard }) => {
  marks(orchard, "acc-codex gpt-old", "acc-codex gpt-large");
  await orchard.open("tasks/t-logs");
  const open = await opens(page);
  const old = row(open, "Codex, gpt-old");
  await expect(old).toHaveAttribute("aria-disabled", "true");
  await expect(old).toHaveAccessibleDescription("Not listed now");
  await old.click({ force: true });
  await expect(open).toBeVisible();
  await expect(chosen(start(page))).toHaveAccessibleName("Agent and model: Codex chooses the model");
  await audit(page);
  await star(open, "Codex, gpt-old").click();
  await expect(old).toHaveCount(0);
  expect(orchard.mock.favorites).toEqual([{ accountId: "acc-codex", model: "gpt-large" }]);
});

test("the search forgives a small mistake, finds a tool, and takes no other version", async ({ page, orchard }) => {
  marks(orchard, "acc-codex gpt-large");
  orchard.mock.offers.set("acc-claude", [{ name: "opus", standsFor: "claude-opus-5-6", efforts: ["low"] }, { name: "claude-opus-5-5" }, { name: "claude-haiku-9", efforts: [] }]);
  await orchard.open("tasks/t-logs");
  const open = await opens(page);
  const search = open.getByRole("searchbox", { name: "Find a model" });
  await expect(search).toBeFocused();
  const found = open.getByRole("region", { name: "Models" }).locator("[data-row]");
  for (const [text, names] of [
    ["opsu", ["Claude Code, Opus 5.6", "Claude Code, Opus 5.5"]],
    ["opus 5.6", ["Claude Code, Opus 5.6"]],
    ["hiaku", ["Claude Code, Haiku 9"]],
    ["codex sm", ["Codex, GPT Small"]],
    ["LARGE", ["Codex, GPT Large"]],
  ] as const) {
    await search.fill(text);
    await expect(found).toHaveText([...names]);
  }
  await expect(open.getByRole("status")).toHaveText("1 model fits");
  await search.fill("opus 5.7");
  await expect(open).toContainText("No model of the lists fits “opus 5.7”.");
  await search.fill("hiaku");
  await audit(page);
  await search.press("Enter");
  await expect(open).toHaveCount(0);
  await expect(chosen(start(page))).toHaveAccessibleName("Agent and model: Claude Code, Haiku 9");
});

test("each line says what is left as its tool said it, and nobody guesses the rest", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [codex, claude] = mock.world.accounts;
  marks(orchard, "acc-codex gpt-large", "acc-claude opus");
  mock.left.set("acc-codex", { limits: [{ name: "Five hours", left: 64 }, { name: "Weekly", left: 12, resets: until(30) }] });
  mock.left.delete("acc-claude");
  await orchard.open("tasks/t-logs");
  const open = await opens(page);
  await expect(row(open, "Codex, GPT Large")).toHaveAccessibleDescription("12% left");
  await expect(row(open, "Claude Code, Opus 9")).toHaveAccessibleDescription("Nobody knows what is left");
  await page.keyboard.press("Escape");

  // Used up, as the tool says it, and as Orchard has to guess it.
  mock.left.set("acc-codex", { limits: [{ name: "Weekly", left: 0, resets: until(30) }] });
  Object.assign(claude!, { available: false, why: "Usage limit reached.", limit: { until: until(2), guessed: true } });
  await page.reload();
  await opens(page);
  await expect(row(open, "Codex, GPT Large")).toHaveAccessibleDescription(/^Used up until .*\d/);
  await expect(row(open, "Claude Code, Opus 9")).toHaveAccessibleDescription(/^Used up until about .*\d/);
  await audit(page);
  await page.keyboard.press("Escape");

  // Nobody says when it starts again.
  mock.left.set("acc-codex", { limits: [{ name: "Weekly", left: 0 }] });
  await page.reload();
  await opens(page);
  await expect(row(open, "Codex, GPT Large")).toHaveAccessibleDescription("Used up");
  // A limit that starts again while the owner looks on says so by itself.
  await page.keyboard.press("Escape");
  codex!.billed = "by_use";
  mock.changed();
  await opens(page);
  await expect(row(open, "Codex, GPT Large")).toHaveAccessibleDescription("Paid by use");
});

test("a tool that hangs or is signed out holds up no other one", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.keepsQuiet.add("acc-claude");
  Object.assign(mock.world.accounts.find(({ id }) => id === "acc-google")!, { available: false, why: "Signed out of Antigravity." });
  marks(orchard, "acc-claude opus", "acc-codex gpt-large");
  await page.clock.install();
  const asked = page.waitForRequest("**/acc-claude/models");
  await orchard.open("tasks/t-logs");
  const open = await picker(start(page));
  await asked;
  await expect(open.getByRole("button", { name: /^All models/ })).toContainText("asking Claude Code…");
  await expect(open).toContainText("Asking Claude Code which models it has…");
  await expect(row(open, "Claude Code, Opus").first()).toHaveAccessibleDescription("Asking…");
  await page.clock.fastForward(2_000);
  await expect(open).toContainText("Asking Claude Code which models it has…");
  await page.clock.fastForward(3_000);
  await expect(open).toContainText("Claude Code has not answered yet, so nobody knows which models it has. The others do not wait for it.", { timeout: 2_000 });
  await expect(open.getByRole("button", { name: /^All models/ })).toContainText("Claude Code has not answered yet");
  await expect(open.getByRole("region", { name: "Antigravity" })).toContainText("Signed out of Antigravity.");
  await audit(page);
  await open.getByRole("searchbox").fill("small");
  await row(open, "Codex, GPT Small").click();
  await dock(page).getByRole("button", { name: "Start with Codex" }).click();
  await expect.poll(() => orchard.sent()[0]?.body.asks).toEqual({ model: "gpt-small" });
});

test("everything works with the keyboard alone, and the focus returns to the button", async ({ page, orchard }) => {
  marks(orchard, "acc-codex gpt-large", "acc-claude opus");
  await orchard.open("tasks/t-logs");
  const button = chosen(start(page));
  await button.focus();
  await page.keyboard.press("Enter");
  const open = page.getByRole("dialog", { name: "Agent and model" });
  await expect(open.getByRole("searchbox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(button).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(open.getByRole("searchbox")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(row(open, "Codex, GPT Large")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(open.getByRole("searchbox")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(row(open, "Claude Code, Opus 9")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(star(open, "Claude Code, Opus 9")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await expect(open).toHaveCount(0);
  await expect(button).toBeFocused();
  await expect(button).toHaveAccessibleName("Agent and model: Claude Code, Opus 9");
  // The effort is one group, one tab after the search.
  await page.keyboard.press("Enter");
  await expect(open.getByRole("searchbox")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(open.getByRole("radio", { name: "Auto" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Escape");
  await expect(button).toHaveAccessibleName("Agent and model: Claude Code, Opus 9 · low");
  await expect(button).toBeFocused();
});

test("the picker stays on its side of the button while it grows and shrinks", async ({ page, orchard }) => {
  marks(orchard, "acc-codex gpt-large");
  orchard.mock.offers.set("acc-codex", Array.from({ length: 30 }, (_, i) => ({ name: i ? `gpt-n${i}` : "gpt-large", efforts: ["low"] })));
  const field = page.getByRole("searchbox", { name: "Find a model" });
  const at = async () => (await field.boundingBox())!.y;
  // Low, so that the whole list has no room below the button.
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 560 });
  await orchard.open("tasks/t-logs");
  await lifts(page);
  await opens(page);
  await expect(page.getByRole("dialog")).toHaveAttribute("data-side", "bottom");
  // It holds its side once it stands still.
  await page.waitForTimeout(300);
  const before = await at();
  await takeRow(page.getByRole("button", { name: /^All models/ }));
  await expect(page.getByText("gpt-n1", { exact: true })).toBeVisible();
  expect(await at()).toBe(before);
  await field.fill("n19");
  await expect(page.getByRole("dialog").locator("[data-row]")).toHaveCount(1);
  expect(await at()).toBe(before);
  await page.keyboard.press("Escape");

  // Above its button the field would move with each letter if the list did not keep its height.
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 900 });
  await page.goto(`${orchard.url}#/threads/${orchard.mock.world.threads[0]!.id}`);
  await chosen(page).click();
  await expect(page.getByRole("dialog")).toHaveAttribute("data-side", "top");
  await field.fill("gpt");
  await expect(page.getByRole("dialog").locator("[data-row]").nth(9)).toBeAttached();
  await page.waitForTimeout(300);
  const above = await at();
  await field.fill("n19");
  await expect(page.getByRole("dialog").locator("[data-row]")).toHaveCount(1);
  expect(await at()).toBe(above);
});

for (const width of [360, 390]) for (const [where, room, side] of [["in the middle", 324, "below"], ["near the bottom", 250, "below"], ["with little room below it", 200, "above"]] as const)
  test(`the picker of a button ${where} opens ${side} it and stays there, ${width} pixels wide`, async ({ page, orchard }) => {
    marks(orchard, "acc-codex gpt-large");
    orchard.mock.offers.set("acc-codex", Array.from({ length: 30 }, (_, i) => ({ name: i ? `gpt-n${i}` : "gpt-large", efforts: ["low"] })));
    await page.setViewportSize({ width, height: 844 });
    await orchard.open("tasks/t-logs");
    const button = chosen(start(page));
    // What it keeps from its button and from the edge of the window.
    const below = async () => { const { y, height } = (await button.boundingBox())!; return 844 - y - height - 12; };
    await styled(page, "#main { padding-top: 200px; }");
    await styled(page, `#main { padding-top: ${200 + await below() - room}px; }`);
    expect(Math.abs(await below() - room)).toBeLessThan(2);
    // Each side of the button on which a frame draws it, and not only the last one.
    await page.evaluate(() => {
      const drawn: string[] = [];
      Object.assign(window, { drawn });
      const look = () => {
        const one = document.querySelector("[role=dialog]"), from = document.querySelector("[aria-haspopup=dialog][aria-expanded=true]");
        if (one && from) { const seen = new IntersectionObserver((all) => { seen.disconnect(); const [a, b] = [one, from].map((el) => all.find(({ target }) => target === el)!.boundingClientRect); drawn.push(a!.top >= b!.bottom ? "below" : a!.bottom <= b!.top ? "above" : "over it"); }); seen.observe(one); seen.observe(from); }
        requestAnimationFrame(look);
      };
      look();
    });
    const open = await opens(page);
    await expect(row(open, "Codex, gpt-large")).toBeVisible();
    // As a finger does it. Playwright would scroll the page as well.
    const down = () => open.locator("[data-scroller]").evaluate((list) => list.scrollTo({ top: list.scrollHeight }));
    await down();
    await tapRow(open.getByRole("button", { name: /^All models/ }));
    await expect(open.getByText("gpt-n1", { exact: true })).toBeAttached();
    const box = await drawn(open);
    expect(box.y).toBeGreaterThanOrEqual(8);
    expect(box.y + box.height).toBeLessThanOrEqual(844 - 8);
    expect(await below(), "the page did not scroll").toBeCloseTo(room, 0);
    // The last line can be reached.
    await down();
    await expect(open.locator("[data-row]").last()).toBeInViewport({ ratio: 1 });
    await page.waitForTimeout(300);
    expect([...new Set(await page.evaluate(() => (window as unknown as { drawn: string[] }).drawn))]).toEqual([side]);
  });

test("the picker goes to the other side only where the owner leaves it no room", async ({ page, orchard }) => {
  const width = page.viewportSize()!.width;
  await page.setViewportSize({ width, height: 844 });
  await orchard.open("tasks/t-logs");
  await styled(page, "#main { padding-block: 60rem; }");
  const button = chosen(start(page));
  const room = async () => { const { y, height } = (await button.boundingBox())!; return page.viewportSize()!.height - y - height - 12; };
  const scrolls = async (to: number) => { const by = await room() - to; await page.evaluate((y) => window.scrollBy(0, -y), by); expect(Math.abs(await room() - to)).toBeLessThan(2); };
  const { height } = (await button.boundingBox())!;
  await button.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await scrolls(400);
  const open = await opens(page);
  await expect(open).toHaveAttribute("data-side", "bottom");
  await scrolls(260);
  await page.waitForTimeout(300);
  await expect(open).toHaveAttribute("data-side", "bottom");
  await scrolls(200);
  await expect(open).toHaveAttribute("data-side", "top");
  // It does not go back as long as it has its room there.
  await scrolls(844 - height - 24 - 260);
  await page.waitForTimeout(300);
  await expect(open).toHaveAttribute("data-side", "top");
  await scrolls(844 - height - 24 - 200);
  await expect(open).toHaveAttribute("data-side", "bottom");
  // A smaller window, as with the keyboard of a phone.
  await scrolls(400);
  await page.setViewportSize({ width, height: 844 - 200 });
  await expect(open).toHaveAttribute("data-side", "top");
  await page.setViewportSize({ width, height: 844 });
  await page.waitForTimeout(300);
  await expect(open).toHaveAttribute("data-side", "top");
});

test("a picker above its button stays there when its list is folded, although it would fit below by then", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard/settings/work");
  await page.getByRole("button", { name: "Change the agent for new tasks" }).click();
  // The page has to be long enough for that.
  await styled(page, "#main { padding-block: 100vh }");
  const { height } = page.viewportSize()!;
  // Low enough that the list opens above, and the folded one also fits below.
  await chosen(page).evaluate((button, y) => {
    button.scrollIntoView({ block: "start" });
    for (let at: Element | null = button; at; at = at.parentElement) at.scrollBy(0, button.getBoundingClientRect().top - y);
  }, height - (await chosen(page).boundingBox())!.height - 12 - 235);
  const stood = (await chosen(page).boundingBox())!.y;
  await page.mouse.click(60 + (await chosen(page).boundingBox())!.x, stood + 10);
  const open = page.getByRole("dialog", { name: "Agent for new tasks" });
  const all = open.getByRole("button", { name: /^All models/ });
  await expect(all).toHaveAttribute("aria-expanded", "true");
  await expect(open).toHaveAttribute("data-side", "top");
  // It holds its side once it stands still.
  await page.waitForTimeout(300);
  const high = (await open.boundingBox())!.height;
  await takeRow(all);
  await expect(all).toHaveAttribute("aria-expanded", "false");
  await page.waitForTimeout(300);
  const box = (await open.boundingBox())!;
  expect(box.height).toBeLessThan(high);
  const button = (await chosen(page).boundingBox())!;
  expect(button.y, "the page did not scroll").toBe(stood);
  expect(box.height, "there would be room for it below").toBeLessThan(height - button.y - button.height - 12);
  await expect(open).toHaveAttribute("data-side", "top");
});

for (const [side, late, path] of [["top", "the list of the chosen tool", "**/acc-codex/models"], ["bottom", "the list of the chosen tool", "**/acc-codex/models"], ["top", "what the favorites are", "**/api/favorites"]] as const)
  test(`${late} moves nothing under a finger if it comes late, with the picker at the ${side}`, async ({ page, orchard }) => {
    let come = () => {};
    const may = new Promise<void>((done) => (come = done));
    await page.route(path, async (route) => { await may; await route.continue(); });
    if (side === "bottom") await page.setViewportSize({ width: page.viewportSize()!.width, height: 560 });
    await orchard.open(side === "bottom" ? "tasks/t-logs" : `threads/${orchard.mock.world.threads[0]!.id}`);
    if (side === "bottom") await lifts(page);
    await chosen(side === "bottom" ? start(page) : page).click();
    const open = page.getByRole("dialog");
    await expect(open).toHaveAttribute("data-side", side);
    await page.waitForTimeout(300);
    const field = open.getByRole("searchbox"), all = open.getByRole("button", { name: /^All models/ }), low = open.getByRole("radio", { name: "low", exact: true });
    const at = async () => ({ field: (await field.boundingBox())!.y, ...(path.endsWith("models") ? { all: (await all.boundingBox())!.y } : { low: (await low.boundingBox())!.y }) });
    const before = await at();
    const came = page.waitForResponse(path);
    come();
    if (path.endsWith("models")) await expect(low).toBeVisible(); else await (await came).finished();
    await page.waitForTimeout(300);
    expect(await at()).toEqual(before);
    // Also what the owner chose themselves.
    await low.check();
    await page.waitForTimeout(300);
    expect(await at()).toEqual(before);
  });

test("what takes the focus in the picker never scrolls the page there", async ({ page, orchard }) => {
  // Whether the page really jumps is a matter of milliseconds, because the picker gets its place at about the same time.
  await page.addInitScript(() => {
    const focus = HTMLElement.prototype.focus, seen: boolean[] = [];
    Object.assign(window, { seen });
    HTMLElement.prototype.focus = function (options) { if (this.closest("[role=dialog]")) seen.push(options?.preventScroll === true); focus.call(this, options); };
  });
  await orchard.open("tasks/t-logs");
  for (const opened of [() => chosen(start(page)).click(), () => chosen(start(page)).press("Enter")]) {
    await page.evaluate(() => { (window as unknown as { seen: boolean[] }).seen.length = 0; });
    await opened();
    await expect(page.getByRole("dialog", { name: "Agent and model" }).locator(":focus").or(page.locator("[role=dialog]:focus"))).toBeVisible();
    const seen = await page.evaluate(() => (window as unknown as { seen: boolean[] }).seen);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen).not.toContain(false);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
});

test("a list that comes late pushes nothing away that is no model", async ({ page, orchard }) => {
  let come = () => {};
  const may = new Promise<void>((done) => (come = done));
  await page.route("**/acc-claude/models", async (route) => { await may; await route.continue(); });
  await orchard.open("projects/prj-orchard/settings/work");
  await page.getByRole("button", { name: "Change the agent for new tasks" }).click();
  await chosen(page).click();
  const open = page.getByRole("dialog", { name: "Agent for new tasks" });
  await expect(open).toContainText("Asking Claude Code which models it has…");
  await page.waitForTimeout(300);
  const at = async () => (await row(open, "Ask me each time").boundingBox())!.y;
  const before = await at();
  come();
  await expect(row(open, "Claude Code, Opus 9")).toBeAttached();
  await page.waitForTimeout(300);
  expect(await at()).toBe(before);
});

test("the picker stays inside the window at any size, over the page and no part of it moves", async ({ page, orchard }) => {
  marks(orchard, "acc-codex gpt-large");
  orchard.mock.offers.set("acc-codex", [{ name: "gpt-large", title: "GPT Large", efforts: ["low", "medium", "high", "xhigh"] }, ...Array.from({ length: 40 }, (_, i) => ({ name: `gpt-with-a-very-long-name-that-has-no-space-at-all-${i}` }))]);
  for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }, { width: 360, height: 560 }]) {
    await page.setViewportSize(size);
    await orchard.open("tasks/t-logs");
    const card = await start(page).boundingBox();
    const long = () => page.evaluate(() => document.documentElement.scrollHeight);
    const length = await long();
    const open = await opens(page);
    await expect(row(open, "Codex, GPT Large")).toBeVisible();
    await takeRow(open.getByRole("button", { name: /^All models/ }));
    await expect(open.getByText("gpt-with-a-very-long-name-that-has-no-space-at-all-0", { exact: true })).toBeVisible();
    const box = await drawn(open);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(size.width);
    expect(box.y + box.height).toBeLessThanOrEqual(size.height);
    expect(await open.evaluate((el) => [el, ...el.querySelectorAll("[data-scroller]")].every((one) => one.scrollWidth <= one.clientWidth + 1)), "nothing goes sideways").toBe(true);
    expect((await start(page).boundingBox())!.width).toBe(card!.width);
    expect(await long(), "the page gets no longer").toBeLessThanOrEqual(Math.max(length, size.height));
    await page.keyboard.press("Escape");
  }
});

test("the picker stays above its button if the page moves on in the same moment", async ({ page, orchard }) => {
  const { width } = page.viewportSize()!;
  await page.setViewportSize({ width, height: 844 });
  await orchard.open("tasks/t-logs");
  await styled(page, "#main { padding-block: 60rem; }");
  const button = chosen(start(page));
  await button.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await expect(await opens(page)).toHaveAttribute("data-side", "bottom");
  // The browser tells of a scroll before it draws. So the one that begins as soon as the picker is above comes before the next frame.
  const sides = await button.evaluate((from) => new Promise<string[]>((done) => {
    const picker = document.querySelector<HTMLElement>("[role=dialog]")!, sides: string[] = [];
    const frame = () => new Promise((next) => requestAnimationFrame(next));
    const seen = new MutationObserver(() => {
      sides.push(picker.dataset["side"]!);
      if (sides.length > 1) return;
      window.addEventListener("scroll", () => void frame().then(frame).then(() => { seen.disconnect(); done(sides); }), { once: true });
      window.scrollBy(0, 300);
    });
    seen.observe(picker, { attributeFilter: ["data-side"] });
    // Leaves 200 below it, which is too little.
    window.scrollBy(0, from.getBoundingClientRect().bottom - (innerHeight - 212));
  }));
  expect(sides).toEqual(["top"]);
});

test("start and the picker show an account name and distinguish charges, free runs and unknown billing", async ({ page, orchard }) => {
  const [codex] = orchard.mock.world.accounts;
  const why = "Orchard could not read your accounts that are paid by use when it started.";
  await orchard.open("tasks/t-logs");
  // Whoever took it before keeps it on screen when it is gone.
  await takes(start(page), "Codex");
  for (const [billed, says] of [["plan", "Codex chooses the model"], ["by_use", "Paid by use"], ["nobody", "Costs nothing"], ["unknown", "Billing unknown"]] as const) {
    Object.assign(codex!, { billed, ...(billed === "unknown" && { available: false, why, pays: "" }) });
    orchard.mock.changed();
    await expect(start(page).getByText(says, { exact: true })).toBeVisible();
    await expect(start(page)).not.toContainText(/Who pays|Can reach|Would pay|ChatGPT plan/);
    const open = await picker(start(page));
    const codexs = open.getByRole("region", { name: "Codex", exact: true });
    await expect(codexs.getByRole("heading", { name: "Codex", exact: true })).toBeVisible();
    if (billed !== "plan") await expect(codexs.getByText(says, { exact: true }).first()).toBeVisible();
    if (billed !== "plan") await expect(codexs).not.toContainText("plan");
    if (billed !== "unknown") { await page.keyboard.press("Escape"); await expect(open).toHaveCount(0); continue; }
    // It stays there by its name with the reason, and nothing starts on it.
    await expect(codexs).toContainText(why);
    await expect(codexs.locator("[data-row]").first()).toHaveAttribute("aria-disabled", "true");
    await page.keyboard.press("Escape");
    await expect(dock(page).getByRole("button", { name: /^Start/ })).toHaveAttribute("aria-disabled", "true");
  }
  await audit(page);
});

test("what is left of a plan stands once beside its account, and at a line only where lines differ", async ({ page, orchard }) => {
  orchard.mock.left.set("acc-codex", { limits: [{ name: "Weekly", left: 12, resets: until(30) }] });
  await orchard.open("tasks/t-logs");
  const open = await picker(start(page));
  const codexs = open.getByRole("region", { name: "Codex", exact: true });
  await expect(codexs.getByText("12% left").filter({ visible: true }).first()).toBeVisible();
  // One in the head. The others are there for whoever hears them.
  expect(await codexs.getByText("12% left").evaluateAll((all) => all.filter((one) => one.closest(".sr-only") === null).length)).toBe(1);
  await expect(row(open, "Codex, GPT Large")).toHaveAccessibleDescription("12% left");
  // With a mark both stand among those of other accounts, so there each one says it.
  await star(open, "Codex, GPT Large").click();
  const marked = open.getByRole("region", { name: "Favorites" }).getByText("12% left");
  await expect(marked).toBeVisible();
  await expect(marked).not.toHaveClass(/sr-only/);
});

test("only a metered account shows its bill behind the button, and ordinary access stays in settings", async ({ page, orchard }) => {
  const [codex] = orchard.mock.world.accounts;
  const theirs = structuredClone(codex!);
  await orchard.open("tasks/t-logs");
  await takes(start(page), "Codex");
  const bill = "By use, whoever gets the bill of gateway.example.";
  codex!.pays = bill;
  for (const [now, has, not] of [
    [{ billed: "plan" }, "Codex", /gateway.example|ChatGPT plan|You confirmed/],
    [{ billed: "by_use" }, bill, /You confirmed/],
    [{ billed: "unknown" }, "Billing unknown", /gateway.example|ChatGPT plan/],
  ] as const) {
    Object.assign(codex!, now);
    orchard.mock.changed();
    const open = await picker(start(page));
    await expect(open).toContainText(has);
    await expect(open).not.toContainText(codex!.reach);
    await expect(open).not.toContainText(not);
    await page.keyboard.press("Escape");
    await expect(open).toHaveCount(0);
  }
  Object.assign(codex!, theirs);
});

test("a long name of an account stays whole on a narrow phone, and what is left moves nothing when it comes", async ({ page, orchard }) => {
  const [codex] = orchard.mock.world.accounts;
  codex!.name = "Codex of the whole workshop beside the harbour";
  let come = () => {};
  const may = new Promise<void>((done) => (come = done));
  await page.route("**/acc-codex/left", async (route) => { await may; await route.continue(); });
  await page.setViewportSize({ width: 360, height: 780 });
  await orchard.open("tasks/t-logs");
  const open = await picker(start(page));
  const theirs = open.getByRole("region", { name: codex!.name, exact: true }), name = theirs.getByRole("heading");
  await expect(theirs.getByText("Asking…").filter({ visible: true }).first()).toBeVisible();
  const lines = () => theirs.locator("[data-row]").evaluateAll((all) => all.map((one) => one.getBoundingClientRect().y));
  await page.waitForTimeout(300);
  const before = await lines();
  // Not a word for each line.
  expect((await name.boundingBox())!.width).toBeGreaterThan(110);
  expect(await open.evaluate((el) => [el, ...el.querySelectorAll("*")].every((one) => one.closest(".sr-only") !== null || one.getBoundingClientRect().right <= innerWidth))).toBe(true);
  come();
  await expect(theirs.getByText(/% left/).filter({ visible: true }).first()).toBeVisible();
  expect(await lines()).toEqual(before);
});

test("above its button the list keeps its height where a tool that is not ready can be asked again", async ({ page, orchard }) => {
  const [codex] = orchard.mock.world.accounts;
  Object.assign(codex!, { available: false, why: "Codex is signed out." });
  await orchard.open(`threads/${orchard.mock.world.threads[0]!.id}`);
  const open = await picker(page);
  await expect(open.getByRole("button", { name: /^All models \(/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(open).toHaveCount(0);
  // Every list is known by now, so only what is not ready can still bring one.
  await picker(page);
  await expect(open).toHaveAttribute("data-side", "top");
  await expect(open.locator("[data-tall]")).toHaveCount(1);
  // It grows for a moment as it opens.
  await page.waitForTimeout(300);
  const { y } = await drawn(open);
  Object.assign(codex!, { available: true, why: undefined });
  orchard.mock.changed();
  await expect(row(open, "Codex, GPT Large")).toBeAttached();
  expect((await drawn(open)).y).toBe(y);
});

test("above its button a list that is all there is only as high as below it", async ({ page, orchard }) => {
  // One that is not ready could be asked again here, and then more would come.
  Object.assign(orchard.mock.world.accounts.find(({ id }) => id === "acc-google")!, { available: true, why: undefined, billed: "plan" });
  await orchard.open(`threads/${orchard.mock.world.threads[0]!.id}`);
  const open = await picker(page);
  await expect(open.getByRole("button", { name: /^All models \(/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(open).toHaveCount(0);
  // Every list is known by now, so nothing can still come.
  await picker(page);
  await expect(open).toHaveAttribute("data-side", "top");
  await expect(open.locator("[data-tall]")).toHaveCount(0);
  const all = open.getByRole("button", { name: /^All models/ });
  if ((await all.getAttribute("aria-expanded")) === "false") await takeRow(all);
  await expect(all).toHaveAttribute("aria-expanded", "true");
  await page.waitForTimeout(300);
  const { height } = (await open.locator("[data-scroller]").boundingBox())!;
  expect(height).toBeLessThanOrEqual(await page.evaluate(() => matchMedia("(pointer: coarse), (max-width: 760px)").matches) ? 352 : 272);
});

test("a model without a choice of effort leaves no room for one, and one whose list comes late moves nothing", async ({ page, orchard }) => {
  orchard.mock.offers.set("acc-codex", [{ name: "gpt-large", title: "GPT Large", isDefault: true, efforts: [] }]);
  let come = () => {};
  const may = new Promise<void>((done) => (come = done));
  await page.route("**/acc-codex/models", async (route) => { await may; await route.continue(); });
  await orchard.open("tasks/t-logs");
  const open = await opens(page), effort = open.getByRole("region", { name: "Effort" }), all = open.getByRole("button", { name: /^All models/ });
  await expect(effort).toContainText("Asking Codex how much effort there is…");
  await page.waitForTimeout(300);
  const before = (await all.boundingBox())!.y;
  come();
  await expect(effort).toHaveText("No choice of effort");
  expect((await all.boundingBox())!.y).toBe(before);
  await page.keyboard.press("Escape");
  await expect(open).toHaveCount(0);
  await opens(page);
  await expect(row(open, "Codex, GPT Large · usual")).toBeVisible();
  await expect(effort).toHaveCount(0);
});

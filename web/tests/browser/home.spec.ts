// Guards tap: a yes in a row is for what the row said
import { several } from "../../mock/changes.ts";
import type { Locator, Page } from "@playwright/test";
import { newTasks } from "../../mock/story.ts";
import type { Account, Proposal } from "../../src/api/types.ts";
import type { Mock } from "../../mock/server.ts";
import { audit, expect, needsYou, NOTHING_SENT, rested, sidebar, slowly, tapRow, tapsBeside, test, UNCLEAR } from "./orchard.ts";

const phone = () => test.info().project.name === "phone";
const needs = (page: Page) => page.getByRole("table", { name: "Needs you" });
const row = (page: Page, title: string) => needs(page).getByRole("row").filter({ hasText: title });
const choicesIn = (question: Locator) => question.getByRole("button").and(question.locator(':not([data-more="task.t-replay"][aria-haspopup="menu"])'));
const titles = (table: Locator) => table.getByRole("link").allTextContents();
const menu = async (page: Page, button: RegExp | string, item: RegExp | string) => {
  await page.getByRole("button", { name: button }).click();
  await tapRow(page.getByRole("menuitemradio", { name: item }));
  await expect(page.getByRole("menu")).toHaveCount(0);
};
/** The last question that is with the owner in the story, and the only one that is short. */
const REPLAY = "Question: Replay an approval after a restart";
/** The Lead's list with nothing in it that needs more words than its titles. The second one takes the place of the first. */
function plainTasks(mock: Mock, ...titles: string[]): Proposal {
  const [first] = newTasks(mock.world.projects[0]!, mock.world.packs[0]!).tasks;
  const { starts: _, ...line } = first!;
  return mock.proposes({ tasks: titles.map((title) => ({ ...line, key: title, title, approves: false })) });
}
/** Taps a row's button in the same moment in which the row shows `words`. A key is never too early for the button. */
const tapAsSoonAs = (page: Page, words: string, button: string) => page.waitForFunction(([words, button]) => {
  const row = [...document.querySelectorAll('[aria-label="Needs you"] tbody tr')].find((one) => one.textContent!.includes(words!));
  const found = [...row?.querySelectorAll("button") ?? []].find((one) => one.textContent === button);
  found?.click();
  return found !== undefined;
}, [words, button], { polling: "raf" });
/** A result with nothing to add to it. */
function plain(mock: Mock): void {
  const [phase] = mock.phase("t-late-build");
  Object.assign(phase.result!, { gaps: [], summary: "Late saves are refused, also after a restart." });
  for (const check of phase.checks) Object.assign(check, { state: "pass", commit: phase.result!.commit });
  mock.changed();
}

test("Home has every address that it had before, and the sidebar says how many things need the owner", async ({ page, orchard }) => {
  for (const address of ["", "inbox", "needs-you", "needs-you?kind=draft", "home"]) {
    await orchard.open(address);
    await expect(page.locator("h1")).toHaveText("Home");
    await expect(page).toHaveTitle(/^(\(\d+\) )?Home/);
    if (!phone()) await expect((await sidebar(page)).getByRole("link", { name: /^Home/ })).toHaveAttribute("aria-current", "page");
  }
  await expect(needs(page).getByRole("row")).toHaveCount(9);
  await audit(page);
});

test("what blocks others stands first, then the priority, then the oldest, and the owner's own order stays", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.home.own.set("t-guide", "urgent");
  mock.task("t-names").waits = [{ on: "t-council", until: "accepted", says: "Build waits." }] as never;
  await orchard.open();
  await expect(row(page, "Say when a council")).toContainText("Blocks 1 task");
  await expect(row(page, "Write the first-run guide")).toContainText("Urgent");
  await expect(row(page, REPLAY)).not.toContainText("Blocks");
  await expect.poll(async () => (await titles(needs(page))).slice(0, 2)).toEqual([expect.stringContaining("Say when a council"), expect.stringContaining("Write the first-run guide")]);
  await menu(page, "Order: What blocks others first", "By priority");
  await expect.poll(async () => (await titles(needs(page)))[0]).toContain("Write the first-run guide");
  await menu(page, "Order: By priority", "Oldest first");
  await page.reload();
  await expect(page.getByRole("button", { name: "Order: Oldest first" })).toBeVisible();
  expect(orchard.sent().map(({ body }) => body.sorted)).toEqual(["priority", "oldest"]);
});

test("a short question is answered in its row, which stays where it is and says how", async ({ page, orchard }) => {
  await orchard.open();
  const question = row(page, REPLAY);
  await expect(question).toContainText("Should the journey also stop between the receipt and the message?");
  // All that it rests on stands there, and none of it is cut.
  for (const words of ["“The design names five points. The code has a sixth, between the receipt and the message.”", "Yes, stop there too: The journey takes a little longer", "No, five are enough: The sixth point stays untested"]) await expect(question).toContainText(words);
  await expect(question).not.toContainText("If nobody answers");
  await expect(question.getByRole("button", { name: "No, five are enough" })).toHaveAccessibleDescription(REPLAY);
  await expect(question.getByRole("button", { name: "More about Replay an approval after a restart" })).toHaveCount(phone() ? 1 : 0);
  // The suggested one is the first.
  await expect(choicesIn(question)).toHaveText(["Yes, stop there too, suggested", "No, five are enough"]);
  const before = await titles(needs(page));
  await question.getByRole("button", { name: "No, five are enough" }).click();
  await expect(question).toContainText(/Decided\s*ORC-\d+ Question/);
  await expect(question.getByRole("status")).toHaveText("“No, five are enough”. Build goes on.");
  await expect(choicesIn(question)).toHaveCount(0);
  await expect(question.getByRole("link")).toBeFocused();
  expect((await titles(needs(page))).slice(0, before.length)).toEqual(before);
  expect(orchard.sent()).toEqual([expect.objectContaining({ path: "/api/requests/req-point/answer", body: expect.objectContaining({ version: 1, publication: 1, responseId: "point-2", working: false }) })]);
  await audit(page);
  // The next time it is gone.
  await page.goto(`${orchard.url}#/work`);
  await page.goto(`${orchard.url}#/home`);
  await expect(row(page, "Should the journey also stop")).toHaveCount(0);
});

test("a tap in the gap between two answers sends none of them, and one right beside the second one sends that", async ({ page, orchard }) => {
  await orchard.open();
  const question = row(page, REPLAY);
  const [yes, no] = [question.getByRole("button", { name: /^Yes, stop there too/ }), question.getByRole("button", { name: "No, five are enough" })];
  // Everywhere else around them the link of the row takes the tap, so here is some room that takes none.
  await no.evaluate((el) => { el.parentElement!.style.paddingBottom = "12px"; });
  await rested(yes);
  await no.scrollIntoViewIfNeeded();
  const last = (await no.boundingBox())!;
  const link = { x: last.x + last.width + 3, y: last.y + last.height / 2 };
  expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("a") !== null, link)).toBe(true);
  await tapsBeside(page, link, no);
  await expect(question.getByText(UNCLEAR)).toBeVisible();
  for (let far = 1; far < 6; far++) for (const one of [yes, no]) {
    await expect(question.locator("[data-moved]")).toHaveCount(0);
    const [first, second] = [(await yes.boundingBox())!, (await no.boundingBox())!];
    // On a wide screen they stand below each other.
    const below = second.y >= first.y + first.height;
    expect(below ? second.y - first.y - first.height : second.x - first.x - first.width).toBe(6);
    await tapsBeside(page, below ? { x: second.x + second.width / 2, y: first.y + first.height + far } : { x: first.x + first.width + far, y: first.y + first.height / 2 }, one);
    await expect(question.getByText(UNCLEAR)).toBeVisible();
  }
  expect(orchard.sent()).toEqual([]);
  await expect(question.locator("[data-moved]")).toHaveCount(0);
  const { x, y, width, height } = (await no.boundingBox())!;
  await tapsBeside(page, { x: x + width / 2, y: y + height + 3 }, no);
  await expect.poll(() => orchard.sent()).toEqual([expect.objectContaining({ path: "/api/requests/req-point/answer", body: expect.objectContaining({ responseId: "point-2" }) })]);
});

test("where a refusal moves the answers, the same tap once more gives no other one", async ({ page, orchard }) => {
  test.skip(phone(), "There the sentence moves none of them.");
  await orchard.open();
  const question = row(page, REPLAY);
  const [yes, no] = [question.getByRole("button", { name: /^Yes, stop there too/ }), question.getByRole("button", { name: "No, five are enough" })];
  await rested(yes);
  await slowly(page);
  await no.scrollIntoViewIfNeeded();
  const { x, y, width, height } = (await yes.boundingBox())!;
  const at = { x: x + width / 2, y: y + height - 1 };
  await tapsBeside(page, { x: at.x, y: y + height + 3 }, yes);
  await expect(question.getByText(UNCLEAR)).toBeVisible();
  expect(await no.evaluate((el, { x, y }) => el.contains(document.elementFromPoint(x, y)), at), "the other one stands there now").toBe(true);
  await expect(no).toHaveAttribute("data-moved");
  await page.mouse.click(at.x, at.y);
  await expect(question.getByText(NOTHING_SENT)).toBeVisible();
  expect(orchard.sent()).toEqual([]);
  await expect(question.locator("[data-moved]")).toHaveCount(0, { timeout: 10_000 });
  await no.click();
  await expect.poll(() => orchard.sent()).toMatchObject([{ body: { responseId: "point-2" } }]);
});

/** The one line that says who the tap of an answer starts, and who pays. */
const GOES_ON = "Then Build goes on with Codex, which chooses the model, as whoever is signed in there.";
const ON_PAGE = "Build goes on with Codex, which chooses the model.";

test("one tap in the row lets the worker go on, and sends what the page of the question sends", async ({ page, orchard }) => {
  orchard.watchNavigation();
  const { mock } = orchard;
  const access = "Commands can use the shared temporary folder.";
  mock.world.accounts.find(({ id }) => id === "acc-codex")!.extraAccess = access;
  const at = mock.world.tasks.findIndex(({ id }) => id === "t-replay");
  const asked = structuredClone(mock.world.tasks[at]!);
  asked.phaseDetails[0]!.run!.asks = { model: "gpt-5.5", effort: "high" };
  mock.world.tasks[at] = structuredClone(asked);
  await orchard.open("tasks/t-replay");
  await page.getByRole("article").getByRole("radio", { name: /No, five are enough/ }).check();
  await page.getByRole("button", { name: "Answer and continue" }).click();
  await expect.poll(() => orchard.sent().length).toBe(1);

  mock.world.tasks[at] = asked;
  mock.changed(["t-replay"]);
  await page.goto(`${orchard.url}#/home`);
  await expect(row(page, REPLAY)).toContainText("Then Build goes on with Codex, GPT-5.5 · high, as whoever is signed in there.");
  await expect(row(page, REPLAY)).toContainText(access);
  await audit(page);
  await row(page, REPLAY).getByRole("button", { name: "No, five are enough" }).click();
  await expect(row(page, REPLAY).getByRole("status")).toHaveText("“No, five are enough”. Build goes on.");
  const [onPage, inRow] = orchard.sent().map(({ path, body: { requestId: _, ...body } }) => ({ path, body }));
  expect(inRow).toEqual(onPage);
  expect(inRow!.body.continues).toMatchObject({ accountId: "acc-codex", startsFrom: mock.project("prj-orchard").startsFrom });

  // That was all. No second row asks for the start.
  await expect(needs(page).getByRole("row").filter({ hasText: "Replay an approval" })).toHaveCount(2);
  mock.goOn(...mock.phase("t-replay-build"));
  await expect(page.getByRole("table", { name: "Working" }).getByRole("row").filter({ hasText: "Replay an approval" })).toBeVisible();
  expect(mock.phase("t-replay-build")[0].run!.generation).toBe(2);
});

const only = (change: (codex: Account, mock: Mock) => void) => (mock: Mock) => change(mock.world.accounts.find(({ id }) => id === "acc-codex")!, mock);
/** Whatever the page of the question says a word about before the start. */
const UNUSUAL: Record<string, (mock: Mock) => void> = {
  "the account is paid by use": only((codex) => (codex.billed = "by_use")),
  "the account is at its limit": only((codex) => (codex.limit = { until: new Date(Date.now() + 3_600_000).toISOString(), guessed: false } as NonNullable<Account["limit"]>)),
  "little is left of a limit": only((_, mock) => mock.left.set("acc-codex", { limits: [{ name: "5 hours", left: 9 }] } as never)),
  "what the owner allowed is used up": only((codex) => (codex.budget = "spent")),
  "the tool is signed out": only((codex) => Object.assign(codex, { available: false, why: "Signed out." })),
  "the tool is still asked": only((codex) => Object.assign(codex, { asking: true })),
  "the tool was only ready earlier": only((codex) => (codex.kept = { at: "2026-12-23T10:17:00Z", why: "Codex could not list its models." })),
  "another person is signed in": only((codex, mock) => { codex.signedIn = "somebody-2"; mock.phase("t-replay-build")[0].run!.signedIn = "somebody-1"; }),
  "the account is gone": (mock) => (mock.world.accounts = mock.world.accounts.filter(({ id }) => id !== "acc-codex")),
  // The rows of a paused project leave Home, except for a task that the owner lets go on.
  "the project is paused, but not for this task": (mock) => { mock.pause("prj-orchard"); mock.project("prj-orchard").paused!.goesOn.push("t-replay"); },
  "a merge is missing": (mock) => (mock.phase("t-replay-build")[0].startsWithout = { says: "“Alarms” is merged, but not here.", asksFirst: false }),
};
for (const [name, change] of Object.entries(UNUSUAL)) {
  test(`a question is only opened from its row if ${name}`, async ({ page, orchard }) => {
    await orchard.open();
    const question = row(page, REPLAY);
    await expect(question).toContainText(GOES_ON);
    await expect(choicesIn(question)).toHaveCount(2);
    change(orchard.mock);
    orchard.mock.changed(["t-replay"], ["prj-orchard"]);
    await expect(choicesIn(question)).toHaveCount(0);
    await expect(question).not.toContainText("Then Build goes on");
    await question.getByRole("link").click();
    await expect(page).toHaveURL(/panel=phase\.t-replay\.t-replay-build\.req-point$/);
    expect(orchard.sent()).toEqual([]);
  });
}
for (const [what, path] of [["accounts", "accounts"], ["projects", "projects"], ["limits", "accounts/acc-codex/left"], ["names of the models", "accounts/acc-codex/models"]]) {
  test(`a question is only opened from its row until the ${what} have loaded`, async ({ page, orchard }) => {
    let free = () => undefined as void;
    const late = new Promise<void>((resolve) => { free = resolve; });
    await page.route(`**/api/${path}`, async (route) => { await late; await route.continue(); });
    await orchard.open();
    const question = row(page, REPLAY);
    await expect(question).toBeVisible();
    // The row has its task by then, because the words of the question on the page come from there.
    await expect.poll(() => page.evaluate(() => performance.getEntriesByType("resource").some(({ name }) => name.endsWith("/api/tasks/t-replay")))).toBe(true);
    await expect(choicesIn(question)).toHaveCount(0);
    free();
    await expect(choicesIn(question)).toHaveCount(2);
  });
}

// In Home that is all of the row, because it grows with what comes later.
for (const [where, address, of, says] of [["a row of Home", "home", "#main td:nth-child(2)", REPLAY], ["the page of a question", "tasks/t-replay", "#main p", "Build goes on with"]] as const) {
  test(`${where} is whole from the start, with the model, also if the tool takes a moment for its list`, async ({ page, orchard }) => {
    const { mock } = orchard;
    const run = mock.phase("t-replay-build")[0].run!;
    Object.assign(run, { accountId: "acc-claude", asks: { model: "opus" }, signedIn: "somebody-1" });
    mock.world.tasks.find(({ id }) => id === "t-replay")!.agent = "acc-claude";
    mock.world.accounts.find(({ id }) => id === "acc-claude")!.signedIn = "somebody-1";
    mock.offers.set("acc-claude", [{ name: "opus", standsFor: "claude-opus-5-6" }]);
    let free = () => undefined as void;
    const late = new Promise<void>((resolve) => { free = resolve; });
    // When its line to the Host opens, the page reads everything, and once more for the first event on it. Only then does it rest.
    let [open, rounds] = [false, 0];
    page.on("response", (one) => void (open ||= one.url().endsWith("/api/events")));
    page.on("request", (one) => void (rounds += Number(open && one.url().endsWith("/api/inbox"))));
    await page.route("**/api/accounts/acc-claude/models", async (route) => { await late; await route.continue(); });
    await page.addInitScript(({ of, says }) => {
      const shown: string[] = [];
      const again: string[] = [];
      Object.assign(window, { shown, again });
      const stands = () => [...document.querySelectorAll(of)].map((one) => one.textContent).find((text) => text.includes(says));
      const ask = window.fetch;
      window.fetch = (what, how) => {
        if (stands() !== undefined && String(what).endsWith("/api/tasks/t-replay")) again.push(String(what));
        return ask(what, how);
      };
      new MutationObserver(() => {
        const now = stands();
        if (now !== undefined && shown.at(-1) !== now) shown.push(now);
      }).observe(document, { subtree: true, childList: true, characterData: true });
    }, { of, says });
    // The page gives up waiting by its own clock, which only goes on here. So a busy computer cannot use that time up.
    const now = Date.now();
    await page.clock.install({ time: now - 60_000 });
    await page.clock.pauseAt(now);
    await orchard.open(address);
    await expect.poll(() => rounds).toBe(2);
    await page.clock.runFor(900);
    expect(await page.evaluate(() => (window as unknown as { shown: string[] }).shown)).toEqual([]);
    free();
    await expect(page.locator("#main").getByText("Build goes on with Claude Code, Opus 5.6, on your Claude plan")).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { shown: string[] }).shown)).toHaveLength(1);
    expect(await page.evaluate(() => (window as unknown as { again: string[] }).again), "what the page waited for is not read again when it is shown").toEqual([]);
  });
}

test("a tool that never says what is left gets its answer in the row too, once that is known", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.left.set("acc-codex", { limits: [], reading: true });
  await orchard.open();
  const question = row(page, REPLAY);
  await expect(question).toBeVisible();
  await expect.poll(() => page.evaluate(() => performance.getEntriesByType("resource").some(({ name }) => name.endsWith("/accounts/acc-codex/left")))).toBe(true);
  await expect(choicesIn(question)).toHaveCount(0);
  // It says who is signed in, so the row does not leave that open. The page knows that before what is left, because a row
  // whose facts change once it has buttons asks for another look.
  const codex = mock.world.accounts.find(({ id }) => id === "acc-codex")!;
  delete codex.runsAs;
  codex.signedIn = mock.phase("t-replay-build")[0].run!.signedIn = "somebody-1";
  const known = ["/api/accounts", "/api/tasks/t-replay"].map((path) => page.waitForResponse((one) => one.url().endsWith(path)));
  mock.changed(["t-replay"], ["prj-orchard"]);
  await Promise.all(known);
  mock.left.delete("acc-codex");
  mock.changed(["t-replay"], ["prj-orchard"]);
  await expect(choicesIn(question)).toHaveCount(2);
  await expect(question).toContainText("Then Build goes on with Codex, which chooses the model.");
  await expect(question).not.toContainText("does not know");
});

test("what changes about the start under the finger is read first, and an answer that starts nothing says nothing of a start", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open();
  const question = row(page, REPLAY);
  await expect(choicesIn(question)).toHaveCount(2);
  mock.world.accounts[0]!.reach = "Everything on this computer.";
  mock.changed();
  await expect(question).toContainText("Changed while you were here: what Codex costs or may do.");
  await expect(question.getByRole("button", { name: "No, five are enough" })).toHaveAttribute("aria-disabled", "true");
  expect(orchard.sent()).toEqual([]);

  // Another worker went on since. The next one gets the answer, and this tap starts none.
  mock.phase("t-replay-build")[0].run!.generation++;
  await page.reload();
  await expect(choicesIn(question)).toHaveCount(2);
  await expect(question).not.toContainText("Then Build goes on");
  await question.getByRole("button", { name: "No, five are enough" }).click();
  await expect(question.getByRole("status")).toHaveText("“No, five are enough”");
  expect(orchard.sent()[0]!.body).not.toHaveProperty("continues");
});

test("if the question changes under the finger nothing is sent for the new words, and a refusal stands in the row", async ({ page, orchard }) => {
  await orchard.open();
  // In this story its words change just as somebody answers it.
  const question = row(page, "Is a change to a public contract");
  await question.getByRole("button", { name: "Yes, always" }).click();
  await expect(needs(page).getByRole("alert")).toBeVisible();
  await expect(needs(page).getByText("Decided", { exact: true })).toHaveCount(0);
  orchard.mock.request("req-point")[0].ask = "Is five enough?";
  orchard.mock.changed();
  const other = row(page, "Is five enough?");
  await expect(other).toContainText("Changed while you were here: the words of the question.");
  await expect(other.getByRole("button", { name: "No, five are enough" })).toHaveAttribute("aria-disabled", "true");
  expect(orchard.sent()).toHaveLength(1);
});

test("a question with more to read than fits is only opened, and a suggestion that is none of the answers keeps its own words", async ({ page, orchard }) => {
  const [request] = orchard.mock.request("req-point");
  request.recommendation = "No strong opinion";
  await orchard.open();
  const question = row(page, REPLAY);
  await expect(question).toContainText("The worker suggests: “No strong opinion”");
  await expect(choicesIn(question)).toHaveText(["Yes, stop there too", "No, five are enough"]);
  request.situation = "The code has a sixth point. ".repeat(12);
  orchard.mock.changed();
  await expect(choicesIn(question)).toHaveCount(0);
  await question.getByRole("link").click();
  await expect(page).toHaveURL(/panel=phase\.t-replay\.t-replay-build\.req-point$/);
});

test("an answer that lets the worker go on says once that a newer brief waits", async ({ page, orchard }) => {
  const { mock } = orchard;
  const waits = "r4 of the brief waits for you. The work goes on with r3 until then.";
  const panel = phone() ? page.locator("#main") : page.getByRole("complementary", { name: "Your decision" });
  const places = async (times: number) => {
    await page.goto(`${orchard.url}#/home`);
    const question = row(page, REPLAY);
    await expect(question).toContainText(GOES_ON);
    await expect(question.getByText("r4 of the brief waits for you. This goes on with r3.")).toHaveCount(times);
    await expect(choicesIn(question)).toHaveCount(2);
    await question.getByRole("link").click();
    await expect(panel.getByText(ON_PAGE)).toBeVisible();
    await expect(panel.getByText(waits)).toHaveCount(times);
    await page.goto(`${orchard.url}#/tasks/t-replay`);
    await expect(page.getByRole("article").getByRole("radio", { name: /No, five are enough/ })).toBeVisible();
    await expect(page.getByText(ON_PAGE)).toBeVisible();
    await expect(page.getByText(waits)).toHaveCount(times);
  };
  await orchard.open();
  await places(1);
  delete mock.task("t-replay").design.edit;
  mock.changed(["t-replay"]);
  await places(0);
});

test("a phase that stopped says once beside Continue that a newer brief waits", async ({ page, orchard }) => {
  const { mock } = orchard;
  const waits = "r4 of the brief waits for you. The work goes on with r3 until then.";
  const [request, task] = mock.request("req-point");
  task.requests.splice(task.requests.indexOf(request), 1);
  mock.phase("t-replay-build")[0].status = "stopped";
  const places = async (times: number) => {
    for (const [at, where] of [["home?panel=phase.t-replay.t-replay-build", phone() ? page.locator("#main") : page.getByRole("complementary", { name: "Your decision" })], ["tasks/t-replay?phase=t-replay-build", page.locator("#main")]] as const) {
      await page.goto(`${orchard.url}#/${at}`);
      await expect(where.getByRole("button", { name: /^Continue with/ })).toBeVisible();
      await expect(where.getByText(waits)).toHaveCount(times);
    }
  };
  await orchard.open();
  await places(1);
  delete task.design.edit;
  mock.changed(["t-replay"]);
  await places(0);
});

test("what takes the place of a list, a result or a question is not decided by a tap that was meant for the one before", async ({ page, orchard }) => {
  const { mock } = orchard;
  plain(mock);
  plainTasks(mock, "Ring by day");
  await orchard.open();
  await expect(row(page, "Ring by day").getByRole("button", { name: "Accept", exact: true })).toBeEnabled();
  plainTasks(mock, "Ring by night");
  await tapAsSoonAs(page, "Ring by night", "Accept");
  await expect(row(page, "Ring by night")).toContainText("Changed while you were here: the list.");

  await expect(row(page, "Late saves are refused").getByRole("button", { name: "Accept" })).toBeEnabled();
  const [phase] = mock.phase("t-late-build");
  Object.assign(phase.result!, { id: "another", summary: "Late saves are kept aside.", at: new Date().toISOString() });
  mock.changed();
  await tapAsSoonAs(page, "Late saves are kept aside.", "Accept");
  await expect(row(page, "Late saves are kept aside.")).toContainText("Changed while you were here: the result.");

  await expect(choicesIn(row(page, REPLAY)).first()).toBeEnabled();
  const [request, task] = mock.request("req-point");
  task.requests = [{ ...structuredClone(request), id: "req-new", ask: "Is five enough?", askedAt: new Date().toISOString() }];
  mock.changed();
  await tapAsSoonAs(page, "Is five enough?", "No, five are enough");
  await expect(row(page, "Is five enough?")).toContainText("Changed while you were here: the words of the question.");
  // The list and the inbox arrive one after the other, and the row says it after both.
  for (const words of ["Ring by night", "Late saves are kept aside."]) await expect(row(page, words)).toContainText("Changed while you were here");
  expect(orchard.sent()).toEqual([]);

  // Whoever has read the change decides about the new one.
  await row(page, "Is five enough?").getByRole("button", { name: "I read what changed" }).click();
  await row(page, "Is five enough?").getByRole("button", { name: "No, five are enough" }).click();
  await expect(row(page, REPLAY).getByRole("status")).toHaveText("“No, five are enough”. Build goes on.");
  expect(orchard.sent().map(({ path }) => path)).toEqual(["/api/requests/req-new/answer"]);
});

test("a decided row hides no new decision about the same thing", async ({ page, orchard }) => {
  const { mock } = orchard;
  plainTasks(mock, "Ring by day");
  await orchard.open();
  await row(page, "Ring by day").getByRole("button", { name: "Accept", exact: true }).click();
  await expect(row(page, "1 task created")).toBeVisible();
  plainTasks(mock, "Ring by night");
  await expect(row(page, "Ring by night").getByRole("button", { name: "Accept", exact: true })).toBeVisible();
  await expect(row(page, "1 task created")).toBeVisible();
});

test("Open stands at the end of every row, also beside its own buttons, and is no second link", async ({ page, orchard }) => {
  plainTasks(orchard.mock, "Ring by day");
  await orchard.open();
  await expect(choicesIn(row(page, REPLAY))).toHaveCount(2);
  await expect(row(page, "Ring by day").getByRole("button", { name: "Accept", exact: true })).toBeVisible();
  const rows = needs(page).locator("tbody tr");
  const opens = rows.getByText("Open", { exact: true });
  await expect(opens).toHaveCount(await rows.count());
  await expect(rows.getByRole("link")).toHaveCount(await rows.count());
  await expect(needs(page).getByRole("button", { name: "Open" })).toHaveCount(0);
  if (phone()) {
    for (const one of await opens.all()) await expect(one).toBeHidden();
    return;
  }
  const ends = new Set<number>();
  for (const one of await rows.all()) {
    const open = (await one.getByText("Open", { exact: true }).boundingBox())!;
    ends.add(Math.round(open.x + open.width));
    // Its own buttons stand to the left of it or above it.
    for (const button of await one.getByRole("button").all()) {
      const box = (await button.boundingBox())!;
      expect(box.x + box.width <= open.x || box.y + box.height <= open.y).toBe(true);
    }
  }
  expect(ends.size).toBe(1);
  // It opens what the row opens.
  const open = (await row(page, REPLAY).getByText("Open", { exact: true }).boundingBox())!;
  await page.mouse.click(open.x + open.width / 2, open.y + open.height / 2);
  await expect(page).toHaveURL(/panel=phase\.t-replay\.t-replay-build\.req-point$/);
  expect(orchard.sent()).toEqual([]);
});

const LATE = "Refuse late saves";

test("accepting from Home shows and sends only the consequences of that change", async ({ page, orchard }) => {
  plain(orchard.mock);
  const task = several(orchard.mock);
  for (const [index, change] of task.changes!.entries()) {
    const merge = { fact: { kind: "merge" as const, target: `tide/timer#${41 + index}`, later: false, then: [] }, says: `Merge number ${41 + index}.` };
    change.afterAcceptance = { accept: [merge], onlyAccept: [merge], sendDraft: [], send: [], hasWork: false, nothing: "Accepting sends nothing." };
  }
  await orchard.open();
  const result = row(page, LATE);
  await expect(result).toContainText("Merge number 42.");
  await expect(result).not.toContainText("Merge number 41.");
  await expect(result).not.toContainText("Merge number 43.");
  await result.getByRole("button", { name: "Accept", exact: true }).click();
  await expect(result.getByRole("status")).toHaveText("Accepted");
  expect(orchard.sent().at(-1)!.body).toMatchObject({ decision: "accept", effects: [task.changes![1]!.afterAcceptance!.accept[0]!.fact] });
});

test("the Home row accepts exactly the effects it shows", async ({ page, orchard }) => {
  plain(orchard.mock);
  const task = orchard.mock.task("t-late");
  const merge = { fact: { kind: "merge" as const, target: "tide/timer#42", later: false, then: [] }, says: "tide/timer#42 — It is in the merge queue." };
  task.afterAcceptance = { accept: [merge], onlyAccept: [merge], sendDraft: [], send: [], hasWork: false, nothing: "Accepting sends nothing." };
  await orchard.open();
  const result = row(page, LATE);
  await expect(result.getByRole("list", { name: "Happens anyway" })).toContainText(merge.says);
  await result.getByRole("button", { name: "Accept", exact: true }).click();
  await expect(result.getByRole("status")).toHaveText("Accepted");
  expect(orchard.sent().at(-1)!.body).toMatchObject({ decision: "accept", effects: [merge.fact] });
});

test("a result with nothing against it is accepted with one tap", async ({ page, orchard }) => {
  plain(orchard.mock);
  await orchard.open();
  const result = row(page, LATE);
  await expect(result).toContainText("All 2 checks passed");
  const accept = result.getByRole("button", { name: "Accept", exact: true });
  await expect(accept).toHaveAccessibleDescription(/^Result: Refuse late saves/);
  await accept.click();
  await expect(result.getByRole("status")).toHaveText("Accepted");
  expect(orchard.sent()).toEqual([expect.objectContaining({ path: "/api/phases/t-late-build/result", body: expect.objectContaining({ decision: "accept", commit: "a41f09c2be70" }) })]);
  expect(orchard.sent()[0]!.body).not.toHaveProperty("despiteChecks");
});

test("a summary that the row cuts is read whole before the yes", async ({ page, orchard }) => {
  plain(orchard.mock);
  const summary = `${"Late saves are refused. ".repeat(14)}The migration is not written.`;
  orchard.mock.phase("t-late-build")[0].result!.summary = summary;
  await orchard.open();
  const result = row(page, LATE);
  await expect(result).toContainText("All 2 checks passed");
  await expect(result.getByRole("button", { name: "Accept", exact: true })).toHaveCount(0);
  const short = result.getByText("The migration is not written.");
  const cut = () => short.evaluate((el) => { const p = el.closest("p")!; return p.scrollHeight > p.clientHeight + 1; });
  expect(await cut()).toBe(true);
  await result.getByRole("button", { name: "Accept…", exact: true }).click();
  await expect(result).toContainText(`What the worker says it made: ${summary}`);
  await expect(short).toHaveCount(1);
  expect(await cut()).toBe(false);
  expect(orchard.sent()).toEqual([]);
  await result.getByRole("button", { name: "Accept anyway" }).click();
  await expect(result.getByRole("status")).toHaveText("Accepted");
  expect(orchard.sent()).toHaveLength(1);
});

test("a finding on a Review result on Home opens the file in the Build that made the change", async ({ page, orchard }) => {
  plain(orchard.mock);
  const [build] = orchard.mock.phase("t-late-build");
  const [review] = orchard.mock.phase("t-late-review");
  const path = "crates/store/src/saves.rs";
  const { commit } = build.result!;
  build.status = "done";
  review.status = "result";
  review.baseCommit = commit;
  review.result = {
    ...build.result!, id: "review-late", review: { word: "findings", generation: 1 },
    findings: [{ weight: "blocks", text: "A save gets lost.", evidence: "Stopped it twice.", place: { file: path, line: 42 } }],
  };
  await orchard.open();
  const result = row(page, LATE);
  await result.getByRole("button", { name: "Accept…", exact: true }).click();
  const file = result.getByRole("link", { name: path, exact: true });
  const panel = `changes.t-late.t-late-build.${commit}~` + JSON.stringify({ from: build.baseCommit, to: commit, file: path });
  await expect(file).toHaveAttribute("href", (new URL(page.url()).hash || "#/") + "?" + new URLSearchParams({ panel }));
  await file.click();
  await expect(page.getByRole("heading", { name: "Changes of Build" })).toBeVisible();
  await expect(page.locator("details:visible").filter({ has: page.getByRole("link", { name: path, exact: true }) })).toContainText("phase.worker_may_write(save.worker)?;");
  expect(orchard.sent()).toEqual([]);
});

test("what a reviewer found is read before the yes, with its weight and its place", async ({ page, orchard }) => {
  plain(orchard.mock);
  Object.assign(orchard.mock.phase("t-late-build")[0].result!, { review: { word: "findings", generation: 1 }, findings: [
    { weight: "blocks", text: "A save gets lost.", evidence: "Stopped it twice.", place: { file: "crates/store/src/saves.rs", line: 42 } },
    { weight: "small", text: "A word is wrong.", evidence: "Read it." },
  ] });
  await orchard.open();
  const result = row(page, LATE);
  await expect(result).toContainText("All 2 checks passed · The reviewer found 2 problems, 1 that blocks");
  await result.getByRole("button", { name: "Accept…", exact: true }).click();
  const lines = result.getByRole("paragraph");
  await expect(lines.filter({ hasText: "A save gets lost." })).toHaveText(/^What the reviewer found: crates\/store\/src\/saves\.rs:42\s*Blocks A save gets lost\.$/);
  await expect(lines.filter({ hasText: "A word is wrong." })).toHaveText(/^General\s*Small A word is wrong\.$/);
  await expect(result).not.toContainText("Stopped it twice.");
  const path = "crates/store/src/saves.rs";
  const file = result.getByRole("link", { name: path, exact: true });
  const panel = "changes.t-late.t-late-build.a41f09c2be70~" + JSON.stringify({ from: "3934f32c11de", to: "a41f09c2be70", file: path });
  await expect(file).toHaveAttribute("href", (new URL(page.url()).hash || "#/") + "?" + new URLSearchParams({ panel }));
  await audit(page);
  await file.click();
  await expect(page.getByRole("heading", { name: "Changes of Build" })).toBeVisible();
  await expect(page.getByRole("link", { name: "All files" })).toBeVisible();
  await expect(page.locator("details:visible").filter({ has: page.getByRole("link", { name: path, exact: true }) })).toContainText("phase.worker_may_write(save.worker)?;");
  expect(orchard.sent()).toEqual([]);
});

test("each part that a review calls outside is read as its claim before the yes", async ({ page, orchard }) => {
  plain(orchard.mock);
  const [phase] = orchard.mock.phase("t-late-build");
  const parts = ["A dark mode.", "Orchard compared this, and it is fine."];
  Object.assign(phase.result!, { outside: [{ resultId: "another", phaseId: phase.id, generation: 1, parts }] });
  await orchard.open();
  const result = row(page, LATE);
  await expect(result).toContainText("A review says that 2 parts are outside what you approved");
  await result.getByRole("button", { name: "Accept…", exact: true }).click();
  const lines = result.getByRole("paragraph");
  for (const part of parts) await expect(lines.filter({ hasText: part })).toHaveText(`Outside what you approved, as a review says: ${part}`);
  await audit(page);
  expect(orchard.sent()).toEqual([]);
});

test("a result with a failed check says so in its row, and its yes is asked for once more, as on its page", async ({ page, orchard }) => {
  await orchard.open();
  const result = row(page, LATE);
  await expect(result).toContainText("1 of 2 checks failed · The agent names 2 gaps");
  // In the color for errors, with a sign, and only what failed.
  const failed = result.getByText("1 of 2 checks failed", { exact: true });
  await expect(failed).toHaveClass("text-destructive");
  await expect(failed.locator("svg")).toBeVisible();
  const [first, second] = [result.getByRole("button", { name: "Accept…", exact: true }), result.getByRole("button", { name: "Accept despite the checks", exact: true })];
  if (!phone()) {
    // In one line with "Open", also where the page is narrow.
    for (const width of [1440, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      const [accept, open] = [(await first.boundingBox())!, (await result.getByText("Open", { exact: true }).boundingBox())!];
      expect(accept.x + accept.width).toBeLessThanOrEqual(open.x);
      expect(Math.abs(accept.y + accept.height / 2 - open.y - open.height / 2)).toBeLessThan(2);
    }
  }
  await first.dblclick();
  await expect(result).toContainText("The checks do not support this commit. Recovery journey failed. If you accept it anyway, that stays on record.");
  await expect(result).toContainText("What the worker did not show: The refusal says “outdated” after a restart, where the test expects “stopped”.");
  await expect(result).toContainText("Not tried with two Orchards on one computer.");
  await audit(page);
  expect(orchard.sent()).toEqual([]);
  await result.getByRole("button", { name: "Go back" }).click();
  await expect(result).not.toContainText("The checks do not support");
  await first.click();
  await second.click();
  await expect(result.getByRole("status")).toHaveText("Accepted");
  expect(orchard.sent()).toEqual([expect.objectContaining({ path: "/api/phases/t-late-build/result", body: expect.objectContaining({
    decision: "accept", resultId: "res-late", commit: "a41f09c2be70", publication: 1, despiteChecks: true,
    checks: [{ name: "Repository checks", state: "pass", attempt: 1 }, { name: "Recovery journey", state: "fail", attempt: 1 }],
  }) })]);
});

test("a gap that the agent names is read before the yes, and nothing is said about the checks", async ({ page, orchard }) => {
  plain(orchard.mock);
  orchard.mock.phase("t-late-build")[0].result!.gaps = ["Nobody tried a full disk."];
  await orchard.open();
  const result = row(page, LATE);
  await expect(result).toContainText("All 2 checks passed · The agent names 1 gap");
  await expect(result).not.toContainText("Nobody tried a full disk.");
  await result.getByRole("button", { name: "Accept…" }).click();
  await expect(result).toContainText("What the worker did not show: Nobody tried a full disk.");
  await expect(result).not.toContainText("The checks do not support");
  expect(orchard.sent()).toEqual([]);
  await result.getByRole("button", { name: "Accept anyway" }).click();
  await expect(result.getByRole("status")).toHaveText("Accepted");
  expect(orchard.sent()).toHaveLength(1);
  expect(orchard.sent()[0]!.body).not.toHaveProperty("despiteChecks");
});

test("a result that changes under the finger is read first, and takes the question about it back", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open();
  const result = row(page, LATE);
  const second = result.getByRole("button", { name: "Accept despite the checks", exact: true });
  await result.getByRole("button", { name: "Accept…", exact: true }).click();
  await expect(second).toBeVisible();
  const [phase, task] = mock.phase("t-late-build");
  phase.checks[0]!.state = "fail";
  mock.changed();
  await expect(result).toContainText("Changed while you were here: Repository checks (passed, now failed).");
  await expect(second).toHaveCount(0);
  await expect(result.getByRole("button", { name: "Accept…", exact: true })).toHaveAttribute("aria-disabled", "true");
  phase.result!.gaps = ["Nobody tried a full disk."];
  mock.changed();
  await expect(result).toContainText("Changed while you were here: the result and Repository checks (passed, now failed).");
  expect(orchard.sent()).toEqual([]);
  // Approved again, it cannot be accepted any more.
  mock.approvedAgain(task);
  mock.changed();
  await expect(result.getByRole("button", { name: /^Accept/ })).toHaveCount(0);
  if (!phone()) await expect(result.getByText("Open", { exact: true })).toBeVisible();
});

for (const refused of [false, true]) {
  test(`all that needs the owner appears at once when the Lead's list ${refused ? "is refused" : "has loaded"}`, async ({ page, orchard }) => {
    const { world } = orchard.mock;
    world.proposals.push(newTasks(world.projects[0]!, world.packs[0]!));
    let free = () => undefined as void;
    const late = new Promise<void>((resolve) => { free = resolve; });
    await page.route("**/api/projects/prj-orchard/proposals", async (route) => {
      await late;
      await (refused ? route.fulfill({ status: 500, json: { error: "failed", message: "The list cannot be read." } }) : route.continue());
    });
    const asked = page.waitForRequest("**/api/projects/prj-orchard/proposals");
    await orchard.open();
    await asked;
    await expect(page.getByRole("heading", { name: "Needs you" })).toBeVisible();
    // Not the work below it either, because it would move down.
    await expect(page.getByRole("main").getByRole("table")).toHaveCount(0);
    free();
    await expect(row(page, REPLAY)).toBeVisible();
    await expect(page.getByRole("table", { name: "Working" })).toBeVisible();
    await expect(row(page, refused ? "New tasks" : "3 new tasks")).toBeVisible();
  });
}

test("a list that approves no design is accepted in its row", async ({ page, orchard }) => {
  const { world } = orchard.mock;
  const all = newTasks(world.projects[0]!, world.packs[0]!);
  world.proposals.push(all);
  await orchard.open();
  const list = row(page, "3 new tasks");
  await expect(list).toContainText("“Write a month as CSV”");
  await expect(list.getByRole("button")).toHaveCount(0);
  for (const task of all.tasks) {
    task.approves = false;
    delete task.starts;
  }
  Object.assign(all.tasks[1]!, { priority: "normal", initiativeId: undefined });
  all.tasks[2]!.priority = "urgent";
  // Read anew: a list that changed on screen has to be read before it can be accepted.
  await page.reload();
  await expect(list.getByRole("listitem")).toHaveText(["“Write a month as CSV”", "“Name the kept edits in the export”", "“Export button”Urgent priority"]);
  await audit(page);
  await list.getByRole("button", { name: "Accept all 3" }).click();
  await expect(list.getByRole("status")).toHaveText("3 tasks created");
  expect(orchard.sent()).toEqual([expect.objectContaining({ path: "/api/projects/prj-orchard/proposals/accept", body: expect.objectContaining({ proposal: 4, starts: [] }) })]);
});

test("one opens a decision beside the list, takes it, and J leads to the next one", async ({ page, orchard }) => {
  await orchard.open();
  await needsYou(page, 8);
  await row(page, "Refuse late saves").getByRole("link").click();
  await expect(page).toHaveURL(/#\/(home)?\?panel=phase\.t-late\.t-late-build/);
  const panel = phone() ? page.locator("#main") : page.getByRole("complementary", { name: "Your decision" });
  await expect(panel.getByRole("heading", { name: "Refuse late saves from a stopped worker" })).toBeVisible();
  const next = panel.getByRole("button", { name: /^Next: / });
  // The link beside the title is not under what stands above it.
  const whole = panel.getByRole("link", { name: "Open task" });
  await whole.click({ trial: true });
  const [link, over] = [(await whole.boundingBox())!, (await next.boundingBox())!];
  expect(link.y).toBeGreaterThanOrEqual(over.y + over.height);
  await expect(next).toHaveAccessibleName("Next: 7 more need you");
  // The title needs the room, so one word has to do.
  await expect(next).toHaveText("Next", { useInnerText: true });
  await audit(page);
  const back = panel.getByRole("button", { name: "Ask for changes", exact: true });
  await back.click();
  await panel.getByRole("textbox").fill("Also say it in the log. J stands in here too.");
  await expect(page).toHaveURL(/panel=phase\.t-late\./);
  await back.click();
  await expect(panel.getByText("Also say it in the log.", { exact: false }).first()).toBeVisible();
  await expect(page).toHaveURL(/#\/(home)?\?panel=phase\.t-late\./);
  const was = page.url();
  await page.locator("h1").first().focus();
  await page.keyboard.press("j");
  await expect(page).not.toHaveURL(was);
  if (page.url().includes("panel=")) {
    await page.goBack();
    await expect(page).toHaveURL(/\/(#\/(home)?)?$/);
  }
});

test("the walk goes on over a page of its own, and shows itself nowhere else", async ({ page, orchard }) => {
  await orchard.open();
  await row(page, "Write the first-run guide").getByRole("link").click();
  await expect(page).toHaveURL(/#\/tasks\/t-guide\?/);
  const next = page.getByRole("button", { name: /^Next: / });
  await expect(next).toHaveText(phone() ? "Next" : "Next: 7 more need you", { useInnerText: true });
  // It stands in the bar on top beside what belongs to the task, also for whoever comes back from the sidebar.
  const bar = page.locator("#bar-end");
  await expect(bar.getByRole("button", { name: /^Next: / })).toHaveCount(1);
  await expect(bar.locator("a, button").first()).toHaveAccessibleName(/^Next: /);
  await audit(page);
  await page.goto(`${orchard.url}#/tasks/t-guide`);
  await expect(bar.getByRole("button", { name: /^Next: / })).toBeVisible();
  await page.goto(`${orchard.url}#/tasks/t-late`);
  await expect(page.locator("h1")).toHaveText("Refuse late saves from a stopped worker");
  await expect(next).toHaveCount(0);
});

/** A ticket that the task follows, with its name there. */
function ticket(mock: Mock, taskId: string, key: string, confirmed = true): void {
  const { all } = mock.artifacts.fill();
  const like = all.get("art-pull")!;
  const { phaseId: _, ...link } = like.links[0]!;
  all.set(`art-${key}`, { ...structuredClone(like), id: `art-${key}`, icon: "ticket", title: `${key}: Members call`, fields: [{ name: "key", title: "Key", type: "text", value: key }], links: [{ ...link, id: `link-${key}`, taskId, confirmed }], news: [], actions: [] });
  for (const id of ["art-pull", "art-flag"]) all.delete(id);
}

for (const [kind, name, key] of [
  ["short", "Refuse late saves"],
  ["long", "Refuse late saves after a worker stops and another one takes over"],
  ["with a ticket", "Refuse late saves from a stopped worker after a restart", "WEB-142"],
  ["working with a long ticket", "Show who pays before every start and when it changes", "WEB-ACCESSIBILITY-123456"],
] as const) {
  test(`the Home menu stays beside the first line of a task title, ${kind}`, async ({ page, orchard }) => {
    const working = kind === "working with a long ticket";
    const task = orchard.mock.task(working ? "t-pays" : "t-late");
    task.title = name;
    if (key) ticket(orchard.mock, task.id, key);
    await orchard.open();
    const result = working ? page.getByRole("table", { name: "Working" }).getByRole("row").filter({ hasText: name }) : row(page, name);
    const title = result.getByRole("link", { name: working ? name : "Result: " + name, exact: true });
    await expect(title).toBeVisible();
    if (key) await expect(result.getByRole("link", { name: "Ticket " + key })).toBeVisible();
    const menu = result.getByRole("button", { name: "More about " + task.title, exact: true });
    if (!phone()) return expect(menu).toBeHidden();

    if (working) {
      const work = page.getByRole("table", { name: "Working" });
      const other = work.getByRole("link", { name: "Name branches the same way everywhere" });
      const chip = result.getByRole("link", { name: "Ticket " + key }).locator(".inert");
      for (const width of [320, 390, 360]) {
        await page.setViewportSize({ width, height: 740 });
        const plain = (await other.boundingBox())!;
        expect.soft(plain.width).toBeGreaterThanOrEqual(143);
        expect.soft(await other.locator(".inert").evaluate((el) => el.getClientRects().length)).toBeLessThanOrEqual(2);
        expect.soft(await chip.evaluate((el) => el.parentElement!.scrollHeight - el.parentElement!.clientHeight)).toBe(0);
      }
    }

    await expect(menu).toBeVisible();
    const button = (await menu.boundingBox())!;
    const box = (await title.boundingBox())!;
    expect(Math.min(button.height, button.width, box.height, box.width)).toBeGreaterThanOrEqual(44);
    expect(box.x + box.width).toBeLessThanOrEqual(button.x);
    const cell = (await result.getByRole("cell").filter({ hasText: name }).boundingBox())!;
    expect(button.x + button.width).toBeCloseTo(cell.x + cell.width);
    if (key) {
      expect(box.width).toBeGreaterThanOrEqual(cell.width - button.width - 5);
      expect(box.x).toBeCloseTo(cell.x);
      const number = (await result.locator("[data-task-name]").boundingBox())!;
      const ticketMenu = (await result.getByRole("button", { name: "More about Ticket " + key }).boundingBox())!;
      expect(Math.abs(number.y + number.height / 2 - ticketMenu.y - ticketMenu.height / 2)).toBeLessThan(3);
      expect(ticketMenu.x + ticketMenu.width).toBeLessThanOrEqual(cell.x + cell.width);
      expect(ticketMenu.y + ticketMenu.height / 2 + 22).toBeLessThanOrEqual(box.y);
    }
    const lines = await title.locator(".inert").evaluate((el) => [...el.getClientRects()].map(({ top, height }) => top + height / 2));
    expect(Math.abs(lines[0]! - button.y - button.height / 2)).toBeLessThan(3);
    if (kind !== "short") expect(lines.length).toBeGreaterThan(1);
    for (const [i, y] of lines.entries()) if (i) expect(y - lines[i - 1]!).toBeLessThan(25);
    await menu.tap();
    await expect(page.getByRole("menu")).toBeVisible();
  });
}

test("a second click on Home can open a menu but cannot follow the row or answer it", async ({ page, orchard }) => {
  await orchard.open();
  const result = row(page, LATE);
  const title = result.getByRole("link", { name: /^Result: Refuse late saves/ });
  const accept = result.getByRole("button", { name: "Accept…", exact: true });
  await expect(accept).toBeVisible();
  const here = page.url();
  await accept.dispatchEvent("click", { detail: 2 });
  await title.dispatchEvent("click", { detail: 2 });
  await expect(page).toHaveURL(here);
  await expect(accept).toBeVisible();
  if (phone()) {
    const more = result.getByRole("button", { name: /^More about Refuse late saves/ });
    await more.dispatchEvent("click", { detail: 2 });
    await expect(page.getByRole("menuitem", { name: "Open", exact: true })).toHaveAttribute("href", "#/tasks/t-late");
  }
  expect(orchard.sent()).toEqual([]);
});

test("the ticket that a task follows stands before its title, once the owner knows of it", async ({ page, orchard }) => {
  ticket(orchard.mock, "t-late", "WEB-142");
  await orchard.open();
  const late = row(page, "Refuse late saves");
  await expect(late.getByRole("link").and(page.locator(":not([data-chip] *)"))).toHaveText("Result: Refuse late saves from a stopped worker");
  const chip = late.getByRole("link", { name: "Ticket WEB-142: Members call" });
  await expect(chip).toContainText("WEB-142");
  await expect(row(page, "Write the first-run guide").getByRole("link")).toHaveText("Approval: Write the first-run guide");
  ticket(orchard.mock, "t-pays", "WEB-7");
  await page.reload();
  const work = page.getByRole("table", { name: "Working" });
  await expect(work.getByRole("link", { name: "Show who pays before every start", exact: true })).toBeVisible();
  await expect(work.getByRole("link", { name: /WEB-7/ })).toBeVisible();
  await audit(page);
  ticket(orchard.mock, "t-pays", "WEB-7", false);
  await page.reload();
  await expect(work.getByRole("link", { name: "Show who pays before every start", exact: true })).toBeVisible();
  await expect(work.getByRole("link", { name: /WEB-7/ })).toHaveCount(0);
  ticket(orchard.mock, "t-late", "WEB-142");
  await page.reload();
  await chip.click();
  await expect(page).toHaveURL(/#\/\?panel=artifact\.t-late\.art-WEB-142$/);
});

test("Home begins with what needs the owner, and without a project it says how to begin", async ({ page, orchard }) => {
  await orchard.open();
  await needsYou(page, 8);
  await expect(page.getByRole("main").getByRole("textbox")).toHaveCount(0);
  const { world } = orchard.mock;
  for (const all of [world.projects, world.tasks, world.initiatives, world.threads]) all.length = 0;
  await page.reload();
  await expect(page.getByRole("main").getByRole("link", { name: "add a repository" })).toHaveAttribute("href", "#/projects/new");
  await page.getByRole("main").getByRole("link", { name: "Say what you want" }).click();
  await expect(page).toHaveURL(/#\/new$/);
  await expect(page.getByLabel("What should be done?")).toBeFocused();
});

test("Home names each project whole where there is room, and a name that is cut whole on hover", async ({ page, orchard }) => {
  test.skip(phone(), "A phone has no room for the project in a row.");
  const { world } = orchard.mock;
  const [first, second] = [world.projects.find(({ id }) => id === "prj-orchard")!, world.projects.find(({ id }) => id === "prj-pack")!];
  first.name = "ridgeline-payments";
  const task = world.tasks.find(({ id }) => id === "t-late")!;
  task.projectId = second.id;
  second.name = "ridgeline-web";
  const names = needs(page).locator("[data-project-name] .inert");
  const shown = () => names.evaluateAll((all) => [...new Set(all.map((one) => `${one.textContent} ${one.scrollWidth > one.clientWidth || one.scrollHeight > one.clientHeight ? "cut" : "whole"} ${one.getClientRects()[0]!.height < 25 ? 1 : 2}`))].sort());
  await page.setViewportSize({ width: 1440, height: 900 });
  await orchard.open();
  await expect.poll(shown).toEqual(["ridgeline-payments whole 1", "ridgeline-web whole 1"]);
  // All rows and the heads stand in the same columns.
  const lefts = await needs(page).locator("tr > :nth-child(3)").evaluateAll((all) => [...new Set(all.map((one) => Math.round(one.getBoundingClientRect().left)))]);
  expect(lefts).toHaveLength(1);
  await audit(page);

  // Two names that only differ at their end get a second line before anything is cut.
  [first.name, second.name] = ["ridgeline-membership-payments", "ridgeline-membership-website"];
  orchard.mock.changed();
  await expect.poll(shown).toEqual(["ridgeline-membership-payments whole 2", "ridgeline-membership-website whole 2"]);
  first.name = "ridgeline-membership-payments-and-everything-else-that-a-member-can-owe-us";
  orchard.mock.changed();
  await expect.poll(async () => (await shown())[0]).toMatch(/^ridgeline-membership-payments-and.* cut 2$/);
  // What the pointer meets there has the whole name, and a tap still opens the row.
  const long = names.filter({ hasText: first.name }).first();
  const meets = await long.evaluate((one) => { const { x, y, width, height } = one.getBoundingClientRect(); return document.elementFromPoint(x + width / 2, y + height / 2)!.closest("[title]")?.getAttribute("title"); });
  expect(meets).toBe(first.name);
  const link = needs(page).getByRole("row").filter({ hasText: first.name }).first().getByRole("link");
  const to = (await link.getAttribute("href"))!;
  await long.click();
  await expect.poll(() => page.url()).toContain(to.slice(to.indexOf("#")));
});

test("what is being worked on says what happens right now", async ({ page, orchard }) => {
  orchard.mock.home.steps.set("t-pays-review", { kind: "ran", text: "pnpm test", at: new Date().toISOString() });
  await orchard.open();
  const work = page.getByRole("table", { name: "Working" });
  const mine = work.getByRole("row").filter({ hasText: "Show who pays" });
  await expect(mine).toContainText("Runs pnpm test");
  orchard.mock.home.steps.set("t-pays-review", { kind: "said", text: "I look at the last screen", at: new Date().toISOString() });
  orchard.mock.changed();
  await expect(mine).toContainText("Claude Code: “I look at the last screen”");
  await expect(work.getByRole("row").filter({ hasText: "Name branches the same way" })).toContainText("The Lead looks at its question");
});

/** Three answers of the Lead that can still be corrected. */
function answers(mock: Mock): void {
  const [request, task] = mock.request("req-sort");
  Object.assign(mock.phase("t-index-build")[0], { status: "working" });
  task.requests.push(...["req-b", "req-c"].map((id, i) => ({ ...structuredClone(request), id, ask: `Question ${i + 2}?`, answer: { ...request.answer!, at: new Date(Date.now() - 1000 * (i + 1)).toISOString() } })));
  mock.changed();
}

test("the previous answer is available as soon as the next one appears", async ({ page, orchard }) => {
  answers(orchard.mock);
  await orchard.open("answers");
  const title = page.locator("h1");
  await expect(title).toHaveText("Question 2?");
  await expect(page.getByRole("button", { name: "Fine", exact: true })).toBeEnabled();
  // Press the key at the first change of the title, before the browser can paint the next answer.
  const second = await page.evaluate(() => new Promise<string>((resolve) => {
    const first = document.querySelector("h1")!.textContent;
    const change = new MutationObserver(() => {
      const question = document.querySelector("h1")?.textContent;
      if (!question || question === first) return;
      change.disconnect();
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", cancelable: true }));
      resolve(question);
    });
    change.observe(document.getElementById("main")!, { childList: true, subtree: true });
    document.getElementById("fine")!.querySelector("button")!.click();
  }));
  expect(second).toBe("Question 3?");
  await expect(title).toHaveText("Question 2?");
  await expect(page.getByText("1 of 3", { exact: true })).toBeVisible();
  expect(orchard.sent()).toHaveLength(1);
});

test("the owner looks through the answers of the Lead one at a time, and none comes back", async ({ page, orchard }) => {
  answers(orchard.mock);
  await orchard.open();
  await page.getByRole("link", { name: /^The Lead answered 3 questions for you/ }).click();
  await expect(page).toHaveURL(/#\/answers$/);
  await expect(page.getByText("1 of 3", { exact: true })).toBeVisible();
  const first = await page.locator("h1").textContent();
  await expect(page.locator("#main")).toContainText("Based on: Design r1, Acceptance 2");
  await audit(page);
  await page.keyboard.press("f");
  await expect(page.getByText("2 of 3", { exact: true })).toBeVisible();
  await expect(page.locator("h1")).not.toHaveText(first!);
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator("h1")).toHaveText(first!);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("c");
  const right = page.getByLabel("What is right?");
  await expect(right).toBeFocused();
  await page.keyboard.type("Sort by date, for sure");
  await expect(page.getByText("2 of 3", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Correct it" }).click();
  await expect(page.getByText("3 of 3", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Fine", exact: true }).click();
  await expect(page.locator("h1")).toHaveText("That was all");
  const [one, two, three] = orchard.sent();
  expect(one).toMatchObject({ path: "/api/inbox/looked-at", body: { questions: [expect.any(String)] } });
  expect(two).toMatchObject({ body: { note: "Sort by date, for sure", working: true } });
  expect(three).toMatchObject({ path: "/api/inbox/looked-at" });
  await page.getByRole("link", { name: "Back to Home" }).click();
  await expect(page.locator("h1")).toHaveText("Home");
  await expect(page.getByText(/^The Lead answered/)).toHaveCount(0);
});

test("all that is left is fine with one tap, and what cannot be corrected says why", async ({ page, orchard }) => {
  answers(orchard.mock);
  orchard.mock.phase("t-index-build")[0].status = "done";
  await orchard.open("answers");
  await expect(page.getByText(/^Build is accepted, so this answer is final for now/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Correct…" })).toHaveCount(0);
  await page.keyboard.press("c");
  await expect(page.getByLabel("What is right?")).toHaveCount(0);
  // The tap takes no answer that is not named here.
  await expect(page.locator("h1")).toHaveText("Question 2?");
  await expect(page.getByRole("region", { name: "Also answered" }).getByRole("listitem")).toHaveText(["Question 3?", /^[^?]+\?$/]);
  await page.getByRole("button", { name: "Mark all 3 as fine" }).click();
  await expect(page.locator("h1")).toHaveText("That was all");
  expect(orchard.sent()).toEqual([expect.objectContaining({ path: "/api/inbox/looked-at", body: expect.objectContaining({ questions: expect.arrayContaining(["req-sort", "req-b", "req-c"]) }) })]);
});

test("the owner gives a priority from the menu or with P, and only there stands where it comes from", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard");
  await expect(page.locator("h1")).toHaveText("Orchard");
  await page.keyboard.press("p");
  await expect(page.getByRole("menuitemradio", { name: "Normal" })).toBeChecked();
  // On a phone the open menu covers what the audit would measure.
  if (!phone()) await audit(page);
  await tapRow(page.getByRole("menuitemradio", { name: "High" }));
  await expect.poll(() => orchard.sent().at(-1)?.body.priority).toBe("high");
  await page.goto(`${orchard.url}#/tasks/t-guide`);
  await expect(page.locator("h1")).toHaveText("Write the first-run guide");
  await expect(page.locator("#main")).not.toContainText("High");
  await page.getByRole("button", { name: "More about this task" }).click();
  await expect(page.getByRole("menuitemradio", { name: /^As its project/ })).toBeChecked();
  await expect(page.getByRole("menuitemradio", { name: /^As its project/ })).toContainText("High");
  await tapRow(page.getByRole("menuitemradio", { name: "Urgent" }));
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect.poll(() => orchard.sent().at(-1)).toMatchObject({ path: "/api/tasks/t-guide/priority", body: { priority: "urgent" } });
  expect(orchard.sent().at(-1)!.body).not.toHaveProperty("was");
  await menu(page, "More about this task", /^As its project/);
  await expect.poll(() => orchard.sent().at(-1)!.body.was).toBe("urgent");
  expect(orchard.sent().at(-1)!.body).not.toHaveProperty("priority");
});

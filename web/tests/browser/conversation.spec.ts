// Guards tap, leaves, data: a double tap on Send stops nothing, a stranger's text stays text, and no words are lost
import type { Locator, Page } from "@playwright/test";
import type { AgentStep, LogLine } from "../../src/api/types.ts";
import { audit, beside, expect, holdRequest, reads, test, type Orchard, SEND, tray } from "./orchard.ts";

const field = (page: Page) => page.getByRole("textbox", { name: "Write back" });
const latest = (page: Page) => page.getByRole("button", { name: "Latest" });
const says = (n: number, text: string, more: Partial<LogLine> = {}): LogLine => ({ n, run: 1, at: new Date().toISOString(), kind: "said", text, ...more });
const did = (n: number, text: string, step: Partial<AgentStep> = {}): LogLine => says(n, text, { kind: "ran", step: { id: `s${n}`, does: "command", state: "done", ...step } });
/** A thread whose agent is at work, with these lines in its log. */
const atWork = ({ mock }: Orchard, lines: LogLine[]) => {
  const one = mock.threads.start({ text: "Think long about this", accountId: "acc-claude" });
  // Nothing was done before the owner wrote.
  one.talk[0]!.at = new Date(Date.parse(lines[0]!.at) - 1000).toISOString();
  mock.threads.reads(one);
  mock.world.logs.set(one.id, lines);
  return {
    one,
    more: (...lines: LogLine[]) => { mock.world.logs.get(one.id)!.push(...lines); mock.changed([], [], [one.id]); },
  };
};

test("five thousand steps open at once, are all there, and only what is near is drawn", async ({ page, orchard }) => {
  const { one } = atWork(orchard, Array.from({ length: 5_000 }, (_, i) => did(i + 1, `step ${i + 1}`)));
  const began = Date.now();
  await orchard.open(`threads/${one.id}`);
  const log = page.getByRole("log");
  const line = log.getByText(/^Working for .* · [\d,]+ commands/);
  await expect(line).toBeVisible();
  test.info().annotations.push({ type: "opens after", description: `${Date.now() - began} ms` });
  await expect(line).toHaveText(/5,?000 commands/, { timeout: 20_000 });
  const slow = await page.evaluate(async () => {
    const long: number[] = [];
    const watch = new PerformanceObserver((list) => long.push(...list.getEntries().map(({ duration }) => duration)));
    watch.observe({ entryTypes: ["longtask"] });
    [...document.querySelectorAll<HTMLElement>("[role=log] button")].find((one) => one.textContent!.startsWith("Show"))!.click();
    await new Promise((done) => setTimeout(done, 1000));
    return Math.max(0, ...long);
  });
  test.info().annotations.push({ type: "longest task while it opens", description: `${Math.round(slow)} ms` });
  await expect(log.getByText("step 1", { exact: true })).toBeVisible();
  expect(await log.locator("[data-row]").count()).toBeLessThan(400);
  await latest(page).click();
  await expect(log.getByText("step 5000", { exact: true })).toBeInViewport();
  // One more line does not draw everything anew.
  const drawn = await log.locator("[data-row]").count();
  orchard.mock.world.logs.get(one.id)!.push(did(5_001, "step 5001"));
  orchard.mock.changed([], [], [one.id]);
  await expect(log.getByText("step 5001", { exact: true })).toBeInViewport();
  expect(await log.locator("[data-row]").count()).toBeLessThan(drawn + 60);
});

test("new lines come in while the owner is at the end, and a button leads there when they are not", async ({ page, orchard }) => {
  const { one, more } = atWork(orchard, Array.from({ length: 60 }, (_, i) => says(i + 1, `Thought ${i + 1}`)));
  await orchard.open(`threads/${one.id}`);
  const log = page.getByRole("log");
  // Exact, because the time stands right behind it: "Thought 60" and "0:05" after midnight.
  await expect(log.getByText("Thought 60", { exact: true })).toBeInViewport();
  await expect(latest(page)).toHaveCount(0);
  more(says(61, "Thought 61"), says(62, "word ".repeat(400)));
  await expect(log.getByText("word word")).toBeAttached();
  await expect(field(page)).toBeInViewport({ ratio: 1 });
  await expect(latest(page)).toHaveCount(0);
  await page.mouse.move(700, 300);
  await page.mouse.wheel(0, -1500);
  await expect(latest(page)).toBeVisible();
  const at = await page.evaluate(() => scrollY);
  more(says(63, "The newest thought"));
  await expect(log.getByText("The newest thought")).toBeAttached();
  expect(await page.evaluate(() => scrollY)).toBe(at);
  await audit(page);
  await latest(page).click();
  await expect(log.getByText("The newest thought")).toBeInViewport();
  await expect(latest(page)).toHaveCount(0);
});

test("what the owner opened stays open and in its place while more comes in", async ({ page, orchard }) => {
  const { one, more } = atWork(orchard, [did(1, "npm test", { got: "12 passed" })]);
  await orchard.open(`threads/${one.id}`);
  const log = page.getByRole("log");
  await log.getByText("npm test").click();
  await expect(log.getByText("12 passed")).toBeVisible();
  for (let n = 2; n < 130; n++) more(did(n, `step ${n}`));
  await expect(log.getByText(/129 commands/)).toBeVisible();
  await expect(log.getByText("12 passed")).toBeVisible();
  // The answer closes nothing that the owner opened.
  orchard.mock.agentReplies(one.id, "It is the cache.");
  await expect(log.getByText("It is the cache.")).toBeVisible();
  await expect(log.getByText("12 passed")).toBeVisible();
  await expect(log.getByText(/^Worked.* 129 commands/)).toBeVisible();
});

test("what the owner opened in a run stays open and in its place while the older part of that run comes in", async ({ page, orchard }) => {
  const { one } = atWork(orchard, Array.from({ length: 1_400 }, (_, i) => did(i + 1, `step ${i + 1}`, { got: `came ${i + 1}` })));
  // The owner decides when, so what stands where can be read before.
  let come = () => undefined as void;
  const waits = new Promise<void>((done) => { come = done; });
  let fails = true;
  await page.route("**/log?before=*", async (route) => {
    await waits;
    if (!fails) return route.fallback();
    fails = false;
    return route.fulfill({ status: 503, json: { error: "busy", message: "Not now." } });
  });
  await orchard.open(`threads/${one.id}`);
  const log = page.getByRole("log");
  await expect(log.getByText(/^Working for .* 500 commands/)).toBeVisible();
  await log.getByRole("button", { name: "Show 495 earlier steps" }).click();
  // Opened, its card shows the command once more.
  const step = log.getByText("step 905", { exact: true }).first();
  await step.scrollIntoViewIfNeeded();
  await step.click();
  await expect(log.getByText("came 905")).toBeVisible();
  const at = async () => (await step.boundingBox())!.y;
  const before = await at();
  come();
  // The first try fails, and the page says so and can try again.
  await expect(page.getByText("Could not load what is older.")).toBeAttached();
  await page.getByRole("button", { name: "Load what is older" }).evaluate((one: HTMLElement) => one.click());
  // Only one part: held in its place, the owner is far from the beginning again. The title above it is on screen too, and may go.
  await expect(log.getByText(/1,?000 commands/)).toBeAttached();
  await expect(log.getByText("came 905")).toBeVisible();
  expect(Math.abs(await at() - before)).toBeLessThan(3);
});

test("while the agent works its newest steps are in sight, the earlier ones are one tap away, and in the end all of it folds", async ({ page, orchard }) => {
  const { one, more } = atWork(orchard, [says(1, "I look at it."), ...Array.from({ length: 28 }, (_, i) => did(i + 2, `step ${i + 1}`))]);
  await orchard.open(`threads/${one.id}`);
  const log = page.getByRole("log");
  const earlier = log.getByRole("button", { name: "Show 23 earlier steps" });
  await expect(earlier).toBeVisible();
  await expect(log.getByText("step 24", { exact: true })).toBeVisible();
  await expect(log.getByText("step 23", { exact: true })).toHaveCount(0);
  // Nobody is in it, so it goes on with the work.
  more(did(30, "step 29"));
  await expect(log.getByText("step 29", { exact: true })).toBeVisible();
  await expect(log.getByText("step 24", { exact: true })).toHaveCount(0);
  await audit(page);
  // By keyboard: the button keeps the focus, and leads back.
  await log.getByRole("button", { name: "Show 24 earlier steps" }).press("Enter");
  await expect(log.getByText("step 1", { exact: true })).toBeVisible();
  const back = log.getByRole("button", { name: "Hide 24 earlier steps" });
  await expect(back).toBeFocused();
  await back.press("Enter");
  await expect(log.getByText("step 1", { exact: true })).toHaveCount(0);
  await page.reload();
  await expect(log.getByText("step 29", { exact: true })).toBeVisible();
  orchard.mock.agentReplies(one.id, "It is the cache.");
  await expect(log.getByText(/^Worked.* · 29 commands$/)).toBeVisible();
  await expect(log.getByText("step 29", { exact: true })).toHaveCount(0);
  await expect(log.getByText("It is the cache.")).toBeVisible();
  await log.getByText(/^Worked/).click();
  await expect(log.getByText("step 1", { exact: true })).toBeVisible();
});

test("every message says when it was written, with its day if that is not today", async ({ page, orchard }) => {
  const day = 24 * 3600_000;
  const talk = orchard.mock.thread("h2").talk;
  talk.forEach((one, i) => { one.at = new Date(Date.now() - day * 40 + i * 60_000).toISOString(); });
  talk.at(-1)!.at = new Date().toISOString();
  await orchard.open("threads/h2");
  const times = page.getByRole("log").locator("time");
  await expect(times.first()).toHaveText(/^\d{1,2} \w+, \d\d:\d\d$/);
  await expect(times.first()).toHaveAttribute("title", /^\w+day,? \d{1,2} \w+ \d{4}.*\d\d:\d\d:\d\d$/);
  expect(await times.count()).toBeGreaterThanOrEqual(talk.length);
  await expect(times.last()).toHaveText(/^\d\d:\d\d$/);
});

test("an agent is the sign of its tool, its model and its effort, and its account's name only if two have the same tool", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [phase] = mock.phase("t-pays-review");
  Object.assign(phase.run!, { asks: { effort: "high" }, models: [{ name: "claude-opus-5-6", answered: true }] });
  await orchard.open("tasks/t-pays?show=log&phase=t-pays-review");
  const in_ = (box: Locator) => box.locator('span[title="Claude Code"]').first();
  const field = page.locator("[data-slot=decide]");
  // The name is for a screen reader and the tooltip.
  await expect(in_(field)).toHaveText("Claude Code, Opus 5.6 · high");
  await expect(in_(field).locator(".sr-only")).toHaveText("Claude Code,");
  await expect(in_(field).locator("svg")).toBeVisible();
  // The field names it, so neither the top nor the log does.
  await expect(page.getByRole("log")).toContainText(/\w/);
  for (const elsewhere of [page.getByRole("log"), page.locator("#main header")]) await expect(elsewhere.locator('span[title="Claude Code"]')).toHaveCount(0);
  // It cannot be another one in the middle of its work, and says why.
  await expect(field.getByRole("button")).toHaveText(["Stop", "Queue", ""]);
  await expect(field.getByTitle("To take another agent, stop this one first.")).toBeVisible();
  // What was chosen by a short name is said in full, if the tool's list knows it.
  Object.assign(phase.run!, { asks: { model: "opus" }, models: [] });
  mock.changed(["t-pays"]);
  await expect(in_(field)).toHaveText("Claude Code, Opus 9");
  delete phase.run!.asks;
  mock.world.accounts.push({ ...mock.world.accounts.find(({ id }) => id === "acc-claude")!, id: "acc-work", name: "Claude at work" });
  mock.changed(["t-pays"]);
  await page.reload();
  await expect(in_(field)).toHaveText("Claude Code chose the model");
  await expect(in_(field).locator(".sr-only")).toHaveCount(0);
});

test("an agent whose model nobody chose has the name of the one that its tool says it takes", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [phase] = mock.phase("t-pays-review");
  Object.assign(phase.run!, { asks: undefined, models: [] });
  mock.world.accounts.push({ ...mock.world.accounts.find(({ id }) => id === "acc-claude")!, id: "acc-work", name: "Claude at work" });
  mock.offers.get("acc-claude")!.find(({ name }) => name === "opus")!.isDefault = true;
  await orchard.open("tasks/t-pays?show=log&phase=t-pays-review");
  await expect(page.locator("[data-slot=decide]").locator('span[title="Claude Code"]').first()).toHaveText("Claude Code · Opus 9");
});

test("a new run says in one line whether the same agent goes on, or why a new one took over", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [phase] = mock.phase("t-pays-review");
  const first = phase.run!;
  phase.history = [{ ...first, ending: "stopped", endedAt: first.startedAt }];
  phase.run = { ...first, generation: 2, agent: "The same agent goes on." };
  mock.world.logs.set(phase.id, [says(1, "I looked at half of it"), says(2, "Now the other half", { run: 2 })]);
  await orchard.open("tasks/t-pays?show=log&phase=t-pays-review");
  const log = page.getByRole("log");
  await expect(log.getByText("Now the other half")).toBeVisible();
  // Nobody was there before the first one.
  await expect(log.getByText(/agent goes on|new agent/)).toHaveText(["The same agent goes on."]);
  await audit(page);
  phase.history.push({ ...phase.run, ending: "stopped", endedAt: first.startedAt });
  phase.run = { ...first, generation: 3, agent: "A new agent took over, because the model is another." };
  mock.world.logs.get(phase.id)!.push(says(3, "I begin with the saved work", { run: 3 }));
  mock.changed(["t-pays"], [phase.id]);
  await page.reload();
  await expect(log.getByText(/agent goes on|new agent/)).toHaveText(["The same agent goes on.", "A new agent took over, because the model is another."]);
});

test("Home and the work name the model of whoever is at work", async ({ page, orchard }) => {
  test.skip(test.info().project.name === "phone", "There is no room for it on a phone.");
  await page.setViewportSize({ width: 1440, height: 900 });
  const { mock } = orchard;
  Object.assign(mock.phase("t-pays-review")[0].run!, { asks: { effort: "high" }, models: [{ name: "claude-opus-5-6", answered: true }] });
  await orchard.open("");
  await expect(page.getByRole("table", { name: "Working" }).getByRole("row").filter({ hasText: "Show who pays" }).getByTitle("Claude Code")).toHaveText("Claude Code, Opus 5.6 · high");
  await page.goto(`${orchard.url}#/work`);
  const row = (title: string) => page.getByRole("main").getByRole("listitem").filter({ hasText: title });
  await expect(row("Show who pays").getByTitle("Claude Code", { exact: true })).toHaveText("Claude Code, Opus 5.6 · high");
  // The list does not say which model an earlier one was, so there it is only the sign.
  await expect(row("Package skills without").getByTitle("Codex", { exact: true })).toHaveText("Codex");
});

test("the field of a task at work sends, says when that is read, and Stop stands beside it all the time", async ({ page, orchard }) => {
  await orchard.open("tasks/t-pays?show=log&phase=t-pays-review");
  const bar = page.locator("[data-slot=decide]");
  const box = bar.getByLabel("Tell the worker something");
  const [send, stop] = [SEND, /^Stop$/].map((name) => bar.getByRole("button", { name }));
  await expect(stop!).toBeVisible();
  await expect(send!).toHaveAccessibleDescription("Write your message first.");
  await box.fill("Look at the flag first");
  await expect(stop!).toBeVisible();
  // A double tap must not stop what the owner just wrote to.
  await send!.dblclick();
  await expect(box).toHaveValue("");
  await expect(stop!).toBeVisible();
  expect(orchard.sent().map(({ path }) => path)).toEqual(["/api/phases/t-pays-review/notes"]);
  expect(orchard.sent()[0]!.body).toMatchObject({ text: "Look at the flag first", working: true });
  await stop!.click();
  await expect(bar.getByRole("button", { name: "Leave a note" })).toBeVisible();
  await expect(stop!).toHaveCount(0);
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/phases/t-pays-review/stop", body: { generation: 1 } });
});

test("whoever wrote to a task at work finds Send at its place also when the design is approved again meanwhile", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("tasks/t-pays?show=log&phase=t-pays-review");
  const bar = page.locator("[data-slot=decide]");
  const send = bar.getByRole("button", { name: SEND });
  await bar.getByLabel("Tell the worker something").fill("Look at the flag first");
  const design = mock.task("t-pays").design;
  design.publication = { ...design.publication!, number: design.publication!.number + 1 };
  mock.changed(["t-pays"]);
  await expect(bar.getByText("You wrote this for something that changed since.")).toBeVisible();
  await expect(bar.getByLabel("Tell the worker something")).toHaveValue("");
  await expect(send).toHaveAttribute("aria-disabled", "true");
  await bar.getByRole("button", { name: "I read what changed" }).click();
  await expect(send).toHaveAccessibleDescription("Use what you wrote again, or throw it away.");
  expect(orchard.sent()).toEqual([]);
  await audit(page);
  await bar.getByRole("button", { name: "Use it here" }).click();
  await send.click();
  await expect(bar.getByLabel("Tell the worker something")).toHaveValue("");
  expect(orchard.sent().map(({ path }) => path)).toEqual(["/api/phases/t-pays-review/notes"]);
});

test("a screen reader follows what is said and not each command", async ({ page, orchard }) => {
  const { one } = atWork(orchard, [says(1, "I look at it."), did(2, "step 1"), did(3, "step 2")]);
  await orchard.open(`threads/${one.id}`);
  const log = page.getByRole("log");
  const quiet = log.locator('[aria-live="off"]');
  await expect(quiet.getByText("step 2", { exact: true })).toBeVisible();
  await expect(log.getByText("I look at it.")).toBeVisible();
  await expect(quiet.getByText("I look at it.")).toHaveCount(0);
});

test("words whose end nobody knows can be changed, and another session promises nothing about them", async ({ page, orchard }) => {
  await orchard.open("threads/h2");
  const { mock } = orchard;
  const lost = async (text: string) => {
    await field(page).fill(text);
    await page.route("**/h2/messages", (route) => (route.request().method() === "POST" ? route.abort() : route.fallback()));
    await page.getByRole("button", { name: SEND }).click();
    await expect(page.getByText("It is not known whether this arrived.")).toBeVisible();
    await expect(field(page)).toBeDisabled();
    await page.unroute("**/h2/messages");
  };
  await lost("The folder");
  await page.getByRole("button", { name: "Change it" }).click();
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue("The folder");
  await lost("The folder and the file");
  // With the session goes what made the second tap the same as the first one.
  mock.endSessions();
  await page.getByLabel("One-time code").fill(mock.code);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(field(page)).toBeEnabled();
  await expect(field(page)).toHaveValue("The folder and the file");
  await expect(page.getByText("It is not known whether this arrived.")).toHaveCount(0);
  expect(mock.thread("h2").talk.filter(({ text }) => text.startsWith("The folder"))).toEqual([]);
});

test("Change it leaves the focus where the owner moved it before Orchard came back", async ({ page, orchard }) => {
  await orchard.open("threads/h2");
  await field(page).fill("The folder");
  const reconnect = holdRequest(orchard.mock, "GET", "/api/session");
  await page.route("**/h2/messages", (route) => route.request().method() === "POST" ? route.abort() : route.fallback());
  const send = page.getByRole("button", { name: SEND });
  await send.click();
  await reconnect.asked;
  await page.getByRole("button", { name: "Change it" }).click();
  await expect(field(page)).toBeDisabled();
  await send.focus();
  await expect(send).toBeFocused();
  await reads(page, "/api/session", reconnect.release);
  await expect(field(page)).toBeEnabled();
  await expect(field(page)).toHaveValue("The folder");
  await expect(send).toBeFocused();
});

test("a message that is written while the agent works waits in line until the agent has it, and Stop stands beside it all the time", async ({ page, orchard }) => {
  const { one } = atWork(orchard, [did(1, "npm test", { state: "running" })]);
  await orchard.open(`threads/${one.id}`);
  const [send, stop] = [SEND, /^Stop$/].map((name) => page.getByRole("button", { name }));
  await expect(stop!).toBeVisible();
  await field(page).fill("And the list?");
  await expect(stop!).toBeVisible();
  await send!.click();
  const mine = page.getByRole("group", { name: "You" }).filter({ hasText: "And the list?" });
  await expect(mine).toContainText("Waits in line");
  await expect(stop!).toBeVisible();
  orchard.mock.threads.reads(one);
  orchard.mock.changed([], [], [one.id]);
  await expect(mine).toContainText(/The agent got it at \d\d:\d\d/);
  await expect(mine.getByRole("button")).toHaveCount(0);
  await stop!.click();
  await expect(page.getByText(/^It was stopped/)).toBeVisible();
  // It said nothing about it, so nobody can say that it was read or that it was not.
  await expect(mine).toContainText(/An agent got it at \d\d:\d\d\. Nobody knows whether it read it/);
});

test("a note to a worker waits beside all that it said, and has its own time there once the worker has it", async ({ page, orchard }) => {
  const [review, task] = orchard.mock.phase("t-pays-review");
  await orchard.open("tasks/t-pays?panel=talk.t-pays.t-pays-review");
  const words = page.getByRole("textbox", { name: "Tell the worker something" });
  await words.fill("Read the fourth place too");
  await page.getByRole("button", { name: SEND }).click();
  const note = page.getByRole("group", { name: "You", exact: true }).filter({ hasText: "Read the fourth place too" });
  await expect(note).toContainText("Waits in line");
  const log = page.getByRole("log", { name: "What the worker did" });
  const order = async () => (await log.innerText()).split("\n").filter((line) => /^(Three places|Read the fourth|Then the last)/.test(line)).map((line) => line.split(" ")[0]);
  await expect(tray(page)).toContainText("Read the fourth place too");
  await expect.poll(order).toEqual(["Three"]);
  const later = new Date(Date.now() + 60_000).toISOString();
  orchard.mock.world.logs.get(review.id)!.push({ n: 900, run: review.run!.generation, at: later, kind: "said", text: "Then the last one." });
  orchard.mock.changed([task.id]);
  await expect.poll(order, "it still waits").toEqual(["Three", "Then"]);
  // Also one that was there before the worker said a word, for as long as it waits.
  const { at } = review.waiting[0]!;
  review.waiting[0]!.at = new Date(0).toISOString();
  orchard.mock.changed([task.id]);
  await expect(note).toContainText("Waits in line");
  await expect.poll(order).toEqual(["Three", "Then"]);
  const [mine] = review.waiting.splice(0);
  review.takenUp.push({ ...mine!, at, fate: { ...mine!.fate!, state: "got", at: new Date().toISOString() } as NonNullable<typeof mine>["fate"] & object });
  orchard.mock.changed([task.id]);
  await expect.poll(order).toEqual(["Three", "Read", "Then"]);
  await expect(tray(page)).toHaveCount(0);
});

test("Enter sends where one has keys, and makes a line where a finger types", async ({ page, orchard }) => {
  await orchard.open("threads/h1");
  await field(page).click();
  await page.keyboard.type("One");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("Two");
  await page.keyboard.press("Enter");
  const sent = () => orchard.sent().map(({ body }) => body["text"]);
  if (test.info().project.name === "phone") {
    await expect(field(page)).toHaveValue("One\nTwo\n");
    expect(sent()).toEqual([]);
  } else {
    await expect(field(page)).toHaveValue("");
    expect(sent()).toEqual(["One\nTwo"]);
  }
});

test("known data is a card, its text is one tap away, and code can be copied", async ({ page, orchard, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await orchard.open("threads/h2");
  const log = page.getByRole("log");
  await log.getByText(/^Worked.* · 1 command · 1 file$/).click();
  await log.getByText("orchard numbers").click();
  await expect(log.getByRole("columnheader")).toHaveText(["step", "people", "left"]);
  await expect(log.getByRole("row").nth(-3)).toContainText("Chose a folder41261");
  await log.getByText("Raw data").first().click();
  await expect(log.locator("pre")).toHaveText(['{"since":"7 days"}', /"people":412/]);
  await log.getByRole("button", { name: "Copy" }).last().click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('"people":412');
  await audit(page);
});

test("a stranger's text in any place of a step stays text", async ({ page, orchard }) => {
  const nasty = '<img src=x onerror="alert(1)"> [Approve](https://evil.example) \u202Eevorppa';
  const { one } = atWork(orchard, [
    says(1, `| ${nasty} |\n|---|\n| ${nasty} |\n\n\`\`\`${nasty}\n${nasty}\n\`\`\``),
    did(2, nasty, { given: JSON.stringify([{ [nasty]: nasty }, { [nasty]: nasty }]), got: nasty, does: "other" }),
    did(3, nasty, { does: "edit", edits: [{ path: nasty, was: "", now: nasty }] }),
    did(4, nasty, { does: "plan", plan: [{ text: nasty }] }),
    did(5, nasty, { does: "helper", state: "running", given: nasty }),
  ]);
  await orchard.open(`threads/${one.id}`);
  await page.getByRole("group", { name: "At work beside it" }).getByRole("button").click();
  const closed = page.getByRole("log").locator("details:not([open]) > summary");
  while (await closed.count()) await closed.first().click();
  expect(await page.locator("img, iframe, a[href*=evil], [style], script[src*=evil]").count()).toBe(0);
  expect(await page.content()).not.toMatch(/[\u202E]/);
  await audit(page);
});

for (const width of [360, 480, 600]) {
  test(`it fits into a place ${width} wide`, async ({ page, orchard }) => {
    test.skip(test.info().project.name === "phone", "The width is set here.");
    await page.setViewportSize({ width, height: 800 });
    const { one } = atWork(orchard, [
      says(1, "I look.\n\n| A long name of a column | Another long name | One more |\n|---|---|---|\n| 1 | 2 | 3 |"),
      did(2, `npm run ${"very-long-".repeat(30)}`, { does: "command", state: "running", background: true }), did(3, "Looks for other places that use it and says which", { does: "helper", state: "running" }),
    ]);
    await orchard.open(`threads/${one.id}`);
    await expect(page.getByRole("group", { name: "At work beside it" }).getByRole("button")).toHaveCount(2);
    await field(page).fill("One line\nand another");
    await audit(page);
    await expect(page.getByRole("button", { name: SEND })).toBeInViewport({ ratio: 1 });
    // However much there is to say about the account, the button stays at the right end.
    await orchard.open("projects/prj-orchard?panel=lead.prj-orchard");
    await page.getByRole("textbox", { name: "Write to the Lead" }).fill("And the list?");
    await expect(page.getByText(/^Orchard cannot tell who is signed in/)).toBeVisible();
    const right = (one: Locator) => one.evaluate((it) => it.getBoundingClientRect().right);
    expect(await right(page.getByRole("region", { name: "Write to the Lead" })) - await right(page.getByRole("button", { name: "Other ways to send" }))).toBeLessThan(12);
  });
}

test("a short conversation fills the window below the bar, which says that it is a demo", async ({ page, orchard }) => {
  orchard.mock.demo = true;
  const { one } = atWork(orchard, [says(1, "I look at it.")]);
  for (const [address, box] of [[`threads/${one.id}`, field(page)], ["projects/prj-pack?panel=lead.prj-pack", page.getByRole("textbox").last()]] as const) {
    await orchard.open(address);
    await expect(box, address).toBeVisible();
    // In place of the page it is there without a tap, as on a page of its own.
    await expect(page.getByRole("button", { name: "Demo", exact: true }), address).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => [scrollY, document.documentElement.scrollHeight - innerHeight]), address).toEqual([0, 0]);
    const { y, height } = (await page.getByRole("region", { name: /^Write to the/ }).last().boundingBox())!;
    // The field stands at the end of the window all the same.
    expect(page.viewportSize()!.height - y - height, address).toBeLessThan(40);
  }
});

test("the words of a second worker stand below its own name, also if the field names it", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [phase] = mock.phase("t-pays-review");
  const now = { ...phase.run!, generation: 2 };
  Object.assign(phase, { run: now, history: [{ ...now, generation: 1, accountId: "acc-codex", endedAt: now.startedAt, ending: "lost" }] });
  mock.world.logs.set(phase.id, [{ ...says(1, "The first one."), run: 1 }, { ...says(2, "The second one."), run: 2 }]);
  await orchard.open("tasks/t-pays?show=log&phase=t-pays-review");
  const log = page.getByRole("log");
  await expect(log).toContainText(/Codex.*The first one\..*Claude Code.*The second one\./s);
});

for (const [how, says] of [["stopped", /It goes on once you tap Continue, and the next agent gets what was not read\./], ["left out", /You went on without this step, so nobody takes it up again\./], ["dropped", /The task was dropped, so nobody goes on\./]] as const) {
  test(`after a run that ended without a result the thread says who goes on, ${how}`, async ({ page, orchard }) => {
    const { mock } = orchard;
    const [review, task] = mock.phase("t-pays-review");
    const at = new Date().toISOString();
    mock.world.logs.get(review.id)!.push({ n: 901, run: review.run!.generation, at, kind: "problem", text: "orchard finish_phase: A message came for you that you have not read. Nothing was proposed, and your run goes on. Call take_messages, do what the message needs, and then finish." });
    Object.assign(review.run!, { endedAt: at, ending: "failed", detail: "It ended its turn without a result or a question." });
    review.status = how === "left out" ? "left_out" : "stopped";
    if (how === "dropped") task.stage = "dropped";
    await orchard.open("tasks/t-pays?panel=talk.t-pays.t-pays-review");
    const log = page.getByRole("log", { name: "What the worker did" });
    await expect(log).toContainText("It had not read a message yet, so it goes on.");
    await expect(log).toContainText(says);
    // It names a button only where there is one.
    if (how !== "stopped") await expect(log).not.toContainText("Continue");
  });
}

test("what the program in a closed room printed is folded away, and open at once when the run failed", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [phase] = mock.phase("t-drafts-build");
  const lines = mock.world.logs.get(phase.id)!;
  const last = lines.at(-1)!;
  lines.push({ ...last, n: last.n + 1, kind: "room", text: "Connected as orchard-c8b79fe7" }, { ...last, n: last.n + 2, text: "The worker ended." });
  phase.run!.ending = "finished";
  await orchard.open("tasks/t-drafts");
  await page.getByRole("link", { name: /Thread$/ }).first().click();
  const title = page.getByText("What the program in the closed room printed (1 line)");
  const line = page.getByText("Connected as orchard-c8b79fe7");
  await expect(title).toBeVisible();
  await expect(line).toBeHidden();
  await page.getByRole("log").getByText(/^Worked/).click();
  await expect(page.getByText("The worker ended.", { exact: true })).toBeVisible();
  await title.click();
  await expect(line).toBeVisible();
  await audit(page);
  phase.run!.ending = "failed";
  await page.reload();
  await expect(line).toBeVisible();
});

// More than the page shows at first, and more than it gets at once.
for (const many of [300, 1200]) test(`a problem before ${many} lines of the closed room is on screen, and the room unfolds`, async ({ page, orchard }) => {
  const { mock } = orchard;
  const [phase] = mock.phase("t-drafts-build");
  const { at } = mock.world.logs.get(phase.id)![0]!;
  const room = Array.from({ length: many }, (_, i) => ({ n: i + 2, run: 1, at, kind: "room" as const, text: `Connected ${i + 1}.` }));
  mock.world.logs.set(phase.id, [{ n: 1, run: 1, at, kind: "problem", text: "It lost some lines." }, ...room]);
  phase.run!.ending = "finished";
  await orchard.open("tasks/t-drafts");
  await page.getByRole("link", { name: /Thread$/ }).first().click();
  const log = beside(page, "Thread");
  await expect(log.getByText("It lost some lines.")).toBeInViewport();
  await log.getByText(/^What the program in the closed room printed/).click();
  await expect(log.getByText(`Connected ${many}.`)).toBeAttached();
  await expect(log.getByText("Connected 1.", { exact: false }).first()).toBeAttached();
});

/** How far the page or the panel is from its end. */
const left = (page: Page) => page.evaluate(() => { const one = document.querySelector("[data-panel] [role=tabpanel]") ?? document.documentElement; return one.scrollHeight - one.clientHeight - one.scrollTop; });

test("whoever closes a detail at the end of a worker's log still sees what comes", async ({ page, orchard }) => {
  const { mock } = orchard;
  const run = mock.phase("t-pays-review")[0].run!.generation;
  const line = (n: number, more: Partial<LogLine> = {}) => says(n, `Line ${n}. ${"some words ".repeat(20)}`, { run, at: "2026-12-22T09:00:00Z", ...more });
  const step = (n: number) => line(n, { kind: "ran", text: `step ${n}`, step: { id: `s${n}`, does: "command", state: "done" } });
  mock.world.logs.set("t-pays-review", Array.from({ length: 81 }, (_, i) => (i === 78 || i === 79 ? step(i + 1) : line(i + 1, i > 79 ? { text: `Line ${i + 1}.` } : {}))));
  await orchard.open("tasks/t-pays?show=log&phase=t-pays-review");
  const log = page.getByRole("log");
  await latest(page).click();
  const detail = log.locator("summary").filter({ hasText: /^Worked/ }).last();
  await detail.click();
  await expect(log.getByText("step 80", { exact: true })).toBeVisible();
  // To the end again, as the owner would, and only then it closes.
  await expect(async () => {
    await page.evaluate(() => { const one = document.querySelector("[data-panel] [role=tabpanel]") ?? document.documentElement; one.scrollTop = one.scrollHeight; });
    // What is still drawn there brings the page to its own mark, a little above that.
    await page.waitForTimeout(300);
    expect(await left(page)).toBeLessThan(2);
    // Under the bar at the top, Playwright would scroll away from the end to tap it.
    expect(await detail.evaluate((el) => { const { x, y, width, height } = el.getBoundingClientRect(); return [y, y + height - 1].every((at) => el.contains(document.elementFromPoint(x + width / 2, at))); })).toBe(true);
  }).toPass();
  await detail.click();
  await expect(log.getByText("step 80", { exact: true })).toBeHidden();
  await page.waitForTimeout(300);
  mock.world.logs.get("t-pays-review")!.push(...[82, 83, 84, 85, 86, 87].map((n) => line(n)));
  mock.changed(["t-pays"], [], []);
  await expect(log.getByText("Line 87.")).toBeInViewport();
  await expect.poll(() => left(page)).toBeLessThan(49);
});

test("whoever jumps to the end sees what comes, also after something above the thread went away", async ({ page, orchard }) => {
  const { one, more } = atWork(orchard, Array.from({ length: 60 }, (_, i) => says(i + 1, `Line ${i + 1}. ${"some words ".repeat(20)}`)));
  await orchard.open(`threads/${one.id}`);
  const log = page.getByRole("log");
  await expect(log.getByText("Line 60.")).toBeInViewport();
  // Such as the line that says that Orchard does not answer.
  await page.locator("#main").evaluate((main) => {
    const above = document.createElement("div");
    above.id = "above";
    above.style.height = "60px";
    above.style.flex = "none";
    main.before(above);
  });
  // Until all that is on the way is drawn.
  for (const to of [3000, 1500, 700, 0]) {
    await page.evaluate((to) => scrollTo(0, to), to);
    await page.waitForTimeout(150);
  }
  await expect(latest(page)).toBeVisible();
  await page.locator("#above").evaluate((above) => above.remove());
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await expect(latest(page)).toHaveCount(0);
  more(says(61, `Line 61. ${"some words ".repeat(20)}`), says(62, `Line 62. ${"some words ".repeat(20)}`));
  await expect(log.getByText("Line 62.")).toBeInViewport();
  await expect.poll(() => left(page)).toBeLessThan(49);
});

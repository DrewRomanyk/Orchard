// Guards tap, data: a tap at the place of Send never lands on Stop, and what was sent is never asked for again
import type { Locator, Page } from "@playwright/test";
import { audit, expect, more, NOTHING_SENT, presses, rested, slowly, test, type Orchard } from "./orchard.ts";

// What the owner can do with their words while an agent works: one choice, wherever they write to one.

const PLACES = {
  "a thread": { at: "threads/h3", field: "Write back" },
  "the Lead": { at: "projects/prj-orchard/lead", field: "Write to the Lead" },
  "the agent of a task": { at: "tasks/t-pays?show=log&phase=t-pays-review", field: "Tell the worker something" },
};
const send = (page: Page) => page.getByRole("button", { name: "Send", exact: true });
const mine = (page: Page, text: string) => page.getByRole("log").getByRole("group", { name: "You" }).filter({ hasText: text });
/** The field closes once the Host has the new words. Until then they stand in it, and whoever looks for them finds them there. */
const isChanged = (page: Page) => expect(page.getByRole("textbox", { name: "Your message" })).toHaveCount(0);
const begun = ({ mock }: Orchard) => mock.threads.start({ text: "Think long about this", accountId: "acc-codex" });

for (const [who, { at, field }] of Object.entries(PLACES)) {
  test(`${who}: what cannot be done says why, sends nothing, and never becomes something else`, async ({ page, orchard }) => {
    if (test.info().project.name === "phone") await page.setViewportSize({ width: 390, height: 844 });
    begun(orchard);
    await orchard.open(at);
    const box = page.getByRole("textbox", { name: field });
    const ways = page.getByRole("radiogroup", { name: "What happens with your words" });
    await expect(ways.getByRole("radio")).toHaveCount(3);
    await expect(ways).toHaveAccessibleDescription(/^It gets this when it has finished what it does now\./);
    await expect(page.getByRole("button", { name: "Stop", exact: true }).last()).toBeVisible();
    await box.fill("Look at the flag first");
    // The arrow keys move the choice.
    await ways.getByRole("radio", { name: "Queue" }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(ways.getByRole("radio", { name: "Steer" })).toBeChecked();
    await expect(ways).toHaveAccessibleDescription("It reads this at its next step and goes on with its work. Not possible now. The way Orchard runs this tool today, it takes no words while it works.");
    await expect(send(page)).toHaveAttribute("aria-disabled", "true");
    await expect(send(page)).toHaveAccessibleDescription(/it takes no words while it works/);
    await box.press("Enter");
    await page.keyboard.press("ControlOrMeta+a");
    await box.fill("Look at the flag first");
    await ways.getByRole("radio", { name: "Interrupt" }).check();
    await expect(ways).toHaveAccessibleDescription(/in the same thread\. Not possible now\. Orchard cannot do this yet/);
    await expect(send(page)).toHaveAttribute("aria-disabled", "true");
    await audit(page);
    expect(orchard.sent().filter(({ path }) => /messages|notes/.test(path))).toEqual([]);
    await ways.getByRole("radio", { name: "Queue" }).check();
    await send(page).click();
    const words = mine(page, "Look at the flag first");
    await expect(words).toContainText("Waits in line");
    await words.getByRole("button", { name: "Change", exact: true }).click();
    const other = words.getByRole("textbox", { name: "Your message" });
    await expect(other).toBeFocused();
    await expect(words.getByRole("button", { name: "Change it" })).toHaveAccessibleDescription("These are the same words.");
    await other.fill("Look at the test first");
    await audit(page);
    await page.getByRole("log").getByRole("button", { name: "Change it" }).click();
    await isChanged(page);
    await expect(mine(page, "Look at the test first")).toContainText("Waits in line");
    expect(orchard.sent().at(-1)).toMatchObject({ path: expect.stringMatching(/\/change$/), body: { was: "Look at the flag first", text: "Look at the test first" } });
    await mine(page, "Look at the test first").getByRole("button", { name: "Take back" }).click();
    await expect(page.getByText("Look at the test first")).toHaveCount(0);
    expect(orchard.sent().at(-1)!.body).not.toHaveProperty("text");
  });
}

test("words that come too late stay with the owner, and the message stays as the agent got it", async ({ page, orchard }) => {
  const one = begun(orchard);
  await orchard.open("threads/h3");
  await mine(page, "Think long").getByRole("button", { name: "Change", exact: true }).click();
  await page.getByRole("textbox", { name: "Your message" }).fill("Think short about this");
  orchard.mock.threads.reads(one);
  orchard.mock.changed([], [], [one.id]);
  await expect(mine(page, "Think long")).toContainText(/The agent got it at/);
  await expect(page.getByRole("textbox", { name: "Your message" })).toHaveValue("Think short about this");
  await expect(page.getByRole("button", { name: "Change it" })).toHaveAccessibleDescription("An agent has the earlier words already. Copy these into a new message.");
  await page.getByRole("button", { name: "Throw these away" }).click();
  await expect(page.getByRole("textbox", { name: "Your message" })).toHaveCount(0);
  await expect(mine(page, "Think long").getByRole("button")).toHaveCount(0);
  expect(orchard.sent()).toEqual([]);
});

for (const elsewhere of [false, true]) test(`a message that another tab changed ${elsewhere ? "while the owner was elsewhere " : ""}is read again before it gets other words`, async ({ page, orchard }) => {
  const one = begun(orchard);
  await orchard.open("threads/h3");
  await mine(page, "Think long").getByRole("button", { name: "Change", exact: true }).click();
  await page.getByRole("textbox", { name: "Your message" }).fill("Think short about this");
  if (elsewhere) {
    await page.goto(`${orchard.url}#/threads/h1`);
    await expect(page.locator("h1")).toHaveText(/^Should a finished task/);
  }
  one.talk[0]!.text = "Think twice about this";
  orchard.mock.changed([], [], [one.id]);
  if (elsewhere) await page.goto(`${orchard.url}#/threads/h3`);
  await expect(page.getByRole("group", { name: "What changed" })).toContainText("your message");
  await expect(page.getByRole("button", { name: "Change it" })).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("button", { name: "I read what changed" }).click();
  await page.getByRole("button", { name: "Change it" }).click();
  await isChanged(page);
  await expect(mine(page, "Think short about this")).toBeVisible();
  expect(orchard.sent().at(-1)!.body).toMatchObject({ was: "Think twice about this", text: "Think short about this" });
});

/** On a busy computer a tap comes after the half second in which Stop takes none. So from now on that does not end. */
const staysGuarded = (page: Page) => page.evaluate(() => {
  const real = window.setTimeout.bind(window);
  window.setTimeout = ((then: () => void, ms?: number) => real(then, ms === 500 ? 60_000 : ms)) as typeof window.setTimeout;
});

test("a second tap at the place of Send never lands on the Stop that came beside it", async ({ page, orchard }) => {
  const one = begun(orchard);
  orchard.mock.threads.ends(one, "stopped");
  await orchard.open("threads/h3");
  const start = page.getByRole("button", { name: "Send it now" });
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  await expect(start).toBeEnabled();
  await expect(stop).toHaveCount(0);
  await expect(page.locator("[data-moved]")).toHaveCount(0);
  await staysGuarded(page);
  await page.evaluate(() => {
    // Stop can move as the row is filled, and then another guard is there as well. This is about the one for a Stop that came.
    const still = new CSSStyleSheet();
    still.replaceSync("[data-slot=words] button:has(svg.fill-current) { position: fixed; left: 0; top: 50%; z-index: 99 }");
    document.adoptedStyleSheets.push(still);
  });
  const { x, y, height } = (await start.boundingBox())!;
  await page.mouse.click(x + 12, y + height / 2);
  await expect(stop).toBeEnabled();
  const at = (await stop.boundingBox())!;
  expect(at.x).toBe(0);
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await expect(page.getByText(NOTHING_SENT)).toBeVisible();
  expect(orchard.sent().map(({ path }) => path)).toEqual(["/api/threads/h3/messages"]);
});

test("a tap at the place where the page has just moved Stop does not stop the agent", async ({ page, orchard }) => {
  const lead = orchard.mock.project("prj-orchard").lead!;
  await orchard.open("projects/prj-orchard/lead");
  await page.getByRole("textbox", { name: "Write to the Lead" }).fill("Look at the flag first");
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  await expect(stop).toBeEnabled();
  await expect(page.locator("[data-moved]")).toHaveCount(0);
  await staysGuarded(page);
  await stop.evaluate((el) => Object.assign(el, { stood: true }));
  const was = (await stop.boundingBox())!;

  // Somebody else gives the Lead another account. The page says so at Send, and that pushes Stop up.
  lead.accountId = orchard.mock.world.accounts.find(({ id, available }) => available && id !== lead.accountId)!.id;
  orchard.mock.changed([], ["prj-orchard"]);
  await expect(page.getByRole("button", { name: "I read what changed" })).toBeVisible();
  const at = (await stop.boundingBox())!;
  expect(was.y - at.y).toBeGreaterThan(at.height);
  // A new one would have the other guard, for a Stop that just came.
  expect(await stop.evaluate((el) => "stood" in el)).toBe(true);

  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await expect(page.getByText(NOTHING_SENT)).toBeVisible();
  expect(orchard.sent()).toEqual([]);
});

test("Interrupt stays chosen as long as the words, and becomes a start only if the owner says so", async ({ page, orchard }) => {
  const one = begun(orchard);
  await orchard.open("threads/h3");
  const box = page.getByRole("textbox", { name: "Write back" });
  await box.fill("Leave that and look at the test");
  await page.getByRole("radio", { name: "Interrupt" }).check();
  await page.goto(`${orchard.url}#/threads/h1`);
  await expect(page.locator("h1")).toHaveText(/^Should a finished task/);
  await page.goto(`${orchard.url}#/threads/h3`);
  await expect(box).toHaveValue("Leave that and look at the test");
  await expect(page.getByRole("radio", { name: "Interrupt" })).toBeChecked();
  orchard.mock.threads.ends(one, "finished");
  orchard.mock.changed([], [], [one.id]);
  await expect(page.getByText("You chose Interrupt, and no agent is at work here now.")).toBeVisible();
  await expect(send(page)).toHaveAttribute("aria-disabled", "true");
  await box.press("Enter");
  await audit(page);
  const messages = () => orchard.sent().filter(({ path }) => path.endsWith("/messages"));
  expect(messages()).toEqual([]);
  await page.getByRole("button", { name: "Send it as a new message" }).click();
  await box.fill("Leave that and look at the test");
  await send(page).click();
  await expect(box).toHaveValue("");
  expect(messages().map(({ body }) => body)).toEqual([expect.objectContaining({ text: "Leave that and look at the test", working: false })]);
});

test("a new wording stays with the owner when its message is taken back elsewhere, or a worker has dealt with it", async ({ page, orchard }) => {
  const one = begun(orchard);
  await orchard.open("threads/h3");
  await page.getByRole("textbox", { name: "Write back" }).fill("Never mind the tests");
  await send(page).click();
  await mine(page, "Never mind the tests").getByRole("button", { name: "Change", exact: true }).click();
  const wording = page.getByRole("textbox", { name: "Your message" });
  await wording.fill("Never mind the slow tests");
  Object.assign(one.talk.at(-1)!, { text: "", state: "answered", fate: { state: "taken_back", mayChange: false, mayTakeBack: false } });
  orchard.mock.changed([], [], [one.id]);
  await expect(page.getByText(/^You took a message back/)).toBeVisible();
  await expect(wording).toHaveValue("Never mind the slow tests");
  await expect(page.getByRole("button", { name: "Change it" })).toHaveAccessibleDescription("The message that you were changing does not wait any more. Look whether an agent got these words before you copy them into a new one.");
  await page.getByRole("button", { name: "Throw these away" }).click();
  await expect(wording).toHaveCount(0);

  // On the page of the task, without its thread.
  const [phase] = orchard.mock.phase("t-pays-review");
  phase.waiting = [{ id: "m7", kind: "note", text: "Louder", at: new Date().toISOString(), fate: { state: "waits", mayChange: true, mayTakeBack: true } }];
  await page.goto(`${orchard.url}#/tasks/t-pays`);
  await page.getByRole("button", { name: "Change", exact: true }).click();
  await wording.fill("Softer");
  phase.waiting = [];
  orchard.mock.changed(["t-pays"]);
  await expect(page.getByText("On its way to the worker")).toHaveCount(0);
  await expect(wording).toHaveValue("Softer");
});

test("an older message that is not among the newest is never said to be read", async ({ page, orchard }) => {
  const one = begun(orchard);
  const [first] = one.talk;
  one.talk.push(...Array.from({ length: 100 }, (_, i) => ({ ...first!, n: first!.n + i + 1, text: "", state: "answered" as const, fate: { state: "taken_back" as const, mayChange: false, mayTakeBack: false } })));
  await orchard.open("threads/h3");
  await expect(page.getByText(/^You took a message back/).last()).toBeVisible();
  await expect(async () => {
    await page.mouse.move(600, 300);
    await page.mouse.wheel(0, -20_000);
    await expect(mine(page, "Think long")).toBeVisible({ timeout: 500 });
  }).toPass();
  await expect(mine(page, "Think long")).not.toContainText("Read");
});

test("a new wording whose answer was lost is not asked for again", async ({ page, orchard }) => {
  const [phase] = orchard.mock.phase("t-pays-review");
  phase.waiting = [{ id: "m7", kind: "note", text: "Louder", at: new Date().toISOString(), fate: { state: "waits", mayChange: true, mayTakeBack: true } }];
  await orchard.open("tasks/t-pays");
  await page.getByRole("button", { name: "Change", exact: true }).click();
  const wording = page.getByRole("textbox", { name: "Your message" });
  await wording.fill("Softer");
  // It arrived, and only the answer did not.
  Object.assign(phase.waiting[0]!, { id: "m9", first: "m7", text: "Softer" });
  orchard.mock.changed(["t-pays"]);
  await expect(page.getByRole("button", { name: "Change it" })).toBeVisible();
  await expect(page.getByText(/ into a new /)).toHaveCount(0);
  await page.getByRole("button", { name: "I read what changed" }).click();
  await expect(page.getByRole("button", { name: "Change it" })).toHaveAccessibleDescription("These are the same words.");
  await expect(wording).toHaveCount(1);
  // Nor when an agent got the new words, or dealt with them, before the page heard of it.
  const [note] = phase.waiting;
  for (const [state, waiting, takenUp] of [["got", [note!], []], ["read", [], [note!]]] as const) {
    Object.assign(note!, { hasIt: state === "got", fate: { state, at: new Date().toISOString(), mayChange: false, mayTakeBack: false } });
    Object.assign(phase, { waiting, takenUp });
    orchard.mock.changed(["t-pays"]);
    if (state === "read") await expect(page.getByText(/The agent got it/)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Change it" })).toHaveAccessibleDescription("Your message has these words already.");
    await expect(page.getByText(/ into a new /)).toHaveCount(0);
  }
  // Earlier work was opened again since. The Host says that beside the owner's words and not in them.
  note!.outdated = true;
  await page.goto(`${orchard.url}#/tasks/t-pays?show=log&phase=t-pays-review`);
  orchard.mock.changed(["t-pays"]);
  await expect(mine(page, "Softer")).toContainText("Said before the current approval");
  await expect(mine(page, "Softer").getByRole("button", { name: "Change it" })).toHaveAccessibleDescription("Your message has these words already.");
  await page.goto(`${orchard.url}#/tasks/t-pays`);
  await wording.fill("Softer still");
  await expect(page.getByRole("button", { name: "Change it" })).toHaveAccessibleDescription(/^The message that you were changing does not wait any more\. Look whether/);
});

test("what an agent got without a word is promised to nobody once the step is done", async ({ page, orchard }) => {
  const [phase, task] = orchard.mock.phase("t-pays-review");
  const unsure = { state: "unsure", at: new Date().toISOString(), mayChange: false, mayTakeBack: false } as const;
  phase.waiting = [{ id: "m7", kind: "note", text: "Louder", at: new Date().toISOString(), fate: unsure }];
  await orchard.open("tasks/t-pays?show=log&phase=t-pays-review");
  await expect(mine(page, "Louder")).toContainText("Your words wait for whoever works next");
  phase.status = "done";
  orchard.mock.changed([task.id]);
  await expect(mine(page, "Louder")).toContainText("Nobody knows whether it read it. This step is done");
  await expect(mine(page, "Louder").getByRole("button")).toHaveCount(0);
});

test("nobody says that an agent ended which may still work, or that one got what nobody knows of", async ({ page, orchard }) => {
  const [phase, task] = orchard.mock.phase("t-pays-review");
  const fate = { mayChange: false, mayTakeBack: false } as const;
  phase.waiting = [{ id: "m7", kind: "note", text: "Louder", at: new Date().toISOString(), fate: { ...fate, state: "may_work", at: new Date().toISOString() } }];
  await orchard.open("tasks/t-pays?show=log&phase=t-pays-review");
  await expect(mine(page, "Louder")).toContainText(/An agent got it at \d\d:\d\d\. Nobody knows whether it read it, and it is not certain yet that it has ended\. Your words wait for whoever works next/);
  phase.waiting[0]!.fate = { ...fate, state: "unknown" };
  orchard.mock.changed([task.id]);
  await expect(mine(page, "Louder")).toContainText("Nobody knows whether an agent got it. Your words wait for whoever works next");
  await expect(mine(page, "Louder")).not.toContainText("An agent got it");
  await expect(mine(page, "Louder").getByRole("button")).toHaveCount(0);
});

for (const way of ["Steer", "Interrupt"]) test(`words for ${way} are never left as a note instead, unless the owner says so`, async ({ page, orchard }) => {
  if (test.info().project.name === "phone") await page.setViewportSize({ width: 390, height: 844 });
  await orchard.open("tasks/t-pays?show=log&phase=t-pays-review");
  await page.getByRole("textbox", { name: "Tell the worker something" }).fill("Look at the flag first");
  await page.getByRole("radio", { name: way }).check();
  await page.goto(`${orchard.url}#/tasks/t-pays`);
  const window = await more(page, "Leave a note for the worker…");
  await expect(window.getByLabel("Note", { exact: true })).toHaveValue("Look at the flag first");
  await expect(window).toContainText(`You chose ${way} for these words. Here they can only wait for the worker.`);
  const leave = window.getByRole("button", { name: "Leave this note" });
  await expect(leave).toHaveAttribute("aria-disabled", "true");
  await leave.click({ force: true });
  await audit(page);
  const notes = () => orchard.sent().filter(({ path }) => path.endsWith("/notes"));
  expect(notes()).toEqual([]);
  await window.getByRole("button", { name: "Let them wait" }).click();
  await leave.click();
  await expect(page.getByText("Note left for the worker")).toBeVisible();
  expect(notes().map(({ body }) => body)).toEqual([expect.objectContaining({ text: "Look at the flag first" })]);
});

test("a note to a task can be as long after a change as it could before", async ({ page, orchard }) => {
  const [phase] = orchard.mock.phase("t-pays-review");
  const long = "Louder. ".repeat(600).trim();
  phase.waiting = [{ id: "m7", kind: "note", text: long, at: new Date().toISOString(), fate: { state: "waits", mayChange: true, mayTakeBack: true } }];
  await orchard.open("tasks/t-pays");
  await page.getByRole("button", { name: "Change", exact: true }).click();
  await page.getByRole("textbox", { name: "Your message" }).fill(`${long} Softer.`);
  await page.getByRole("button", { name: "Change it" }).click();
  await expect(page.getByRole("textbox", { name: "Your message" })).toHaveCount(0);
  expect(orchard.sent().at(-1)!.body).toMatchObject({ was: long, text: `${long} Softer.` });
  // A message in a thread has a limit, and says so before the Host has to.
  begun(orchard);
  await page.goto(`${orchard.url}#/threads/h3`);
  await mine(page, "Think long").getByRole("button", { name: "Change", exact: true }).click();
  await page.getByRole("textbox", { name: "Your message" }).fill(long);
  await expect(page.getByRole("button", { name: "Change it" })).toHaveAccessibleDescription(/At most 4000 are possible/);
});

for (const elsewhere of [false, true]) test(`other words for a note count under the approval that the owner saw${elsewhere ? ", also if it is from while they were elsewhere" : ""}`, async ({ page, orchard }) => {
  const [phase, task] = orchard.mock.phase("t-pays-review");
  phase.waiting = [{ id: "m7", kind: "note", text: "Louder", at: new Date().toISOString(), fate: { state: "waits", mayChange: true, mayTakeBack: true } }];
  await orchard.open("tasks/t-pays");
  await page.getByRole("button", { name: "Change", exact: true }).click();
  await page.getByRole("textbox", { name: "Your message" }).fill("Softer");
  if (elsewhere) {
    await page.goto(`${orchard.url}#/threads/h1`);
    await expect(page.locator("h1")).toHaveText(/^Should a finished task/);
  }
  const number = task.design.publication!.number + 1;
  task.design.publication = { ...task.design.publication!, number };
  orchard.mock.changed([task.id]);
  if (elsewhere) await page.goto(`${orchard.url}#/tasks/t-pays`);
  await expect(page.getByRole("group", { name: "What changed" })).toContainText("the design, approved again at");
  await expect(page.getByRole("button", { name: "Change it" })).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("button", { name: "I read what changed" }).click();
  await page.getByRole("button", { name: "Change it" }).click();
  await expect(page.getByRole("textbox", { name: "Your message" })).toHaveCount(0);
  expect(orchard.sent().at(-1)!.body).toMatchObject({ was: "Louder", text: "Softer", publication: number });
});

test("words that were taken back are gone, also if many newer messages came since", async ({ page, orchard }) => {
  const one = begun(orchard);
  const [first] = one.talk;
  // The full stop keeps the time away, which stands right behind: "Newer 10" at 0:34 would be a "Newer 100" too.
  const newer = (i: number) => ({ ...first!, n: first!.n + i, text: `Newer ${i}.`, state: "answered" as const, fate: { state: "read" as const, mayChange: false, mayTakeBack: false } });
  one.talk.push(...Array.from({ length: 99 }, (_, i) => newer(i + 1)));
  await orchard.open("threads/h3");
  await expect(mine(page, "Think long")).toHaveCount(1);
  Object.assign(first!, { text: "", state: "answered", fate: { state: "taken_back", mayChange: false, mayTakeBack: false } });
  one.talk.push(newer(100));
  orchard.mock.changed([], [], [one.id]);
  await expect(mine(page, "Newer 100.")).toBeVisible();
  // At the very beginning too, where it stood.
  await expect(async () => {
    await page.mouse.move(600, 300);
    await page.mouse.wheel(0, -20_000);
    await expect(page.getByText(/^You took a message back/)).toBeVisible({ timeout: 500 });
  }).toPass();
  await expect(mine(page, "Think long")).toHaveCount(0);
});

test("newer messages come in one step, also after one was taken back", async ({ page, orchard }) => {
  // The place of rows that are not drawn yet is as high as many of them. One that came for a moment would move everything.
  await page.addInitScript(() => new MutationObserver((all) => {
    const came = all.flatMap(({ addedNodes }) => [...addedNodes]);
    if (came.some((one) => one instanceof Element && one.matches("[role=log] div:empty"))) document.documentElement.dataset.gap = "came";
  }).observe(document, { subtree: true, childList: true }));
  const one = begun(orchard);
  const [first] = one.talk;
  const newer = (i: number) => ({ ...first!, n: first!.n + i, text: `Newer ${i}.`, state: "answered" as const, fate: { state: "read" as const, mayChange: false, mayTakeBack: false } });
  one.talk.push(...Array.from({ length: 99 }, (_, i) => newer(i + 1)));
  await orchard.open("threads/h3");
  await expect(mine(page, "Think long")).toHaveCount(1);
  Object.assign(first!, { text: "", state: "answered", fate: { state: "taken_back", mayChange: false, mayTakeBack: false } });
  one.talk.push(newer(100));
  orchard.mock.changed([], [], [one.id]);
  await expect(mine(page, "Newer 100.")).toBeVisible();
  await expect(page.locator("html")).not.toHaveAttribute("data-gap");
});

test("rows that go while the page waits for them to come near leave no error", async ({ page, orchard }) => {
  // The browser may say that something came near when the page has just taken it out. Here it always does, and at once.
  await page.addInitScript(() => {
    const Real = IntersectionObserver;
    const looking = new Map<IntersectionObserver, { at: Element; tell: () => void }>();
    window.IntersectionObserver = class extends Real {
      readonly #tell: IntersectionObserverCallback;
      constructor(tell: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        // Rows that are not drawn yet stay so here, however near they come. Else each step up draws some for good, and in the end all.
        super((seen) => {
          const drawn = seen.filter(({ target }) => target.hasChildNodes());
          if (drawn.length) tell(drawn, this);
        }, options);
        this.#tell = tell;
      }
      override observe(at: Element) {
        super.observe(at);
        looking.set(this, { at, tell: () => this.#tell([{ isIntersecting: true, target: at } as unknown as IntersectionObserverEntry], this) });
      }
      override disconnect() { super.disconnect(); looking.delete(this); }
    };
    const remove = Node.prototype.removeChild;
    Node.prototype.removeChild = function <T extends Node>(child: T): T {
      const gone = remove.call(this, child) as T;
      for (const [look, { at, tell }] of looking) if (gone.contains(at)) { looking.delete(look); tell(); }
      return gone;
    };
  });
  const one = begun(orchard);
  const [first] = one.talk;
  const read = (n: number) => ({ ...first!, n, text: `Number ${n}!`, state: "answered" as const, fate: { state: "read" as const, mayChange: false, mayTakeBack: false } });
  one.talk.splice(0, 1, ...Array.from({ length: 400 }, (_, i) => read(i + 1)));
  await orchard.open("threads/h3");
  await expect(mine(page, "Number 400!")).toBeInViewport();
  const undrawn = page.locator("[role=log] div:empty");
  await expect(async () => {
    await page.mouse.move(600, 300);
    await page.mouse.wheel(0, -20_000);
    expect(await undrawn.count()).toBeGreaterThan(0);
  }).toPass();
  await page.evaluate(() => { location.hash = "#/work"; });
  await expect(page.getByRole("log")).toHaveCount(0);
});

test("only what no worker has stands as on its way, whatever it is", async ({ page, orchard }) => {
  const [phase, task] = orchard.mock.phase("t-pays-review");
  const at = new Date().toISOString();
  phase.waiting = [
    { id: "m7", kind: "note", text: "Louder", at, fate: { state: "waits", mayChange: true, mayTakeBack: true } },
    { id: "m8", kind: "decision", text: "The clock at home counts", at },
  ];
  await orchard.open("tasks/t-pays");
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { name: "On its way to the worker" })).toBeVisible();
  await expect(main.getByText("The clock at home counts")).toBeVisible();
  Object.assign(phase.waiting[1]!, { hasIt: true });
  orchard.mock.changed([task.id]);
  await expect(main.getByText("The clock at home counts")).toHaveCount(0);
  await expect(main.getByText("Louder")).toBeVisible();
  Object.assign(phase.waiting[0]!, { hasIt: true, fate: { state: "got", at, mayChange: false, mayTakeBack: false } });
  orchard.mock.changed([task.id]);
  await expect(main.getByText("On its way to the worker")).toHaveCount(0);
  await page.goto(`${orchard.url}#/tasks/t-pays?show=log&phase=t-pays-review`);
  await expect(mine(page, "Louder")).toContainText(/The agent got it at/);
});

test("an older page that comes too late never says that nothing stands before it", async ({ page, orchard }) => {
  const one = begun(orchard);
  const [first] = one.talk;
  const read = (n: number) => ({ ...first!, n, text: `Number ${n}!`, state: "answered" as const, fate: { state: "read" as const, mayChange: false, mayTakeBack: false } });
  one.talk.splice(0, 1, read(1), { ...first!, n: 2 }, ...Array.from({ length: 99 }, (_, i) => read(i + 3)));
  let release = () => undefined as void;
  const late = new Promise<void>((done) => { release = done; });
  const asked: string[] = [];
  await page.route(/messages\?before=/, async (route) => {
    asked.push(new URL(route.request().url()).search);
    if (asked.length === 1) await late;
    await route.continue();
  });
  await orchard.open("threads/h3");
  const up = async (sees: () => Promise<void>) => expect(async () => {
    await page.mouse.move(600, 300);
    await page.mouse.wheel(0, -20_000);
    await sees();
  }).toPass();
  await up(async () => expect(asked).toEqual(["?before=2"]));
  // Far from the beginning, so the page does not ask at once for what stands before the new newest ones.
  await page.mouse.wheel(0, 40_000);
  await expect(mine(page, "Number 101!")).toBeInViewport();
  Object.assign(one.talk[1]!, { text: "", state: "answered", fate: { state: "taken_back", mayChange: false, mayTakeBack: false } });
  one.talk.push(read(102));
  orchard.mock.changed([], [], [one.id]);
  await expect(page.getByText("Think long about this")).toHaveCount(0);
  await expect(mine(page, "Number 102!")).toBeVisible();
  expect(asked).toHaveLength(1);
  const came = page.waitForResponse(/before=2$/);
  release();
  await came;
  await up(async () => expect(mine(page, "Number 1!")).toBeVisible({ timeout: 500 }));
  await expect(page.getByText(/^You took a message back/)).toHaveCount(1);
});

/** The Lead is at work while the owner writes, and each `news` pushes Stop up: somebody else gives the Lead another account, and the page says so at Send. */
async function pushed(page: Page, { mock, open }: Orchard) {
  const lead = mock.project("prj-orchard").lead!;
  const others = mock.world.accounts.filter(({ id, available }) => available && id !== lead.accountId).map(({ id }) => id);
  await open("projects/prj-orchard/lead");
  await page.getByRole("textbox", { name: "Write to the Lead" }).fill("Look at the flag first");
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  const read = page.getByRole("button", { name: "I read what changed" });
  await expect(stop).toBeEnabled();
  await rested(stop);
  const middle = async (of: Locator) => { const { x, y, width, height } = (await of.boundingBox())!; return { x: x + width / 2, y: y + height / 2 }; };
  const news = () => {
    others.push(lead.accountId);
    lead.accountId = others.shift()!;
    mock.changed([], ["prj-orchard"]);
  };
  // Once to see where both go, and back.
  const was = await middle(stop);
  news();
  await expect(read).toBeVisible();
  const [at, box] = [await middle(stop), await middle(read)];
  expect(was.y - at.y).toBeGreaterThan(20);
  await read.click();
  await expect(read).toHaveCount(0);
  await rested(stop);
  expect(Math.abs((await middle(stop)).y - was.y)).toBeLessThan(2);
  return { stop, read, news, at, box };
}

test("a finger that was down before Stop came under it does not stop the agent by going up", async ({ page, orchard }) => {
  const { stop, read, news, at } = await pushed(page, orchard);
  const lift = await presses(page, at);
  news();
  await expect(read).toBeVisible();
  // However long the finger rests there.
  await rested(stop);
  await lift();
  // A mouse taps only where it went down as well.
  if (test.info().project.name === "phone") await expect(page.getByText(NOTHING_SENT)).toBeVisible();
  expect(orchard.sent()).toEqual([]);
  // Not with the finger again: so soon that would be a double tap. And Stop stands higher now, above what the page says about the first one.
  await rested(stop);
  await stop.click();
  await expect.poll(() => orchard.sent().map(({ path }) => path)).toEqual(["/api/projects/prj-orchard/lead/stop"]);
});

test("a finger that was down before does not say that the owner read what changed", async ({ page, orchard }) => {
  const { read, news, box } = await pushed(page, orchard);
  const lift = await presses(page, box);
  news();
  await expect(read).toBeVisible();
  await lift();
  // On a desktop no click comes at all, so there is nothing to wait for.
  await page.waitForTimeout(300);
  await expect(read).toBeVisible();
  await read.click();
  await expect(read).toHaveCount(0);
});

test("news that pushes Stop up while the owner types still keeps a tap there from stopping the agent", async ({ page, orchard }) => {
  const { read, news, at } = await pushed(page, orchard);
  await slowly(page);
  await page.getByRole("textbox", { name: "Write to the Lead" }).press("a");
  news();
  await expect(read).toBeVisible();
  await page.mouse.click(at.x, at.y);
  await expect(page.getByText(NOTHING_SENT)).toBeVisible();
  expect(orchard.sent()).toEqual([]);
});

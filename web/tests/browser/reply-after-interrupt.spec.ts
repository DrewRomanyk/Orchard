// Guards tap, data: what the owner wrote to a worker is never lost or sent by itself once it ended, and leads to what they can do now
import type { Page } from "@playwright/test";
import type * as T from "../../src/api/types.ts";
import { audit, dock, expect, type Orchard, SEND, sendAs, test, tray } from "./orchard.ts";

// The thread of a step whose worker the owner interrupted, and which stops, asks or has a result soon after.

const ID = "t-late-build";
const WORDS = "Leave the old wording as it is";
const field = (page: Page) => page.getByRole("textbox", { name: "Tell the worker something" });
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name });
const taps = (orchard: Orchard) => orchard.sent().filter(({ path }) => /(notes|result|reopen|start|requests\/.*|stop)$/.test(path));

/** Its worker is at work again. `ends` makes of it what the test says. */
async function atWork(page: Page, orchard: Orchard) {
  if (test.info().project.name === "phone") await page.setViewportSize({ width: 390, height: 844 });
  const [phase, task] = orchard.mock.phase(ID);
  const result = phase.result!;
  delete phase.result;
  delete phase.run!.endedAt;
  delete phase.run!.ending;
  phase.status = "working";
  await orchard.open(`tasks/t-late?panel=talk.t-late.${ID}`);
  await expect(field(page)).toBeVisible();
  const ends = (status: T.Phase["status"], more: Partial<T.Phase> = {}) => {
    phase.run!.endedAt = new Date().toISOString();
    phase.run!.ending = status === "stopped" ? "stopped" : "finished";
    Object.assign(phase, { status, ...more });
    orchard.mock.changed([task.id], [task.projectId]);
  };
  return { phase, task, result, ends };
}
const interrupt = async (page: Page) => {
  await field(page).fill("Look at the restart first");
  await sendAs(page, "Interrupt");
  await expect(tray(page)).toContainText("Look at the restart first");
};

for (const at of ["once", "last"]) test(`a worker that is interrupted and has a result ${at === "once" ? "at once" : "after more work"} leaves the owner a field, and their words go along to the result`, async ({ page, orchard }) => {
  const { result, ends } = await atWork(page, orchard);
  await interrupt(page);
  // They go on writing meanwhile, and nothing is sent by itself.
  await field(page).fill(WORDS);
  await expect(button(page, SEND)).toHaveAttribute("aria-disabled", "true");
  await expect(button(page, SEND)).toHaveAccessibleDescription(/You can send this once it goes on\./);
  // It looks off, and says why without a pointer.
  await expect(button(page, SEND)).toHaveCSS("border-style", "dashed");
  await expect(button(page, SEND)).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(page.getByText("You interrupted it. You can send this once it goes on.")).not.toHaveClass(/sr-only/);
  // On a phone that is a new line.
  if (test.info().project.name === "desktop") await field(page).press("Enter");
  if (at === "last") {
    orchard.mock.goesOnIn(ID);
    await expect(button(page, SEND)).toHaveText("Queue");
    await expect(field(page)).toHaveValue(WORDS);
  } else orchard.mock.phase(ID)[0].run!.interrupted = undefined as never;
  ends("result", { result, waiting: [] });
  const asks = button(page, "Ask for changes…");
  await expect(asks).toBeVisible();
  await expect(field(page)).toHaveValue(WORDS);
  await audit(page);
  expect(taps(orchard)).toHaveLength(1);

  await asks.click();
  const change = page.getByRole("textbox", { name: "What should change?" });
  await expect(change).toHaveValue(WORDS);
  await expect(dock(page)).toContainText("a41f09c2be70".slice(0, 7));
  await expect(dock(page)).toContainText("Build goes on with");
  await audit(page);
  expect(taps(orchard), "nothing went out yet").toHaveLength(1);
  await dock(page).getByRole("button", { name: "Ask for changes", exact: true }).click();
  await expect.poll(() => taps(orchard).length).toBe(2);
  expect(taps(orchard)[1]!.body).toMatchObject({ decision: "send_back", resultId: "res-late", note: WORDS });
});

test("words for a result stay if another one takes its place, and go nowhere by themselves", async ({ page, orchard }) => {
  const { phase, task, result, ends } = await atWork(page, orchard);
  await field(page).fill(WORDS);
  ends("result", { result });
  await button(page, "Ask for changes…").click();
  await expect(page.getByRole("textbox", { name: "What should change?" })).toHaveValue(WORDS);
  phase.result = { ...result, id: "res-later", summary: "Another one." };
  orchard.mock.changed([task.id]);
  await expect(page.getByRole("textbox", { name: "What should change?" })).toHaveCount(0);
  await dock(page).getByRole("button", { name: "Ask for changes", exact: true }).click();
  await expect(dock(page)).toContainText(WORDS);
  await expect(dock(page).getByRole("button", { name: "Ask for changes", exact: true })).toHaveAttribute("aria-disabled", "true");
  expect(taps(orchard)).toEqual([]);
});

test("words for a result stand below what the Lead would ask for, and take nothing of it away", async ({ page, orchard }) => {
  const { result, ends } = await atWork(page, orchard);
  await field(page).fill(WORDS);
  ends("result", { result: { ...result, offer: { with: "owner", because: "A check failed.", repair: "Repair the recovery journey." } } });
  await button(page, "Ask for changes…").click();
  await expect(page.getByRole("textbox", { name: "What should change?" })).toHaveValue(`Repair the recovery journey.\n\n${WORDS}`);
});

test("the next run takes what the owner wrote while the one before still ended", async ({ page, orchard }) => {
  await atWork(page, orchard);
  await interrupt(page);
  await field(page).fill(WORDS);
  orchard.mock.goesOnIn(ID);
  await expect(button(page, SEND)).toHaveText("Queue");
  await button(page, SEND).click();
  await expect(tray(page)).toContainText(WORDS);
  await expect(field(page)).toHaveValue("");
  expect(taps(orchard)).toHaveLength(2);
  expect(taps(orchard)[1]!.body).toMatchObject({ text: WORDS, working: true });
  expect(taps(orchard)[1]!.body).not.toHaveProperty("interrupt");
});

test("a step that stopped takes a note, which starts nobody, and leads to Continue", async ({ page, orchard }) => {
  const { ends } = await atWork(page, orchard);
  await field(page).fill(WORDS);
  ends("stopped");
  await expect(field(page)).toHaveValue(WORDS);
  await audit(page);
  await button(page, "Leave a note").click();
  await expect(tray(page)).toContainText(WORDS);
  await expect(field(page)).toHaveValue("");
  expect(taps(orchard).map(({ body }) => body)).toEqual([expect.objectContaining({ text: WORDS, working: false })]);
  await page.getByRole("link", { name: "Continue…" }).click();
  await expect(page.getByText("The next worker gets this first")).toBeVisible();
  await expect(button(page, /^Continue/)).toBeVisible();
  expect(taps(orchard)).toHaveLength(1);
});

test("a question of the worker leads to its answer, and other words stay in the thread", async ({ page, orchard }) => {
  const { task, ends } = await atWork(page, orchard);
  await field(page).fill(WORDS);
  const from = orchard.mock.world.tasks.flatMap(({ requests }) => requests).find((one) => one.state === "open" && one.with === "owner")!;
  task.requests.push({ ...structuredClone(from), id: "req-late", taskId: task.id, phaseId: ID, publication: 1, revision: 1, generation: 2 });
  ends("asks");
  const link = page.getByRole("link", { name: "Answer its question" });
  await expect(link).toBeVisible();
  await expect(field(page)).toHaveValue(WORDS);
  await link.click();
  await expect(page.getByRole("heading", { name: from.ask })).toBeVisible();
  await page.goto(`${orchard.url}#/tasks/t-late?panel=talk.t-late.${ID}`);
  await expect(field(page)).toHaveValue(WORDS);
  expect(taps(orchard)).toEqual([]);
});

test("a finished step says how it goes on, and only Reopen opens it again", async ({ page, orchard }) => {
  const { result, ends } = await atWork(page, orchard);
  await field(page).fill(WORDS);
  ends("done", { result: { ...result, decision: { kind: "accepted", by: "Drew", at: new Date().toISOString() } } });
  await expect(field(page)).toHaveValue(WORDS);
  await button(page, "Reopen…").click();
  await expect(page.getByRole("textbox", { name: "What should change?" })).toHaveValue(WORDS);
  await audit(page);
  expect(taps(orchard)).toEqual([]);
});

test("words to a task that was dropped can still be read, and go nowhere", async ({ page, orchard }) => {
  const { task, ends } = await atWork(page, orchard);
  await field(page).fill(WORDS);
  task.stage = "dropped";
  ends("stopped");
  await expect(button(page, SEND)).toHaveAccessibleDescription(/This task is dropped, so nobody gets this\./);
  await expect(field(page)).toHaveValue(WORDS);
  await field(page).press("Enter");
  expect(taps(orchard)).toEqual([]);
});

for (const next of ["stopped", "result"] as const) test(`an interrupt whose answer was lost never goes out as something else once the step has ${next === "result" ? "a result" : "stopped"}`, async ({ page, orchard }) => {
  const { result, ends } = await atWork(page, orchard);
  await field(page).fill(WORDS);
  await page.route("**/notes", (route) => route.abort());
  await sendAs(page, "Interrupt");
  await expect(page.getByText(/not known whether/).first()).toBeVisible();
  await page.unroute("**/notes");
  ends(next, next === "result" ? { result } : {});
  const act = button(page, next === "result" ? /^Ask for changes…/ : "Leave a note");
  await expect(act).toHaveAttribute("aria-disabled", "true");
  await expect(field(page)).toHaveValue(WORDS);
  // The notice above says that the same again is safe, and here it is not. So the reason can be read without a pointer.
  await expect(page.locator("[data-slot=words]").getByText("It is not known whether you sent this already. Change it to use it here.", { exact: true })).not.toHaveClass(/sr-only/);
  await field(page).press("Enter");
  expect(taps(orchard)).toEqual([]);
  // Other words are a tap of their own.
  await field(page).fill("Something else");
  await expect(act).toHaveAttribute("aria-disabled", "false");
});

/** What the thread offers of words that were for a decision which is gone. */
const CAME_BACK = "You wrote this for something that changed since.";
const thread = (page: Page, orchard: Orchard) => page.goto(`${orchard.url}#/tasks/t-late?panel=talk.t-late.${ID}`);

for (const [arrived, tapped = arrived !== undefined] of [[undefined], [undefined, true], ["with the result"], ["among its messages"]] as [string | undefined, boolean?][]) test(`words for a result that Orchard sends back by itself ${arrived ? `are not offered again if they stand ${arrived} although the answer was lost` : `come back to the thread${tapped ? " also if a tap with them never arrived" : ""}, and go out only once the owner uses them`}`, async ({ page, orchard }) => {
  const { phase, task, result, ends } = await atWork(page, orchard);
  await field(page).fill(WORDS);
  // An earlier worker had the same words, and that says nothing about these.
  if (!arrived) phase.takenUp.push({ id: "m-before", kind: "note", text: WORDS, at: new Date().toISOString() });
  ends("result", { result });
  await button(page, "Ask for changes…").click();
  const change = page.getByRole("textbox", { name: "What should change?" });
  await expect(change).toHaveValue(WORDS);
  let receipt = "";
  if (tapped) {
    await page.route("**/result", (route) => {
      receipt = route.request().postDataJSON().requestId;
      return route.abort();
    });
    await dock(page).getByRole("button", { name: "Ask for changes", exact: true }).click();
    await expect(page.getByText(/not known whether/).first()).toBeVisible();
    await page.unroute("**/result");
  }
  // Its check failed, and the next worker is there already.
  if (arrived === "among its messages") {
    delete phase.result;
    phase.takenUp.push({ id: "m-late", receipt, kind: "note", text: WORDS, at: new Date().toISOString() });
  } else phase.result = { ...result, decision: { kind: "sent_back", by: "Orchard", at: new Date().toISOString(), note: arrived ? WORDS : "The check failed.", ...(arrived && { receipt }) } };
  phase.status = "working";
  phase.run = { ...phase.run!, generation: phase.run!.generation + 1 };
  delete phase.run.endedAt;
  delete phase.run.ending;
  orchard.mock.changed([task.id], [task.projectId]);
  await expect(change).toHaveCount(0);
  await thread(page, orchard);
  await expect(field(page)).toBeVisible();
  await expect(field(page)).toHaveValue("");
  if (arrived) {
    await expect(page.getByText(CAME_BACK)).toHaveCount(0);
    return;
  }
  await expect(page.getByText(CAME_BACK)).toBeVisible();
  await audit(page);
  expect(taps(orchard)).toEqual([]);
  // On a phone the notice of the lost answer lies above the field.
  if (tapped) await page.getByRole("alert").getByRole("button", { name: "Dismiss" }).click();
  await button(page, "Use it here").click();
  await expect(field(page)).toHaveValue(WORDS);
  await sendAs(page, "Queue");
  await expect(tray(page)).toContainText(WORDS);
  expect(taps(orchard).map(({ body }) => body)).toEqual([expect.objectContaining({ text: WORDS, working: true })]);
});

test("words for Reopen come back to the thread once somebody else opened the step again", async ({ page, orchard }) => {
  const { phase, task, result, ends } = await atWork(page, orchard);
  await field(page).fill(WORDS);
  ends("done", { result: { ...result, decision: { kind: "accepted", by: "Drew", at: new Date().toISOString() } } });
  await button(page, "Reopen…").click();
  await expect(page.getByRole("textbox", { name: "What should change?" })).toHaveValue(WORDS);
  await thread(page, orchard);
  await expect(field(page)).toHaveValue("");
  // As long as they stand there, the thread has nothing to say about them.
  await expect(page.getByText(CAME_BACK)).toHaveCount(0);
  await field(page).fill("Begun since");
  phase.status = "continue";
  orchard.mock.changed([task.id], [task.projectId]);
  await expect(page.getByText(CAME_BACK)).toBeVisible();
  await expect(page.getByRole("blockquote").filter({ hasText: WORDS })).toBeVisible();
  await expect(field(page)).toHaveValue("Begun since");
  expect(taps(orchard)).toEqual([]);
});

for (const status of ["waits", "blocked"] as const) test(`a step that worked before and is ${status === "waits" ? "waiting for news" : "held up"} takes a note for its next worker`, async ({ page, orchard }) => {
  const { ends } = await atWork(page, orchard);
  await field(page).fill(WORDS);
  ends(status);
  await expect(button(page, "Leave a note")).toBeVisible();
  await expect(page.getByRole("link", { name: "Continue…" })).toHaveCount(status === "waits" ? 1 : 0);
  await button(page, "Leave a note").click();
  await expect(tray(page)).toContainText(WORDS);
  await expect(field(page)).toHaveValue("");
  expect(taps(orchard).map(({ body }) => body)).toEqual([expect.objectContaining({ text: WORDS, working: false })]);
});

for (const begun of ["while it worked", "while it was replaced"]) for (const key of ["Enter", "ControlOrMeta+Enter"]) test(`${key} that was meant for an agent which has just ended leaves no note, and says so, for words begun ${begun}`, async ({ page, orchard }) => {
  test.skip(test.info().project.name === "phone", "There Enter is a new line.");
  const { ends } = await atWork(page, orchard);
  if (begun === "while it was replaced") {
    await interrupt(page);
    await expect(button(page, SEND)).toHaveAttribute("aria-disabled", "true");
  }
  await field(page).fill(WORDS);
  if (begun === "while it was replaced") {
    orchard.mock.goesOnIn(ID);
    await expect(button(page, SEND)).toHaveText("Queue");
  }
  ends("stopped");
  const before = taps(orchard).length;
  await expect(button(page, "Leave a note")).toHaveAttribute("aria-disabled", "false");
  await field(page).press(key);
  await field(page).press(key);
  await expect(page.getByText("No agent is at work here now, so nothing was sent.")).toBeVisible();
  await expect(field(page)).toHaveValue(WORDS);
  expect(taps(orchard)).toHaveLength(before);
  // Whoever has read that means the note.
  await page.waitForTimeout(500);
  await field(page).press(key);
  await expect(tray(page)).toContainText(WORDS);
  expect(taps(orchard)).toHaveLength(before + 1);
});

test("a result with the Lead leads to it, and the words stay in the thread", async ({ page, orchard }) => {
  const { result, ends } = await atWork(page, orchard);
  await field(page).fill(WORDS);
  ends("result", { result: { ...result, offer: { with: "lead", because: "The Lead looks first." } } });
  await expect(page.getByRole("link", { name: "See the result" })).toBeVisible();
  await expect(field(page)).toHaveValue(WORDS);
  expect(taps(orchard)).toEqual([]);
});

test("words from the thread stand once below those that the owner began at the result", async ({ page, orchard }) => {
  const { result, ends } = await atWork(page, orchard);
  ends("result", { result });
  await page.goto(`${orchard.url}#/tasks/t-late`);
  await dock(page).getByRole("button", { name: "Ask for changes", exact: true }).click();
  const change = page.getByRole("textbox", { name: "What should change?" });
  await change.fill("Begun at the result.");
  for (const again of [false, true]) {
    await thread(page, orchard);
    await field(page).fill(WORDS);
    await button(page, "Ask for changes…").click();
    await expect(change, again ? "a second time" : "once").toHaveValue(`Begun at the result.\n\n${WORDS}`);
  }
  expect(taps(orchard)).toEqual([]);
});

test("on a phone, Back goes from the result to the thread that led there", async ({ page, orchard }) => {
  test.skip(test.info().project.name !== "phone", "Only there the thread makes room.");
  const { result, ends } = await atWork(page, orchard);
  await field(page).fill(WORDS);
  ends("result", { result });
  await button(page, "Ask for changes…").click();
  await expect(page.getByRole("textbox", { name: "What should change?" })).toBeVisible();
  await page.goBack();
  await expect(field(page)).toBeVisible();
  await expect(field(page)).toHaveValue("");
});

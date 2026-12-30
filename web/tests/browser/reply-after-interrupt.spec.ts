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
  await field(page).press("Enter");
  expect(taps(orchard)).toEqual([]);
  // Other words are a tap of their own.
  await field(page).fill("Something else");
  await expect(act).toHaveAttribute("aria-disabled", "false");
});

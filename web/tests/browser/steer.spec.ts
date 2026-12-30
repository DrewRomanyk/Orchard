// Guards rights, tap, data: steering stops nobody, and the page never says that an agent got words which it did not get
import type { Page } from "@playwright/test";
import type { Fate, Run } from "../../src/api/types.ts";
import { audit, expect, type Orchard, SEND, sendAs, test, tray, usually } from "./orchard.ts";

// The owner writes to an agent at work and it goes on. The Host keeps the words, tells the agent that something waits, and says
// what became of that.

// While the service worker takes the page over, a request can go past `page.route`, and then its answer is not lost.
test.use({ serviceWorkers: "block" });

const PLACES = {
  "a thread": { at: "threads/h3", field: "Write back", id: "h3" },
  "the Lead": { at: "projects/prj-orchard/lead", field: "Write to the Lead", id: "prj-orchard" },
  "the agent of a task": { at: "tasks/t-pays?show=log&phase=t-pays-review", field: "Tell the worker something", id: "t-pays-review" },
};
type Who = keyof typeof PLACES;
const WORDS = "Look at the flag first";
const send = (page: Page) => page.getByRole("button", { name: SEND });
const mod = process.platform === "darwin" ? "Meta" : "Control";
const taps = (orchard: Orchard) => orchard.sent().filter(({ path }) => /(messages|notes|stop|interrupt)$/.test(path)).map(({ body }) => body);

const runOf = ({ mock }: Orchard, who: Who): Run =>
  who === "a thread" ? mock.thread("h3").run : who === "the Lead" ? mock.world.projects.find(({ id }) => id === "prj-orchard")!.lead!.run! : mock.phase("t-pays-review")[0].run!;
const changed = ({ mock }: Orchard) => mock.changed([mock.phase("t-pays-review")[1].id], ["prj-orchard"], ["h3"]);

/** Its tool can do both, and `hears` says what this run can. */
async function atWork(page: Page, orchard: Orchard, who: Who, hears: Run["hears"] = {}) {
  if (test.info().project.name === "phone") await page.setViewportSize({ width: 390, height: 844 });
  orchard.mock.threads.start({ text: "Think long about this", accountId: "acc-codex" });
  for (const one of orchard.mock.world.accounts) one.cannot = {};
  const run = runOf(orchard, who);
  if (hears) run.hears = hears;
  await orchard.open(PLACES[who].at);
  return page.getByRole("textbox", { name: PLACES[who].field });
}

/** The agent takes what waits. */
function takes(orchard: Orchard, who: Who) {
  if (who === "a thread") orchard.mock.threads.reads(orchard.mock.thread("h3"));
  else if (who === "the Lead") orchard.mock.leadReads("prj-orchard");
  else {
    const fate: Fate = { state: "got", at: new Date().toISOString(), mayChange: false, mayTakeBack: false };
    Object.assign(orchard.mock.phase("t-pays-review")[0].waiting.find(({ text }) => text === WORDS)!, { hasIt: true, fate });
  }
  changed(orchard);
}

for (const who of Object.keys(PLACES) as Who[]) {
  test(`${who}: the words are on their way until the agent has them, and nobody is stopped`, async ({ page, orchard }) => {
    const box = await atWork(page, orchard, who);
    await box.fill(WORDS);
    await expect(send(page)).toHaveText("Steer");
    await send(page).dblclick();
    await expect(tray(page)).toContainText(WORDS);
    await expect(tray(page)).toContainText("On its way. The agent reads it at its next step");
    await expect(box).toHaveValue("");
    expect(taps(orchard)).toEqual([expect.objectContaining({ text: WORDS, steer: true })]);
    expect(taps(orchard)[0]).not.toHaveProperty("interrupt");
    expect(runOf(orchard, who).endedAt).toBeUndefined();
    // Until then they are the owner's to change, and can still interrupt.
    for (const name of ["Change", "Take back", "Interrupt now"]) await expect(tray(page).getByRole("button", { name, exact: true })).not.toHaveAttribute("aria-disabled", "true");
    await audit(page);
    // What was written after that only waits.
    await box.fill("And then the test");
    await sendAs(page, "Queue");
    const later = tray(page).getByRole("group", { name: "You" }).filter({ hasText: "And then the test" });
    await expect(later).toContainText("Waits in line");
    takes(orchard, who);
    await expect(page.getByRole("log").getByRole("group", { name: "You" }).filter({ hasText: WORDS })).toContainText(/The agent got it at/);
    await expect(tray(page).getByText(WORDS)).toHaveCount(0);
  });

  test(`${who}: what did not reach the agent says so, stays, and is sent by nobody`, async ({ page, orchard }) => {
    const box = await atWork(page, orchard, who);
    await box.fill(WORDS);
    await send(page).click();
    await expect(tray(page)).toContainText("On its way.");
    const run = runOf(orchard, who);
    run.hears = { notTold: "The agent takes no more messages in this run.", notToldAt: run.hears!.toldAt! };
    changed(orchard);
    await expect(tray(page)).toContainText("Not delivered. The agent takes no more messages in this run. It waits in line");
    await audit(page);
    expect(taps(orchard)).toHaveLength(1);
  });

  test(`${who}: words that did not reach the agent say nothing about earlier ones that did`, async ({ page, orchard }) => {
    const box = await atWork(page, orchard, who);
    const run = runOf(orchard, who);
    await box.fill(WORDS);
    await send(page).click();
    const mine = (text: string) => tray(page).getByRole("group", { name: "You" }).filter({ hasText: text });
    await expect(mine(WORDS)).toContainText("On its way.");
    const { toldAt } = run.hears!;
    await box.fill("And then the test");
    await send(page).click();
    await expect(mine("And then the test")).toContainText("On its way.");
    run.hears = { toldAt: toldAt!, notTold: "The agent takes no more messages in this run.", notToldAt: run.hears!.toldAt! };
    changed(orchard);
    await expect(mine("And then the test")).toContainText("Not delivered. The agent takes no more messages in this run.");
    await expect(mine(WORDS)).toContainText("On its way.");
  });

  test(`${who}: a run that cannot be told says why, and the words never go another way`, async ({ page, orchard }) => {
    const why = "Nothing gets into its closed room while it works.";
    const box = await atWork(page, orchard, who, { whyNot: why });
    await box.fill(WORDS);
    await expect(send(page)).toHaveText("Queue");
    await page.getByRole("button", { name: "Other ways to send" }).click();
    const steer = page.getByRole("menuitem", { name: /^Steer/ });
    await expect(steer).toHaveAttribute("aria-disabled", "true");
    await expect(steer).toContainText(why);
    // Nor does one that this Host does not look after.
    delete runOf(orchard, who).hears;
    changed(orchard);
    await expect(steer).toContainText("Orchard cannot tell this agent anything while it works.");
    await expect(steer).toHaveAttribute("aria-disabled", "true");
    expect(taps(orchard)).toEqual([]);
  });

  test(`${who}: a tap whose answer was lost goes out again as it was`, async ({ page, orchard }) => {
    const box = await atWork(page, orchard, who);
    const nowhere = /\/(messages|notes)$/;
    await page.route(nowhere, (route) => (route.request().method() === "POST" ? route.abort() : route.fallback()));
    await box.fill(WORDS);
    await send(page).click();
    await expect(page.getByText(/not known whether/).first()).toBeVisible();
    await page.unroute(nowhere);
    // Whatever would be usual now.
    await page.evaluate(() => {
      localStorage.setItem("orchard.settings", '{"sends":"interrupt"}');
      dispatchEvent(new StorageEvent("storage", { key: "orchard.settings" }));
    });
    await expect(send(page)).toHaveText("Steer");
    await send(page).click();
    await expect(tray(page)).toContainText("On its way.");
    expect(taps(orchard)).toEqual([expect.objectContaining({ text: WORDS, steer: true })]);
    expect(runOf(orchard, who).endedAt).toBeUndefined();
  });
}

test("whoever usually interrupts steers with the longer key", async ({ page, orchard }) => {
  test.skip(test.info().project.name === "phone", "There are no such keys.");
  await usually(page, "interrupt");
  const box = await atWork(page, orchard, "a thread");
  await box.fill(WORDS);
  await expect(send(page)).toHaveText("Interrupt");
  await box.press(`${mod}+Enter`);
  await expect(tray(page)).toContainText("On its way.");
  expect(taps(orchard)).toEqual([expect.objectContaining({ text: WORDS, steer: true })]);
});

test("words from before the page was loaded again go out with one tap, unless their agent ended before the owner's eyes", async ({ page, orchard }) => {
  const lead = orchard.mock.project("prj-orchard").lead!;
  await atWork(page, orchard, "the Lead");
  await page.goto(`${orchard.url}#/projects/prj-orchard/new-initiative`);
  const box = page.getByLabel("What do you want to reach?");
  await box.fill("Calm nights");
  await page.reload();
  await expect(box).toHaveValue("Calm nights");
  await expect(send(page)).toHaveText("Steer");
  lead.status = "idle";
  changed(orchard);
  await expect(send(page)).toHaveText("Send");
  await send(page).click();
  await expect(page.getByText("No agent is at work here now, so nothing was sent.")).toBeVisible();
  expect(orchard.sent()).toEqual([]);
  await page.reload();
  await expect(box).toHaveValue("Calm nights");
  await send(page).click();
  await expect.poll(() => orchard.sent().map(({ body }) => body)).toEqual([expect.objectContaining({ text: "Calm nights", working: false })]);
});

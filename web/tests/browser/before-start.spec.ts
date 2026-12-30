// Guards tap, rights: a button that starts an agent waits until the owner could read who goes on
import { holds, sendAtOnce } from "./atOnce.ts";
import { expect, holdRequest, NOTHING_SENT, rested, tapRow, test, withoutAccounts } from "./orchard.ts";

test.use({ serviceWorkers: "block" });

const note = "Keep the first copy.";
const actions = [
  { name: "Ask for changes", task: "t-late", path: "/api/phases/t-late-build/result" },
  { name: "Answer and continue", task: "t-aside", path: "/api/requests/req-keep/answer" },
  { name: "Ask the Lead", task: "t-council", path: "/api/requests/req-cost/ask-lead" },
  { name: "No, five are enough", task: "t-replay", path: "/api/requests/req-point/answer" },
];

for (const { name, task, path } of actions) {
  const result = task === "t-late", answer = task === "t-aside", lead = task === "t-council", home = task === "t-replay";
  for (const late of ["account", "model"]) for (const by of ["Enter", " ", "tap"] as const) {
    test(`${name} sends nothing on ${by === " " ? "Space" : by} just after ${late === "account" ? "the account loads" : "the same name means a new model"}`, async ({ page, orchard }) => {
      const { mock } = orchard;
      const button = page.getByRole("button", { name, exact: true });
      const address = home ? "home" : "tasks/" + task;
      const agent = lead ? mock.project("prj-pack").lead! : mock.phase(task + "-build")[0].run!;
      // All answers in a row rest together, with the mark on the first one.
      const first = home ? page.getByRole("button", { name: /^Yes, stop there too/ }) : button;
      let come: (() => void) | undefined;
      if (late === "account" && answer) {
        // The page must be online already for the owner to be able to answer without continuing.
        const held = new Promise<void>((done) => { come = done; });
        await withoutAccounts(page, orchard, address, button, held);
      } else {
        if (late === "account") come = holds(mock, "/api/accounts");
        else Object.assign(agent, { accountId: "acc-claude", ...(!lead && { signedIn: "somebody-1" }), asks: { model: "opus", effort: "high" } });
        await orchard.open(address);
      }
      const words = page.getByLabel(result ? "What should change?" : "Your answer in your own words");
      if (home) {
        await expect(page.getByRole("row").filter({ hasText: "Question: Replay an approval" })).toBeVisible();
      } else {
        if (result) await button.click();
        else await page.getByRole("radio", { name: /Something else/ }).check();
        await words.fill(note);
        if (lead) await page.getByText("Ask the Lead instead").click();
      }
      if (come) {
        if (home) await expect(button).toHaveCount(0);
        else {
          await expect(button).toBeDisabled();
          const before = answer ? page.getByRole("button", { name: "Answer", exact: true }) : button;
          if (answer) await expect(before).toBeEnabled();
          await rested(before);
        }
        await sendAtOnce(page, lead ? "on your Claude plan" : "Codex, which chooses the model", { name, button: by });
        come();
      } else {
        await expect(page.locator("p").filter({ hasText: /(?:Asking starts it|Build goes on) with .*Opus 9 · high/ }).first()).toBeVisible();
        await expect(button).toBeEnabled();
        await rested(first);
        await sendAtOnce(page, "Opus 10 · high", { name, button: by });
        mock.offers.set("acc-claude", [{ name: "opus", standsFor: "claude-opus-10" }]);
        mock.changed();
      }
      await expect(page.locator("body")).toHaveAttribute("data-pressed", `${name} off: false`);
      await expect(page.getByText(NOTHING_SENT, { exact: true })).toBeVisible();
      await rested(first);
      if (!home) await expect(words).toHaveValue(note);
      expect(orchard.sent()).toEqual([]);
      if (by === "tap") await button.click();
      else await button.press(by === " " ? "Space" : by);
      const { accountId } = agent;
      const body = lead ? { accountId, working: false } : { continues: { accountId }, ...(home ? { responseId: "point-2" } : { note }) };
      await expect.poll(orchard.sent).toMatchObject([{ path, body }]);
    });
  }
}

test("Answer waits when the same worker would keep its model but a replacement would take a new one", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [phase] = mock.phase("t-aside-build");
  phase.sameAgent = { phaseId: phase.id, generation: phase.run!.generation, model: "gpt-5.5" };
  const usual = (name: string) => mock.offers.set("acc-codex", [{ name, isDefault: true }]);
  usual("gpt-5.6");
  await orchard.open("tasks/t-aside");
  await page.getByRole("radio", { name: /For 30 days/ }).check();
  await expect(page.getByRole("article")).toContainText("If it cannot go on, a new agent takes over with GPT-5.6.");
  const name = "Answer and continue";
  const button = page.getByRole("button", { name });
  await rested(button);
  await sendAtOnce(page, "GPT-5.7", { name, button: "Enter" });
  usual("gpt-5.7");
  mock.changed();
  await expect(page.locator("body")).toHaveAttribute("data-pressed", name + " off: false");
  await expect(page.getByText(NOTHING_SENT)).toBeVisible();
  await rested(button);
  expect(orchard.sent()).toEqual([]);
  await button.press("Enter");
  await expect.poll(orchard.sent).toMatchObject([{ body: { responseId: "keep-2b", continues: { accountId: "acc-codex" } } }]);
});

test("Answer waits when the tool first says the account is at its limit", async ({ page, orchard }) => {
  const { mock } = orchard;
  const account = mock.world.accounts.find(({ id }) => id === "acc-codex")!;
  account.asking = true;
  await orchard.open("tasks/t-aside");
  await page.getByRole("radio", { name: /For 30 days/ }).check();
  const name = "Answer and continue";
  const button = page.getByRole("button", { name });
  await rested(button);
  await sendAtOnce(page, "is at its usage limit", { name, button: "Enter" });
  delete account.asking;
  account.limit = { until: new Date(Date.now() + 3_600_000).toISOString(), guessed: false };
  mock.changed();
  await expect(page.locator("body")).toHaveAttribute("data-pressed", name + " off: false");
  await expect(page.getByText(NOTHING_SENT)).toBeVisible();
  await rested(button);
  expect(orchard.sent()).toEqual([]);
  await button.press("Enter");
  await expect.poll(orchard.sent).toMatchObject([{ body: { responseId: "keep-2b", continues: { accountId: account.id } } }]);
});

// After a change of the owner's own, useShown waits for the new facts. They can arrive together with news from another window.
for (const what of ["a pause before an answer", "a pause before asking the Lead", "another price for the Lead", "another price for the worker", "the Lead finishing work"]) {
  test(`While the page loads again, Enter waits for the owner to read about ${what}`, async ({ page, orchard }) => {
    const { mock } = orchard;
    const answer = what === "a pause before an answer" || what === "another price for the worker", price = what.startsWith("another price"), finishes = what === "the Lead finishing work";
    const task = answer ? "t-aside" : "t-council";
    const project = mock.project(mock.task(task).projectId);
    const lead = project.lead!;
    const accountId = answer ? mock.phase("t-aside-build")[0].run!.accountId : lead.accountId;
    const account = mock.world.accounts.find(({ id }) => id === accountId)!;
    if (price) Object.assign(account, { byUse: { mark: "m", number: 1 }, billed: "by_use", pays: "Paid by the minute." });
    // The stand-in has no model name. Only whether the tap starts it changes.
    if (finishes) Object.assign(lead, { accountId: "acc-demo", status: "working" });
    await orchard.open("tasks/t-guide");
    await page.getByRole("button", { name: "More about this task" }).click();
    const late = holdRequest(mock, "GET", price ? "/api/accounts" : "/api/projects");
    await tapRow(page.getByRole("menuitemradio", { name: "Urgent" }));
    await late.asked;
    await expect.poll(orchard.sent).toMatchObject([{ path: "/api/tasks/t-guide/priority" }]);
    await page.goto(`${orchard.url}#/tasks/${task}`);
    await page.getByRole("radio", { name: /Something else/ }).check();
    const words = page.getByLabel("Your answer in your own words");
    await words.fill(note);
    if (!answer) await page.getByText("Ask the Lead instead").click();
    const name = answer ? "Answer and continue" : "Ask the Lead";
    const button = page.getByRole("button", { name, exact: true });
    await expect(button).toBeDisabled();
    await rested(button);
    await sendAtOnce(page, undefined, { name, button: "Enter" });
    if (price) account.pays = "Paid by the hour.";
    else if (finishes) lead.status = "idle";
    else mock.pause(project.id);
    late.release();
    await expect(page.locator("body")).toHaveAttribute("data-pressed", name + " off: false");
    await expect(page.getByText(NOTHING_SENT)).toBeVisible();
    await rested(button);
    await expect(words).toHaveValue(note);
    if (price) await expect(page.getByText("Paid by the hour.")).toBeVisible();
    expect(orchard.sent()).toHaveLength(1);
    await button.press("Enter");
    const body = answer ? { note, continues: price ? { accountId } : { pause: 1 } } : { working: false, accountId: lead.accountId, ...(!price && !finishes && { pause: 1 }) };
    await expect.poll(() => orchard.sent().slice(1)).toMatchObject([{ body }]);
  });
}

test("Answer waits when the account loads and the owner now has to continue Build themselves", async ({ page, orchard }) => {
  const late = Promise.withResolvers<void>();
  orchard.mock.world.accounts.find(({ id }) => id === "acc-codex")!.signedIn = "somebody-2";
  const name = "Answer";
  const button = page.getByRole("button", { name, exact: true });
  await withoutAccounts(page, orchard, "tasks/t-aside", page.getByRole("article"), late.promise);
  await page.getByRole("radio", { name: /For 30 days/ }).check();
  await expect(button).toBeEnabled();
  await rested(button);
  await sendAtOnce(page, "Then you continue Build yourself", { name, button: "Enter" });
  late.resolve();
  await expect(page.locator("body")).toHaveAttribute("data-pressed", name + " off: false");
  await expect(page.getByText(NOTHING_SENT)).toBeVisible();
  await rested(button);
  expect(orchard.sent()).toEqual([]);
  await button.press("Enter");
  await expect.poll(orchard.sent).toMatchObject([{ body: { responseId: "keep-2b" } }]);
  expect(orchard.sent()[0]!.body).not.toHaveProperty("continues");
});

test("Answer waits when the warning about missing merged code goes away", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [phase, task] = mock.phase("t-aside-build");
  const gone = "The merge is missing.";
  phase.startsWithout = { says: gone, asksFirst: true };
  await orchard.open("tasks/t-aside");
  await page.getByRole("radio", { name: /For 30 days/ }).check();
  await expect(page.getByText(gone)).toBeVisible();
  const name = "Answer and continue";
  const button = page.getByRole("button", { name });
  await rested(button);
  await sendAtOnce(page, { gone }, { name, button: "Enter" });
  delete phase.startsWithout;
  mock.changed([task.id]);
  await expect(page.locator("body")).toHaveAttribute("data-pressed", name + " off: false");
  await expect(page.getByText(NOTHING_SENT)).toBeVisible();
  await rested(button);
  expect(orchard.sent()).toEqual([]);
  await button.press("Enter");
  await expect.poll(orchard.sent).toMatchObject([{ body: { responseId: "keep-2b", continues: { accountId: "acc-codex" } } }]);
  expect(orchard.sent()[0]!.body.continues).not.toHaveProperty("without");
});

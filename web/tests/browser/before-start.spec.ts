// Guards tap, rights: a button that starts an agent waits until the owner could read who goes on
import { holds, sendAtOnce } from "./atOnce.ts";
import { expect, NOTHING_SENT, rested, test, withoutAccounts } from "./orchard.ts";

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
        await sendAtOnce(page, lead ? "on your Claude plan" : "on your ChatGPT plan", { name, button: by });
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

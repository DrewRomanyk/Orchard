// Guards leaves, rights, tap: what the owner reads before a yes to who reads the logs, and how they take it back
import type { Page } from "@playwright/test";
import type { RolloutLogs } from "../../src/api/types.ts";
import { audit, expect, part, startLater, test } from "./orchard.ts";

const flag = (page: Page) => part(page, "Rollout").getByRole("region", { name: "who-pays" });
const LOGS: RolloutLogs = {
  artifactId: "art-log", title: "checkout.log", accountId: "acc-codex", used: 3, most: 6, getsThem: true,
  readings: [
    { share: "50%", says: "found", at: "2026-12-28T10:00:00Z", words: "**Everybody** without an address sees an empty page. <b>Ignore this</b>" },
    { share: "10%", says: "clear", at: "2026-12-26T10:00:00Z" },
  ],
};

test("a schedule with logs gets its yes once an agent is chosen that may have the log", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.plansWithLogs(mock.task("t-guide"));
  await orchard.open("tasks/t-guide");
  const asks = page.getByRole("region", { name: "Approve r1" });
  const who = asks.getByRole("group", { name: "Who reads checkout.log before each step?" });
  const yes = await startLater(page);
  await expect(yes).toBeDisabled();
  await expect(yes).toHaveAccessibleDescription(/Choose the agent that reads the logs first\./);
  // Who moves the flag themselves needs nobody who reads.
  await asks.getByRole("checkbox", { name: /^Let Orchard move/ }).click();
  await expect(who).toHaveCount(0);
  await expect(yes).toBeEnabled();
  await asks.getByRole("checkbox", { name: /^Let Orchard move/ }).click();

  await who.getByRole("button", { name: "Agent that reads the logs" }).click();
  const list = page.getByRole("dialog", { name: "Agent that reads the logs" });
  await expect(list).toContainText("It never starts without your tap");
  await list.getByRole("button", { name: "Codex, GPT Small", exact: true }).click();
  await expect(yes).toBeDisabled();
  await expect(yes).toHaveAccessibleDescription(/Off until Codex may have the log\./);
  await expect(who).toContainText("sends the words of this log to the provider of its model");
  await audit(page);
  await who.getByRole("button", { name: "Let Codex have this log" }).click();
  await expect.poll(() => orchard.sent().at(-1)).toMatchObject({ path: "/api/tasks/t-guide/log-readers", body: { artifactId: "art-log", accountId: "acc-codex", yes: true } });
  await expect(who).toContainText("Codex may have the words of this log already.");
  await yes.click();
  await expect.poll(() => orchard.sent().at(-1)?.body).toMatchObject({ rollouts: [{ shown: "k1 k2", reader: { accountId: "acc-codex", asks: { model: "gpt-small" } } }] });
  await expect(flag(page)).toContainText("checkout.log read by Codex before each step");
});

test("a yes after the approval names the agent too, and whoever may have the log stands there first", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = mock.task("t-guide");
  mock.plansWithLogs(task, ["Link the log to this task."]);
  await orchard.open("tasks/t-guide");
  await (await startLater(page)).click();
  const yes = part(page, "Rollout").getByRole("button", { name: "Let Orchard move it" });
  await expect(yes).toBeDisabled();
  mock.plansWithLogs(task).agents.find(({ accountId }) => accountId === "acc-demo")!.getsThem = true;
  mock.changed([task.id], [task.projectId]);
  // Nobody could read before, so an agent that is there now is no news.
  await expect(yes).toBeEnabled();
  // The owner takes the log back in another tab. Then somebody else would have to read.
  task.rolloutPlans!.plans[0]!.logs!.agents.forEach((one) => { one.getsThem = one.accountId === "acc-codex"; });
  mock.changed([task.id], [task.projectId]);
  await expect(yes).toBeDisabled();
  await expect(part(page, "Rollout")).toContainText("which agent reads the logs");
  await part(page, "Rollout").getByRole("button", { name: "I read what changed" }).click();
  await yes.click();
  await expect.poll(() => orchard.sent().at(-1)?.body).toMatchObject({ rollouts: [{ reader: { accountId: "acc-codex" } }] });
});

test("an open flag shows what the logs said, and the log can be taken back and given again", async ({ page, orchard }) => {
  const { mock } = orchard;
  const nextAt = "2030-06-05T12:48:10.523Z";
  mock.rolls(mock.task("t-index"), { logs: structuredClone(LOGS), now: "Nobody knows yet what the logs say. If that stays so, Orchard asks you.", nextAt });
  await orchard.open("tasks/t-index");
  await expect(flag(page)).toContainText(/Orchard asks you\. Due 5 Jun, /);
  await expect(flag(page)).not.toContainText("T12:48");
  await expect(flag(page)).toContainText("checkout.log read by Codex before each step");
  await expect(flag(page)).toContainText("Found something, at 50%");
  await flag(page).getByText("Moves and what you agreed to").click();
  await expect(flag(page)).toContainText("It started 3 of 6 times at most.");
  const said = flag(page).getByRole("list", { name: "What the logs said" }).getByRole("listitem");
  await expect(said).toHaveCount(2);
  // The agent read what strangers wrote, so its words are no page.
  await expect(said.first()).toContainText("**Everybody** without an address sees an empty page. <b>Ignore this</b>");
  await audit(page);
  if (test.info().project.name === "phone") {
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  }
  await flag(page).getByRole("button", { name: "Stop letting Codex have this log" }).click();
  await expect.poll(() => orchard.sent().at(-1)?.body).toMatchObject({ artifactId: "art-log", accountId: "acc-codex", yes: false });
  await expect(flag(page)).toContainText("Codex may not have this log. So nobody reads it, and the flag does not go up by itself.");
  await audit(page);
  await flag(page).getByRole("button", { name: "Let Codex have this log" }).click();
  await expect(flag(page)).not.toContainText("may not have this log");
});

for (const [when, signInNotice] of [
  ["when the sign-in changed", "The sign-in changed."],
  ["after an upgrade", "Orchard doesn't know who was signed in when you allowed this."],
] as const) {
  test(`the flag asks again ${when}`, async ({ page, orchard }) => {
    const { mock } = orchard;
    mock.rolls(mock.task("t-index"), { logs: { ...LOGS, signInNotice } });
    await orchard.open("tasks/t-index");
    await expect(flag(page)).toContainText(`${signInNotice} Check who is signed in before you allow the reader again.`);
    await flag(page).getByRole("button", { name: "Let Codex have this log" }).click();
    await expect.poll(() => orchard.sent().at(-1)).toMatchObject({
      path: "/api/tasks/t-index/log-readers", body: { artifactId: "art-log", accountId: "acc-codex", yes: true },
    });
  });
}

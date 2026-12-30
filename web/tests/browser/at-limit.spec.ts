// Guards rights, tap: what goes on after a limit, and who pays, stands there before the tap
import type { Page } from "@playwright/test";
import type { AfterLimit } from "../../src/api/types.ts";
import type { Mock } from "../../mock/server.ts";
import { audit, dock, expect, takeRow, test } from "./orchard.ts";

const row = (page: Page, name: string) => page.getByRole("listitem").filter({ has: page.getByRole("heading", { name, exact: true, level: 2 }) });
const part = (page: Page, name: string) => row(page, name).getByRole("region", { name: "When its limit is reached" });
const change = (page: Page, name: string) => part(page, name).getByRole("button", { name: /^Change what follows/ });
const atLimit = (mock: Mock) => mock.posts.filter(({ path }) => path.endsWith("/at-limit")).map(({ body }) => body);

test("every account asks at its limit until the owner lets one go on, and that says who pays", async ({ page, orchard }) => {
  await orchard.open("accounts");
  const codex = part(page, "Codex");
  await expect(codex).toContainText("Waits until the reset, then asks you.");
  await change(page, "Codex").click();
  await expect(codex.getByRole("radio", { name: /^Wait until the reset/ })).toBeChecked();
  await audit(page);
  await codex.getByRole("radio", { name: /^Go on by itself at the reset/ }).check();
  await expect(codex).toContainText("With this you let Orchard start the next run without asking you, after the reset, with the same model, on your ChatGPT plan.");
  await expect(codex).toContainText("It ends if you change the account or turn off its automatic starts, or if somebody else signs in.");
  await expect(codex).not.toContainText("does not say who is signed in");
  await expect(codex, "although its row says that nobody knows it").toContainText("Orchard asks Codex who is signed in when you tap, and again right before each start.");
  await expect(codex.getByRole("button", { name: "Let it go on by itself" })).toHaveAccessibleDescription(/^With this you let Orchard start the next run/);
  await codex.getByRole("button", { name: "Let it go on by itself" }).click();
  await expect(codex).toContainText("Goes on by itself at the reset, with the same agent if that is possible.");
  expect(atLimit(orchard.mock)).toMatchObject([{ number: 0, holds: false, then: { step: "reset", accountId: "acc-codex" } }]);

  await codex.getByRole("radio", { name: /^Wait until the reset/ }).check();
  await codex.getByRole("button", { name: "Ask me first" }).click();
  await expect(codex).toContainText("Waits until the reset, then asks you.");
  expect(atLimit(orchard.mock)[1]).not.toHaveProperty("then");
});

test("a Claude plan is shown as locked with its reason, and has nothing to tap", async ({ page, orchard }) => {
  await orchard.open("accounts");
  const claude = part(page, "Claude Code");
  await expect(claude).toContainText("Waits until the reset, then asks you. That is fixed for a Claude plan. Anthropic's terms let another program go on by itself only with an API key.");
  await expect(claude.getByRole("button")).toHaveCount(0);
  await expect(part(page, "Antigravity")).toContainText("You can change this once you allow it without a limit.");
});

test("a lighter model has to be named first", async ({ page, orchard }) => {
  await orchard.open("accounts");
  const codex = part(page, "Codex");
  await change(page, "Codex").click();
  await codex.getByRole("radio", { name: /^Go on at once with a lighter model/ }).check();
  const go = codex.getByRole("button", { name: "Let it go on by itself" });
  await expect(go).toHaveAttribute("aria-disabled", "true");
  await expect(codex).toContainText("Choose the model first.");
  await expect(codex).toContainText("It cannot take over the thread. A new agent gets the brief and what was saved. Later steps");
  await codex.getByRole("button", { name: /^Lighter model: / }).click();
  const open = page.getByRole("dialog", { name: "Lighter model" });
  await expect(open.getByRole("button", { name: /Opus/ })).toHaveCount(0);
  await takeRow(open.locator("[data-row]").filter({ hasText: "GPT Small" }).last());
  await expect(codex).toContainText(/at once, with\s+Codex, gpt-small, on your ChatGPT plan/);
  await expect(codex).toContainText("Orchard still asks you if it cannot tell when the limit resets, or if the next agent reaches a limit too. It ends if you change the account or turn off its automatic starts, if the model is not listed any more, or if somebody else signs in.");
  await audit(page);
  await go.click();
  await expect(codex).toContainText(/Goes on at once with\s+Codex, gpt-small, on your ChatGPT plan\./);
  expect(atLimit(orchard.mock)).toMatchObject([{ then: { step: "lighter", accountId: "acc-codex", asks: { model: "gpt-small" } } }]);
});

test("a backup is another company’s, starts anew there, and a Claude plan waits for a tap", async ({ page, orchard }) => {
  const second = { ...orchard.mock.world.accounts[0]!, id: "acc-second", name: "Second Codex" };
  orchard.mock.world.accounts.push(second);
  await orchard.open("accounts");
  const codex = part(page, "Codex");
  await change(page, "Codex").click();
  await expect(codex).toContainText("It cannot take over the thread. A new agent gets the brief and what was saved.");
  await expect(codex).toContainText("Not Second Codex: It is a plan of the same company.");
  await codex.getByRole("radio", { name: /^Go on with a backup account/ }).check();
  await expect(codex).toContainText("Choose the backup first.");
  await codex.getByRole("button", { name: "Backup account: Choose a backup" }).click();
  const open = page.getByRole("dialog", { name: "Backup account" });
  await expect(open.locator("[data-row]").filter({ hasText: "GPT" })).toHaveCount(0);
  await takeRow(open.locator("[data-row]").filter({ hasText: "Opus" }).last());
  await expect(codex).toContainText("Orchard starts nothing there by itself. It asks you to go on with");
  await expect(codex, "whose own automatic starts do not matter").toContainText("or turn off the automatic starts of Codex, if the model");
  await expect(codex).toContainText("or if the next agent reaches a limit too, it asks you without proposing this backup.");
  await expect(codex, "a tap asks nobody about the first account").toContainText("Orchard asks Codex who is signed in when you tap here.");
  await codex.getByRole("button", { name: "Use this backup" }).click();
  await expect(codex).toContainText(/Asks you to go on with\s+Claude Code, Opus 9, on your Claude plan\./);
  expect(atLimit(orchard.mock)).toMatchObject([{ then: { step: "backup", accountId: "acc-claude", asks: { model: "claude-opus-9" }, theirs: "somebody-1" } }]);
  await expect(row(page, "Claude Code"), "nothing starts there by itself").not.toContainText("goes on by itself with work");
});

test("a backup that starts by itself says so at its own account", async ({ page, orchard }) => {
  await orchard.open("accounts");
  await change(page, "Codex").click();
  await part(page, "Codex").getByRole("radio", { name: /^Go on with a backup account/ }).check();
  await part(page, "Codex").getByRole("button", { name: "Backup account: Choose a backup" }).click();
  await takeRow(page.getByRole("dialog", { name: "Backup account" }).locator("[data-row]").filter({ hasText: "Stand-in" }).last());
  await part(page, "Codex").getByRole("button", { name: "Let it go on by itself" }).click();
  await expect(row(page, "Stand-in")).toContainText("It also goes on by itself with work that reached the limit of Codex, as you chose there.");
  await expect(row(page, "Claude Code")).not.toContainText("goes on by itself with work");
});

test("a choice that ended says why, and another person is read first", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("accounts");
  const demo = part(page, "Stand-in");
  await change(page, "Stand-in").click();
  await demo.getByRole("radio", { name: /^Go on by itself/ }).check();
  mock.world.accounts.find(({ id }) => id === "acc-demo")!.signedIn = "somebody-2";
  mock.changed();
  await expect(demo).toContainText("who is signed in to Stand-in");
  expect(atLimit(mock)).toEqual([]);
  await page.reload();
  await change(page, "Stand-in").click();
  await demo.getByRole("radio", { name: /^Go on by itself/ }).check();
  await demo.getByRole("button", { name: "Let it go on by itself" }).click();
  await expect(demo).toContainText("Goes on by itself at the reset");
  await row(page, "Stand-in").getByRole("button", { name: "Turn off automatic starts" }).click();
  // Now the account as a whole asks.
  await expect(demo).toContainText("You can change this once you allow it without a limit.");
  await row(page, "Stand-in").getByRole("button", { name: "Allow without a limit" }).click();
  await expect(demo).toContainText("Waits until the reset, then asks you. What you chose for this limit ended, because you turned off automatic starts for an account in your choice.");
});

const after = (more: Partial<AfterLimit>): AfterLimit => ({ generation: 1, next: "goes_on", step: "reset", accountId: "acc-codex", guessed: false, ...more });

test("the task says what happens next and when, and the owner can be asked instead", async ({ page, orchard }) => {
  const [phase] = orchard.mock.phase("t-drafts-build");
  phase.sameAgent = { phaseId: phase.id, generation: 1, model: "gpt-large" };
  phase.afterLimit = after({ at: new Date(Date.now() + 3 * 3_600_000).toISOString() });
  await orchard.open("tasks/t-drafts");
  const next = page.getByRole("region", { name: "Continue Build" });
  await expect(next.getByRole("heading")).toHaveText(/^Goes on at .*\d.* with\s+Codex, gpt-large, on your ChatGPT plan$/);
  await expect(next).not.toContainText("Usage limit reached");
  await expect(next.getByRole("button")).toHaveCount(1);
  await audit(page);
  await next.getByRole("button", { name: "Ask me instead" }).click();
  await expect(next).toContainText("Orchard asks you, because you wanted that.");
  await expect(dock(page).getByRole("button", { name: "Continue with Codex" })).toBeVisible();
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/phases/t-drafts-build/ask-at-limit", body: { generation: 1 } });
});

test("what is in the way is said, and a backup on a Claude plan is ready for the tap", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [phase] = mock.phase("t-drafts-build");
  phase.afterLimit = after({ step: "lighter", asks: { model: "gpt-small" }, stuck: "Codex is not signed in." });
  await orchard.open("tasks/t-drafts");
  const next = page.getByRole("region", { name: "Continue Build" });
  await expect(next).toContainText(/Orchard could not go on yet with\s+Codex, gpt-small, on your ChatGPT plan: Codex is not signed in\. It tries again by itself\./);
  await expect(next.getByRole("button", { name: "Stop trying" })).toBeVisible();
  // The tap goes on with what they chose for the limit.
  await expect(next.getByRole("button", { name: "Agent and model: Codex, GPT Small" })).toBeVisible();

  phase.afterLimit = after({ next: "taps", step: "backup", accountId: "acc-claude", asks: { model: "claude-opus-9" } });
  mock.changed();
  await page.reload();
  await expect(next).toContainText("You chose Claude Code as the backup for this limit. It starts only when you tap.");
  await expect(next.getByRole("button", { name: "Agent and model: Claude Code, Opus 9" })).toBeVisible();
  await expect(dock(page).getByRole("button", { name: "Continue with Claude Code" })).toBeVisible();
  await expect(next.getByRole("button", { name: "Ask me instead" })).toHaveCount(0);
  await orchard.open("needs-you");
  await expect(page.getByRole("main")).toContainText("Codex is at its limit. Claude Code, your backup, waits for your tap.");
});

test("where a start needs a person, the agent that they chose for the limit is ready, with the way to the setting", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [phase, task] = mock.phase("t-drafts-build");
  const says = "Starting an agent always needs a person in this space.";
  phase.afterLimit = after({ next: "taps", step: "lighter", asks: { model: "gpt-small" }, says });
  task.kept = [{ action: "start", says, level: "space" }];
  await orchard.open("tasks/t-drafts");
  const next = page.getByRole("region", { name: "Continue Build" });
  await expect(next).toContainText(says);
  await expect(next).not.toContainText("as the backup for this limit");
  await expect(next.getByRole("button", { name: "Agent and model: Codex, GPT Small" })).toBeVisible();
  await expect(next.getByRole("link", { name: "Change this setting" })).toHaveAttribute("href", /settings\/person/);
  await orchard.open("needs-you");
  await expect(page.getByRole("main")).toContainText(`Codex is at its limit. ${says}`);
});

test("that a backup is paid by use stands in the one line about what happens next", async ({ page, orchard }) => {
  const pays = "By use, whoever gets the bill of gateway.example. Orchard does not count it.";
  orchard.mock.world.accounts.push({ ...orchard.mock.world.accounts[0]!, id: "acc-paid", name: "Paid", pays, billed: "by_use", byUse: { mark: "m", number: 1 } });
  const [phase] = orchard.mock.phase("t-drafts-build");
  phase.afterLimit = after({ step: "backup", accountId: "acc-paid", asks: { model: "gpt-small" } });
  await orchard.open("tasks/t-drafts");
  const next = page.getByRole("region", { name: "Continue Build" });
  await expect(next.getByRole("heading")).toHaveText(/^Goes on in a moment with\s+Paid · gpt-small, paid by use$/);
  await expect(page.getByRole("main")).toContainText("It goes on by itself with Paid.");
  await audit(page);
  // At such an account itself nobody can promise anything about a reset.
  await orchard.open("accounts");
  await expect(part(page, "Paid")).toContainText("Asks you at once. That is fixed for Codex paid by use, because it never says for certain when a limit resets.");
  await expect(part(page, "Paid").getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Paid", exact: true }) })).toContainText(`Who pays${pays}`);
});

test("a plan that is used up is no failure, and everything else that failed says so", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("tasks/t-drafts");
  const next = page.getByRole("region", { name: "Continue Build" });
  await expect(next.getByRole("heading").first()).toHaveText("The last worker reached the limit of its account");
  const [phase] = mock.phase("t-drafts-build");
  delete phase.run!.atLimit;
  mock.changed();
  await expect(next.getByRole("heading").first()).toHaveText("The last worker failed");
});

test("by default nobody asks before the reset, and the owner can go on earlier", async ({ page, orchard }) => {
  const [phase] = orchard.mock.phase("t-drafts-build");
  phase.asksAt = new Date(Date.now() + 3 * 3_600_000).toISOString();
  await orchard.open("tasks/t-drafts");
  const next = page.getByRole("region", { name: "Continue Build" });
  await expect(next).toContainText(/Orchard asks you at .*\d.*, after the reset\. If you do not want to wait, continue with another account or model\./);
  await expect(dock(page).getByRole("button", { name: /^Continue with/ })).toBeVisible();
  await audit(page);
  delete phase.asksAt;
  phase.limitIsOver = true;
  orchard.mock.changed();
  await expect(next).toContainText("The limit has reset. You can continue now.");
  await expect(next).not.toContainText("Orchard asks you at");
  await orchard.open("needs-you");
  await expect(page.getByRole("main")).toContainText("The limit of Codex has reset. Continue when you want.");
});

test("a moment that nobody named is no promise", async ({ page, orchard }) => {
  const [phase] = orchard.mock.phase("t-drafts-build");
  phase.afterLimit = after({ at: new Date(Date.now() + 3 * 3_600_000).toISOString(), guessed: true });
  await orchard.open("tasks/t-drafts");
  await expect(page.getByRole("region", { name: "Continue Build" }).getByRole("heading")).toHaveText(/^Goes on with\s+Codex, .*, not before .*\d/);
});

test("the end of a pause says what goes on after a limit, and why not before", async ({ page, orchard }) => {
  const [phase, task] = orchard.mock.phase("t-drafts-build");
  orchard.mock.pause(task.projectId);
  phase.afterLimit = after({ at: new Date(Date.now() + 3 * 3_600_000).toISOString() });
  await orchard.open("tasks/t-drafts");
  await expect(page.getByRole("region", { name: "Continue Build" }).getByRole("heading")).toHaveText(/^Goes on with\s+Codex, .*, once you resume this task, and not before .*\d/);
  const paused = page.getByRole("region", { name: /is paused$/ });
  await expect(paused).toContainText("Build reached a limit, and it then goes on with Codex, once it can.");
  await expect(paused).not.toContainText("That tap starts nothing.");
  // Nothing holds it back any more but the pause.
  phase.afterLimit = after({});
  orchard.mock.changed();
  await expect(paused).toContainText("Build reached a limit, and it then goes on with Codex.");
  await expect(paused).not.toContainText("That tap starts nothing.");
});

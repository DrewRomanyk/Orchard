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
  await expect(codex).toContainText("With this you let Orchard start the next run without asking you, after the reset, with");
  await expect(codex).toContainText("on your ChatGPT plan");
  await expect(codex).toContainText("runs as whoever that is then");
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
  await expect(claude).toContainText("Waits until the reset, then asks you. That is fixed, because work on a Claude plan never starts by itself. Anthropic’s terms allow that only in its own tools or with an API key.");
  await expect(claude.getByRole("button")).toHaveCount(0);
  await expect(part(page, "Antigravity")).toContainText("You did not decide yet what it may spend.");
});

test("a lighter model has to be named first", async ({ page, orchard }) => {
  await orchard.open("accounts");
  const codex = part(page, "Codex");
  await change(page, "Codex").click();
  await codex.getByRole("radio", { name: /^Go on at once with a lighter model/ }).check();
  const go = codex.getByRole("button", { name: "Let it go on by itself" });
  await expect(go).toHaveAttribute("aria-disabled", "true");
  await expect(codex).toContainText("Choose the model first.");
  await codex.getByRole("button", { name: /^Lighter model: / }).click();
  const open = page.getByRole("dialog", { name: "Lighter model" });
  await expect(open.getByRole("button", { name: /Opus/ })).toHaveCount(0);
  await takeRow(open.locator("[data-row]").filter({ hasText: "GPT Small" }).last());
  await expect(codex).toContainText(/at once, with\s+Codex, gpt-small, on your ChatGPT plan/);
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
  await expect(codex).toContainText("It cannot take over the conversation. A new agent gets the brief and what was saved.");
  await expect(codex).toContainText("Not Second Codex: It is a plan of the same company.");
  await codex.getByRole("radio", { name: /^Go on at once on a backup account/ }).check();
  await codex.getByRole("button", { name: /^Backup account: / }).click();
  const open = page.getByRole("dialog", { name: "Backup account" });
  await expect(open.locator("[data-row]").filter({ hasText: "GPT" })).toHaveCount(0);
  await takeRow(open.locator("[data-row]").filter({ hasText: "Opus" }).last());
  await expect(codex).toContainText("Orchard starts nothing there by itself. It asks you to go on with");
  await codex.getByRole("button", { name: "Use this backup" }).click();
  await expect(codex).toContainText(/Asks you to go on with\s+Claude Code, Opus 9, on your Claude plan\./);
  expect(atLimit(orchard.mock)).toMatchObject([{ then: { step: "backup", accountId: "acc-claude", asks: { model: "claude-opus-9" }, theirs: "somebody-1" } }]);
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
  await expect(demo).toContainText("You did not decide yet what it may spend.");
  await row(page, "Stand-in").getByRole("button", { name: "Allow without a limit" }).click();
  await expect(demo).toContainText("It asks you, because you took back what an account in it may spend.");
});

const after = (more: Partial<AfterLimit>): AfterLimit => ({ generation: 1, next: "goes_on", step: "reset", accountId: "acc-codex", ...more });

test("the task says what happens next and when, and the owner can be asked instead", async ({ page, orchard }) => {
  const [phase] = orchard.mock.phase("t-drafts-build");
  phase.sameAgent = { phaseId: phase.id, generation: 1, model: "gpt-large" };
  phase.afterLimit = after({ at: new Date(Date.now() + 3 * 3_600_000).toISOString() });
  await orchard.open("tasks/t-drafts");
  const next = page.getByRole("region", { name: "Continue Build" });
  await expect(next.getByRole("heading")).toHaveText(/^Goes on at .*\d.* with\s+Codex, gpt-large, on your ChatGPT plan$/);
  await expect(next.getByRole("button")).toHaveCount(1);
  await audit(page);
  await next.getByRole("button", { name: "Ask me instead" }).click();
  await expect(next).toContainText("It asks you, because you wanted that.");
  await expect(dock(page).getByRole("button", { name: "Continue with Codex" })).toBeVisible();
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/phases/t-drafts-build/ask-at-limit", body: { generation: 1 } });
});

test("what is in the way is said, and a backup on a Claude plan is ready for the tap", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [phase] = mock.phase("t-drafts-build");
  phase.afterLimit = after({ stuck: "Codex is not signed in." });
  await orchard.open("tasks/t-drafts");
  const next = page.getByRole("region", { name: "Continue Build" });
  await expect(next).toContainText("It could not go on yet: Codex is not signed in. Orchard tries again.");
  await expect(next.getByRole("button", { name: "Ask me instead" })).toBeVisible();

  phase.afterLimit = after({ next: "taps", step: "backup", accountId: "acc-claude", asks: { model: "claude-opus-9" } });
  mock.changed();
  await page.reload();
  await expect(next).toContainText("You chose Claude Code for this. Nothing starts there without your tap.");
  await expect(next.getByRole("button", { name: "Agent and model: Claude Code, Opus 9" })).toBeVisible();
  await expect(dock(page).getByRole("button", { name: "Continue with Claude Code" })).toBeVisible();
  await expect(next.getByRole("button", { name: "Ask me instead" })).toHaveCount(0);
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

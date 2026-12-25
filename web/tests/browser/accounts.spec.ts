import type { Account } from "../../src/api/types.ts";
import { audit, expect, test } from "./orchard.ts";

test("the page says how to pay by use, and an account that is gone only says that", async ({ page, orchard }) => {
  const why = "It was not among your accounts when Orchard started.";
  orchard.mock.world.accounts.push({
    id: "by-use-0123456789ab", name: "Old work", kind: "codex", available: false, why, budget: "not_set", starts: "ask", pays: "", reach: "",
  });
  await orchard.open("accounts");
  await expect(page.getByText("target/release/orchard account add")).toBeVisible();
  const gone = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Old work" }) });
  await expect(gone).toContainText(why);
  await expect(gone).not.toContainText("Who pays");
  await expect(gone.getByRole("button", { name: "Allow without a limit" })).toHaveCount(0);
  await expect(page.getByText("Who pays").first()).toBeVisible();
  await audit(page);
});

test("an account that is paid by use starts by itself only after the owner allowed that, and says what is missing", async ({ page, orchard }) => {
  const account: Account = {
    id: "by-use-0123456789ab", name: "Work", kind: "claude", available: true, budget: "not_set", starts: "ask", byUse: { mark: "m1", number: 0 },
    pays: "By use, whoever gets the bill of https://gateway.example.", reach: "Its own copy of the repository.",
  };
  orchard.mock.world.accounts.push(account);
  await orchard.open("accounts");
  const row = (name: string) => page.getByRole("listitem").filter({ has: page.getByRole("heading", { name, exact: true }) });
  const work = row("Work");
  await expect(work).toContainText("Each run costs money, and Orchard does not count it.");
  await expect(work).toContainText("Nothing would start by itself yet, because you did not allow this account without a limit.");
  await expect(row("Claude Code").getByRole("button", { name: "Let it start by itself" })).toHaveCount(0);
  await expect(row("Codex").getByRole("button", { name: "Ask me first again" })).toHaveCount(0);
  await audit(page);

  // Other settings than those on screen: the owner reads first.
  account.byUse = { mark: "m2", number: 1 };
  orchard.mock.changed();
  await expect(work).toContainText("the settings of the account");
  await page.reload();
  await work.getByRole("button", { name: "Let it start by itself" }).click();
  await expect(work).toContainText("You let this account start by itself.");
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/accounts/by-use-0123456789ab/starts", body: { starts: "balanced", byUse: { mark: "m2", number: 1 } } });
  await expect(work).toContainText("Nothing starts by itself yet");
  await work.getByRole("button", { name: "Allow without a limit" }).click();
  await expect(work).not.toContainText("Nothing starts by itself yet");
  await work.getByRole("button", { name: "Ask me first again" }).click();
  await expect(work).toContainText("This account asks you first.");

  // The project's own yes can be given before, and says what else it needs.
  await orchard.open("projects/prj-pack");
  await page.getByRole("button", { name: "Change the Lead" }).click();
  await page.getByRole("radio", { name: /Work/ }).check();
  await page.getByRole("checkbox", { name: "A worker’s question may start the Lead" }).check();
  await expect(page.getByText("This account asks you first, so the Lead will not start by itself until you allow that for the account too.")).toBeVisible();
  await audit(page);
  await page.getByRole("button", { name: "Save and let questions start it" }).click();
  const lead = page.getByRole("region", { name: "Project Lead" });
  await expect(lead).toContainText("Only when you tap, until you allow it for the account too");
  await expect(lead).not.toContainText("By itself, when a worker asks");
  account.starts = "balanced";
  orchard.mock.changed();
  await expect(lead).toContainText("By itself, when a worker asks");
});

test("an account shows which models its tool offers, and nobody asks before that is opened", async ({ page, orchard }) => {
  await orchard.open("accounts");
  const row = (name: string) => page.getByRole("listitem").filter({ has: page.getByRole("heading", { name, exact: true }) });
  const claude = row("Claude Code");
  await expect(claude.getByText("Models")).toBeVisible();
  expect(orchard.mock.askedForModels).toBe(0);
  await claude.getByText("Models").click();
  await expect(claude).toContainText("Opus opus, now claude-opus-9");
  await expect(claude).toContainText("Effort: low, medium, high, max");
  await expect(claude).toContainText("claude-haiku-9No choice of effort");
  await audit(page);
  // A script asks no model, and a tool that is signed out has nothing to say.
  await expect(row("Stand-in").getByText("Models")).toHaveCount(0);
  await expect(row("Antigravity").getByText("Models")).toHaveCount(0);

  orchard.mock.offers.delete("acc-codex");
  await row("Codex").getByText("Models").click();
  await expect(row("Codex")).toContainText("Codex does not say which models it has.");
});

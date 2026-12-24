import { audit, expect, test } from "./orchard.ts";

test("the page says how to pay by use, and an account that is gone only says that", async ({ page, orchard }) => {
  const why = "It was not among your accounts when Orchard started.";
  orchard.mock.world.accounts.push({
    id: "by-use-0123456789ab", name: "Old work", kind: "codex", available: false, why, budget: "not_set", starts: "ask", pays: "", reach: "",
  });
  await orchard.open("accounts");
  await expect(page.getByText("orchard account add")).toBeVisible();
  const gone = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Old work" }) });
  await expect(gone).toContainText(why);
  await expect(gone).not.toContainText("Who pays");
  await expect(gone.getByRole("button", { name: "Allow without a limit" })).toHaveCount(0);
  await expect(page.getByText("Who pays").first()).toBeVisible();
  await audit(page);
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

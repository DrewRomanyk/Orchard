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

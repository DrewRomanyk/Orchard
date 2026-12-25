import { expect, test } from "./orchard.ts";

test("the owner says what is different for them, and takes all of it away", async ({ page, orchard }) => {
  await orchard.open("kinds");
  const card = page.getByRole("article", { name: /Local flagd flag/ });
  await card.getByRole("button", { name: "Let Orchard run “Local flagd flag”" }).click();
  const open = () => card.getByText("What is different for you").first().click();
  await open();
  await expect(card.getByText("Nothing is. You use this kind as it came.")).toBeVisible();
  const text = card.getByLabel("The whole text");
  const look = card.getByRole("button", { name: "See what would change" });
  const mine = (action: string) => JSON.stringify({ format: 1, kind: "orchard/flag-file", defaults: { actions: { [action]: { title: "Turn it" } } } });

  await text.fill(mine("jump"));
  await look.click();
  await expect(card.getByRole("alert")).toContainText("The kind has no action `jump`");
  await text.fill(mine("switch"));
  await look.click();
  await expect(card.getByRole("region", { name: "What would change" })).toContainText("“Switch the flag” is called “Turn it”.");
  const now = card.getByRole("region", { name: "What is different for you now" });
  await expect(now).toBeHidden();
  await card.getByRole("button", { name: "Use this from now on" }).click();
  await expect(now).toContainText("“Switch the flag” is called “Turn it”.");

  await page.reload();
  await open();
  await expect(text).toHaveValue(mine("switch"));
  await card.getByRole("button", { name: "Take all of it away…" }).click();
  await expect(card.getByRole("region", { name: "What would change" })).toContainText("Then “Local flagd flag” is as it came.");
  await card.getByRole("button", { name: "Take all of it away", exact: true }).click();
  await expect(card.getByText("Nothing is. You use this kind as it came.")).toBeVisible();
});

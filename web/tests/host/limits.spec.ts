// Guards nothing
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./orchard.ts";

test("readings show what is known and hiding them stays in this browser", async ({ page, orchard, browser }) => {
  writeFileSync(join(orchard.dir, "scripts", "left"), JSON.stringify([
    { key: "weekly", name: "Weekly", of: "Large models", used: 89, total: 100, unit: "%" },
    { key: "calls", name: "Daily", of: "All models", used: 0, total: 100, unit: "requests", resets: 4102444800 },
    { key: "unknown" },
  ]));
  await orchard.open("accounts");
  const row = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Stand-in", exact: true }) });
  const words = "Weekly · Large models · 89% used";
  await expect(row).toContainText(words);
  await expect(row).toContainText("Daily · All models · 0 of 100 requests used · Starts again");
  await expect(row).toContainText("Unknown · Unknown · Used Unknown · Total Unknown · Unit Unknown");
  await expect(row).toContainText("Starts again · Unknown");
  await expect(row.getByRole("meter")).toHaveCount(0);
  const tab = await page.context().newPage();
  await tab.goto(page.url());
  await expect(tab.getByText(words)).toBeVisible();
  for (const name of ["Weekly · Large models", "Daily · All models", "Unknown · Unknown"]) {
    await row.getByRole("button", { name: "Hide " + name }).click();
  }
  await expect(tab.getByText("3 hidden")).toBeVisible();
  await tab.close();
  await page.reload();
  await expect(row).not.toContainText(words);
  await row.getByText("3 hidden").click();
  const other = await browser.newPage();
  try {
    await other.goto(await orchard.link());
    await expect(other.locator("#main")).toBeVisible();
    await other.goto(page.url());
    await expect(other.getByText(words)).toBeVisible();
  } finally {
    await other.close();
  }
  await row.getByRole("button", { name: "Show Weekly · Large models" }).click();
  await expect(row).toContainText(words);
  await expect(row.getByText("2 hidden")).toBeVisible();
});

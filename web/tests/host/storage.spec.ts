// Guards tap, data: one tap clears what a command brings back, and leaves what the owner put there
import { useRepository } from "../browser/orchard.ts";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./orchard.ts";

// The page "Storage" against the real Host and real files: what it counts, what one tap takes, and what stays.

test("one tap clears the downloads that a command brings back, and leaves those that somebody put there", async ({ page, orchard }) => {
  await orchard.open("projects/new");
  await useRepository(page);
  await page.getByLabel("Repository folder").fill(orchard.repo);
  await page.getByLabel("Name", { exact: true }).fill("Bells");
  await page.getByRole("button", { name: "Add project" }).click();
  await expect(page.locator("h1")).toHaveText("Bells");
  const id = /projects\/([^/?]+)/.exec(page.url())![1]!;
  const prepared = join(orchard.dir, "data/prepared");
  for (const folder of [`${id}/orchard`, `${id}/bun`, "by-hand"]) mkdirSync(join(prepared, folder), { recursive: true });
  writeFileSync(join(prepared, id, "orchard/bun.lock"), "0".repeat(40));
  writeFileSync(join(prepared, id, "bun/large"), Buffer.alloc(3_000_000, 7));
  writeFileSync(join(prepared, "by-hand/large"), Buffer.alloc(2_000_000, 7));

  await page.goto(`${orchard.url}#/settings/storage`);
  await expect(page.getByText(/^Orchard uses \d/)).toBeVisible();
  const clear = page.getByRole("region", { name: "Clear up" });
  await clear.getByRole("button", { name: "Clear up to 3 MB…" }).click();
  const question = page.getByRole("dialog", { name: "Clear up to 3 MB?" });
  await expect(question.getByRole("listitem")).toHaveText(["Bells3 MB"]);
  await question.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(clear.getByRole("status")).toContainText("Nothing can be cleared now. Cleared up to 3 MB");
  expect(existsSync(join(prepared, id, "bun"))).toBe(false);
  expect(existsSync(join(prepared, "by-hand/large"))).toBe(true);
});

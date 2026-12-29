// Guards nothing
import { expect, test } from "./orchard.ts";
test("fails to try what is kept", async ({ page, orchard }) => {
  await orchard.open();
  await expect(page.locator("#nowhere")).toBeVisible({ timeout: 500 });
});

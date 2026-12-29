// Guards leaves: the Host's policy holds for every component
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "./orchard.ts";

const web = fileURLToPath(new URL("../../.components", import.meta.url));
test.use({ web });

// The fixture fails on anything that the Host's policy refuses.
test("every component opens under the policy of the real Host", async ({ page, orchard }) => {
  expect(existsSync(web), "web/.components is not there. `pnpm --dir web built` makes it").toBe(true);
  await page.goto(orchard.url);
  for (const [role, name, opened] of [
    ["button", "Task", "menu"], ["button", "Search ⌘K", "dialog"], ["button", "Send it back", "dialog"],
  ] as const) {
    await page.getByRole(role, { name, exact: true }).click();
    await expect(page.getByRole(opened)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole(opened)).toHaveCount(0);
  }
  await page.getByRole("button", { name: "Below" }).focus();
  await page.getByRole("button", { name: /^Done/ }).click();
  await expect(page.getByText("Twelve finished tasks.")).toBeVisible();
});

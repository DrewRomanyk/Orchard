import { fileURLToPath } from "node:url";
import { expect } from "@playwright/test";
import { test } from "./real.ts";

test.use({ web: fileURLToPath(new URL("../../.components", import.meta.url)) });

// The fixture fails on anything that the Host's policy refuses.
test("every component opens under the policy of the real Host", async ({ page, real }) => {
  await page.goto(real.url);
  for (const [role, name, opened] of [
    ["button", "Task", "menu"], ["combobox", "Project", "listbox"], ["button", "Search ⌘K", "dialog"], ["button", "Send it back", "dialog"],
  ] as const) {
    await page.getByRole(role, { name, exact: true }).click();
    await expect(page.getByRole(opened)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole(opened)).toHaveCount(0);
  }
  await page.getByRole("button", { name: "Below" }).focus();
  await page.getByRole("tab", { name: "Log" }).click();
  await expect(page.getByText("What the worker said.")).toBeVisible();
});

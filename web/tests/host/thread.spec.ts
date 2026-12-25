import { expect } from "@playwright/test";
import { test } from "./real.ts";

test("the owner asks something without any project, reads the answer and asks on", async ({ page, real }) => {
  await page.goto(real.link);
  await expect(page.locator("#main")).toBeVisible();
  await page.goto(`${real.url}#/threads/new`);
  await page.getByLabel("What do you want to think over?").fill("Why is the export slow?\nIt was fast.");
  await page.getByRole("radio", { name: /Stand-in/ }).check();
  await expect(page.getByText("Only the folder that Orchard gives it")).toBeVisible();
  await page.getByRole("button", { name: "Send and start" }).click();
  await expect(page.locator("h1")).toHaveText("Why is the export slow?");
  const talk = page.getByRole("log", { name: "What you and the agent wrote" });
  await expect(talk.getByText("The cache is missing.")).toBeVisible();
  await expect(page.getByText("Not at work. Last on Stand-in.")).toBeVisible();

  await page.getByRole("textbox", { name: "Write back" }).fill("How much is it?");
  await page.getByRole("button", { name: "Send and start" }).click();
  await expect(talk.getByText("One line is enough.")).toBeVisible();
  await expect(talk.getByText("Answered.")).toHaveCount(2);

  // The page showed both answers, so none of them is new.
  await page.goto(`${real.url}#/threads`);
  const row = page.getByRole("main").getByRole("link", { name: /^Why is the export slow\?/ });
  await expect(row).toBeVisible();
  await expect(row).not.toContainText("New answer");
  await page.goto(`${real.url}#/needs-you`);
  await expect(page.locator("h1")).toHaveText(/Nothing needs you/);
});

import { needsYou } from "../browser/orchard.ts";
import { expect, test } from "./orchard.ts";

// Home against the real Host: its order, one answer in a row, and what the owner said about priorities.

test.use({ prepared: true });

test("the owner answers in the row, and the Host keeps the order and the priorities they chose", async ({ page, orchard }) => {
  const rows = page.getByRole("table", { name: "Needs you" }).getByRole("row");
  const names = () => rows.getByRole("link").allTextContents();
  await orchard.open("home");
  await needsYou(page, 4);
  const last = (await names()).at(-1)!;

  // What is urgent stands first, and only its own menu says that nobody else gave it that.
  await rows.last().getByRole("link").click();
  if (page.url().includes("panel=")) await page.getByRole("link", { name: "Open the whole task" }).click();
  await page.getByRole("main").getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitemradio", { name: "Urgent" }).click();
  await page.goto(`${orchard.url}#/home`);
  await expect(rows.nth(1)).toContainText("Urgent");
  await expect.poll(async () => (await names())[0]).toBe(last);

  await page.getByRole("button", { name: "Order: What blocks others first" }).click();
  await page.getByRole("menuitemradio", { name: "Oldest first" }).click();
  await expect.poll(async () => (await names()).at(-1)).toBe(last);
  await page.reload();
  await expect(page.getByRole("button", { name: "Order: Oldest first" })).toBeVisible();

  const question = rows.filter({ hasText: "Question: " });
  // The Lead passed it up. What it says about it stands there too, and so does all else that the answer rests on.
  for (const words of ["“The design says nothing about that. A class costs €24.”", "The Lead says: “This changes what a member pays, so it is yours.”", "No money back: Easy to explain", "If nobody answers: “The phase waits.”"]) await expect(question).toContainText(words);
  const answer = question.getByRole("button", { name: /^Credit for another class.*suggested$/ });
  const words = (await answer.textContent())!.replace(", suggested", "");
  await answer.click();
  await expect(question.getByRole("status")).toHaveText(`“${words}”`);
  await page.reload();
  await expect(question).toHaveCount(0);
});

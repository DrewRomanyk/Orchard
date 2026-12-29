// Guards tap: an answer in the row goes to its own question
import { needsYou, tapRow } from "../browser/orchard.ts";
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
  if (page.url().includes("panel=")) await page.getByRole("link", { name: "Open task" }).click();
  await page.getByRole("button", { name: "More about this task" }).click();
  await tapRow(page.getByRole("menuitemradio", { name: "Urgent" }));
  await page.goto(`${orchard.url}#/home`);
  await expect(rows.nth(1)).toContainText("Urgent");
  await expect.poll(async () => (await names())[0]).toBe(last);

  await page.getByRole("button", { name: "Order: What blocks others first" }).click();
  await tapRow(page.getByRole("menuitemradio", { name: "Oldest first" }));
  await expect.poll(async () => (await names()).at(-1)).toBe(last);
  await page.reload();
  await expect(page.getByRole("button", { name: "Order: Oldest first" })).toBeVisible();

  const question = rows.filter({ hasText: "Question: " });
  // The Lead passed it up. What it says about it stands there too, and so does all else that the answer rests on.
  for (const words of ["“A class costs €24.”", "The Lead says: “This changes what a member pays, so it is yours.”", "No money back: Easy to explain"]) await expect(question).toContainText(words);
  const answer = question.getByRole("button", { name: /^Credit for another class.*suggested$/ });
  const words = (await answer.textContent())!.replace(", suggested", "");
  // The same tap lets the worker go on, so its row says who that is and what it costs.
  await expect(question).toContainText(/Then .+ goes on with .+, which costs nothing\./);
  const [, asked] = /panel=phase\.([^.]+)/.exec((await question.getByRole("link").getAttribute("href"))!)!;
  await answer.click();
  await expect(question.getByRole("status")).toHaveText(new RegExp(`^“${words}”\\. .+ goes on\\.$`));
  await page.reload();
  await expect(question).toHaveCount(0);
  // Nothing asks for the start a second time.
  await expect(rows.filter({ hasText: "Continue" }).locator(`a[href*="${asked}"]`)).toHaveCount(0);
});

test("fails to try what is kept", async ({ page, orchard }) => {
  await orchard.open("home");
  await expect(page.locator("#nowhere")).toBeVisible({ timeout: 500 });
});

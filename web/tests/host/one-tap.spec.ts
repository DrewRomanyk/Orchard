// Guards tap: words that ask for changes start the same phase again
import { dock, step } from "../browser/orchard.ts";
import { expect, test } from "./orchard.ts";

test.use({ prepared: true });

test("words that ask for changes go back with the result, and the worker goes on without another tap", async ({ page, orchard }) => {
  await orchard.open("needs-you");
  await page.getByRole("main").getByRole("link", { name: "Result:" }).click();
  await page.getByRole("link", { name: "Open task" }).click();
  await dock(page).getByRole("button", { name: "Ask for changes" }).click();
  await dock(page).getByRole("textbox").fill("Say the hours in words too.");
  await dock(page).getByRole("button", { name: "Ask for changes" }).click();

  // The stand-in can be done before one looks, so its next result counts too.
  await expect(page.getByRole("region", { name: /^(Stand-in at work on Implement since|Result of Implement)/ })).toBeVisible();
  await expect(step(page, "Implement")).toHaveText(/, now$/);
  // The last result looks the same until the tap arrived.
  const results = () => orchard.sent().filter(({ path }) => path.endsWith("/result"));
  await expect.poll(() => results().length).toBeGreaterThan(0);
  const [back, ...more] = results();
  expect(more).toEqual([]);
  expect(back!.body).toMatchObject({ decision: "send_back", note: "Say the hours in words too.", continues: { accountId: "stand-in" } });
  expect(orchard.sent().filter(({ path }) => path.endsWith("/continue")), "nobody taps Continue").toEqual([]);
  await page.getByRole("link", { name: "About this task" }).click();
  await expect(page.getByText(/^\d workers so far$/)).toBeVisible();
});

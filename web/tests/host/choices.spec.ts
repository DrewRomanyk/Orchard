import { choices, takeRow } from "../browser/orchard.ts";
import { expect, test } from "./orchard.ts";

test.use({ prepared: true });

const [ONE, OTHER] = ["Name classes so that beginners find theirs", "Open on the gym somebody chose last"];
const WAIT = "Let it wait for another task…";

test("one tap lets a task wait, and the Host says of the other one why it cannot wait in turn", async ({ page, orchard }) => {
  const open = async (title: string) => {
    await page.goto(`${orchard.url}#/work`);
    await page.getByRole("main").getByRole("link", { name: title }).first().click();
    await expect(page.locator("h1")).toHaveText(title);
  };
  await orchard.open("work");
  await open(ONE);
  let menu = await choices(page, WAIT);
  await takeRow(menu.getByRole("option", { name: OTHER }));
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Waits for this" })).toContainText(`until “${OTHER}” is merged`);
  const sent = orchard.sent().filter(({ path }) => path.endsWith("/waits"));
  expect(sent).toHaveLength(1);
  expect(sent[0]!.body).toMatchObject({ waits: [{ until: "merged" }] });

  menu = await choices(page, WAIT);
  await expect(menu.getByRole("option", { name: OTHER })).toContainText("This task waits for it already.");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);

  await open(OTHER);
  menu = await choices(page, WAIT);
  const circle = menu.getByRole("option", { name: ONE });
  await expect(circle).toContainText("It waits for this task, so both would wait for ever.");
  await expect(circle).toHaveAttribute("aria-disabled", "true");
});

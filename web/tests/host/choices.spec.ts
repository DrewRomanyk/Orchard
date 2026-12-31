// Guards tap: one tap sets the wait that it says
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
  await page.route("**/api/tasks/*/waits", async route => {
    if (route.request().method() === "GET") await new Promise(done => setTimeout(done, 800));
    await route.continue();
  });
  let menu = await choices(page, WAIT);
  // A late list can stand still while it still refuses a tap meant for what was there before.
  const ready = menu.locator("[data-slot=command-list]:not([data-moved])");
  await takeRow(ready.getByRole("option", { name: OTHER }));
  console.log("List refused the tap", await page.getByText("The list had just moved, so nothing was sent.").count(), "writes", orchard.sent().filter(one => one.path.endsWith("/waits")).length);
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole("main")).toContainText(`Writing the brief waits until “${OTHER}” is merged.`);
  const sent = orchard.sent().filter(({ path }) => path.endsWith("/waits"));
  expect(sent).toHaveLength(1);
  expect(sent[0]!.body).toMatchObject({ waits: [{ until: "merged" }] });

  await open(OTHER);
  menu = await choices(page, WAIT);
  const circle = menu.getByRole("option", { name: ONE });
  await expect(circle).toContainText("It waits for this task, so both would wait for ever.");
  await expect(circle).toHaveAttribute("aria-disabled", "true");
});

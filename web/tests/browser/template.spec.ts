import type { Page } from "@playwright/test";
import { audit, dock, expect, step, test, type Orchard } from "./orchard.ts";

// A new design starts with the hints of its workflow. Whoever approves it reads which of them still stand there.

const approve = (page: Page) => dock(page).getByRole("button", { name: /^Approve/ });
/** Straight from the template, with nothing in it but the outcome. */
const begin = async (page: Page, orchard: Orchard, outcome: string) => {
  await orchard.open("projects/prj-orchard/write");
  await page.getByRole("textbox", { name: "Title" }).fill("Ring at noon");
  await page.getByRole("textbox", { name: "Outcome" }).fill(outcome);
  await page.getByRole("radio", { name: /^Build and review/ }).check();
  await page.getByRole("button", { name: "Create task" }).click();
  await expect(page.locator("h1")).toHaveText("Ring at noon");
  await page.goto(`${page.url().split("?")[0]}?show=design`);
};

test("a design says beside its approval what still has the words of the template, and can be approved like that", async ({ page, orchard }) => {
  await begin(page, orchard, "Everybody hears the bell at noon.");
  const says = page.getByText(/words of the template/);
  await expect(says).toHaveText("Scope, Acceptance and Details still have the words of the template. The agent gets them as they are.");
  await expect(approve(page)).toHaveAccessibleDescription(/^Scope, Acceptance and Details still have/);
  await expect(approve(page)).toBeEnabled();
  await audit(page);

  await page.getByRole("button", { name: "Edit the design" }).click();
  const text = page.getByRole("textbox", { name: /design/i });
  await text.fill((await text.inputValue()).replace("1. Given … when … then …", "1. It rings at noon.").replace("- In:\n- Out:", "The bell only."));
  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(says).toHaveText("Details still has the words of the template. The agent gets it as it is.");
  await approve(page).click();
  await step(page, "Design").click();
  await expect(page.getByText("Approved r2", { exact: true })).toBeVisible();
  await expect(says).toHaveCount(0);
});

test("a design in which nobody wrote anything is called the template", async ({ page, orchard }) => {
  await begin(page, orchard, "What a person can do or see when this is done.");
  await expect(page.getByText("This design is still the template. The agent gets it as it is.")).toBeVisible();
});

test("a Lead's list says it at each design that the tap approves, and again beside the tap", async ({ page, orchard }) => {
  const [first, second, third] = orchard.mock.proposes().tasks;
  const hints = "## Outcome\n\nA month becomes one CSV file.\n\n## Scope\n\n- In:\n- Out:\n";
  orchard.mock.proposes({ tasks: [{ ...first!, design: hints }, second!, { ...third!, design: hints }] });
  await orchard.open("projects/prj-orchard/proposal");
  const words = "Scope still has the words of the template. The agent gets it as it is.";
  await expect(page.getByRole("group", { name: "Its design" }).first().getByText(words)).toBeVisible();
  // The third one stays a draft, so it says so at its own approval.
  await expect(page.getByText(words)).toHaveCount(2);
  const decide = page.getByRole("region", { name: "What happens if you accept" });
  await expect(decide.locator("#untouched")).toHaveText(`“${first!.title}”: ${words}`);
  await expect(page.getByRole("button", { name: "Accept all 3 tasks" })).toHaveAccessibleDescription(`“${first!.title}”: ${words}`);
  await audit(page);
  await page.getByRole("button", { name: "Accept all 3 tasks" }).click();
  await expect(page.getByText("Accepted", { exact: true })).toBeVisible();
});

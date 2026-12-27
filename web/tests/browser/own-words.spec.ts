import type { Page } from "@playwright/test";
import { audit, expect, test, type Orchard } from "./orchard.ts";

// What the owner can do with their words while an agent works: one choice, wherever they write to one.

const PLACES = {
  "a thread": { at: "threads/h3", field: "Write back" },
  "the Lead": { at: "projects/prj-orchard/lead", field: "Write to the Lead" },
  "the agent of a task": { at: "tasks/t-pays?show=log&phase=t-pays-review", field: "Tell the worker something" },
};
const send = (page: Page) => page.getByRole("button", { name: "Send", exact: true });
const mine = (page: Page, text: string) => page.getByRole("log").getByRole("group", { name: "You" }).filter({ hasText: text });
const begun = ({ mock }: Orchard) => mock.threads.start({ text: "Think long about this", accountId: "acc-codex" });

for (const [who, { at, field }] of Object.entries(PLACES)) {
  test(`${who}: what cannot be done says why, sends nothing, and never becomes something else`, async ({ page, orchard }) => {
    if (test.info().project.name === "phone") await page.setViewportSize({ width: 390, height: 844 });
    begun(orchard);
    await orchard.open(at);
    const box = page.getByRole("textbox", { name: field });
    const ways = page.getByRole("radiogroup", { name: "What happens with your words" });
    await expect(ways.getByRole("radio")).toHaveCount(3);
    await expect(ways).toHaveAccessibleDescription(/^It gets this when it has finished what it does now\./);
    await expect(page.getByRole("button", { name: "Stop", exact: true }).last()).toBeVisible();
    await box.fill("Look at the flag first");
    // The arrow keys move the choice.
    await ways.getByRole("radio", { name: "Queue" }).focus();
    await page.keyboard.press("ArrowRight");
    await expect(ways.getByRole("radio", { name: "Steer" })).toBeChecked();
    await expect(ways).toHaveAccessibleDescription("It reads this at its next step and goes on with its work. Not possible now. The way Orchard runs this tool today, it takes no words while it works.");
    await expect(send(page)).toHaveAttribute("aria-disabled", "true");
    await expect(send(page)).toHaveAccessibleDescription(/it takes no words while it works/);
    await box.press("Enter");
    await page.keyboard.press("ControlOrMeta+a");
    await box.fill("Look at the flag first");
    await ways.getByRole("radio", { name: "Interrupt" }).check();
    await expect(ways).toHaveAccessibleDescription(/in the same conversation\. Not possible now\. Orchard cannot do this yet/);
    await expect(send(page)).toHaveAttribute("aria-disabled", "true");
    await audit(page);
    expect(orchard.sent().filter(({ path }) => /messages|notes/.test(path))).toEqual([]);
    await ways.getByRole("radio", { name: "Queue" }).check();
    await send(page).click();
    const words = mine(page, "Look at the flag first");
    await expect(words).toContainText("Waits in line");
    await words.getByRole("button", { name: "Change", exact: true }).click();
    const other = words.getByRole("textbox", { name: "Your message" });
    await expect(other).toBeFocused();
    await expect(words.getByRole("button", { name: "Change it" })).toHaveAccessibleDescription("These are the same words.");
    await other.fill("Look at the test first");
    await audit(page);
    await page.getByRole("log").getByRole("button", { name: "Change it" }).click();
    await expect(mine(page, "Look at the test first")).toContainText("Waits in line");
    expect(orchard.sent().at(-1)).toMatchObject({ path: expect.stringMatching(/\/change$/), body: { was: "Look at the flag first", text: "Look at the test first" } });
    await mine(page, "Look at the test first").getByRole("button", { name: "Take back" }).click();
    await expect(page.getByText("Look at the test first")).toHaveCount(0);
    expect(orchard.sent().at(-1)!.body).not.toHaveProperty("text");
  });
}

test("words that come too late stay with the owner, and the message stays as the agent got it", async ({ page, orchard }) => {
  const one = begun(orchard);
  await orchard.open("threads/h3");
  await mine(page, "Think long").getByRole("button", { name: "Change", exact: true }).click();
  await page.getByRole("textbox", { name: "Your message" }).fill("Think short about this");
  orchard.mock.threads.reads(one);
  orchard.mock.changed([], [], [one.id]);
  await expect(mine(page, "Think long")).toContainText(/The agent got it at/);
  await expect(page.getByRole("textbox", { name: "Your message" })).toHaveValue("Think short about this");
  await expect(page.getByRole("button", { name: "Change it" })).toHaveAccessibleDescription("An agent has the earlier words already. Copy these into a new message.");
  await page.getByRole("button", { name: "Leave it as it was" }).click();
  await expect(page.getByRole("textbox", { name: "Your message" })).toHaveCount(0);
  await expect(mine(page, "Think long").getByRole("button")).toHaveCount(0);
  expect(orchard.sent()).toEqual([]);
});

test("a message that another tab changed is read again before it gets other words", async ({ page, orchard }) => {
  const one = begun(orchard);
  await orchard.open("threads/h3");
  await mine(page, "Think long").getByRole("button", { name: "Change", exact: true }).click();
  await page.getByRole("textbox", { name: "Your message" }).fill("Think short about this");
  one.talk[0]!.text = "Think twice about this";
  orchard.mock.changed([], [], [one.id]);
  await expect(page.getByRole("group", { name: "What changed" })).toContainText("your message");
  await expect(page.getByRole("button", { name: "Change it" })).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("button", { name: "I read what changed" }).click();
  await page.getByRole("button", { name: "Change it" }).click();
  await expect(mine(page, "Think short about this")).toBeVisible();
  expect(orchard.sent().at(-1)!.body).toMatchObject({ was: "Think twice about this", text: "Think short about this" });
});

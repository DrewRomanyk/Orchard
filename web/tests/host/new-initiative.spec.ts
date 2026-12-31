// Guards tap, data: one tap makes one initiative and starts its Lead, also when the answer got lost
import type { Page } from "@playwright/test";
import { useRepository, projectChoice, SEND, sidebar, takes } from "../browser/orchard.ts";
import { expect, loses, test, type Orchard } from "./orchard.ts";

// A new initiative against the real Host: one tap makes it and gives the owner's words to the Lead.

const wish = (page: Page) => page.getByLabel("What do you want to reach?");
const send = (page: Page) => page.getByRole("button", { name: SEND });
const taps = (orchard: Orchard) => orchard.sent().filter(({ path }) => /\/(beginnings|lead\/messages)$/.test(path));
const answers = (message: number, text: string) => `call take_messages {}\ncall reply_to_owner ${JSON.stringify({ answers: message, text })}\ncall finish {"note": "Answered"}\nfinish\n`;

test("one tap makes an initiative and starts the Lead with the words, also when the answer got lost", async ({ page, orchard }) => {
  orchard.script("lead", answers(1, "When does the night begin?"));
  await orchard.open("projects/new");
  await useRepository(page);
  await page.getByLabel("Repository folder").fill(orchard.repo);
  await page.getByLabel("Name", { exact: true }).fill("Bells");
  await expect(page.getByLabel("Branch new work starts from")).toHaveValue("main");
  await page.getByRole("button", { name: "Add project" }).click();
  await expect(page.locator("h1")).toHaveText("Bells");
  const project = new URL(page.url()).hash;

  // The first one starts the project's first Lead.
  await page.goto(`${orchard.url}${project}/new-initiative`);
  await expect(projectChoice(page)).toHaveAccessibleName("Project: Bells");
  await wish(page).fill("Calm nights");
  await takes(page, /^Stand-in/);
  await send(page).click();
  await expect(page).toHaveURL(/#\/initiatives\/[^/?]+\?panel=lead\./);
  const first = page.url();
  await expect(page.getByRole("group", { name: "You" })).toContainText("For the initiative Calm nights");
  await expect(page.getByText("When does the night begin?")).toBeVisible();
  // It answers before its run ends. A tap that still says that it is at work is refused then, and rightly.
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);

  // The next one goes to the Lead that is there. Its answer gets lost, and the page finds what became of it.
  orchard.script("lead", answers(3, "How many bells are there?"));
  await page.goto(`${orchard.url}${project}/new-initiative`);
  await wish(page).fill("Fewer bells");
  await expect(send(page)).toHaveAttribute("aria-disabled", "false");
  const before = taps(orchard).length;
  await loses(page, orchard, `/api${project.slice(1)}/lead/messages`, () => send(page).click());
  await expect(async () => {
    if (await send(page).isVisible() && await wish(page).isVisible()) await send(page).click({ timeout: 500 });
    await expect(page).toHaveURL(/#\/initiatives\/[^/?]+\?panel=lead\./, { timeout: 1000 });
  }).toPass();
  expect(page.url()).not.toBe(first);
  await expect(page.getByText("How many bells are there?")).toBeVisible();
  await expect(page.getByRole("group", { name: "You" }).filter({ hasText: "For the initiative Fewer bells" })).toHaveCount(1);
  expect([...new Set(taps(orchard).slice(before).map(({ body }) => JSON.stringify(body)))]).toHaveLength(1);

  // Each is there once.
  const there = await sidebar(page);
  for (const name of ["Calm nights", "Fewer bells"]) await expect(there.getByRole("link", { name })).toHaveCount(1);
});

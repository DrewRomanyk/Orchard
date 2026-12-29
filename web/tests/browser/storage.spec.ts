import { audit, expect, test, type Orchard } from "./orchard.ts";
import type { Page } from "@playwright/test";

// How much Orchard uses and for what, and the one button that clears only what can be made again.

const open = (orchard: Orchard) => orchard.open("settings/storage");
const clear = (page: Page) => page.getByRole("region", { name: "Clear up" });
const question = (page: Page) => page.getByRole("dialog");

for (const colorScheme of ["light", "dark"] as const) {
  test(`the page says how much is used and for what, the largest first, ${colorScheme}`, async ({ page, orchard }) => {
    await page.emulateMedia({ colorScheme });
    await open(orchard);
    await expect(page.getByText("Orchard uses 8.7 GB")).toBeVisible();
    await expect(page.getByText("212 GB of 500 GB are free on this disk. Work waits when less than 10 GB would stay free.")).toBeVisible();
    const uses = page.getByRole("region", { name: "What for" });
    await expect(uses.getByRole("heading", { level: 3 })).toHaveText([
      "Work in progress", "Prepared downloads", "Projects and threads", "Copies of folders that threads read", "Threads, logs and evidence", "Copies from before an update", "Kept folders", "Everything else",
    ]);
    await expect(uses).toContainText("less than 1 MB");
    await audit(page);
    // What it would take is read before the yes, on the button and not in the middle.
    await clear(page).getByRole("button", { name: "Clear 3.1 GB…" }).click();
    await expect(question(page).getByRole("listitem")).toHaveText(["Orchard2.4 GB", "/Users/drew/code/website640 MB", "/Users/drew/code/guide38 MB"]);
    await audit(page);
    await question(page).getByRole("button", { name: "Keep it" }).click();
    await expect(question(page)).toHaveCount(0);
    expect(orchard.sent()).toEqual([]);
  });
}

test("a yes sends exactly what was on screen, and the page says what went and what stayed", async ({ page, orchard }) => {
  orchard.mock.storage.stays.add("77c1");
  await open(orchard);
  await clear(page).getByRole("button", { name: "Clear 3.1 GB…" }).click();
  await question(page).getByRole("button", { name: "Clear", exact: true }).click();
  await expect(clear(page).getByRole("status")).toContainText("Cleared 3.0 GB");
  await expect(clear(page).getByRole("status")).toContainText("1 stayed, in use or maybe the only copy.");
  await expect(clear(page).getByRole("heading")).toBeFocused();
  const of = [{ is: "downloads", id: "prj-orchard", version: 1 }, { is: "copy", id: "0f3a", version: 1 }, { is: "copy", id: "77c1", version: 1 }];
  expect(orchard.sent().map(({ path, body }) => [path, body.of])).toEqual([["/api/storage/clear", of]]);
  await expect(page.getByText("Orchard uses 5.7 GB")).toBeVisible();
  await expect(clear(page).getByRole("button", { name: "Clear 38 MB…" })).toBeVisible();
});

test("while Orchard clears up nobody can ask for it again", async ({ page, orchard }) => {
  orchard.mock.clearsForEver = true;
  await open(orchard);
  await clear(page).getByRole("button").click();
  await question(page).getByRole("button", { name: "Clear", exact: true }).click();
  await expect(clear(page).getByRole("status")).toHaveText("Clearing up…");
  await expect(clear(page).getByRole("button")).toHaveCount(0);
});

test("what changed while the owner was reading is said, and nothing is sent before they read it", async ({ page, orchard }) => {
  await open(orchard);
  await clear(page).getByRole("button").click();
  await expect(question(page).getByRole("listitem")).toHaveCount(3);
  orchard.mock.storage.clearable = orchard.mock.storage.clearable.map((one) => ({ ...one, version: 2 }));
  orchard.mock.changed();
  await expect(question(page).getByRole("group")).toContainText("what can be cleared");
  await expect(question(page).getByRole("button", { name: "Clear", exact: true })).toHaveAttribute("aria-disabled", "true");
  await question(page).getByRole("button", { name: "I read what changed" }).click();
  await question(page).getByRole("button", { name: "Clear", exact: true }).click();
  await expect(clear(page).getByRole("status")).toContainText("Cleared 3.1 GB");
  expect(orchard.sent().map(({ body }) => (body.of as { version: number }[]).map(({ version }) => version))).toEqual([[2, 2, 2]]);
});

test("a refusal stands beside the button, and nothing says that it was cleared", async ({ page, orchard }) => {
  await open(orchard);
  await clear(page).getByRole("button").click();
  await expect(question(page).getByRole("listitem")).toHaveCount(3);
  // The page does not know of it yet.
  orchard.mock.loseNews = true;
  orchard.mock.storage.clearable[0]!.version = 2;
  await question(page).getByRole("button", { name: "Clear", exact: true }).click();
  await expect(question(page)).toContainText("What can be cleared has changed. Nothing was cleared.");
  expect(orchard.mock.storage.clearable).toHaveLength(3);
});

test("the page is there before everything is added up, and says what it could not read", async ({ page, orchard }) => {
  Object.assign(orchard.mock.storage, { measured: false, isMeasuring: true, disk: undefined });
  await open(orchard);
  await expect(page.getByRole("status").filter({ hasText: "Adding up what Orchard uses…" })).toBeVisible();
  await expect(clear(page).getByRole("button")).toHaveCount(0);
  await audit(page);
  Object.assign(orchard.mock.storage, { measured: true, isMeasuring: false, isShort: true, clearable: [] });
  orchard.mock.changed();
  await expect(page.getByText("Orchard uses at least 5.6 GB")).toBeVisible();
  await expect(clear(page).getByRole("status")).toContainText("Nothing can be cleared now.");
  await expect(clear(page).getByRole("button")).toHaveCount(0);
});

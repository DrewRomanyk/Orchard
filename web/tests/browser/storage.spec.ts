// Guards tap, data: a yes clears only what was on the screen, and the page never says that something went that is still there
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
    await clear(page).getByRole("button", { name: "Clear up to 3.1 GB…" }).click();
    await expect(question(page).getByRole("listitem")).toHaveText(["Orchard2.4 GB", "/home/owner/code/website640 MB", "/home/owner/code/guide38 MB"]);
    await audit(page);
    await question(page).getByRole("button", { name: "Keep it" }).click();
    await expect(question(page)).toHaveCount(0);
    expect(orchard.sent()).toEqual([]);
  });
}

test("a yes sends exactly what was on screen, and the page says what went and what stayed", async ({ page, orchard }) => {
  orchard.mock.storage.stays.add("77c1");
  await open(orchard);
  await clear(page).getByRole("button", { name: "Clear up to 3.1 GB…" }).click();
  await question(page).getByRole("button", { name: "Clear", exact: true }).click();
  await expect(clear(page).getByRole("status")).toContainText("Cleared up to 3.0 GB");
  await expect(clear(page).getByRole("status")).toContainText("1 stayed, because Orchard was not sure that it may go.");
  await expect(clear(page).getByRole("heading")).toBeFocused();
  const of = [{ is: "downloads", id: "prj-orchard", version: 1 }, { is: "copy", id: "0f3a", version: 1 }, { is: "copy", id: "77c1", version: 1 }];
  expect(orchard.sent().map(({ path, body }) => [path, body.of])).toEqual([["/api/storage/clear", of]]);
  await expect(page.getByText("Orchard uses 5.7 GB")).toBeVisible();
  await expect(clear(page).getByRole("button", { name: "Clear up to 38 MB…" })).toBeVisible();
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
  await expect(clear(page).getByRole("status")).toContainText("Cleared up to 3.1 GB");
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
  // There is no list before Orchard has looked again, so nothing says a size that nobody knows.
  orchard.mock.loseNews = false;
  orchard.mock.changed();
  await expect(question(page).getByRole("heading")).toHaveText("Clear up?");
  await expect(question(page)).toContainText("Orchard is looking again at what can be cleared.");
  await expect(question(page).getByRole("button", { name: "Clear", exact: true })).toHaveAttribute("aria-disabled", "true");
  orchard.mock.storage.measure();
  orchard.mock.changed();
  await expect(question(page).getByRole("heading")).toHaveText("Clear up to 3.1 GB?");
  await question(page).getByRole("button", { name: "I read what changed" }).click();
  await question(page).getByRole("button", { name: "Clear", exact: true }).click();
  await expect(clear(page).getByRole("status")).toContainText("Cleared up to 3.1 GB");
});

test("an open question says nothing of a list that changed under it, and not that Orchard looks when it does not", async ({ page, orchard }) => {
  await open(orchard);
  await clear(page).getByRole("button").click();
  await expect(question(page).getByRole("listitem")).toHaveCount(3);
  Object.assign(orchard.mock.storage, { measured: false, couldNotMeasure: true });
  orchard.mock.changed();
  await expect(question(page).getByRole("heading")).toHaveText("Clear up?");
  await expect(question(page)).toContainText("Orchard could not look again at what can be cleared.");
  Object.assign(orchard.mock.storage, { measured: true, couldNotMeasure: false, clearable: [] });
  orchard.mock.changed();
  await expect(question(page)).toContainText("Nothing of it can be cleared now.");
  await expect(question(page).getByRole("heading")).toHaveText("Clear up?");
  await expect(question(page)).not.toContainText("Only this goes");
  await expect(question(page).getByRole("button", { name: "Clear", exact: true })).toHaveAttribute("aria-disabled", "true");
});

test("what the system does not remove at once is said and not counted as room", async ({ page, orchard }) => {
  orchard.mock.storage.goesLater.add("prj-orchard").add("77c1");
  await open(orchard);
  await clear(page).getByRole("button").click();
  await question(page).getByRole("button", { name: "Clear", exact: true }).click();
  await expect(clear(page).getByRole("status")).toContainText("Cleared up to 640 MB");
  await expect(clear(page).getByRole("status")).toContainText("2 could not be removed yet and still take room. Orchard tries again by itself.");
});

test("the page says that something was cleared only if something went, however small it was", async ({ page, orchard }) => {
  const status = clear(page).getByRole("status");
  const clearAll = async () => {
    await clear(page).getByRole("button").click();
    await question(page).getByRole("button", { name: "Clear", exact: true }).click();
  };
  const [first, second, third] = orchard.mock.storage.clearable;
  orchard.mock.storage.clearable = [second!, third!];
  orchard.mock.storage.stays.add("0f3a").add("77c1");
  await open(orchard);
  await clearAll();
  await expect(status).toHaveText("Nothing was cleared. 2 stayed, because Orchard was not sure that they may go.");
  // All of its files have a name elsewhere too, so the disk has nothing again.
  orchard.mock.storage.clearable = [{ ...first!, bytes: 0 }, second!];
  orchard.mock.changed();
  await expect(clear(page).getByRole("button", { name: "Clear up to 640 MB…" })).toBeVisible();
  await clearAll();
  await expect(status).toContainText("Cleared less than 1 MB");
  await expect(status).toContainText("1 stayed, because Orchard was not sure that it may go.");
  orchard.mock.storage.stays.clear();
  orchard.mock.storage.goesLater.add("0f3a");
  await clearAll();
  await expect(status).toContainText("1 could not be removed yet and still takes room. Orchard tries again by itself.");
  await expect(status).not.toContainText("Cleared");
  await expect(status).not.toContainText("Nothing was cleared");
});

test("a page that cannot be added up says so instead of going on for ever", async ({ page, orchard }) => {
  Object.assign(orchard.mock.storage, { measured: false, couldNotMeasure: true });
  await open(orchard);
  await expect(page.getByRole("status").filter({ hasText: "Orchard could not add up what it uses." })).toBeVisible();
  await expect(page.getByText("212 GB of 500 GB are free on this disk.")).toBeVisible();
  await expect(clear(page).getByRole("button")).toHaveCount(0);
  await audit(page);
});

test("the name of a project and the path of a folder are only text", async ({ page, orchard }) => {
  const [downloads, copy] = orchard.mock.storage.clearable;
  downloads!.of = '<img src=x onerror="alert(1)"> [Clear](https://evil.example)';
  copy!.of = "/home/owner/\u202Eevorppa";
  await open(orchard);
  await clear(page).getByRole("button").click();
  await expect(question(page).getByRole("listitem").first()).toContainText('<img src=x onerror="alert(1)"> [Clear](https://evil.example)');
  await expect(question(page).getByRole("listitem").nth(1)).toContainText("[U+202E]evorppa");
  await expect(question(page).locator("img, a")).toHaveCount(0);
  expect(await page.content()).not.toMatch(/\u202E/);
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
  orchard.mock.storage.others = [{ is: "other", bytes: 14_000 }];
  orchard.mock.changed();
  await expect(page.getByText("Orchard uses more than it could add up")).toBeVisible();
  await expect(clear(page).getByRole("status")).toContainText("Nothing can be cleared now.");
  await expect(clear(page).getByRole("button")).toHaveCount(0);
});

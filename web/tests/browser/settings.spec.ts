import { audit, expect, test } from "./orchard.ts";

const LIGHT = "rgb(255, 255, 255)", DARK = "rgb(20, 32, 27)";

for (const colorScheme of ["light", "dark"] as const) {
  test(`the settings can be read, named and touched, ${colorScheme}`, async ({ page, orchard }) => {
    await page.emulateMedia({ colorScheme });
    await orchard.open("settings");
    await expect(page.getByRole("radiogroup")).toHaveCount(2);
    await audit(page);
  });
}

test("light or dark is chosen by keyboard, and stays after signing out", async ({ page, orchard }) => {
  await orchard.open("settings");
  const button = page.getByRole("button", { name: "Sign out" });
  const look = page.getByRole("radiogroup", { name: "Light or dark" });
  await expect(look).toHaveAccessibleDescription("Kept in this browser");
  await expect(look.getByRole("radio", { name: "Like the system" })).toBeChecked();
  const paper = () => page.evaluate(() => getComputedStyle(document.querySelector("[data-slot=segmented] label:has(:checked)")!).backgroundColor);
  expect(await paper()).toBe(LIGHT);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(paper).toBe(DARK);

  await look.getByRole("radio", { name: "Like the system" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(look.getByRole("radio", { name: "Light", exact: true })).toBeChecked();
  await expect.poll(paper).toBe(LIGHT);
  await page.keyboard.press("ArrowRight");
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(paper).toBe(DARK);

  await page.reload();
  await expect(look.getByRole("radio", { name: "Dark" })).toBeChecked();
  expect(await paper()).toBe(DARK);
  await button.click();
  await expect(page.locator("h1")).toHaveText("Sign in with your one-time code");
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
});

test("12 or 24 hours counts for every time, also in another tab", async ({ page, orchard }) => {
  await orchard.open("needs-you");
  const times = page.locator("time");
  const all = async () => { await expect(times.first()).toBeVisible(); return times.allTextContents(); };
  for (const time of await all()) expect(time).toMatch(/\d\d:\d\d$/);
  const other = await page.context().newPage();
  await other.goto(`${orchard.url}#/settings`);
  await expect(other.getByRole("radio", { name: "14:37" })).toBeChecked();
  await other.getByRole("radio", { name: "2:37 pm" }).click();

  await expect(times.first()).toHaveText(/ [ap]m$/);
  for (const time of await all()) expect(time).toMatch(/\d?\d:\d\d [ap]m$/);
  await page.goto(`${orchard.url}#/tasks/t-late`);
  for (const time of await all()) expect(time).toMatch(/\d?\d:\d\d [ap]m$/);
  orchard.mock.stop();
  await expect(page.getByText(/This is how things were at \d?\d:\d\d [ap]m\./)).toBeVisible();
});

test("the page opens if the browser keeps nothing, or something odd", async ({ page, orchard }) => {
  await orchard.open("settings");
  const dark = page.getByRole("radio", { name: "Dark" });
  await page.evaluate(() => localStorage.setItem("orchard.settings", '{"scheme":"<b>","hours":"12"'));
  await page.reload();
  await expect(page.getByRole("radio", { name: "Like the system" })).toBeChecked();
  await page.addInitScript(() => {
    for (const name of ["getItem", "setItem"] as const) Storage.prototype[name] = () => { throw new DOMException("no", "SecurityError"); };
  });
  await page.reload();
  await dark.click();
  await expect(dark).toBeChecked();
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
});

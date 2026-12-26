import { audit, expect, test } from "./orchard.ts";

const LIGHT = "rgb(255, 255, 255)", DARK = "rgb(20, 32, 27)";

for (const colorScheme of ["light", "dark"] as const) {
  test(`the settings can be read, named and touched, ${colorScheme}`, async ({ page, orchard }) => {
    await page.emulateMedia({ colorScheme });
    await orchard.open("settings");
    await expect(page.getByRole("radiogroup")).toHaveCount(4);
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

test("a theme tints the whole page, light and dark, and amber stays what it was", async ({ page, orchard }) => {
  await orchard.open("settings");
  const themes = page.getByRole("radiogroup", { name: "Theme" });
  await expect(themes.getByRole("radio", { name: "Orchard" })).toBeChecked();
  const look = () => page.evaluate(() => {
    const probe = document.createElement("i");
    document.body.append(probe);
    const color = (value: string) => { probe.style.color = value; return getComputedStyle(probe).color; };
    const all = ["--background", "--muted", "--popover", "--border", "--primary"].map((name) => color(`var(${name})`));
    const [old, needs] = [["--ground", "--line", "--green"].map((name) => color(`var(${name})`)), ["--color-needs", "--color-needs-foreground", "--good"].map((name) => color(`var(${name})`))];
    probe.remove();
    return { page: getComputedStyle(document.body).backgroundColor, all, old, needs, samples: [...document.querySelectorAll("[data-theme] > span")].map((one) => getComputedStyle(one).backgroundColor) };
  });
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await themes.getByRole("radio", { name: "Orchard" }).check();
    const before = await look();
    // Each sample shows its own theme, whichever is chosen.
    expect(new Set(before.samples).size).toBe(6);
    for (const [name, place] of [["Lake", 1], ["Stone", 2]] as const) {
      await themes.getByRole("radio", { name }).check();
      const now = await look();
      expect(now.page).not.toBe(before.page);
      expect(now.page).toBe(now.samples[place * 2 + 1]);
      for (const part of ["all", "old"] as const) now[part].forEach((color, i) => expect(color === "rgb(255, 255, 255)" || color !== before[part][i]).toBe(true));
      expect(now.needs).toEqual(before.needs);
      expect(now.samples).toEqual(before.samples);
    }
  }
  await page.reload();
  await expect(themes.getByRole("radio", { name: "Stone" })).toBeChecked();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "stone");
});

for (const theme of ["Lake", "Stone"]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test(`the pages can be read in ${theme}, ${colorScheme}`, async ({ page, orchard }) => {
      await page.emulateMedia({ colorScheme });
      await orchard.open("settings");
      await page.getByRole("radio", { name: theme }).check();
      for (const address of ["settings", "needs-you", "projects/new", "projects/prj-orchard", "tasks/t-late?show=changes", "tasks/t-aside", "tasks/t-replay?show=design"]) {
        await page.goto(`${orchard.url}#/${address}`);
        await expect(page.locator("#main [aria-busy=true]")).toHaveCount(0);
        await expect(page.locator("#main h1")).toBeVisible();
        await audit(page);
      }
    });
  }
}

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
  // It could not read its half of the sign-in either.
  await page.getByLabel("One-time code").fill(orchard.mock.code);
  await page.keyboard.press("Enter");
  await dark.click();
  await expect(dark).toBeChecked();
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
});

test("the chosen look is there before the large script runs", async ({ page, orchard }) => {
  await orchard.open("settings");
  await page.getByRole("radio", { name: "Dark" }).check();
  await page.getByRole("radio", { name: "Stone" }).check();
  await page.route("**/assets/*.js", (route) => route.abort());
  await page.reload();
  const html = page.locator("html");
  await expect(page.locator("#root")).toBeEmpty();
  await expect(html).toHaveCSS("color-scheme", "dark");
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(28, 27, 24)");
  // What is not known does nothing.
  await page.evaluate(() => localStorage.setItem("orchard.settings", '{"scheme":"dark","theme":"<b>"}'));
  await page.reload();
  await expect(html).toHaveAttribute("data-scheme", "dark");
  expect(await html.evaluate((el) => el.getAttributeNames())).toEqual(["lang", "data-scheme"]);
  await page.evaluate(() => localStorage.setItem("orchard.settings", "{"));
  await page.reload();
  await expect(page.locator("#root")).toBeEmpty();
  expect(await html.evaluate((el) => el.getAttributeNames())).toEqual(["lang"]);
});

// Guards data: a project is added once
import type { Page } from "@playwright/test";
import { expect, test, type Orchard } from "./orchard.ts";

// "Send it again to find out. It will not be created twice." That is a promise, whatever changed since the first tap.

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

/** Taps, and the answer gets lost. `meanwhile` happens before the page is back. */
async function loses({ mock }: Orchard, page: Page, name: string, meanwhile: () => void): Promise<void> {
  mock.loseAnswers = true;
  await button(page, name).click();
  await expect(page.getByText(/^It is not known whether this .* was created\./)).toBeVisible();
  meanwhile();
  mock.loseAnswers = false;
  mock.changed([], mock.world.projects.map(({ id }) => id));
}

/** The second tap sends the same change, word for word, and there is nothing left that the owner has to do before the second one. */
async function again({ sent }: Orchard, page: Page, name: string): Promise<void> {
  await expect(button(page, name)).toHaveAttribute("aria-disabled", "false", { timeout: 8_000 });
  await expect(page.getByText("Changed while you were here:")).toHaveCount(0);
  // The browser itself repeats a request whose connection broke, so the first tap can have sent several.
  const before = sent().length;
  await button(page, name).click();
  await expect.poll(() => sent().length).toBeGreaterThan(before);
  for (const one of sent()) expect(one).toEqual(sent()[0]);
}

const REPO = "/Users/drew/code/guide";
const FOLDERS = {
  "is another repository": ({ mock }: Orchard) => { mock.elsewhere.set(REPO, "/Users/drew/old/guide/.git"); },
  "is no repository any more": ({ mock }: Orchard) => { mock.folders.get("/Users/drew/code")!.others.push("guide"); },
};

for (const [what, change] of Object.entries(FOLDERS)) {
  test(`a project is added once, also if its folder ${what} before it is sent again`, async ({ page, orchard }) => {
    await orchard.open("projects/new");
    await page.getByLabel("Repository folder").fill(REPO);
    await page.getByLabel("Name", { exact: true }).fill("Guide");
    await loses(orchard, page, "Add project", () => change(orchard));
    await page.goto(`${orchard.url}#/settings`);
    await page.goto(`${orchard.url}#/projects/new`);
    await again(orchard, page, "Add project");
    await expect(page.locator("h1")).toHaveText("Guide");
    expect(orchard.mock.world.projects.filter(({ name }) => name === "Guide")).toHaveLength(1);
  });
}

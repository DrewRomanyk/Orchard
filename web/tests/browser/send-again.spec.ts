import type { Page } from "@playwright/test";
import { audit, expect, test, type Orchard } from "./orchard.ts";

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

const writes = async (page: Page, orchard: Orchard, address: string) => {
  await orchard.open(address);
  await page.getByRole("textbox", { name: "Title" }).fill("Ring at noon");
  await page.getByRole("textbox", { name: "Outcome" }).fill("Everybody hears the bell.");
  await page.getByRole("radio", { name: /^Look back at an incident/ }).check();
};

const CHANGES = {
  "has other steps and another template": ({ mock }: Orchard) => {
    const [flow] = mock.world.packs[1]!.workflows;
    Object.assign(flow!, { fingerprint: "look-back-2", designTemplate: "# Another\n\n## Outcome\n\nOther words.\n", phases: flow!.phases.slice(1) });
  },
  "is gone": ({ mock }: Orchard) => { mock.world.packs[1]!.workflows = []; },
  "is gone with all others": ({ mock }: Orchard) => { for (const pack of mock.world.packs) pack.workflows = []; },
};

for (const [what, change] of Object.entries(CHANGES)) {
  test(`a task is created once, also if its workflow ${what} before it is sent again`, async ({ page, orchard }) => {
    await writes(page, orchard, "projects/prj-orchard/write");
    const design = page.getByLabel("Design", { exact: true });
    const wrote = await design.inputValue();
    await loses(orchard, page, "Create task", () => change(orchard));
    // The form still shows what was sent, also for whoever left it and came back.
    await page.goto(`${orchard.url}#/settings`);
    await page.goto(`${orchard.url}#/projects/prj-orchard/write`);
    // It answers again, so what changed is on the page by now.
    await expect(button(page, "Create task")).toHaveAttribute("aria-disabled", "false", { timeout: 8_000 });
    await expect(design).toHaveValue(wrote);
    await expect(design).toBeDisabled();
    // Steps that are other ones now are not what was sent.
    await expect(page.getByRole("list", { name: /^Phases of / })).toHaveCount(0);
    await audit(page);
    await again(orchard, page, "Create task");
    await expect(page.locator("h1")).toHaveText("Ring at noon");
    expect(orchard.mock.world.tasks.filter(({ title }) => title === "Ring at noon")).toHaveLength(1);
  });
}

test("a task of a thread is created once, also if its workflow changed before it is sent again", async ({ page, orchard }) => {
  await orchard.open("threads/h2/task?project=prj-pack");
  await page.getByRole("radio", { name: "I write it" }).click();
  await page.getByRole("textbox", { name: "Title" }).fill("Ring at noon");
  await page.getByRole("textbox", { name: "Outcome" }).fill("Everybody hears the bell.");
  await page.getByRole("radio", { name: /^Look back at an incident/ }).check();
  await loses(orchard, page, "Create task", () => CHANGES["has other steps and another template"](orchard));
  await again(orchard, page, "Create task");
  await expect(page.locator("h1")).toHaveText("Ring at noon");
  expect(orchard.mock.world.tasks.filter(({ title }) => title === "Ring at noon")).toHaveLength(1);
});

test("what never arrived and does not fit any more is refused, and then the owner reads what changed first", async ({ page, orchard }) => {
  await writes(page, orchard, "projects/prj-orchard/write");
  // The connection breaks on the way there, so the Host never heard of it.
  await page.route("**/api/projects/prj-orchard/tasks", (route) => route.abort(), { times: 1 });
  await button(page, "Create task").click();
  await expect(page.getByText("It is not known whether this task was created.")).toBeVisible();
  CHANGES["has other steps and another template"](orchard);
  orchard.mock.changed([], ["prj-orchard"]);
  await expect(button(page, "Create task")).toHaveAttribute("aria-disabled", "false", { timeout: 8_000 });
  await button(page, "Create task").click();
  await expect(page.getByRole("alert")).toContainText("The pack of this workflow has changed.");
  await expect(page.getByText("Changed while you were here: the workflows you can choose from.")).toBeVisible();
  await page.getByRole("button", { name: "I read what changed" }).click();
  await button(page, "Create task").click();
  await expect(page.locator("h1")).toHaveText("Ring at noon");
  expect(new Set(orchard.sent().map(({ body }) => body.requestId)).size).toBe(2);
  expect(orchard.mock.world.tasks.filter(({ title }) => title === "Ring at noon")).toHaveLength(1);
});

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

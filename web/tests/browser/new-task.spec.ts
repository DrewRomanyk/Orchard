// Guards tap, data: one tap makes a project, its Lead and its task once
import type { Page } from "@playwright/test";
import { addProject, asBefore, audit, expect, pickProject, projectChoice, takes, tapRow, test, type Orchard } from "./orchard.ts";

// A new project begins with the words for its first task. One tap makes its folder, its Lead and the message, or nothing.

const TAP = "/api/beginnings";
const CODE = "/Users/drew/code";
const wish = (page: Page) => page.getByLabel("What should be done?");
const name = (page: Page) => page.getByLabel("Name", { exact: true });
const create = (page: Page) => page.getByRole("button", { name: "Create and send" });
const folder = (page: Page, path: string) => page.locator("#new-project-what").getByText(path, { exact: true });
const taps = (orchard: Orchard) => orchard.sent().filter(({ path }) => path === TAP).map(({ body }) => body);
const unknown = (page: Page) => page.getByText("It is not known whether this arrived.");
/** All that the tap needs. */
const begins = async (page: Page, words = "Build me a recipe box") => {
  await wish(page).fill(words);
  await takes(page, /^Codex/);
};

for (const colorScheme of ["light", "dark"] as const) {
  test(`one tap makes a project, its Lead and its first task out of the owner's words, ${colorScheme}`, async ({ page, orchard }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    const { mock } = orchard;
    await orchard.open("projects/prj-orchard/new");
    await wish(page).fill("Build me a recipe box that works on my phone");
    await addProject(page);
    await expect(page).toHaveURL(/#\/new$/);
    await expect(projectChoice(page)).toHaveAccessibleName("Project: New project");
    await expect(wish(page)).toBeFocused();
    await expect(wish(page)).toHaveValue("Build me a recipe box that works on my phone");
    await expect(name(page)).toHaveValue("Recipe box");
    await expect(folder(page, `${CODE}/recipe-box`)).toBeVisible();
    await expect(page.locator("#new-project-what")).toHaveText(`Orchard makes the folder ${CODE}/recipe-box with an empty git repository, and nothing on GitHub.`);
    await expect(create(page)).toHaveAttribute("aria-disabled", "true");
    await expect(create(page)).toHaveAccessibleDescription(/Choose a model for the Lead first\./);
    await audit(page);
    await takes(page, /^Codex/);
    await expect(create(page)).toHaveAccessibleDescription(/Orchard makes the folder .*recipe-box/);
    await audit(page);
    // Until the tap nothing is made.
    expect(orchard.sent()).toEqual([]);
    await create(page).click();
    await expect(page).toHaveURL(/#\/projects\/[^/]+\?panel=lead\./);
    await expect(page.getByRole("group", { name: "You" })).toContainText("Build me a recipe box that works on my phone");
    expect(orchard.sent().map(({ path }) => path)).toEqual([TAP]);
    expect(taps(orchard)).toEqual([{ requestId: expect.any(String), project: { name: "Recipe box", folder: `${CODE}/recipe-box` }, text: "Build me a recipe box that works on my phone", accountId: "acc-codex" }]);
    expect(mock.world.projects.at(-1)).toMatchObject({ name: "Recipe box", repo: `${CODE}/recipe-box`, lead: { startsItself: false, status: "working" } });
    // Nothing of it is left for the next one.
    await page.goto(`${orchard.url}#/new`);
    await expect(wish(page)).toHaveValue("");
    await expect(name(page)).toHaveValue("");
  });
}

test("before there are words nothing is guessed, and what only says how to make something is no name", async ({ page, orchard }) => {
  await orchard.open("new");
  const says = page.locator("#new-project-what");
  await expect(says).toHaveText("Orchard makes a folder for it with an empty git repository, and nothing on GitHub.");
  await expect(name(page)).toHaveValue("");
  await expect(name(page)).toHaveAccessibleDescription(/^Orchard guesses it from what you write\./);
  await wish(page).fill("I want an app to track my plants");
  await expect(name(page)).toHaveValue("Track my plants");
  await expect(name(page)).toHaveAccessibleDescription(/^Orchard guessed it\./);
  await expect(folder(page, `${CODE}/track-my-plants`)).toBeVisible();
  await wish(page).fill("Yes, build it");
  await expect(name(page)).toHaveValue("New project");
  await name(page).fill("Plants");
  await expect(name(page)).toHaveAccessibleDescription("You can change it any time later.");
});

test("the name follows the words until the owner changes it, and the folder follows the name", async ({ page, orchard }) => {
  orchard.mock.taken.add(`${CODE}/rook`);
  await orchard.open("new");
  await wish(page).fill("A chess game");
  await expect(name(page)).toHaveValue("Chess game");
  await wish(page).fill("A chess clock");
  await expect(name(page)).toHaveValue("Chess clock");
  await name(page).fill("Rook");
  await wish(page).fill("A chess board");
  await expect(name(page)).toHaveValue("Rook");
  // Something is there already, so it is another one.
  await expect(folder(page, `${CODE}/rook-2`)).toBeVisible();

  await page.getByRole("button", { name: "Change the folder" }).click();
  const path = page.getByLabel("New folder");
  await expect(path).toBeFocused();
  await expect(path).toHaveValue(`${CODE}/rook-2`);
  await takes(page, /^Codex/);
  await path.fill("games/rook");
  await expect(create(page)).toHaveAccessibleDescription(/Enter the full path of the folder, starting with “\/”\./);
  await path.fill("/Users/drew/games/rook");
  await audit(page);
  await name(page).fill("");
  await expect(create(page)).toHaveAccessibleDescription(/Give the project a name\./);
  // Whoever goes away from an empty name gets the guess again.
  await path.focus();
  await expect(name(page)).toHaveValue("Chess board");
  await name(page).fill("Rook");
  await expect(path).toHaveValue("/Users/drew/games/rook");
  await page.getByRole("button", { name: "Let Orchard choose the folder" }).click();
  await expect(folder(page, `${CODE}/rook-2`)).toBeVisible();
  await page.getByRole("button", { name: "Change the folder" }).click();
  await path.fill("/Users/drew/games/rook");
  await create(page).click();
  await expect(page).toHaveURL(/\?panel=lead\./);
  expect(taps(orchard)).toEqual([expect.objectContaining({ project: { name: "Rook", folder: "/Users/drew/games/rook" } })]);
});

test("the owner can name an initiative, and nobody asks for one", async ({ page, orchard }) => {
  await orchard.open("new");
  await begins(page);
  await expect(create(page)).not.toHaveAttribute("aria-disabled", "true");
  await page.getByText("Name an initiative, if you like").click();
  const box = page.getByRole("group", { name: "Initiative" });
  await box.getByLabel("Name", { exact: true }).fill("Cook more");
  await expect(create(page)).toHaveAttribute("aria-disabled", "false");
  await box.getByLabel("What is it about?").fill("We cook at home.");
  await audit(page);
  await create(page).click();
  await expect(page).toHaveURL(/\?panel=lead\./);
  expect(taps(orchard)).toEqual([expect.objectContaining({ newInitiative: expect.objectContaining({ name: "Cook more", goal: "We cook at home." }) })]);
  expect(orchard.mock.world.initiatives.at(-1)).toMatchObject({ name: "Cook more" });
});

test("a refusal keeps the model and initiative beside another window's words", async ({ page, orchard }) => {
  await orchard.open("new");
  const other = await page.context().newPage();
  await other.goto(`${orchard.url}#/new`);
  await expect(wish(other)).toHaveValue("");
  await begins(page, "Ring only by day");
  await page.getByText("Name an initiative, if you like").click();
  const aim = page.getByRole("group", { name: "Initiative" }).getByLabel("What is it about?");
  await aim.fill("Nobody wakes up at night");
  await page.route(`**${TAP}`, async (route) => {
    await wish(other).fill("Paint the tower");
    await route.fulfill({ status: 409, json: { error: "blocked", message: "Not now." } });
  }, { times: 1 });
  await create(page).click();
  await expect(page.getByText("Not now.")).toBeVisible();
  await expect(wish(page)).toHaveValue("Paint the tower\n\nRing only by day");
  await expect(aim).toHaveValue("Nobody wakes up at night");
  await create(page).click();
  await expect(page).toHaveURL(/\?panel=lead\./);
  expect(taps(orchard)).toEqual([expect.objectContaining({ accountId: "acc-codex", newInitiative: expect.objectContaining({ goal: "Nobody wakes up at night" }) })]);
  await other.close();
});

test("clearing a draft that did not fit leaves the other window's pending tap intact", async ({ page, orchard }) => {
  await orchard.open("new");
  const other = await page.context().newPage();
  await other.goto(`${orchard.url}#/new`);
  await expect(wish(other)).toHaveValue("");
  await begins(page);
  orchard.mock.loseAnswers = orchard.mock.loseNews = true;
  await create(page).click();
  await expect(unknown(page)).toBeVisible();
  const saved = () => other.evaluate(() => localStorage.getItem("orchard.words.2 new task"));
  const before = await saved();
  expect(before).toContain(taps(orchard)[0]!.requestId);
  await page.close();
  await other.evaluate(() => {
    for (const size of [65536, 512]) {
      try {
        for (let i = 0; i < 200; i++) localStorage.setItem(`full-${size}-${i}`, "x".repeat(size));
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "QuotaExceededError")) throw error;
      }
    }
  });
  await wish(other).fill("Paint".repeat(500));
  expect(await saved()).toBe(before);
  await wish(other).fill("");
  expect(await saved()).toBe(before);
  await other.close();
});

test("the owner can take a repository that they have, and their words go along", async ({ page, orchard }) => {
  orchard.mock.standsOn.set("/Users/drew/guide", "main");
  await orchard.open("new");
  await wish(page).fill("Build me a recipe box");
  await page.getByRole("button", { name: "Use a repository that I have" }).click();
  await expect(page.getByRole("heading", { name: "Your repository" })).toBeFocused();
  await expect(create(page)).toHaveAccessibleDescription(/First choose your repository, or go back to a new folder\./);
  await audit(page);
  await page.getByRole("button", { name: "Back to a new folder" }).click();
  await expect(folder(page, `${CODE}/recipe-box`)).toBeVisible();
  await page.getByRole("button", { name: "Use a repository that I have" }).click();
  await page.getByLabel("Repository folder").fill("/Users/drew/guide");
  await page.getByLabel("Name", { exact: true }).fill("Guide");
  await page.getByRole("button", { name: "Add project" }).click();
  await expect(projectChoice(page)).toHaveAccessibleName("Project: Guide");
  await expect(wish(page)).toHaveValue("Build me a recipe box");
  await expect(page.getByText("Guide has no Lead yet.")).toBeVisible();
  expect(taps(orchard)).toEqual([]);
});

test("if something is at the folder by the time of the tap, nothing is made, the words stay and another folder stands there", async ({ page, orchard }) => {
  const { mock } = orchard;
  const projects = mock.world.projects.length;
  await orchard.open("new");
  await begins(page);
  await expect(folder(page, `${CODE}/recipe-box`)).toBeVisible();
  mock.taken.add(`${CODE}/recipe-box`);
  await create(page).click();
  await expect(page.getByRole("alert")).toContainText(`There is already something at ${CODE}/recipe-box.`);
  await expect(wish(page)).toHaveValue("Build me a recipe box");
  await expect(wish(page)).toBeEnabled();
  expect(mock.world.projects).toHaveLength(projects);
  await expect(folder(page, `${CODE}/recipe-box-2`)).toBeVisible();
  // The owner never agreed to that one.
  await page.getByRole("button", { name: "I read what changed" }).click();
  await create(page).click();
  await expect(page).toHaveURL(/\?panel=lead\./);
  expect(mock.world.projects.at(-1)).toMatchObject({ repo: `${CODE}/recipe-box-2` });
});

test("a lost answer makes nothing twice, and the page goes on once the project is there", async ({ page, orchard }) => {
  const { mock } = orchard;
  const projects = mock.world.projects.length;
  const { hear } = await asBefore(page, "**/api/projects");
  await orchard.open("new");
  await begins(page);
  mock.loseAnswers = mock.loseNews = true;
  await create(page).click();
  await expect(unknown(page)).toBeVisible();
  for (const one of [wish(page), name(page), projectChoice(page), page.getByRole("button", { name: "Change the folder" })]) await expect(one).toBeDisabled();
  await audit(page);
  mock.loseAnswers = false;
  await create(page).click();
  await expect(page).toHaveURL(/#\/projects\/[^/]+\?panel=lead\./);
  mock.loseNews = false;
  await hear();
  mock.changed();
  const [first, second] = taps(orchard);
  expect(second).toEqual(first);
  expect(mock.world.projects).toHaveLength(projects + 1);
  await expect(page.getByRole("group", { name: "You" })).toHaveCount(1);
});

test("a tap whose answer was lost is found also after a reload", async ({ page, orchard }) => {
  const { mock } = orchard;
  const projects = mock.world.projects.length;
  const { hear } = await asBefore(page, "**/api/projects");
  await orchard.open("new");
  await begins(page);
  mock.loseAnswers = mock.loseNews = true;
  await create(page).click();
  await expect(unknown(page)).toBeVisible();
  mock.loseAnswers = mock.loseNews = false;
  await page.reload();
  // It hears of the project only now, or it could go on in the moment in which it is loaded again.
  await expect(unknown(page)).toBeVisible();
  await hear();
  mock.changed();
  await expect(page).toHaveURL(/#\/projects\/[^/]+\?panel=lead\./);
  expect(mock.world.projects).toHaveLength(projects + 1);
  await page.goto(`${orchard.url}#/new`);
  await expect(wish(page)).toHaveValue("");
});

test("after a reload the very same tap can go out again, so the owner is never told to make a second folder", async ({ page, orchard }) => {
  const { mock } = orchard;
  const projects = mock.world.projects.length;
  const { hear } = await asBefore(page, "**/api/projects");
  await orchard.open("new");
  await begins(page);
  mock.loseAnswers = mock.loseNews = true;
  await create(page).click();
  await expect(unknown(page)).toBeVisible();
  mock.loseAnswers = false;
  // The page does not see yet that it arrived.
  await page.reload();
  await expect(unknown(page)).toBeVisible();
  await expect(wish(page)).toBeDisabled();
  await create(page).click();
  await expect(page).toHaveURL(/#\/projects\/[^/]+\?panel=lead\./);
  mock.loseNews = false;
  await hear();
  const [first, second] = taps(orchard);
  expect(second).toEqual(first);
  expect(mock.world.projects).toHaveLength(projects + 1);
});

test("whoever lets go of a tap that arrived cannot make a second project with the same words", async ({ page, orchard }) => {
  const { mock } = orchard;
  const projects = mock.world.projects.length;
  const { hear } = await asBefore(page, "**/api/projects");
  await orchard.open("new");
  await begins(page);
  mock.loseAnswers = mock.loseNews = true;
  await create(page).click();
  await expect(unknown(page)).toBeVisible();
  mock.loseAnswers = false;
  await page.getByRole("button", { name: "Change it" }).click();
  await expect(wish(page)).toBeEnabled();
  await expect(wish(page)).toBeFocused();
  // The folder stays the one that was sent, so the Host sees that it is the same.
  await expect(page.getByLabel("New folder")).toHaveValue(`${CODE}/recipe-box`);
  await create(page).click();
  await expect(page.getByRole("alert")).toContainText(`There is already something at ${CODE}/recipe-box.`);
  await expect(wish(page)).toHaveValue("Build me a recipe box");
  expect(mock.world.projects).toHaveLength(projects + 1);
  mock.loseNews = false;
  await hear();
});

test("two windows with the same words make two folders only if the owner agrees to the second one", async ({ page, orchard }) => {
  const { mock } = orchard;
  const projects = mock.world.projects.length;
  await orchard.open("new");
  await begins(page);
  const other = await page.context().newPage();
  await other.goto(`${orchard.url}#/new`);
  await expect(wish(other)).toHaveValue("Build me a recipe box");
  await expect(folder(other, `${CODE}/recipe-box`)).toBeVisible();
  await create(page).click();
  await expect(page).toHaveURL(/\?panel=lead\./);
  await expect(folder(other, `${CODE}/recipe-box-2`)).toBeVisible();
  await expect(other.getByText(/the folder of the new project/)).toBeVisible();
  await expect(create(other)).toHaveAttribute("aria-disabled", "true");
  await expect(wish(other)).toHaveValue("Build me a recipe box");
  expect(mock.world.projects).toHaveLength(projects + 1);
  await other.close();
});

test("the choice of a new project stays, and one can go back to another", async ({ page, orchard }) => {
  await orchard.open("projects/prj-pack/new");
  await wish(page).fill("Build me a recipe box");
  await addProject(page);
  await name(page).fill("Box");
  await page.goto(`${orchard.url}#/work`);
  await page.reload();
  await expect(page.locator("h1")).toHaveText("All work");
  await page.keyboard.press("Alt+KeyN");
  await expect(page).toHaveURL(/#\/new$/);
  await expect(name(page)).toHaveValue("Box");
  await pickProject(page, "Engineering pack");
  await expect(page).toHaveURL(/#\/projects\/prj-pack\/new$/);
  await expect(wish(page)).toHaveValue("Build me a recipe box");
  await expect(name(page)).toHaveCount(0);
});

test("in the demo a new project is made too, and nobody is sent to a repository of their own", async ({ page, orchard }) => {
  orchard.mock.demo = true;
  await orchard.open("new");
  await begins(page);
  await expect(page.getByRole("button", { name: "Use a repository that I have" })).toHaveCount(0);
  await create(page).click();
  await expect(page).toHaveURL(/\?panel=lead\./);
  expect(taps(orchard)).toHaveLength(1);
});

test("a task about an artifact begins in the field, below what stands there already", async ({ page, orchard }) => {
  orchard.mock.artifacts.fill();
  await orchard.open("projects/prj-orchard/new");
  await wish(page).fill("Ring only by day");
  await page.goto(`${orchard.url}#/tasks/t-pays?artifact=art-pull`);
  await page.getByRole("button", { name: /^More actions for / }).first().click();
  await tapRow(page.getByRole("menuitem", { name: "Begin another task about this" }));
  await expect(page).toHaveURL(/#\/projects\/prj-orchard\/new$/);
  await expect(wish(page)).toHaveValue(/^Ring only by day\n\nAbout “[^]+”, https:\/\/[^]+:\n$/);
  expect(orchard.sent()).toEqual([]);
});

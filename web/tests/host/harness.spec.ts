// Guards rights, data: an ended session, and a lost answer that happened once
import type { Page } from "@playwright/test";
import type { Thread } from "../../src/api/types.ts";
import { useRepository, sidebar, takes, SEND } from "../browser/orchard.ts";
import { expect, type Orchard, test } from "./orchard.ts";

const add = (page: Page) => page.getByRole("button", { name: "Add project" });
const title = (page: Page) => page.getByRole("heading", { level: 1 });

/** The sidebar has every project that the Host names. On a phone it lies over the page, so this closes it again. */
async function hasOneProject(page: Page): Promise<void> {
  await expect((await sidebar(page)).locator('a[href^="#/projects/"]').filter({ hasText: "Bells" })).toHaveCount(1);
  if (test.info().project.name === "phone") await page.keyboard.press("Escape");
}

/** Everything about a new project, up to the tap. */
async function fillIn(page: Page, orchard: Orchard): Promise<void> {
  await orchard.open("projects/new");
  await useRepository(page);
  await page.getByLabel("Repository folder").fill(orchard.repo);
  await page.getByLabel("Name", { exact: true }).fill("Bells");
  await expect(page.getByLabel("Branch new work starts from")).toHaveValue("main");
}

test("a lost answer stays lost, and the Host did once what the page asked twice", async ({ page, orchard }) => {
  await fillIn(page, orchard);
  orchard.loseAnswers = true;
  await add(page).click();
  await expect(page.getByRole("alert")).toContainText("not known whether this happened");
  expect(orchard.sent()).toMatchObject([{ path: "/api/projects", body: { name: "Bells", repo: orchard.repo, base: "main" } }]);
  // The Host did it, and its news still arrives.
  await hasOneProject(page);
  expect(page.url()).toBe(`${orchard.url}#/projects/new`);

  orchard.loseAnswers = false;
  await add(page).click();
  await expect(title(page)).toHaveText("Bells");
  await hasOneProject(page);
  const [first, again, ...more] = orchard.sent();
  expect(again).toEqual(first);
  expect(more).toEqual([]);
});

test("a slow change is under way on the page until the Host has it", async ({ page, orchard }) => {
  await fillIn(page, orchard);
  orchard.slow = 1000;
  const from = Date.now();
  await add(page).click();
  await expect.poll(() => orchard.sent().length).toBe(1);
  await expect(title(page)).toHaveText("New project");
  await expect(title(page)).toHaveText("Bells");
  expect(Date.now() - from).toBeGreaterThanOrEqual(1000);
  expect(orchard.sent()).toHaveLength(1);
});

test("the Host ends the session, and a new link opens the page again", async ({ page, orchard }) => {
  await orchard.open("settings");
  await expect(title(page)).toHaveText("Settings");
  await orchard.endSessions();
  await expect(title(page)).toHaveText("Sign in with your one-time code");
  await orchard.open("settings");
  await expect(title(page)).toHaveText("Settings");
});

for (const arrived of [true, false]) test(`a lost sign-out ${arrived ? "answer clears" : "request keeps"} the words after a reload`, async ({ page, orchard }) => {
  await orchard.open("new");
  const wish = page.getByLabel("What should be done?");
  const words = "Ring only by day";
  const kept = () => page.evaluate(() => JSON.stringify(localStorage));
  await wish.fill(words);
  expect(await kept()).toContain(words);
  await page.goto(`${orchard.url}#/settings`);
  // Lose the request or only its answer, and let no session read through until the page reloads.
  const session = "**/api/session";
  orchard.loseAnswers = "/api/session";
  await page.route(session, (route) => arrived && route.request().method() === "DELETE" ? route.continue() : route.abort());
  const lost = page.waitForEvent("requestfailed", (one) => one.method() === "DELETE" && one.url().endsWith("/api/session"));
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await lost;
  await expect(page.getByText("Orchard is not answering.")).toBeVisible();
  expect(await orchard.ask("/api/session")).toMatchObject(arrived ? { signedIn: false, left: true } : { signedIn: true });
  await page.reload();
  await page.unroute(session);
  if (arrived) {
    await expect(page.getByLabel("One-time code")).toBeVisible();
    expect(await kept()).not.toContain(words);
    await orchard.open("new");
  } else {
    await expect(title(page)).toHaveText("Settings");
    await page.goto(`${orchard.url}#/new`);
  }
  await expect(wish).toHaveValue(arrived ? "" : words);
});

test("without the Host the page says so, and it comes back by itself", async ({ page, orchard }) => {
  await orchard.open("settings");
  await expect(title(page)).toHaveText("Settings");
  orchard.stop();
  await page.reload();
  await expect(title(page)).toHaveText("Orchard is not answering");
  orchard.up = true;
  await expect(title(page)).toHaveText("Settings");
});

test("news arrives through the proxy as it happens, also after the stream broke", async ({ page, orchard, context }) => {
  await orchard.open("settings");
  const other = await context.newPage();
  await other.goto(await orchard.link());
  await expect(other.locator("#main")).toBeVisible();
  await other.goto(`${orchard.url}#/threads/new`);
  await other.getByLabel("What do you want to think over?").fill("Why is it slow?");
  await takes(other, /^Stand-in/);
  await other.getByRole("button", { name: SEND }).click();
  const nav = await sidebar(page);
  const row = nav.getByRole("link", { name: /^Why is it slow\?/ });
  // Threads at work are folded there, so the row itself comes only once the agent has finished, however long that takes.
  await expect(nav.getByRole("button", { name: /^Working/ }).or(row).first()).toBeVisible({ timeout: 5_000 });
  // Only the Host knows when that is. Both windows could hear of it equally late.
  await expect.poll(async () => (await orchard.ask<Thread[]>("/api/threads")).map(({ place }) => place), { intervals: [100] }).toEqual(["yours"]);
  await Promise.all([
    expect(row).toBeVisible({ timeout: 5_000 }),
    expect(other.getByRole("log").getByText("The cache is missing.")).toBeVisible({ timeout: 5_000 }),
    expect(other.getByRole("log").getByText(/^Working/)).toHaveCount(0, { timeout: 5_000 }),
  ]);

  const again = page.waitForRequest((request) => request.url().endsWith("/api/events"));
  // The other page loses its stream too, and until it is back it sends nothing.
  const away = other.getByText("Orchard is not answering.");
  const lost = away.waitFor();
  orchard.dropStreams();
  await Promise.all([again, lost]);
  await expect(away).toHaveCount(0);
  // Whatever the page has just heard has to stand there for a moment before a tap is meant for it too.
  await other.waitForTimeout(1100);
  await other.getByRole("button", { name: "Settle", exact: true }).click();
  await expect(other.getByText("Settled. A message brings it back.")).toBeVisible();
  await expect(row).toHaveCount(0, { timeout: 5_000 });
  await expect(nav.getByRole("button", { name: /^Settled/ })).toBeVisible();
});

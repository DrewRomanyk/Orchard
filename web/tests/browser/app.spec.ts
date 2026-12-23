import type { Page } from "@playwright/test";
import { expect, test } from "./orchard.ts";

/** What the page wrote on the app's icon last. */
async function icon(page: Page): Promise<() => Promise<number | undefined>> {
  await page.addInitScript(() => {
    navigator.setAppBadge = async (n) => void ((window as { badge?: number | undefined }).badge = n);
  });
  return () => page.evaluate(() => (window as { badge?: number }).badge);
}

/** The browser asks the worker only once it runs. */
const ready = (page: Page) => page.waitForFunction(() => navigator.serviceWorker.controller !== null);

test("the browser finds everything it needs to install Orchard", async ({ page, orchard }) => {
  await orchard.open();
  const cdp = await page.context().newCDPSession(page);
  const { errors, data } = await cdp.send("Page.getAppManifest");
  expect(errors).toEqual([]);
  expect(JSON.parse(data!)).toMatchObject({ name: "Orchard", display: "standalone" });
  const { installabilityErrors } = await cdp.send("Page.getInstallabilityErrors");
  // A test's browser keeps nothing, and such a one installs nothing.
  expect(installabilityErrors.map(({ errorId }) => errorId).filter((id) => id !== "in-incognito")).toEqual([]);
});

test("the title of every page and the icon say how many things need the owner", async ({ page, orchard }) => {
  const badge = await icon(page);
  await orchard.open("settings");
  await expect(page).toHaveTitle("(8) Settings · Orchard");
  expect(await badge()).toBe(8);
  const [request, task] = orchard.mock.request(orchard.mock.inbox().find((item) => item.kind === "question" && item.section === "needs_you")!.requestId!);
  request.with = "lead";
  orchard.mock.changed([task.id], [task.projectId]);
  await expect(page).toHaveTitle("(7) Settings · Orchard");
  expect(await badge()).toBe(7);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveTitle("Sign in · Orchard");
  expect(await badge()).toBe(0);
});

test("without the Host a sentence stands there, and the page comes back to the same place", async ({ page, orchard }) => {
  await orchard.open("settings");
  await ready(page);
  orchard.mock.stop();
  await page.reload();
  await expect(page.getByRole("heading")).toHaveText("Orchard is not answering");
  // Its own policy lets its few styles through.
  await expect(page.locator("body")).toHaveCSS("max-width", "512px");
  await expect(page).toHaveTitle("Orchard is not answering");
  orchard.mock.up = true;
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings", { timeout: 10_000 });
  expect(page.url()).toBe(`${orchard.url}#/settings`);
});

test("nothing is kept for later, so the page is always the Host's own", async ({ page, orchard }) => {
  await orchard.open();
  await ready(page);
  await page.reload();
  await expect(page.locator("#main h1")).toBeVisible();
  expect(await page.evaluate(async () => [await caches.keys(), (await indexedDB.databases()).length, localStorage.length])).toEqual([[], 0, 0]);
});

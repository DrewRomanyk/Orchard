// Guards rights, leaves, data: signing in again and out, and words that outlive an update
import type { Page } from "@playwright/test";
import { audit, expect, test } from "./orchard.ts";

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

test("the number of an old session does not stay on the icon", async ({ page, orchard }) => {
  const badge = await icon(page);
  await page.goto(orchard.url);
  await expect(page).toHaveTitle("Sign in · Orchard");
  expect(await badge()).toBe(0);
});

test("after an update of Orchard an open window goes on with the new page, in every tab", async ({ page, orchard }) => {
  await orchard.open("settings");
  const other = await page.context().newPage();
  await other.goto(`${orchard.url}#/work`);
  await expect(other).toHaveTitle(/^\(8\) All work/);
  const newer = (one: Page) => one.locator("html[data-build=newer]");
  // Every start of the Host ends the sessions.
  orchard.mock.build = (html) => html.replace("<html", '<html data-build="newer"');
  orchard.mock.endSessions();
  await expect(page.getByLabel("One-time code")).toBeVisible();
  await expect(other.getByLabel("One-time code")).toBeVisible();
  await expect(newer(page)).toHaveCount(0);
  await page.getByLabel("One-time code").fill(orchard.mock.code);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(newer(page)).toHaveCount(1);
  await expect(page).toHaveTitle("(8) Settings · Orchard");
  await expect(newer(other)).toHaveCount(1);
  await expect(other).toHaveTitle(/^\(8\) All work/);
});

test("words for a new task outlive an update, and nothing waits for them", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard/new");
  const wish = page.getByLabel("What should be done?");
  await wish.fill("Ring only by day");
  orchard.mock.build = (html) => html.replace("<html", '<html data-build="newer"');
  orchard.mock.endSessions();
  await expect(page.getByText("What you were writing is still here")).toBeVisible();
  expect(await page.evaluate(() => document.body.innerText)).not.toContain("Ring only by day");
  await page.getByLabel("One-time code").fill(orchard.mock.code);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator("html[data-build=newer]")).toHaveCount(1);
  await expect(wish).toHaveValue("Ring only by day");
  expect(orchard.sent()).toEqual([]);
});

test("words that were not sent are still there after an update, and the page waits with the new one", async ({ page, orchard }) => {
  await orchard.open("threads/new");
  const title = page.getByRole("main").getByRole("textbox").first();
  await title.fill("Ring only by day");
  orchard.mock.build = (html) => html.replace("<html", '<html data-build="newer"');
  orchard.mock.endSessions();
  await expect(page.getByText("What you were writing is still here")).toBeVisible();
  expect(await page.evaluate(() => document.body.innerText)).not.toContain("Ring only by day");
  await page.getByLabel("One-time code").fill(orchard.mock.code);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(title).toHaveValue("Ring only by day");
  await expect(page.getByText("this page is from before")).toBeVisible();
  await audit(page);
  await title.fill("");
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "load the page again" }).click();
  await expect(page.locator("html[data-build=newer]")).toHaveCount(1);
  await expect(page.getByText("this page is from before")).toHaveCount(0);
});

test("a Host that takes the connection and stays silent counts as away", async ({ page, orchard }) => {
  await orchard.open("settings");
  await ready(page);
  orchard.mock.silent = true;
  const from = Date.now();
  void page.reload().catch(() => undefined);
  await expect(page.getByRole("heading", { name: "Orchard is not answering" })).toBeVisible({ timeout: 14_000 });
  expect(Date.now() - from).toBeGreaterThan(9000);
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
  expect(await page.evaluate(async () => [await caches.keys(), (await indexedDB.databases()).length, Object.keys(localStorage)])).toEqual([[], 0, ["orchard.page-key"]]);
});

test("a reload and a second tab stay signed in, and signing out ends both and leaves nothing", async ({ page, context, orchard }) => {
  await orchard.open();
  await page.reload();
  await expect(page.locator("#main")).toBeVisible();
  const second = await context.newPage();
  await second.goto(`${orchard.url}#/settings`);
  await second.getByRole("button", { name: "Sign out" }).click();
  for (const tab of [page, second]) await expect(tab.getByRole("heading", { level: 1 })).toHaveText("Sign in with your one-time code");
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
});

test("without its half of the sign-in the page asks for a code, once, and a new code works", async ({ page, orchard }) => {
  await orchard.open();
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sign in with your one-time code");
  await expect(page.getByText("does not let Orchard store anything")).toHaveCount(0);
  await page.getByLabel("One-time code").fill(orchard.mock.code);
  await page.keyboard.press("Enter");
  await expect(page.locator("#main")).toBeVisible();
});

test("a link that does not sign in says why, and a new code works", async ({ page, orchard }) => {
  const sent: string[] = [];
  // Before the page is there, because one request may still go past while Chrome begins to hold them back, and the mock would answer it.
  await page.route("**/api/session", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    sent.push((route.request().postDataJSON() as { code: string }).code);
    return sent.at(-1) === "lost-on-the-way" ? route.abort() : route.fallback();
  });
  await page.goto(`${orchard.url}#code=used-before`);
  await expect(page.getByRole("alert")).toContainText("does not work");
  await page.goto(`${orchard.url}#code=lost-on-the-way`);
  await expect.poll(() => sent).toEqual(["used-before", "lost-on-the-way"]);
  await expect(page.getByRole("alert")).toContainText("Orchard did not answer.");
  await page.getByLabel("One-time code").fill(orchard.mock.code);
  await page.keyboard.press("Enter");
  await expect(page.locator("#main")).toBeVisible();
});

for (const last of ["lost-on-the-way", "one that works"]) test(`a link opened before the one before it has an answer counts: ${last}`, async ({ page, orchard }) => {
  const sent: string[] = [];
  let answer = () => {};
  const waits = new Promise<void>((done) => (answer = done));
  await page.route("**/api/session", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const { code } = route.request().postDataJSON() as { code: string };
    sent.push(code);
    if (code === "used-before") await waits;
    return code === "lost-on-the-way" ? route.abort() : route.fallback();
  });
  await page.goto(`${orchard.url}#code=used-before`);
  await expect.poll(() => sent).toEqual(["used-before"]);
  const second = last === "lost-on-the-way" ? last : orchard.mock.code;
  await page.goto(`${orchard.url}#code=${second}`);
  await expect.poll(() => page.url()).toBe(orchard.url);
  answer();
  if (last === "lost-on-the-way") await expect(page.getByRole("alert")).toContainText("Orchard did not answer.");
  else await expect(page.locator("#main")).toBeVisible();
  expect(sent).toEqual(["used-before", second]);
});

test("a link opened by an owner who is signed in goes to Orchard, and they stay signed in", async ({ page, orchard }) => {
  await orchard.open("settings");
  const answered = page.waitForResponse((one) => one.url().endsWith("/api/session") && one.request().method() === "POST");
  await page.goto(`${orchard.url}#code=opened-later`);
  expect((await answered).request().postDataJSON()).toEqual({ code: "opened-later" });
  await expect(page.locator("#main")).toBeVisible();
  await expect(page).toHaveURL(orchard.url);
});

test("a browser that stores nothing says so, and works until the page loads again", async ({ page, orchard }) => {
  await page.addInitScript(() => Object.defineProperty(window, "localStorage", { get: () => { throw new DOMException("No", "SecurityError"); } }));
  let loads = 0;
  page.on("load", () => void loads++);
  await page.goto(orchard.url);
  await expect(page.getByText("This browser does not let Orchard store anything.")).toBeVisible();
  await page.getByLabel("One-time code").fill(orchard.mock.code);
  await page.keyboard.press("Enter");
  await expect(page.locator("#main")).toBeVisible();
  expect(loads).toBe(1);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sign in with your one-time code");
});

test("a page from before the second half reads that it is old, and its code still works", async ({ page, orchard }) => {
  // As such a page would send it.
  await page.route("**/api/session", async (route) => {
    const headers = { ...route.request().headers() };
    delete headers["x-orchard-page-key"];
    await route.continue({ headers });
  });
  await page.goto(orchard.url);
  await page.getByLabel("One-time code").fill(orchard.mock.code);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toHaveText("This page is older than Orchard. Load it again and sign in there. Your code was not used.");
});

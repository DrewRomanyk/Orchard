import type { Page } from "@playwright/test";
import { needsYou } from "../browser/orchard.ts";
import { expect, test } from "./orchard.ts";

/**
 * The demo as `orchard serve --demo` shows it, by the names of its buttons and texts. A document leads people through it word
 * for word, so whoever changes one of these changes that document too. What it always had is in the journey seven-steps.
 */
test.use({ demo: true });
// A phone has the same buttons, and each demo keeps the computer busy for a while.
test.skip(() => test.info().project.name === "phone", "once is enough");

/** Without the proxy of the other tests, because a panel comes only from the Host's own port. */
async function open(page: Page, start: () => Promise<{ url: string; link: () => Promise<string> }>, address = "needs-you") {
  const { url, link } = await start();
  await page.goto(await link());
  await expect(page.locator("#main")).toBeVisible();
  const at = async (address: string) => void await page.goto(`${url}#/${address}`);
  if (address !== "needs-you") await at(address);
  return at;
}

const heading = (page: Page) => page.getByRole("heading", { level: 1 });
const tap = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true }).click();
const task = async (page: Page, project: string, name: string) => {
  await page.getByRole("main").getByRole("link", { name: project }).click();
  await page.getByRole("main").getByRole("link", { name }).click();
  await expect(heading(page)).toHaveText(name);
};

test("the first page is whole from the start and stays as it is", async ({ page, start }) => {
  // Whatever the heading and the first table ever say, from their first moment on.
  await page.addInitScript(() => {
    const shown: string[] = [];
    Object.assign(window, { shown });
    new MutationObserver(() => {
      const table = document.querySelector("main table");
      const now = [document.querySelector("#needs"), ...table?.querySelectorAll("a") ?? []].map((one) => one?.textContent).join();
      if (location.hash.endsWith("/needs-you") && table && shown.at(-1) !== now) shown.push(now);
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  const go = await open(page, start);
  await go("needs-you");
  await expect(page.locator("#needs")).toHaveText("Needs you", { timeout: 1000 });
  await needsYou(page, 5);
  const main = page.getByRole("main");
  const rows = main.getByRole("table", { name: "Needs you" }).getByRole("link");
  const first = await rows.allTextContents();
  await go("projects");
  await main.getByRole("link", { name: "Crumb" }).click();
  await main.getByRole("link", { name: "Bread for a party" }).click();
  await expect(main.getByRole("listitem").filter({ hasText: "Bake more than one loaf" })).toContainText("Accepted");
  await expect(main.getByRole("listitem").filter({ hasText: "Round to what a scale shows" })).toContainText("Waiting");
  await go("needs-you");
  await needsYou(page, 5);
  await expect(rows).toHaveText(first);
  expect(await page.evaluate(() => (window as unknown as { shown: string[] }).shown)).toHaveLength(1);

  await go("accounts");
  const second = main.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Second stand-in" }) });
  await expect(second).toContainText("Weekly 6% left");
});

test("the Lead answers, and its list becomes two tasks", async ({ page, start }) => {
  const go = await open(page, start, "projects");
  const main = page.getByRole("main");
  await main.getByRole("link", { name: "Tide" }).click();
  await main.getByRole("link", { name: "Write to the Lead" }).click();
  await page.getByLabel("Give the Lead work, or ask it something").fill("What is missing in Tide?");
  await tap(page, "Send and start the Lead");
  await expect(page.getByRole("complementary", { name: "The Lead" }).getByText("Two things are missing in Tide")).toBeVisible();
  await go("needs-you");
  await needsYou(page, 6);
  await main.getByRole("link", { name: "New tasks: New tasks from the Lead" }).click();
  await tap(page, "Accept all 2 tasks");
  await expect(main.getByRole("link", { name: "Add a minute to a timer that rings" })).toBeVisible();
});

test("a thread gets an answer and becomes a task", async ({ page, start }) => {
  await open(page, start, "threads/new");
  const main = page.getByRole("main");
  await page.getByLabel("What do you want to think over?").fill("How do I begin?");
  await page.getByRole("radio", { name: /^Stand-in/ }).check();
  await tap(page, "Send and start");
  await expect(main.getByText("make a task of it")).toBeVisible();
  await main.getByRole("link", { name: "Turn into a task" }).click();
  await page.getByRole("radio", { name: /^Tide/ }).check();
  await page.getByLabel("What do you want from the Lead?").fill("Make a small first task of it.");
  await tap(page, "Hand it over and start the Lead");
  await expect(main.getByText("I left you a list with one new task: “Make a small first task of it”.")).toBeVisible();
});

/** Orchard looks at a repository once a minute, and at once before a start of what waits for it. This start names a worker that never was, so it is refused after the look. Orchard takes an answer from the last five seconds, so it can take a second one. */
async function lookNow(page: Page, waiting: string) {
  // One that the reload cuts off never gets its answer, and Playwright does not know all its headers.
  const [answer] = await Promise.all([page.waitForResponse((one) => one.url().endsWith("/api/tasks") && one.ok()), page.reload()]);
  const asked = answer.request();
  const headers = { ...await asked.allHeaders(), origin: new URL(asked.url()).origin };
  const read = async (path: string) => (await page.request.get(asked.url() + path, { headers })).json();
  const { id } = (await read("")).find(({ title }: { title: string }) => title === waiting);
  await expect(async () => {
    const { design, plan, phases: [first] } = await read(`/${id}`);
    const data = { requestId: crypto.randomUUID(), accountId: "stand-in", signedIn: "stand-in", publication: design.publication.number, plan: plan.version, generation: 1, baseCommit: "0".repeat(40), earlier: [], waiting: [] };
    const tried = await page.request.post(new URL(`/api/phases/${first.id}/start`, asked.url()).href, { headers, data });
    expect(await tried.json()).toMatchObject({ message: expect.stringContaining("has had a worker") });
    expect((await read(`/${id}`)).phases[0].status).toBe("ready");
  }).toPass({ timeout: 30_000, intervals: [1000] });
}

test("a pull request goes out and is merged, and what waited for it has a page to try", async ({ page, start, wrong }) => {
  test.setTimeout(240_000);
  const go = await open(page, start, "projects");
  const main = page.getByRole("main");
  await task(page, "Crumb", "Bake more than one loaf");
  await tap(page, "Open a pull request…");
  await tap(page, "Send it to tide/crumb");
  await expect(main.getByText("#8 at tide/crumb")).toBeVisible();
  await main.getByRole("link", { name: "Bake more than one loaf" }).click();
  const panel = page.frameLocator("iframe[data-shown]");
  await panel.getByRole("button", { name: "Suggest to merge…" }).click();
  // So soon after another tap Orchard cannot tell that this one was the owner's, and asks. Somebody slower gets the question at once.
  const look = page.getByRole("button", { name: "Look at it…" });
  const merge = page.getByRole("dialog").getByRole("button", { name: "Merge", exact: true });
  await expect(look.or(merge)).toBeVisible();
  if (await look.isVisible()) await look.click();
  await merge.click();
  await expect(panel.getByText("Merged into main", { exact: true })).toBeVisible();
  await go("needs-you");
  await lookNow(page, "Round to what a scale shows");
  const next = main.getByRole("link", { name: "Start: Round to what a scale shows" });
  await expect(next).toBeVisible();
  await next.click();
  await page.getByRole("link", { name: "Open the whole task" }).click();
  await page.getByRole("region", { name: "Start Implement" }).getByRole("radio", { name: /^Stand-in/ }).check();
  await tap(page, "Start with Stand-in");
  // What it looks like comes first, as the worker showed it.
  const shows = main.getByRole("region", { name: "What the worker shows" });
  await expect(shows.locator("img")).toHaveCount(2);
  await expect(shows.getByRole("img", { name: "before, now by part" })).toBeVisible();
  await expect.poll(() => shows.locator("img").evaluateAll((all) => all.map((one) => (one as HTMLImageElement).naturalWidth))).toEqual([720, 720]);
  await tap(page, "Try it");
  await tap(page, "Start it");
  const [tried] = await Promise.all([page.waitForEvent("popup"), page.getByRole("link", { name: "Open the page in a new tab" }).click()]);
  await expect(tried.getByText("water: 233 g")).toBeVisible();
  await tried.close();
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  // The stand-in asked for a pull request on its way. That is no row before all of it is accepted.
  await expect(main.getByRole("group", { name: "Asked for" })).toContainText("You decide once everything of the task is accepted.");
  const accept = async () => {
    // A check can end while the result is on screen, and then the page asks to read that first.
    const [yes, read] = [page.getByRole("button", { name: /^Accept commit [0-9a-f]{7}$/ }), page.getByRole("button", { name: "I read what changed" })];
    await expect(async () => {
      if (await read.isVisible()) await read.click();
      await expect(yes).toBeEnabled({ timeout: 500 });
    }).toPass({ timeout: 30_000 });
    await yes.click();
  };
  await accept();
  for (const phase of ["Verify", "Review"]) {
    await main.getByRole("button", { name: `${phase} Ready to start` }).click();
    const begin = page.getByRole("region", { name: `Start ${phase}` });
    await begin.getByRole("radio", { name: /^Stand-in/ }).check();
    await begin.getByRole("button", { name: "Start with Stand-in" }).click();
    await accept();
  }
  await go("needs-you");
  await main.getByRole("link", { name: /^Pull request: / }).click();
  await tap(page, "Open a pull request…");
  await expect(page.getByLabel("Title")).toHaveValue("Show weights that a scale can show");
  await tap(page, "Send it to tide/crumb");
  await expect(main.getByText("#9 at tide/crumb")).toBeVisible();
  // While it goes out, the page asks once more what would, and Orchard says that it goes out right now.
  wrong.splice(0, wrong.length, ...wrong.filter((what) => !/^422 .*\/pull-request$/.test(what)));
});

test("somebody else's pull request gets a review", async ({ page, start }) => {
  await open(page, start, "projects");
  const main = page.getByRole("main");
  await main.getByRole("link", { name: "Crumb" }).click();
  await main.getByRole("link", { name: "Review a pull request" }).click();
  await page.getByLabel("Link to the pull request").fill("https://github.com/tide/crumb/pull/7");
  await tap(page, "Look at it");
  await page.getByRole("radio", { name: /^Stand-in/ }).check();
  await tap(page, "Start the review of #7 with Stand-in");
  await expect(main.getByText("100 grams show as 4 oz and not as 3.5 oz")).toBeVisible();
});

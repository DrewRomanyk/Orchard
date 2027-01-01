// Guards nothing
import type { Page, Response } from "@playwright/test";
import { asksFor, needsYou, pick, pickProject, sidebar, tapRow, turning, turnIntoTask, SEND } from "../browser/orchard.ts";
import { expect, test } from "./orchard.ts";

/**
 * The demo as `orchard serve --demo` shows it, by the names of its buttons and texts. A document leads people through it word
 * for word, so whoever changes one of these changes that document too. What it always had is in the journey seven-steps.
 */
// The link comes once the whole story was played, and a busy computer takes its time for that.
test.describe.configure({ timeout: 180_000 });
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
const project = async (page: Page, name: string) => (await sidebar(page)).getByRole("link", { name, exact: true }).click();
const task = async (page: Page, of: string, name: string) => {
  await project(page, of);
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
      const now = [document.querySelector("#needs"), ...table?.querySelectorAll("td:nth-child(2)") ?? []].map((one) => one?.textContent).join();
      if (location.hash.endsWith("/needs-you") && table && shown.at(-1) !== now) shown.push(now);
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  const go = await open(page, start);
  await go("needs-you");
  await expect(page.locator("#needs")).toHaveText("Needs you", { timeout: 1000 });
  await needsYou(page, 11);
  const main = page.getByRole("main");
  const rows = main.getByRole("table", { name: "Needs you" }).getByRole("link");
  const first = await rows.allTextContents();
  await project(page, "ridgeline-web");
  await expect(main.getByRole("region", { name: /^Needs you/ }).getByRole("link", { name: "Sell day passes to guests" })).toBeVisible();
  await expect(main.getByRole("region", { name: /^Waiting/ }).getByRole("link", { name: "Show the day pass as a code for the door" })).toBeVisible();
  await go("needs-you");
  await needsYou(page, 11);
  await expect(rows).toHaveText(first);
  expect(await page.evaluate(() => (window as unknown as { shown: string[] }).shown)).toHaveLength(1);

  await go("accounts");
  const codex = main.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Codex" }) });
  await expect(codex).toContainText(/Weekly 6% left, starts again .*Over pace.*At this speed it runs out/);
});

test("the played agents, the Lead and the threads name the models that real ones have", async ({ page, start }) => {
  const go = await open(page, start);
  const main = page.getByRole("main");
  const atWork = main.getByRole("table", { name: "Working" });
  await expect(atWork.getByText(/(Opus|Sonnet|GPT-|Gemini) ?\d/).first()).toBeAttached();
  await expect(atWork.getByText(/Default model|cho(ose|oses|se) the model/)).toHaveCount(0);
  await task(page, "ridgeline-web", "Sell day passes to guests");
  await expect(main).toContainText(/GPT-6\.\d/);
  await go("needs-you");
  await project(page, "ridgeline-web");
  await (await sidebar(page)).getByRole("link", { name: "Ask the Lead" }).click();
  await expect(page.getByRole("complementary", { name: "The Lead" })).toContainText("GPT-6.2 Sol · high");
});

test("the Lead answers, and its list becomes two tasks", async ({ page, start }) => {
  const go = await open(page, start);
  const main = page.getByRole("main");
  await project(page, "ridgeline-web");
  await (await sidebar(page)).getByRole("link", { name: "Ask the Lead" }).click();
  await page.getByRole("textbox", { name: "Write to the Lead" }).fill("What is missing in ridgeline-web?");
  await tap(page, "Send");
  await expect(page.getByRole("complementary", { name: "The Lead" }).getByText("Two things are open that no task is about")).toBeVisible();
  await go("needs-you");
  await needsYou(page, 12);
  await main.getByRole("row").filter({ hasText: "Tell the desk who did not come" }).getByRole("link").click();
  await tap(page, "Accept and start when ready");
  await expect(main.getByRole("link", { name: "Tell the desk who did not come" })).toBeVisible();
  // Its design was approved with that tap, so its stand-in begins, and nobody taps again.
  await main.getByRole("link", { name: "Tell the desk who did not come" }).click();
  await expect(main.getByText("Ready to start")).toHaveCount(0);
  await expect(main.getByText("Orchard still waits for the checks of the pull request.", { exact: true })).toBeVisible();
  const draft = main.getByRole("region", { name: "Changes" });
  await expect(draft.getByRole("listitem").filter({ hasText: /Checks\s*Passed/ })).toBeVisible({ timeout: 30_000 });
  const asked = main.getByRole("region", { name: "What is asked of you" });
  await expect(asked).toContainText("Orchard looks once more before it goes on.");
  await expect(main.getByText("Result ready", { exact: true }).first()).toBeVisible({ timeout: 100_000 });
});

test("a thread gets an answer and becomes a task", async ({ page, start }) => {
  await open(page, start, "threads/new");
  const main = page.getByRole("main");
  await page.getByLabel("What do you want to think over?").fill("How do I begin?");
  await tap(page, "Send");
  await expect(main.getByText("make a task of it")).toBeVisible();
  await turnIntoTask(page);
  await pickProject(page, "ridgeline-web");
  await page.getByLabel("What do you want from the Lead?").fill("Make a small first task of it.");
  await turning(page).getByRole("button", { name: SEND }).click();
  await expect(page.getByRole("complementary", { name: "The Lead" }).getByText("I left you a list with one new task: “Make a small first task of it”.")).toBeVisible();
});

/** Orchard looks at a repository once a minute, and at once before a start of what waits for it. This start names a worker that never was, so it is refused after the look. Orchard takes an answer from the last five seconds, so it can take a second one. What was approved beforehand then starts by itself. */
async function lookNow(page: Page, waiting: string) {
  // One that the reload cuts off never gets its answer, and Playwright does not know all its headers.
  const [answer] = await Promise.all([page.waitForResponse((one) => one.url().endsWith("/api/tasks") && one.ok()), page.reload()]);
  const asked = answer.request();
  const headers = { ...await asked.allHeaders(), origin: new URL(asked.url()).origin };
  const read = async (path: string) => (await page.request.get(asked.url() + path, { headers })).json();
  const { id } = (await read("")).find(({ title }: { title: string }) => title === waiting);
  await expect(async () => {
    const { design, plan, phases: [first] } = await read(`/${id}`);
    const data = { requestId: crypto.randomUUID(), accountId: "claude", signedIn: "claude", publication: design.publication.number, plan: plan.version, generation: 1, baseCommit: "0".repeat(40), earlier: [], waiting: [] };
    if (first.status === "waits") expect((await page.request.post(new URL(`/api/phases/${first.id}/start`, asked.url()).href, { headers, data })).ok()).toBe(false);
    expect((await read(`/${id}`)).phases[0].status).toMatch(/^(working|result)$/);
  }).toPass({ timeout: 30_000, intervals: [1000] });
}

async function decide(page: Page, name: string) {
  // A check can end while the result is on screen, and then the page asks to read that first.
  const [yes, read] = [page.getByRole("button", { name, exact: true }), page.getByRole("button", { name: "I read what changed" })];
  await expect(async () => {
    if (await read.isVisible()) await read.click();
    await expect(yes).toBeEnabled({ timeout: 500 });
  }).toPass({ timeout: 30_000 });
  await yes.click();
}

test("Only accept leaves the pull request for a separate tap", async ({ page, start, wrong }) => {
  await open(page, start);
  await task(page, "ridgeline-web", "Say what to bring to a class");
  for (const phase of ["Implement", "Verify"]) {
    await expect(page.getByRole("region", { name: `Result of ${phase}` })).toBeVisible();
    await decide(page, "Accept");
    await tap(page, /^Start with /);
  }
  await expect(page.getByRole("button", { name: "Accept and open the pull request" })).toBeVisible();
  await tap(page, "Other ways");
  await tapRow(page.getByRole("menuitemradio", { name: "Only accept" }));
  const choice = page.waitForResponse((one) => one.request().method() === "POST" && one.url().endsWith("/result"));
  await decide(page, "Accept");
  const accepted = await choice;
  expect(accepted.request().postDataJSON()).toMatchObject({ decision: "only_accept" });
  expect(accepted.ok()).toBe(true);
  const { id, pullRequest } = await accepted.json();
  expect(pullRequest).toBeUndefined();
  const manual = page.getByRole("button", { name: "Open pull request", exact: true });
  await expect(manual).toBeVisible();
  await page.reload();
  await expect(manual).toBeVisible();
  const url = new URL(`/api/tasks/${id}/pull-request`, page.url()).href;
  // Once the owner sends, a last preview can find the work on its way or already sent.
  const previews: Response[] = [];
  page.on("response", (one) => {
    if (one.url() === url && one.request().method() === "GET" && one.status() === 422) previews.push(one);
  });
  const sent = page.waitForResponse((one) => one.request().method() === "POST" && one.url() === url);
  await manual.click();
  expect((await sent).ok()).toBe(true);
  await expect(page.getByRole("main").getByRole("heading", { name: /#213$/ })).toBeVisible();
  for (const preview of previews) {
    expect(["Orchard is sending this task's work right now.", "Pull request #213 was opened for this result already."]).toContain((await preview.json()).message);
    const index = wrong.indexOf(`422 ${url}`);
    if (index >= 0) wrong.splice(index, 1);
  }
  wrong.splice(0, wrong.length, ...wrong.filter((what) => !/^409 .*\/pull-request\?result=\w+$/.test(what)));
});

test("a pull request goes out and is merged, and what waited for it has a page to try", async ({ page, start, wrong }) => {
  test.setTimeout(240_000);
  const go = await open(page, start);
  const main = page.getByRole("main");
  // Numbers that a worker measured stand there as a chart, before the checks.
  await task(page, "ridgeline-web", "Say what to bring to a class");
  await expect(main.getByRole("region", { name: "What the worker shows" }).getByRole("img", { name: "signs by class" })).toBeVisible();
  await task(page, "ridgeline-web", "Sell day passes to guests");
  await tap(page, "Open pull request");
  await expect(main.getByRole("heading", { name: /#213$/ })).toBeVisible();
  await main.getByRole("region", { name: "Sell day passes to guests #213" }).getByRole("button", { name: "All about this pull request" }).click();
  const ready = "Pull request #213 is ready for you to merge.";
  const request = main.getByRole("region", { name: "Sell day passes to guests #213" });
  await expect(async () => {
    await page.getByRole("button", { name: "Look again" }).click({ timeout: 3000 });
    await expect(request).toContainText("ChecksPassed", { timeout: 2000 });
  }).toPass({ timeout: 30_000 });
  await expect(page.getByRole("navigation", { name: "Orchard" }).getByRole("link", { name: /Sell day passes to guests *, ready to merge/ })).toBeVisible();
  await expect(page.locator("[data-panel]").getByRole("button", { name: "Dismiss", exact: true })).toHaveCount(0);
  await go("needs-you");
  const needs = main.getByRole("table", { name: "Needs you" });
  await expect(needs).not.toContainText("The automatic checks passed");
  await expect(needs).toContainText(ready);
  await task(page, "ridgeline-web", "Sell day passes to guests");
  await expect(main.getByRole("region", { name: "What is asked of you" })).toContainText(ready);
  await expect(main.getByRole("button", { name: "Dismiss", exact: true })).toHaveCount(0);
  await request.getByRole("button", { name: "All about this pull request" }).click();
  await page.locator("[data-panel]").getByText("Conversations and files", { exact: true }).click();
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
  await expect(needs).not.toContainText(ready);
  await lookNow(page, "Show the day pass as a code for the door");
  await task(page, "ridgeline-web", "Show the day pass as a code for the door");
  await tap(page, "Try it");
  const [tried] = await Promise.all([page.waitForEvent("popup"), main.getByRole("link", { name: "Open the page in a new tab" }).click()]);
  // This one is of what was merged, and the code is of the work that waited for it.
  await tried.getByLabel("Name").fill("Noor");
  await tried.getByRole("button", { name: "Buy for" }).click();
  await expect(tried.getByText(/^Pass 1 for Noor is good for all three gyms on .*Door code: \w{3}-\w{3}$/)).toBeVisible();
  await tried.close();

  // The agent asked for a pull request on its way. That leaves nothing before all of it is accepted.
  await expect(main.getByRole("group", { name: "Requested pull request" })).toContainText("requests a pull request");
  await decide(page, "Accept");
  await tap(page, /^Start with /);
  await expect(page.getByRole("region", { name: "Result of Verify" })).toBeVisible();
  await decide(page, "Accept");
  await tap(page, /^Start with /);
  // One tap accepts the last of it and opens the pull request, with the words of the agent that are shown.
  await expect(main.getByText("Its title and text are filled in below.")).toBeVisible();
  await main.getByText(/ goes to ridgeline\/web as /).click();
  await expect(page.getByLabel("Title")).toHaveValue("Show the day pass as a code for the door");
  await decide(page, "Accept and open the pull request");
  await expect(main.getByText("#214 at ridgeline/web").or(main.getByRole("heading", { name: /#214$/ })).first()).toBeVisible();
  // While it goes out, the page asks once more what would, and Orchard says that it goes out right now, or that this result is decided already.
  wrong.splice(0, wrong.length, ...wrong.filter((what) => !/^(422 .*\/pull-request|409 .*\/pull-request\?result=\w+)$/.test(what)));
});

test("somebody else's pull request gets a review", async ({ page, start }) => {
  await open(page, start);
  const main = page.getByRole("main");
  await project(page, "ridgeline-web");
  await pick(page, "Review a pull request");
  await page.getByLabel("Pull request link").fill("https://github.com/ridgeline/web/pull/205");
  await asksFor(page, "GPT-6.2 Sol");
  await tap(page, "Review #205 with Codex");
  await expect(main.getByText("It rounds to whole euros, so €15.50 shows as €16")).toBeVisible();
});

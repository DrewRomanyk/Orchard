import type { Locator, Page } from "@playwright/test";
import { newTasks } from "../../mock/story.ts";
import type { Mock } from "../../mock/server.ts";
import { audit, expect, needsYou, sidebar, test } from "./orchard.ts";

const phone = () => test.info().project.name === "phone";
const needs = (page: Page) => page.getByRole("table", { name: "Needs you" });
const row = (page: Page, title: string) => needs(page).getByRole("row").filter({ hasText: title });
const titles = (table: Locator) => table.getByRole("link").allTextContents();
const menu = async (page: Page, button: RegExp | string, item: RegExp | string) => {
  await page.getByRole("button", { name: button }).click();
  await page.getByRole("menuitemradio", { name: item }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
};
/** The last question that is with the owner in the story, and the only one that is short. */
const REPLAY = "Question: Replay an approval after a restart";
/** A result with nothing to add to it. */
function plain(mock: Mock): void {
  const [phase] = mock.phase("t-late-build");
  Object.assign(phase.result!, { gaps: [], summary: "Late saves are refused, also after a restart." });
  for (const check of phase.checks) Object.assign(check, { state: "pass", commit: phase.result!.commit });
  mock.changed();
}

test("Home has every address that it had before, and the sidebar says how many things need the owner", async ({ page, orchard }) => {
  for (const address of ["", "inbox", "needs-you", "needs-you?kind=draft", "home"]) {
    await orchard.open(address);
    await expect(page.locator("h1")).toHaveText("Home");
    await expect(page).toHaveTitle(/^(\(\d+\) )?Home/);
    if (!phone()) await expect((await sidebar(page)).getByRole("link", { name: /^Home/ })).toHaveAttribute("aria-current", "page");
  }
  await expect(needs(page).getByRole("row")).toHaveCount(9);
  await audit(page);
});

test("what blocks others stands first, then the priority, then the oldest, and the owner's own order stays", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.home.own.set("t-guide", "urgent");
  mock.task("t-names").waits = [{ on: "t-council", until: "accepted", says: "Build waits." }] as never;
  await orchard.open();
  await expect(row(page, "Say when a council")).toContainText("Blocks 1 task");
  await expect(row(page, "Write the first-run guide")).toContainText("Urgent");
  await expect(row(page, REPLAY)).not.toContainText("Blocks");
  await expect.poll(async () => (await titles(needs(page))).slice(0, 2)).toEqual([expect.stringContaining("Say when a council"), expect.stringContaining("Write the first-run guide")]);
  await menu(page, "Order: What blocks others first", "By priority");
  await expect.poll(async () => (await titles(needs(page)))[0]).toContain("Write the first-run guide");
  await menu(page, "Order: By priority", "Oldest first");
  await page.reload();
  await expect(page.getByRole("button", { name: "Order: Oldest first" })).toBeVisible();
  expect(orchard.sent().map(({ body }) => body.sorted)).toEqual(["priority", "oldest"]);
});

test("a short question is answered in its row, which stays where it is and says how", async ({ page, orchard }) => {
  await orchard.open();
  const question = row(page, REPLAY);
  await expect(question).toContainText("Should the journey also stop between the receipt and the message?");
  await expect(question).toContainText("The journey takes a little longer and covers the last gap.");
  // The suggested one is the first.
  await expect(question.getByRole("button")).toHaveText(["Yes, stop there too, suggested", "No, five are enough"]);
  const before = await titles(needs(page));
  await question.getByRole("button", { name: "No, five are enough" }).click();
  await expect(question).toContainText("DecidedQuestion");
  await expect(question.getByRole("status")).toHaveText("No, five are enough");
  await expect(question.getByRole("button")).toHaveCount(0);
  await expect(question.getByRole("link")).toBeFocused();
  expect((await titles(needs(page))).slice(0, before.length)).toEqual(before);
  expect(orchard.sent()).toEqual([expect.objectContaining({ path: "/api/requests/req-point/answer", body: expect.objectContaining({ version: 1, publication: 1, responseId: "point-2", working: false }) })]);
  await audit(page);
  // The next time it is gone.
  await page.goto(`${orchard.url}#/work`);
  await page.goto(`${orchard.url}#/home`);
  await expect(row(page, "Should the journey also stop")).toHaveCount(0);
});

test("if the question changes under the finger nothing is sent for the new words, and a refusal stands in the row", async ({ page, orchard }) => {
  await orchard.open();
  // In this story its words change just as somebody answers it.
  const question = row(page, "Is a change to a public contract");
  await question.getByRole("button", { name: "Yes, always" }).click();
  await expect(needs(page).getByRole("alert")).toBeVisible();
  await expect(needs(page).getByText("Decided", { exact: true })).toHaveCount(0);
  orchard.mock.request("req-point")[0].ask = "Is five enough?";
  orchard.mock.changed();
  const other = row(page, "Is five enough?");
  await expect(other).toContainText("Changed while you were here: the words of the question.");
  await expect(other.getByRole("button", { name: "No, five are enough" })).toHaveAttribute("aria-disabled", "true");
  expect(orchard.sent()).toHaveLength(1);
});

test("a result with all checks passed is accepted in its row, and any other one is only opened", async ({ page, orchard }) => {
  await orchard.open();
  const result = row(page, "Refuse late saves");
  await expect(result).toContainText("Late saves are refused");
  await expect(result.getByRole("button")).toHaveCount(0);
  plain(orchard.mock);
  await expect(result).toContainText(/All \d checks passed/);
  await result.getByRole("button", { name: "Accept" }).click();
  await expect(result.getByRole("status")).toHaveText("Accepted");
  expect(orchard.sent()).toEqual([expect.objectContaining({ path: "/api/phases/t-late-build/result", body: expect.objectContaining({ decision: "accept", commit: "a41f09c2be70" }) })]);
});

test("a list that approves no design is accepted in its row", async ({ page, orchard }) => {
  const { world } = orchard.mock;
  const all = newTasks(world.projects[0]!, world.packs[0]!);
  world.proposals.push(all);
  await orchard.open();
  const list = row(page, "New tasks from the Lead");
  await expect(list).toContainText("“Write a month as CSV”");
  await expect(list.getByRole("button")).toHaveCount(0);
  for (const task of all.tasks) {
    task.approves = false;
    delete task.starts;
  }
  // Read anew: a list that changed on screen has to be read before it can be accepted.
  await page.reload();
  await list.getByRole("button", { name: "Accept all 3" }).click();
  await expect(list.getByRole("status")).toHaveText("3 tasks created");
  expect(orchard.sent()).toEqual([expect.objectContaining({ path: "/api/projects/prj-orchard/proposals/accept", body: expect.objectContaining({ proposal: 4, starts: [] }) })]);
});

test("one opens a decision beside the list, takes it, and J leads to the next one", async ({ page, orchard }) => {
  await orchard.open();
  await needsYou(page, 8);
  await row(page, "Refuse late saves").getByRole("link").click();
  await expect(page).toHaveURL(/#\/(home)?\?panel=phase\.t-late\.t-late-build/);
  const panel = phone() ? page.locator("#main") : page.getByRole("complementary", { name: "Your decision" });
  await expect(panel.getByRole("heading", { name: "Refuse late saves from a stopped worker" })).toBeVisible();
  const next = panel.getByRole("button", { name: /^Next decision/ });
  // The link beside the title is not under what lies over it.
  const whole = panel.getByRole("link", { name: "Open the whole task" });
  await whole.click({ trial: true });
  const [link, over] = [(await whole.boundingBox())!, (await next.boundingBox())!];
  expect(link.x + link.width).toBeLessThanOrEqual(over.x);
  await expect(next).toHaveText(/^\d \/ 8$/);
  await audit(page);
  const back = panel.getByRole("button", { name: "Ask for changes", exact: true });
  await back.click();
  await panel.getByRole("textbox").fill("Also say it in the log. J stands in here too.");
  await expect(page).toHaveURL(/panel=phase\.t-late\./);
  await back.click();
  await expect(panel.getByText("Also say it in the log.", { exact: false }).first()).toBeVisible();
  await expect(page).toHaveURL(/#\/(home)?\?panel=phase\.t-late\./);
  const was = page.url();
  await page.locator("h1").first().focus();
  await page.keyboard.press("j");
  await expect(page).not.toHaveURL(was);
  if (page.url().includes("panel=")) {
    await page.goBack();
    await expect(page).toHaveURL(/\/(#\/(home)?)?$/);
  }
});

test("the walk goes on over a page of its own, and shows itself nowhere else", async ({ page, orchard }) => {
  await orchard.open();
  await row(page, "Write the first-run guide").getByRole("link").click();
  await expect(page).toHaveURL(/#\/tasks\/t-guide\?/);
  const next = page.getByRole("button", { name: /^Next decision/ });
  await expect(next).toBeVisible();
  await audit(page);
  await page.goto(`${orchard.url}#/tasks/t-late`);
  await expect(page.locator("h1")).toHaveText("Refuse late saves from a stopped worker");
  await expect(next).toHaveCount(0);
});

test("the field sends what should be done to the Lead of the chosen project and shows it beside the list", async ({ page, orchard }) => {
  await orchard.open();
  const field = page.getByLabel("What should be done?");
  await expect(page.locator("h1")).toBeFocused();
  await expect(page.getByRole("button", { name: "Send", exact: true })).toHaveCount(0);
  await field.fill("Ring only by day");
  await page.getByLabel("Project", { exact: true }).selectOption({ label: "Engineering pack" });
  await expect(field).toHaveValue("Ring only by day");
  await page.goto(`${orchard.url}#/work`);
  await page.goto(`${orchard.url}#/home`);
  await expect(field).toHaveValue("Ring only by day");
  await expect(page.getByLabel("Project", { exact: true })).toHaveValue("prj-pack");
  await audit(page);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page).toHaveURL(/#\/(home)?\?panel=lead\.prj-pack$/);
  expect(orchard.sent()).toEqual([expect.objectContaining({ path: "/api/projects/prj-pack/lead/messages", body: expect.objectContaining({ text: "Ring only by day" }) })]);
  if (phone()) await page.goBack();
  await expect(field).toHaveValue("");
});

test("what is being worked on says what happens right now", async ({ page, orchard }) => {
  orchard.mock.home.steps.set("t-pays-review", { kind: "ran", text: "pnpm test", at: new Date().toISOString() });
  await orchard.open();
  const work = page.getByRole("table", { name: "Being worked on" });
  const mine = work.getByRole("row").filter({ hasText: "Show who pays" });
  await expect(mine).toContainText("Runs pnpm test");
  orchard.mock.home.steps.set("t-pays-review", { kind: "said", text: "I look at the last screen", at: new Date().toISOString() });
  orchard.mock.changed();
  await expect(mine).toContainText("I look at the last screen");
  await expect(work.getByRole("row").filter({ hasText: "Name branches the same way" })).toContainText("The Lead looks at its question");
});

/** Three answers of the Lead that can still be corrected. */
function answers(mock: Mock): void {
  const [request, task] = mock.request("req-sort");
  Object.assign(mock.phase("t-index-build")[0], { status: "working" });
  task.requests.push(...["req-b", "req-c"].map((id, i) => ({ ...structuredClone(request), id, ask: `Question ${i + 2}?`, answer: { ...request.answer!, at: new Date(Date.now() - 1000 * (i + 1)).toISOString() } })));
  mock.changed();
}

test("the owner looks through the answers of the Lead one at a time, and none comes back", async ({ page, orchard }) => {
  answers(orchard.mock);
  await orchard.open();
  await page.getByRole("link", { name: /^The Lead answered 3 questions for you/ }).click();
  await expect(page).toHaveURL(/#\/answers$/);
  await expect(page.getByText("1 of 3", { exact: true })).toBeVisible();
  const first = await page.locator("h1").textContent();
  await expect(page.locator("#main")).toContainText("Based on: Design r1, Acceptance 2");
  await audit(page);
  await page.keyboard.press("f");
  await expect(page.getByText("2 of 3", { exact: true })).toBeVisible();
  await expect(page.locator("h1")).not.toHaveText(first!);
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator("h1")).toHaveText(first!);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("c");
  const right = page.getByLabel("What is right?");
  await expect(right).toBeFocused();
  await page.keyboard.type("Sort by date, for sure");
  await expect(page.getByText("2 of 3", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Correct it" }).click();
  await expect(page.getByText("3 of 3", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Fine", exact: true }).click();
  await expect(page.locator("h1")).toHaveText("That was all");
  const [one, two, three] = orchard.sent();
  expect(one).toMatchObject({ path: "/api/inbox/looked-at", body: { questions: [expect.any(String)] } });
  expect(two).toMatchObject({ body: { note: "Sort by date, for sure", working: true } });
  expect(three).toMatchObject({ path: "/api/inbox/looked-at" });
  await page.getByRole("link", { name: "Back to Home" }).click();
  await expect(page.locator("h1")).toHaveText("Home");
  await expect(page.getByText(/^The Lead answered/)).toHaveCount(0);
});

test("all that is left is fine with one tap, and what cannot be corrected says why", async ({ page, orchard }) => {
  answers(orchard.mock);
  orchard.mock.phase("t-index-build")[0].status = "done";
  await orchard.open("answers");
  await expect(page.getByText(/^Build is accepted, so this answer is final for now/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Correct…" })).toHaveCount(0);
  await page.keyboard.press("c");
  await expect(page.getByLabel("What is right?")).toHaveCount(0);
  await page.getByRole("button", { name: "All fine" }).click();
  await expect(page.locator("h1")).toHaveText("That was all");
  expect(orchard.sent()).toEqual([expect.objectContaining({ path: "/api/inbox/looked-at", body: expect.objectContaining({ questions: expect.arrayContaining(["req-sort", "req-b", "req-c"]) }) })]);
});

test("the owner gives a priority from the menu or with P, and only there stands where it comes from", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard");
  await expect(page.locator("h1")).toHaveText("Orchard");
  await page.keyboard.press("p");
  await expect(page.getByRole("menuitemradio", { name: "Normal" })).toBeChecked();
  // On a phone the open menu covers what the audit would measure.
  if (!phone()) await audit(page);
  await page.getByRole("menuitemradio", { name: "High" }).click();
  await expect.poll(() => orchard.sent().at(-1)?.body.priority).toBe("high");
  await page.goto(`${orchard.url}#/tasks/t-guide`);
  await expect(page.locator("h1")).toHaveText("Write the first-run guide");
  await expect(page.locator("#main")).not.toContainText("High");
  await page.getByRole("button", { name: "More about this task" }).click();
  await expect(page.getByRole("menuitemradio", { name: /^As its project/ })).toBeChecked();
  await expect(page.getByRole("menuitemradio", { name: /^As its project/ })).toContainText("High");
  await page.getByRole("menuitemradio", { name: "Urgent" }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect.poll(() => orchard.sent().at(-1)).toMatchObject({ path: "/api/tasks/t-guide/priority", body: { priority: "urgent" } });
  expect(orchard.sent().at(-1)!.body).not.toHaveProperty("was");
  await menu(page, "More about this task", /^As its project/);
  await expect.poll(() => orchard.sent().at(-1)!.body.was).toBe("urgent");
  expect(orchard.sent().at(-1)!.body).not.toHaveProperty("priority");
});

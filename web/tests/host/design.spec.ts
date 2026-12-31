// Guards tap: what the owner accepts, sends back and approves is what they read
import type { BrowserContext, Page } from "@playwright/test";
import { audit, dock, needsYou, step, tapRow } from "../browser/orchard.ts";
import { acceptsEach, expect, loses, plays, test, toTask, type Orchard } from "./orchard.ts";

// Several runs follow each other here, and a busy computer takes its time for that.
test.describe.configure({ timeout: 180_000 });
const PLAYED = { timeout: 90_000 };

const question = (ask: string, more: object = {}) => ({ kind: "clarification", goal: "Know what quiet means", situation: "The brief does not say.", ask, blocking: true, safeDefault: "It rings as before.", ...more });
const CLOCK = question("Which clock counts?", { options: [{ label: "The phone's", consequence: "It follows them." }, { label: "The one at home", consequence: "It stays." }], recommendation: "The phone's" });
const NIGHT = question("When does the night begin?");

const ASKS = `call get_brief {}\ncall request_help ${JSON.stringify({ ...CLOCK, moreQuestions: [NIGHT] })}\nfinish\n`;
const design = (acceptance: string) => `# Quiet hours\n\n## Outcome\n\nAt night nothing rings.\n\n## Acceptance\n\n- ${acceptance}\n`;
const writes = (after: number, acceptance: string, answered: object[] = []) => `call get_brief {}\ncall take_messages {}\ncall save_progress {"note": "Read what came", "handled": "$ids"}\ncall get_brief {}\ncall write_design ${JSON.stringify({ after, text: design(acceptance), answered })}\ncall finish_phase {"summary": "One switch, and the phone decides.", "gaps": ["Nobody said what a holiday is."]}\nfinish\n`;
const reads = (...findings: object[]) => `call get_brief {}\ncall finish_phase ${JSON.stringify({ summary: "I tried each case.", gaps: [], review: findings.length > 0 ? "findings" : "clear", findings })}\nfinish\n`;
/** What the review found, as whoever designs reads it. */
const says = (finding: number, became: "repaired" | "not_followed", why: string) => ({ review: "$last:id@I tried each case.", finding, became, why });
const NINE = "## Outcome\n\nFrom nine on nothing rings.\n";
const BUILDS = 'call get_brief {}\nwrite notes.md right\ncall finish_phase {"summary": "It is quiet", "gaps": []}\nfinish\n';

const button = (page: Page, name: string | RegExp) => dock(page).getByRole("button", { name, exact: typeof name === "string" });
const part = (page: Page, name: "Brief" | "Design") => page.locator("section").filter({ has: page.getByRole("heading", { level: 2, name, exact: true }) }).last();
const taps = (orchard: Orchard, path: string) => orchard.sent().filter((one) => one.path.endsWith(path));

/** A brief that nobody sent, for an agent that plays `runs`, and one that `reviews` its designs. */
async function toBrief(page: Page, orchard: Orchard, runs: string[], reviews = [reads()]) {
  plays(orchard, "draft-the-design", runs);
  plays(orchard, "review-the-design", reviews);
  plays(orchard, "implement", [BUILDS]);
  await toTask(page, orchard, "Build a change");
  await expect(page.getByRole("region", { name: "Send brief r1" })).toBeVisible();
}

const changed = (page: Page) => dock(page).getByRole("status").filter({ hasText: "Changed while you were here:" });
const send = (page: Page, name = "Send") => button(page, name).click();
/** The line with all phases and steps of the workflow, which opens. */
const way = (page: Page) => page.getByRole("region", { name: /^Send brief|^Start the design again/ }).locator("summary").first();
const WITHOUT = "Approve without a review and start Build";
const AGAIN = "Save and start the design again";
const another = async (page: Page) => {
  await part(page, "Brief").locator("summary").first().click();
  await part(page, "Brief").getByRole("button", { name: "Edit the brief" }).click();
  await page.getByRole("textbox", { name: "Brief" }).fill(NINE);
};
const savesOnly = async (page: Page) => {
  await dock(page).getByRole("button", { name: "Other ways" }).click();
  await tapRow(page.getByRole("menuitemradio", { name: "Save only" }));
  await button(page, "Save as a new revision").click();
};

test("one agent asks, designs and is read, and only the yes to its design lets another one build", async ({ page, orchard }) => {
  await toBrief(page, orchard, [ASKS, writes(1, "At ten it is quiet")]);
  await expect(part(page, "Brief")).toContainText("r1, not sent yet");
  await expect(page.getByRole("heading", { level: 2, name: "Design", exact: true }), "only the timeline has one, because nobody can read a design yet").toHaveCount(1);
  await expect(page.getByRole("region", { name: "Send brief r1" })).toContainText("It only designs. You approve the design before anything is built.");
  await expect(page.getByRole("region", { name: "Send brief r1" })).toContainText(/Designs it:?/);
  // The whole choice, before the tap: the workflow with its phases and steps, and who does each.
  await expect(way(page)).toHaveText(/^Build a change: Design \(Draft the design, .+\), then Build \(Implement.*\) · .*Stand-in/);
  await expect(page.getByRole("region", { name: "Send brief r1" }), "nobody has to read who pays").not.toContainText(/costs|pays|plan/i);
  await audit(page);
  await send(page);

  await expect(page.getByRole("heading", { name: "The worker asks 2 questions" })).toBeVisible(PLAYED);
  await expect(step(page, "Align")).toHaveText(/needs you$/);
  await page.getByRole("article", { name: "Which clock counts?" }).getByRole("radio", { name: /^The phone's/ }).check();
  await page.getByRole("article", { name: "When does the night begin?" }).getByRole("textbox").fill("At ten.");
  await button(page, "Send 2 answers").click();

  // Nobody taps Continue, and what comes next is the design.
  const approve = page.getByRole("region", { name: "Approve v1" });
  await expect(approve).toBeVisible(PLAYED);
  expect(taps(orchard, "/continue")).toEqual([]);
  await expect(step(page, "Align")).toHaveText(/2 questions.*done$/);
  await expect(part(page, "Design")).toContainText("At ten it is quiet");
  await expect(part(page, "Design")).toContainText("Nobody said what a holiday is.");
  await expect(part(page, "Design")).toContainText("The review of v1: it found nothing to repair.");
  const asked = part(page, "Design").getByRole("region", { name: "Questions and answers" });
  await expect(asked.getByRole("listitem")).toHaveText([/Which clock counts\?.*Answered/, /When does the night begin\?.*Answered/]);
  await expect(approve).toContainText(/Builds it:?/);
  await expect(approve).toContainText("Stand-in");
  await expect(approve).not.toContainText(/costs|pays|on your .* plan/i);
  await expect(page.getByRole("link", { name: /Stand-in.*Thread/ }), "one conversation, with whoever designed it").toHaveCount(1);
  await audit(page);

  await page.goto(`${orchard.url}#/needs-you`);
  await needsYou(page, 1);
  await expect(page.getByRole("table", { name: "Needs you" })).toContainText("Design to approve");
  await page.getByRole("table", { name: "Needs you" }).getByRole("row").filter({ hasText: "Quiet hours" }).getByRole("link", { name: /Quiet hours/ }).click();
  await acceptsEach(page);
  await button(page, "Approve the design and start Build").click();
  await expect(page.getByText("The result of Implement waits for your decision")).toBeVisible(PLAYED);
  await expect(part(page, "Design")).toContainText(/v1, approved by you/);
  await expect(page.getByRole("link", { name: /Stand-in.*Thread/ }), "and one with whoever built it").toHaveCount(2);
  expect(taps(orchard, "/accept-brief")).toHaveLength(1);
  expect(taps(orchard, "/approve")).toHaveLength(1);
});

test("what a review found goes back to the same agent, which repairs it as v2 or says why not", async ({ page, orchard }) => {
  const found = [
    { weight: "small", text: "Ten or 22?", evidence: "Read it." },
    { weight: "blocks", text: "Children sleep before ten.", evidence: "The brief says so." },
    { weight: "matters", text: "It has no sound for the end.", evidence: "Read it." },
  ];
  const answered = [says(1, "repaired", "Acceptance says nine now."), says(2, "not_followed", "The brief wants no sound.")];
  await toBrief(page, orchard, [writes(1, "At ten it is quiet"), writes(2, "At nine it is quiet", answered)], [reads(...found), reads()]);
  await send(page);
  await expect(page.getByRole("region", { name: "Approve v1" })).toBeVisible(PLAYED);
  await expect(step(page, "Review the design")).toHaveText(/v1/);
  const review = page.getByRole("region", { name: "Review of v1" });
  const open = review.getByRole("list", { name: "Open" });
  await expect(open.getByRole("listitem")).toHaveText([/Children sleep before ten/, /It has no sound/, /Ten or 22/]);
  // What is small stays unless the owner wants it.
  for (const [n, is] of [[1, true], [2, true], [3, false]] as const) await expect(open.getByRole("checkbox", { name: `Send back finding ${n}` })).toBeChecked({ checked: is });
  await open.getByRole("checkbox", { name: "Send back finding 2" }).uncheck();
  const task = page.url();
  await page.goto(`${orchard.url}#/needs-you`);
  await expect(page.getByRole("table", { name: "Needs you" })).toBeVisible();
  await page.goto(task);
  await expect(open.getByRole("checkbox", { name: "Send back finding 2" }), "it waits while the owner looks elsewhere").not.toBeChecked();
  await open.getByRole("checkbox", { name: "Send back finding 2" }).check();
  await audit(page);

  await part(page, "Design").getByText("Ask for changes, with 2 findings").click();
  await expect(part(page, "Design")).toContainText("Repair findings 1 and 2 of the review of v1.");
  await page.getByLabel("What should change?").fill("Children sleep at nine.");
  await page.getByRole("button", { name: "Send it back" }).click();
  await expect(page.getByRole("heading", { name: "You sent v1 back" })).toBeVisible();
  expect(taps(orchard, "/reopen").map(({ body }) => (body as { note: string }).note)).toEqual(["Repair findings 1 and 2 of the review of v1.\n\nChildren sleep at nine."]);
  const resume = button(page, "Continue with Stand-in");
  await expect(resume).toBeEnabled();
  expect(taps(orchard, "/continue")).toEqual([]);
  await resume.click();

  await expect(page.getByRole("region", { name: "Approve v2" })).toBeVisible(PLAYED);
  await expect(part(page, "Design")).toContainText("Changed since the review. The review of v1: 3 findings, 1 open, 1 not followed and 1 repaired, as its agent says.");
  await expect(page.getByText("It changed since its review. Finding 3 of its review is open.")).toBeVisible();
  await expect(open.getByRole("listitem")).toHaveText([/Ten or 22/]);
  await expect(review.getByRole("list", { name: "Not followed" })).toContainText("The brief wants no sound.");
  await expect(review).not.toContainText("Acceptance says nine now.");
  await review.getByText("Repaired, as its agent says (1)").click();
  await expect(review).toContainText("Acceptance says nine now.");
  await part(page, "Design").getByRole("radio", { name: "What changed since v1" }).click();
  await expect(part(page, "Design").locator("ins")).toContainText("At nine it is quiet");
  await part(page, "Design").getByRole("button", { name: /^Version: v2/ }).click();
  await tapRow(page.getByRole("menuitemradio", { name: "v1", exact: true }));
  await expect(part(page, "Design")).toContainText("v2 is the newest version");
  await expect(review.getByRole("checkbox"), "nothing goes back from an older version").toHaveCount(0);
  await page.getByRole("button", { name: "Read v2" }).click();

  // One tap is left, whether or not somebody reads it again.
  await page.goto(`${orchard.url}#/needs-you`);
  await needsYou(page, 1);
  await expect(page.getByRole("table", { name: "Needs you" })).toContainText("Design to approve. Changed since the review");
  await page.getByRole("table", { name: "Needs you" }).getByRole("row").filter({ hasText: "Quiet hours" }).getByRole("link", { name: /Quiet hours/ }).click();
  await part(page, "Design").getByRole("link", { name: "Have v2 reviewed" }).click();
  await button(page, "Review v2 with Stand-in").click();
  await expect(page.getByRole("region", { name: "Review of v2" })).toContainText("this can be built as it stands", PLAYED);
  await acceptsEach(page);
  await button(page, "Approve the design and start Build").click();
  await expect(page.getByText("The result of Implement waits for your decision")).toBeVisible(PLAYED);
});

test("without an agent that finishes, the owner writes the design and it is built", async ({ page, orchard }) => {
  await toBrief(page, orchard, ["call get_brief {}\ncrash 3\n"]);
  // Else it begins again by itself, three times.
  await way(page).click();
  await page.getByRole("button", { name: "Change how often it tries again" }).click();
  await page.getByRole("radio", { name: "Never", exact: true }).check();
  await send(page);
  await expect(page.getByRole("heading", { name: /^The last worker/ })).toBeVisible(PLAYED);
  await expect(button(page, "Continue with Stand-in")).toBeVisible();
  await page.getByRole("button", { name: "write the design yourself" }).click();
  await page.getByRole("textbox", { name: "Design" }).fill(design("Mine"));
  const task = page.url();
  await page.goto(`${orchard.url}#/needs-you`);
  await expect(page.getByRole("table", { name: "Needs you" })).toBeVisible();
  await page.goto(task);
  await expect(page.getByRole("textbox", { name: "Design" }), "it waits while the owner looks elsewhere").toHaveValue(design("Mine"));
  await button(page, "Save as a new version").click();
  await expect(page.getByRole("region", { name: "Review v1" })).toBeVisible(PLAYED);
  await expect(page.getByText("Waits for you too"), "nobody waits for the agent that stopped").toHaveCount(0);
  await page.goto(`${orchard.url}#/needs-you`);
  await needsYou(page, 1);
  await expect(page.getByRole("table", { name: "Needs you" })).toContainText("Design to approve. No review is complete");
  await page.goto(task);
  await expect(step(page, "Align")).toHaveText(/Left out|left out|done/);
  await expect(step(page, "Review the design"), "nobody said yet that they do without it").toHaveText(/, later$/);
  await button(page, "Approve without a review").click();
  await acceptsEach(page);
  await button(page, WITHOUT).click();
  await expect(page.getByText("The result of Implement waits for your decision")).toBeVisible(PLAYED);
  await expect(step(page, "Review the design")).toHaveText(/, left out$/);
});

test("a design whose review failed waits for another one, or is approved without one, and that once", async ({ page, orchard }) => {
  await toBrief(page, orchard, [writes(1, "At ten it is quiet")], ["call get_brief {}\ncrash 3\n"]);
  // Else it begins again by itself, three times.
  await way(page).click();
  await page.getByRole("button", { name: "Change how often it tries again" }).click();
  await page.getByRole("radio", { name: "Never", exact: true }).check();
  await send(page);
  await expect(button(page, "Continue with Stand-in")).toBeVisible(PLAYED);
  await page.goto(`${orchard.url}#/needs-you`);
  await page.getByRole("table", { name: "Needs you" }).getByRole("row").filter({ hasText: "Quiet hours" }).getByRole("link", { name: /Quiet hours/ }).first().click();
  await page.getByRole("button", { name: "approve it without a review" }).click();
  await expect(page.getByRole("region", { name: "Review v1" })).toContainText("No review of this design is complete.");
  await expect(dock(page).getByRole("link", { name: "Review again" })).toBeVisible();
  await audit(page);
  await button(page, "Approve without a review").click();
  await expect(button(page, WITHOUT)).toBeVisible();
  await audit(page);
  await acceptsEach(page);
  await button(page, WITHOUT).dblclick();
  await expect(page.getByText("The result of Implement waits for your decision")).toBeVisible(PLAYED);
  expect(taps(orchard, "/approve").map(({ body }) => (body as { withoutReview?: boolean }).withoutReview)).toEqual([true]);
  await page.getByRole("link", { name: "About this task" }).click();
  await expect(page.getByText(/^1 worker so far$/), "two taps start one who builds").toBeVisible();
});

test("a brief is sent once, whatever becomes of the answer and in however many windows", async ({ page, context, orchard }) => {
  await toBrief(page, orchard, ["call get_brief {}\nhang\n", "call get_brief {}\nhang\n"]);
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(button(other, "Send")).toBeVisible();
  orchard.loseAnswers = true;
  await send(page);
  await expect(page.getByRole("alert")).toContainText("it is not known whether this happened");
  orchard.loseAnswers = false;
  await expect(step(page, "Align")).toHaveText(/, now$/);
  await expect(button(other, "Send"), "the other window sees that it happened").toHaveCount(0);
  await page.getByRole("link", { name: "About this task" }).click();
  await expect(page.getByText(/^1 worker so far$/)).toBeVisible(PLAYED);
});

test("another brief stops the agent and takes the first one's place, and saving it alone does neither", async ({ page, orchard }) => {
  await toBrief(page, orchard, ["call get_brief {}\nhang\n", writes(2, "At nine it is quiet")]);
  await send(page);
  // Before that, saving another brief ends the start, as it does with a design that the owner approved.
  await expect(page.getByRole("heading", { name: /at work on Draft the design/ })).toBeVisible(PLAYED);
  await another(page);
  await savesOnly(page);
  await expect(part(page, "Brief")).toContainText("r2 waits for your yes, r1 counts");
  await part(page, "Brief").getByRole("button", { name: "Revision: r2 (newest)" }).click();
  await expect(page.getByRole("menuitemradio")).toHaveText(["r2 (newest)", "r1 (sent)"]);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("region", { name: "Send brief r2" })).toContainText("This stops work that is running now");
  await expect(dock(page)).toContainText("Then Draft the design");
  expect(taps(orchard, "/accept-brief"), "the save alone").toHaveLength(1);
  await send(page, "Start the design again");
  await expect(page.getByRole("region", { name: "Approve v1" })).toBeVisible(PLAYED);
  await expect(part(page, "Design")).toContainText("At nine it is quiet");
});

test("one tap saves another brief and starts the design again, and with its answer lost it is still done once", async ({ page, orchard }) => {
  await toBrief(page, orchard, ["call get_brief {}\nhang\n", writes(2, "At nine it is quiet")]);
  await send(page);
  await expect(page.getByRole("heading", { name: /at work on Draft the design/ })).toBeVisible(PLAYED);
  await another(page);
  const region = page.getByRole("region", { name: "Start the design again" });
  await expect(region).toContainText("This stops work that is running now:");
  await expect(region.getByRole("listitem").first()).toHaveText(/^Draft the design on Stand-in/);
  await expect(way(page)).toHaveText(/^Build a change: Design .*Stand-in/);
  await audit(page);
  const id = /#\/tasks\/([^/?]+)/.exec(page.url())![1]!;
  await loses(page, orchard, `/api/tasks/${id}/accept-brief`, () => send(page, AGAIN));
  await expect(page.getByRole("region", { name: "Approve v1" })).toBeVisible(PLAYED);
  await expect(part(page, "Design")).toContainText("At nine it is quiet");
  await expect(part(page, "Brief")).toContainText("r2, sent by you");
  await expect(page.getByRole("textbox", { name: "Brief" })).toHaveCount(0);
  const [, tap, ...more] = taps(orchard, "/accept-brief").map(({ body }) => body);
  expect(tap).toMatchObject({ revision: 1, text: NINE, stops: [{ generation: 1 }], startsItself: { phases: [{ generation: 1 }, {}] } });
  expect(more).toEqual([]);
  expect(taps(orchard, "/design"), "nothing else saved it").toEqual([]);
});

test("a design is approved although a newer brief waits, and the page says which one it was made from", async ({ page, orchard }) => {
  await toBrief(page, orchard, [writes(1, "At ten it is quiet")]);
  await send(page);
  await expect(page.getByRole("region", { name: "Approve v1" })).toBeVisible(PLAYED);
  await another(page);
  await savesOnly(page);
  await expect(page.getByRole("region", { name: "Send brief r3" })).toBeVisible();
  // What the owner was reading stays open.
  await part(page, "Design").getByRole("button", { name: "Decide about v1" }).click();
  await expect(page.getByRole("region", { name: "Approve v1" })).toContainText("This builds v1, which was made from r1. Brief r3 is not part of it");
  await acceptsEach(page);
  await button(page, "Approve the design and start Build").click();
  await expect(page.getByText("The result of Implement waits for your decision")).toBeVisible(PLAYED);
  await expect(part(page, "Brief")).toContainText("You never sent r3. v1 was made from r1");
  await expect(step(page, "Brief")).toHaveText(/r1.*done$/);
});

/** The design v1 was made from the brief r1, and a second window saves the brief r3, which nobody sent. */
async function withNewerBrief(page: Page, context: BrowserContext, orchard: Orchard): Promise<Page> {
  await toBrief(page, orchard, [writes(1, "At ten it is quiet")]);
  await send(page);
  await expect(page.getByRole("region", { name: "Approve v1" })).toBeVisible(PLAYED);
  const other = await context.newPage();
  await other.goto(page.url());
  // Whoever came for the design keeps it. Without that name the page asks about the newer brief.
  await page.goto(`${page.url().split("?")[0]}?show=design`);
  await another(other);
  await savesOnly(other);
  await expect(other.getByRole("region", { name: "Send brief r3" })).toBeVisible();
  // The first window was about to approve v1, and reads which of the two texts is newer.
  await expect(changed(page)).toContainText("the brief, which has a newer revision");
  return other;
}

async function sendsLater(other: Page) {
  await dock(other).getByRole("button", { name: "Other ways" }).click();
  await tapRow(other.getByRole("menuitemradio", { name: "Send, start the design later" }));
  await button(other, "Send, start the design later").click();
}

/** The owner saves a design of their own, and the answer to that gets lost. */
async function losesTheAnswer(page: Page, orchard: Orchard) {
  await page.goto(`${page.url().split("?")[0]}?show=design`);
  await button(page, "Edit the design").click();
  await page.getByRole("textbox", { name: "Design" }).fill(design("Mine"));
  const id = /#\/tasks\/([^/?]+)/.exec(page.url())![1]!;
  await loses(page, orchard, `/api/tasks/${id}/design`, () => button(page, "Save as a new version").click());
  await expect(page.getByText("will not happen twice")).not.toHaveCount(0);
}

test("a design that was begun or read before another brief was sent is neither saved nor approved for that one", async ({ page, context, orchard }) => {
  const other = await withNewerBrief(page, context, orchard);
  // The first window begins to write for r1, and the second one sends r3.
  await page.goto(`${page.url().split("?")[0]}?show=design`);
  await button(page, "Edit the design").click();
  await page.getByRole("textbox", { name: "Design" }).fill(design("Mine"));
  await sendsLater(other);
  await expect(page.getByText("You sent brief r3 after you began this design.")).toBeVisible();
  await expect(button(page, "Save as a new version")).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("button", { name: "My text fits brief r3" }).click();
  await button(page, "Save as a new version").click();
  // The review was of the one before, which was made from another brief.
  await expect(page.getByRole("region", { name: "Review v2" })).toBeVisible(PLAYED);
  expect(taps(orchard, "/design").at(-1)!.body).toMatchObject({ isDesign: true, accepted: 2 });
});

for (const goesOn of [true, false]) test(`the owner’s own design is saved once although its answer got lost and a newer brief waits, ${goesOn ? "and what they type since goes on from it" : "and the same tap again opens it"}`, async ({ page, context, orchard }) => {
  await withNewerBrief(page, context, orchard);
  // So the newest of both texts is r3, and the design was begun from r2.
  await losesTheAnswer(page, orchard);
  if (goesOn) {
    await page.getByRole("textbox", { name: "Design" }).fill(design("Mine, and more"));
    await expect(page.getByRole("heading", { name: "Editing v2" })).toBeVisible();
    await expect(page.getByText("Changed while you were here:")).toHaveCount(0);
  }
  await button(page, "Save as a new version").click();
  await expect(page.getByRole("region", { name: goesOn ? "Approve v3" : "Approve v2" })).toBeVisible();
  const [, first, second] = taps(orchard, "/design").map(({ body }) => body);
  expect(first).toMatchObject({ after: 3, isDesign: true, accepted: 1 });
  if (goesOn) expect(second).toMatchObject({ after: 4, isDesign: true, accepted: 1, text: design("Mine, and more") });
  else expect(second).toEqual(first);
});

test("a design whose answer got lost is saved anew for the brief that the owner says it fits", async ({ page, context, orchard }) => {
  const other = await withNewerBrief(page, context, orchard);
  await losesTheAnswer(page, orchard);
  // The second window was about to send r3 while that design came.
  await expect(changed(other)).toContainText("the design, which has a newer version");
  await button(other, "I read what changed").click();
  await sendsLater(other);
  await expect(part(page, "Brief")).toContainText("r3, sent by you");
  // The save before can still go out as it did, and that one is no design for r3.
  const fits = page.getByRole("button", { name: "My text fits brief r3" });
  await expect(fits).toHaveCount(0);
  const text = page.getByRole("textbox", { name: "Design" });
  await text.fill(design("Something else"));
  await fits.click();
  await text.fill(design("Mine"));
  await button(page, "Save as a new version").click();
  await expect(page.getByRole("region", { name: "Review v3" })).toBeVisible();
  const [, first, second] = taps(orchard, "/design").map(({ body }) => body);
  expect(first).toMatchObject({ after: 3, accepted: 1, text: design("Mine") });
  expect(second).toMatchObject({ after: 4, accepted: 2, text: design("Mine") });
});

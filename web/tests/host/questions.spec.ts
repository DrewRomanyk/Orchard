// Guards tap, data: one tap answers what was on screen, and each question once
import type { Page } from "@playwright/test";
import { audit, dock, needsYou } from "../browser/orchard.ts";
import { acceptsEach, expect, test, toApprove, type Orchard } from "./orchard.ts";

// Two workers one after the other, which takes a full computer more than a minute.
test.describe.configure({ timeout: 240_000 });
/** The stand-in has to get its turn on a full computer. */
const PLAYED = { timeout: 90_000 };

const one = (ask: string, situation: string, more: object = {}) => ({ kind: "clarification", goal: "Know how it rings", situation, ask, blocking: true, safeDefault: "It rings as before.", ...more });
const CLOCK = one("Which clock counts?", "People travel.", {
  options: [{ label: "The phone's", consequence: "It follows them." }, { label: "The one at home", consequence: "It stays." }], recommendation: "The phone's",
});
const NIGHT = one("When does the night begin?", "The design says only at night.");
const BELL = one("Which bell rings on a holiday?", "There are two of them.", { options: [{ label: "The small one", consequence: "Nobody wakes up." }, { label: "None", consequence: "It is quiet." }] });

const asks = (...[first, ...more]: object[]) => `call get_brief {}\ncall request_help ${JSON.stringify({ ...first, moreQuestions: more })}\nfinish\n`;
const HEARS = 'call get_brief {}\ncall take_messages {}\nwrite notes.md right\ncall finish_phase {"summary": "It knows all of it", "gaps": [], "handled": "$ids"}\nfinish\n';

const card = (page: Page, ask: string) => page.getByRole("article", { name: ask });
const send = (page: Page, name: string) => dock(page).getByRole("button", { name, exact: true });
const answers = (orchard: Orchard) => orchard.sent().filter(({ path }) => path.endsWith("/answer"));

/** One worker asked these at once, and the page of its task is open. */
async function asked(page: Page, orchard: Orchard, ...questions: object[]) {
  await toApprove(page, orchard, [asks(...questions), HEARS]);
  await acceptsEach(page);
  await dock(page).getByRole("button", { name: "Approve and start with Stand-in" }).click();
  await expect(page.getByRole("heading", { name: `The worker asks ${questions.length} questions` })).toBeVisible(PLAYED);
}

test("the owner answers all questions of a worker with one tap, and it goes on once", async ({ page, orchard }) => {
  await asked(page, orchard, CLOCK, NIGHT, BELL);
  const task = page.url();
  await expect(send(page, "Send answers")).toHaveAccessibleDescription("Choose an answer first.");
  // What stands behind a question is folded away, and what one decides about is not.
  await expect(card(page, "Which clock counts?")).not.toContainText("People travel.");
  await card(page, "Which clock counts?").getByText("Background").click();
  await expect(card(page, "Which clock counts?")).toContainText("People travel.");
  await expect(card(page, "Which clock counts?")).toContainText("It follows them.");
  await audit(page);

  await page.goto(`${orchard.url}#/needs-you`);
  await needsYou(page, 1);
  const row = page.getByRole("table", { name: "Needs you" }).getByRole("row").filter({ hasText: "Quiet hours" });
  await expect(row).toContainText("3 questions: Which clock counts?");
  const buttons = row.getByRole("button");
  if (test.info().project.name === "phone") {
    await expect(buttons).toHaveCount(1);
    await expect(buttons).toHaveAccessibleName("More about Quiet hours");
    await expect(buttons).toHaveAttribute("aria-haspopup", "menu");
  } else await expect(buttons, "one button for all of them stands beside the task").toHaveCount(0);
  await page.goto(task);

  await card(page, "Which clock counts?").getByRole("radio", { name: /^The phone's/ }).check();
  await expect(send(page, "Send 1 answer")).toBeVisible();
  await expect(page.getByText("2 questions stay open.")).toBeVisible();
  await card(page, "Which bell rings").getByRole("radio", { name: "Something else" }).check();
  await expect(send(page, "Send 1 answer")).toHaveAccessibleDescription("Write your answer to question 3 first.");
  await card(page, "Which bell rings").getByRole("textbox").fill("The old one.");
  await expect(send(page, "Send 2 answers")).toBeVisible();

  // Nothing of it is lost with the page.
  await page.reload();
  await expect(card(page, "Which clock counts?").getByRole("radio", { name: /^The phone's/ })).toBeChecked();
  await expect(card(page, "Which bell rings").getByRole("textbox")).toHaveValue("The old one.");
  await card(page, "When does the night begin?").getByRole("textbox").fill("At ten.");
  await expect(page.getByText(/^Implement goes on with/)).toBeVisible();
  await expect(dock(page), "the button stands far from that line").toContainText("3 of 3 ready, then Implement goes on");
  expect(answers(orchard)).toEqual([]);
  await audit(page);
  await send(page, "Send 3 answers").click();

  await expect(page.getByText("The result of Implement waits for your decision")).toBeVisible(PLAYED);
  const [tap, ...others] = answers(orchard);
  expect(others).toEqual([]);
  expect(tap!.body).toMatchObject({ continues: { accountId: "stand-in" }, more: [{ note: "At ten." }, { note: "The old one." }] });
  expect(orchard.sent().filter(({ path }) => path.endsWith("/continue")), "nobody taps Continue").toEqual([]);
  await expect(page.getByRole("heading", { name: "The worker asked 3 questions" })).toBeVisible();
  // Nothing is left to come back with the next page.
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
});

test("some answers alone start nothing, and the last one does", async ({ page, orchard }) => {
  await asked(page, orchard, CLOCK, NIGHT);
  // Whoever tapped an answer can still leave the question open.
  await card(page, "Which clock counts?").getByRole("radio", { name: "Something else" }).check();
  await expect(send(page, "Send answers")).toHaveAccessibleDescription("Write your answer to question 1 first.");
  await card(page, "Which clock counts?").getByRole("button", { name: "Leave it open (question 1)" }).click();
  await expect(card(page, "Which clock counts?").getByRole("heading")).toBeFocused();
  await expect(send(page, "Send answers")).toHaveAccessibleDescription("Choose an answer first.");
  await card(page, "Which clock counts?").getByRole("radio", { name: /^The one at home/ }).check();
  await expect(page.getByText("1 question stays open. Implement goes on once you give the last answer.")).toBeVisible();
  await send(page, "Send 1 answer").click();
  await expect(card(page, "Which clock counts?")).toContainText("Your decision for r1");
  expect(answers(orchard)[0]!.body).not.toHaveProperty("continues");
  // The other question is still where it was, and its button asks nobody to read what the owner did themselves.
  await expect(page.getByText("Changed while you were here:")).toHaveCount(0);
  await expect(card(page, "When does the night begin?").getByRole("heading")).toBeFocused();

  await page.goto(`${orchard.url}#/needs-you`);
  const row = page.getByRole("table", { name: "Needs you" }).getByRole("row").filter({ hasText: "Quiet hours" });
  await expect(row).toContainText("When does the night begin?");
  await expect(row).not.toContainText("questions:");
  await page.goBack();
  await expect(send(page, "Send answers")).toHaveAccessibleDescription("Write your answer first.");
  await card(page, "When does the night begin?").getByRole("textbox").fill("At ten.");
  await send(page, "Send 1 answer").click();
  await expect(page.getByText("The result of Implement waits for your decision")).toBeVisible(PLAYED);
  expect(answers(orchard).at(-1)!.body).toMatchObject({ continues: { accountId: "stand-in" } });
});

test("an answer that is lost is no second one, and another window's answer stops the tap", async ({ page, context, orchard }) => {
  await asked(page, orchard, CLOCK, NIGHT, BELL);
  const other = await context.newPage();
  await other.goto(page.url());
  await card(other, "Which bell rings").getByRole("radio", { name: /^None/ }).check();
  await card(page, "Which bell rings").getByRole("radio", { name: /^The small one/ }).check();
  await card(page, "Which clock counts?").getByRole("radio", { name: /^The phone's/ }).check();
  await send(other, "Send 1 answer").click();
  await expect(card(other, "Which bell rings")).toContainText("Your decision for r1");

  // The page has read of it, so nothing of this tap goes out before the owner has too.
  await expect(page.getByText("Changed while you were here: question 3. Nothing was sent.")).toBeVisible();
  await expect(card(page, "Which bell rings")).toContainText("None");
  await page.getByRole("button", { name: "I read what changed" }).click();
  await card(page, "When does the night begin?").getByRole("textbox").fill("At ten.");
  orchard.loseAnswers = true;
  await send(page, "Send 2 answers").click();
  await expect(page.getByRole("alert")).toContainText("it is not known whether this happened");
  orchard.loseAnswers = false;
  await expect(page.getByText("The result of Implement waits for your decision")).toBeVisible(PLAYED);
  expect(answers(orchard), "one tap in each window").toHaveLength(2);
  await page.getByRole("link", { name: "About this task" }).click();
  await expect(page.getByText(/^2 workers so far$/), "it went on once").toBeVisible();
  expect(await page.evaluate(() => sessionStorage.length), "nothing stays of what nobody can answer any more").toBe(0);
});

test("what another window did meanwhile is still news after the owner's own tap", async ({ page, context, orchard }) => {
  await asked(page, orchard, CLOCK, NIGHT, BELL);
  const other = await context.newPage();
  await other.goto(page.url());
  await card(other, "Which bell rings").getByRole("radio", { name: /^None/ }).check();
  await card(page, "Which clock counts?").getByRole("radio", { name: /^The phone's/ }).check();
  orchard.slow = 4000;
  await send(page, "Send 1 answer").click();
  await expect.poll(() => answers(orchard).length).toBe(1);
  orchard.slow = 0;
  await send(other, "Send 1 answer").click();
  await expect(card(other, "Which bell rings")).toContainText("Your decision for r1");

  await expect(card(page, "Which clock counts?")).toContainText("Your decision for r1");
  await card(page, "When does the night begin?").getByRole("textbox").fill("At ten.");
  await expect(page.getByText("Changed while you were here: question 3.")).toBeVisible();
  await expect(send(page, "Send 1 answer")).toHaveAccessibleDescription("Off until you have read what changed.");
  await page.getByRole("button", { name: "I read what changed" }).click();
  await send(page, "Send 1 answer").click();
  await expect(page.getByText("The result of Implement waits for your decision")).toBeVisible(PLAYED);
});

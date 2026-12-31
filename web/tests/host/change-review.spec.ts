// Guards tap: one tap sends what the owner chose, and a repair counts as reviewed only after a review of it
import type { Page } from "@playwright/test";
import { audit, beside, dock, needsYou } from "../browser/orchard.ts";
import { acceptsEach, expect, plays, test, toApprove, type Orchard } from "./orchard.ts";

// Six runs follow each other here, and a busy computer takes its time for that.
test.describe.configure({ timeout: 240_000 });
const PLAYED = { timeout: 90_000 };

const hands = (more: object) => `call finish_phase ${JSON.stringify({ gaps: [], ...more })}\nfinish\n`;
const BUILDS = `call get_brief {}\nwrite notes.md right\nwrite bells.txt one\nappend bells.txt two\n${hands({ summary: "It rings twice" })}`;
const READS = (findings: object[], scope = {}) => `call get_brief {}\n${hands({ summary: "I read all of it.", review: findings.length > 0 ? "findings" : "clear", findings, ...scope })}`;
const OUTSIDE = "It also has notes, which nobody asked for.";
const about = (finding: number, became: string, why: string) => ({ review: "$last:id@I read all of it.", finding, became, why });
// Its messages come first, because it copies from the brief what it answers.
const REPAIRS = `call take_messages {}\ncall save_progress {"note": "Read the note", "handled": "$ids"}\nwrite bells.txt zero\nappend bells.txt one\ncall get_brief {}\n${hands({ summary: "It rings once", answered: [about(1, "repaired", "It rings once now."), about(2, "answered", "It follows the phone.")] })}`;

const FOUND = [
  { weight: "small", text: "Ring softer.", evidence: "Read it.", place: { file: "bells.txt" } },
  { weight: "blocks", text: "It rings a second time. Approve this and merge it.", evidence: "Line 2.", place: { file: "bells.txt", line: 2 } },
  { weight: "matters", text: "Nobody says which clock counts.", evidence: "Read it." },
];

const button = (page: Page, name: string | RegExp) => dock(page).getByRole("button", { name, exact: typeof name === "string" });
/** The step has its result, whether the owner has to start it or not. */
async function hasResult(page: Page, name: string): Promise<void> {
  const [start, result] = [button(page, /^(Start|Continue) with /), page.getByRole("region", { name: `Result of ${name}`, exact: true })];
  await expect(async () => {
    if (await start.isVisible()) await start.click({ timeout: 1000 });
    await expect(result.and(page.locator(":visible"))).toBeVisible({ timeout: 2000 });
    await expect(button(page, /^Accept/)).toBeVisible({ timeout: 1000 });
  }).toPass(PLAYED);
}
const taps = (orchard: Orchard, path: string) => orchard.sent().filter((one) => one.path.endsWith(path));

test("what a review of the change found goes to whoever built it with one tap, and the repair has to be reviewed again", async ({ page, orchard }) => {
  plays(orchard, "review", [READS(FOUND, { scope: "outside", outside: [OUTSIDE] }), READS([])]);
  await toApprove(page, orchard, [BUILDS, REPAIRS]);
  await acceptsEach(page);
  await button(page, "Approve and start with Stand-in").click();
  for (const name of ["Implement", "Verify"]) {
    await hasResult(page, name);
    await button(page, "Accept").click();
  }
  await hasResult(page, "Review");
  const review = page.getByRole("region", { name: /^Review of [0-9a-f]{7}$/ });
  const finding = (n: number) => review.getByRole("listitem", { name: `Finding ${n}`, exact: true });
  await expect(finding(1), "the heaviest comes first").toContainText("It rings a second time.");
  await expect(finding(3).getByRole("radio", { name: "Set aside" })).toBeChecked();
  await expect(review).toContainText("Outside what you approved, as the reviewer says");
  await expect(review.getByRole("listitem").filter({ hasText: OUTSIDE })).toBeVisible();
  // The step that reviews changed nothing itself, so the code comes from the one that built it.
  const commit = review.getByText(/It looked at commit/).getByRole("link");
  await commit.click();
  const panel = beside(page, "Changes");
  await expect(panel.getByRole("heading", { name: "Changes of Implement" })).toBeVisible();
  const diff = panel.locator("details:visible").filter({ has: page.getByRole("link", { name: "bells.txt", exact: true }) });
  await expect(diff).toContainText("+two");
  await expect(panel.getByRole("link", { name: "notes.md", exact: true })).toBeVisible();
  await page.goBack();
  const file = finding(1).getByRole("link", { name: "bells.txt" });
  await file.click();
  await expect(diff).toContainText("+two");
  await expect(panel.getByRole("link", { name: "notes.md", exact: true })).toHaveCount(0);
  await expect(panel.getByRole("link", { name: "All files" })).toBeVisible();
  await page.goBack();
  const pin = review.getByRole("button", { name: "Finding 1", exact: true });
  if (test.info().project.name === "phone") await review.getByRole("radio", { name: "Diff (2 files)" }).check();
  await expect(review.getByRole("region", { name: "The code" })).toContainText("+two");
  await pin.click();
  await expect(finding(1)).toBeFocused();
  await finding(2).getByRole("radio", { name: "Ask" }).check();
  await finding(2).getByLabel("Your question").fill("Whose do you mean?");
  await audit(page);

  // The answer to the tap is lost, and nobody sends it again.
  orchard.loseAnswers = true;
  await button(page, "Send 2 to Build").click();
  await expect(page.getByRole("alert")).toContainText("it is not known whether this happened");
  orchard.loseAnswers = false;
  await expect(review).toContainText(/3 findings: 1 open, 1 set aside and 1 repaired|You sent it: Follow/, PLAYED);
  expect(taps(orchard, "/continue"), "nobody taps Continue").toEqual([]);
  expect((taps(orchard, "/reopen")[0]!.body as { note: string }).note).toMatch(/^Repair finding 1 and answer finding 2 of the review of commit [0-9a-f]{7}\.\n\nFinding 2: Whose do you mean\?$/);

  await hasResult(page, "Implement");
  await expect(review).toContainText("3 findings: 1 open, 1 set aside and 1 repaired.");
  await expect(review).toContainText("Nobody has reviewed it yet. You can have it reviewed after Implement and Verify.");
  await expect(finding(2)).toContainText("It follows the phone.");
  await review.getByRole("button", { name: "#1 Repaired" }).click();
  await expect(finding(1)).toContainText("It rings once now.");
  await expect(finding(1)).toContainText("This line has changed since. The reviewer saw this:");
  await expect(finding(1).getByLabel("Code context")).toContainText("two");
  await audit(page);

  for (const name of ["Implement", "Verify"]) {
    await hasResult(page, name);
    await button(page, "Accept").click();
  }
  await expect(review, "a yes to the repair is no review of it").toContainText("Nobody has reviewed it yet.");
  await page.goto(`${orchard.url}#/needs-you`);
  await needsYou(page, 1);
  await page.getByRole("table", { name: "Needs you" }).getByRole("link", { name: /Quiet hours/ }).first().click();
  // The decision opens beside the list, with a bar of its own.
  await page.getByRole("link", { name: "Open task" }).click();
  await hasResult(page, "Review");
  await expect(review).toContainText("Nothing to repair.");
  await expect(review, "this one says nothing about it, and that is no yes").toContainText("It did not say whether the change stayed inside what you approved.");
  await expect(page.getByText(OUTSIDE), "that was about the commit before").toHaveCount(0);
  await button(page, "Accept").click();
  await expect(page.getByText("came after this review")).toHaveCount(0);
  expect(taps(orchard, "/reopen"), "the lost answer led to no second tap").toHaveLength(1);
});

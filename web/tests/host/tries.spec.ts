import { execFileSync } from "node:child_process";
import { readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { dock, needsYou, newThings, step, tapRow } from "../browser/orchard.ts";
import { expect, test, type Orchard } from "./orchard.ts";

// Several runs and their checks follow each other here, and a busy computer takes its time for that.
test.describe.configure({ timeout: 180_000 });
const PLAYED = { timeout: 90_000 };

/** One run that writes this and hands it in. */
const handsIn = (words: string) => `
call get_brief {}
call take_messages {}
write notes.md ${words}
call finish_phase {"summary": "Wrote ${words}", "gaps": [], "handled": "$ids"}
finish
`;

const CHECK = 'echo "The notes say: $(cat notes.md)"\ngrep -q right notes.md\n';

/** A new task whose only check passes on the word "right", and the page on which its design waits. */
async function toApprove(page: Page, orchard: Orchard, runs: string[], check = CHECK) {
  orchard.script("implement", runs.map((run, i) => `== run ${i + 1}\n${run}`).join("\n"));
  writeFileSync(join(orchard.repo, "check.sh"), check);
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Drew", "-c", "user.email=drew@example.com", ...args], { cwd: orchard.repo });
  git("add", ".");
  git("commit", "--quiet", "--message=A check");
  await orchard.open("accounts");
  const standIn = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Stand-in", exact: true }) });
  await standIn.getByRole("button", { name: "Allow without a limit" }).click();
  await expect(standIn.getByRole("button", { name: "Allow without a limit" })).toHaveCount(0);
  await page.goto(`${orchard.url}#/projects/new`);
  await page.getByLabel("Repository folder").fill(orchard.repo);
  await page.getByLabel("Name", { exact: true }).fill("Bells");
  await expect(page.getByLabel("Branch new work starts from")).toHaveValue("main");
  await page.getByRole("button", { name: "Add a check" }).click();
  await page.getByLabel("Name of check 1").fill("Unit tests");
  await page.getByLabel("Command of check 1").fill("sh check.sh");
  await page.getByRole("button", { name: "Add project" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Bells" })).toBeVisible();
  await tapRow((await newThings(page)).getByRole("menuitem", { name: "Task" }));
  await page.getByRole("link", { name: "Write it myself" }).click();
  await page.getByLabel("Title").fill("Quiet hours");
  await page.getByLabel("Outcome").fill("At night nothing rings.");
  await page.getByRole("radio", { name: /^Build a change/ }).check();
  await page.getByRole("button", { name: "Create task" }).click();
  await expect(page.getByRole("region", { name: "Approve r1" })).toBeVisible();
}

const approve = (page: Page) => dock(page).getByRole("button", { name: "Approve and start with Stand-in" });
const often = async (page: Page, name: string) => {
  await page.getByRole("button", { name: "Change how often it tries again" }).click();
  await page.getByRole("radiogroup", { name: "How often may it try again by itself?" }).getByRole("radio", { name, exact: true }).check();
};

test("a check that fails goes back as often as the owner said, and each try can be read", async ({ page, orchard }) => {
  await toApprove(page, orchard, ["one", "two", "right"].map(handsIn));
  const yes = page.getByRole("region", { name: "Approve r1" });
  await expect(yes).toContainText("If a check of Implement fails, or an agent ends without a result, Orchard sends the work back by itself, 3 times at most. So up to 6 runs");
  await often(page, "Never");
  await expect(yes).toContainText("or an agent ends without a result, it waits for you");
  await page.getByRole("radio", { name: "Twice", exact: true }).check();
  await expect(yes).toContainText("2 times at most. So up to 5 runs");
  await approve(page).click();

  const tries = page.getByRole("region", { name: "Tries" });
  await expect(tries.getByText("Try 2 of 2: Unit tests failed")).toBeVisible(PLAYED);
  await expect(page.getByRole("link", { name: "Checks The one that must pass did" })).toBeVisible(PLAYED);
  const [tap] = orchard.sent().filter(({ path }) => path.endsWith("/approve"));
  expect(tap!.body).toMatchObject({ startsItself: { tries: 2 } });

  await tries.locator("summary").filter({ hasText: "Try 1 of 2: Unit tests failed" }).click();
  await expect(tries).toContainText("The notes say: one");
  await expect(tries).toContainText("Wrote two");
  await tries.getByRole("link", { name: "See what this try changed" }).click();
  await expect(page.getByText("This is only what try 1 of 2 changed.")).toBeVisible();
  await expect(page.getByRole("main")).toContainText("two");
  await expect(dock(page).getByRole("button", { name: "Accept", exact: true }), "nobody accepts all by a part of it").toHaveCount(0);
  await page.getByRole("link", { name: "See all changes up to there" }).click();
  await expect(page.getByText("This is only what")).toHaveCount(0);
  await page.goBack();

  // Nothing is accepted without the owner.
  await expect(step(page, "Implement")).toHaveText(/, needs you$/);
  await expect(dock(page).getByRole("button", { name: "Accept", exact: true })).toBeVisible();
});

test("after the last try the owner has it, with what failed and one more run for their own words", async ({ page, orchard }) => {
  await toApprove(page, orchard, ["one", "two", "right"].map(handsIn));
  await often(page, "Once");
  await approve(page).click();
  const tries = page.getByRole("region", { name: "Tries" });
  const why = page.getByRole("region", { name: "What is asked of you" }).getByText("Unit tests failed, and the one try is used up.");
  await expect(why).toBeVisible(PLAYED);
  await expect(tries).toContainText("The notes say: two");
  await tries.locator("summary").filter({ hasText: "Try 1 of 1: Unit tests failed" }).click();
  await expect(tries).toContainText("The notes say: one");

  const task = page.url();
  await page.goto(`${orchard.url}#/needs-you`);
  await needsYou(page, 1);
  await expect(page.getByRole("main")).toContainText("Unit tests failed, and the one try is used up.");
  await page.goto(task);
  await dock(page).getByRole("button", { name: "Ask for changes" }).click();
  await dock(page).getByRole("textbox").fill("Say it right.");
  await dock(page).getByRole("button", { name: "Ask for changes" }).click();
  await expect(page.getByRole("link", { name: "Checks The one that must pass did" })).toBeVisible(PLAYED);
  await expect(why).toHaveCount(0);
  await expect(tries.getByText("Try 1 of 1: Unit tests failed")).toBeVisible();
});

test("while the checks run nothing needs the owner, and they can take the tries back", async ({ page, orchard }) => {
  await toApprove(page, orchard, ["one", "right"].map(handsIn), "sleep 300\n");
  await approve(page).click();
  const tries = page.getByRole("region", { name: "Tries" });
  await expect(tries.getByText("If one fails, Orchard sends the work back by itself. That would be try 1 of 3.")).toBeVisible(PLAYED);
  const task = page.url();
  await expect(page.getByRole("main")).not.toContainText("Result ready");
  await page.goto(`${orchard.url}#/needs-you`);
  await expect(page.getByRole("region", { name: "Working" })).toContainText("Its checks run. If one fails, the work goes back by itself.");
  await page.goto(task);
  await tries.getByRole("button", { name: "Ask me first" }).click();
  await expect(tries).toHaveCount(0);
  await expect(dock(page).getByRole("button", { name: "Ask for changes" })).toBeVisible();
  await page.goto(`${orchard.url}#/needs-you`);
  await needsYou(page, 1);
  await expect(page.getByRole("main")).toContainText("Wrote one");
});

test("the task asks for a decision only once the checks of its result have ended", async ({ page, orchard }) => {
  // A check sees only its own copy of the files, so it waits there until the test takes this away.
  await toApprove(page, orchard, ["one", "right"].map(handsIn), `touch held\nwhile [ -e held ]; do sleep 0.2; done\n${CHECK}`);
  const held = () => {
    try {
      return readdirSync(orchard.dir, { recursive: true, encoding: "utf8" }).filter((path) => path.endsWith("/held"));
    } catch (error) {
      // Orchard clears a folder while this reads it. The next look sees the rest.
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw error;
    }
  };
  await approve(page).click();
  const asked = page.getByRole("region", { name: "What is asked of you" });
  // The first ends with a failure and goes back by itself, the second passes.
  for (const n of [1, 2]) {
    await expect(asked).toContainText(`Its checks have not all ended. If one fails, Orchard sends the work back by itself. That would be try ${n} of 3.`, PLAYED);
    await expect(asked).toContainText("Nothing needs you now.");
    await expect(asked).not.toContainText("waits for your decision");
    await expect(dock(page).getByRole("button", { name: "Ask for changes" }), "the owner may still step in").toBeVisible();
    let at: string[] = [];
    await expect.poll(() => (at = held()).length, PLAYED).toBe(1);
    rmSync(join(orchard.dir, at[0]!));
  }
  await expect(asked).toContainText("The result of Implement waits for your decision", PLAYED);
  await expect(asked).not.toContainText("Nothing needs you now.");
});

test("after a limit it goes on by itself only as the owner chose, and they can be asked instead", async ({ page, orchard }) => {
  await toApprove(page, orchard, ["\ncall get_brief {}\nlimit 7200\n", handsIn("right")]);
  const task = page.url();
  await page.goto(`${orchard.url}#/accounts`);
  const what = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Stand-in", exact: true }) }).getByRole("region", { name: "When its limit is reached" });
  await expect(what).toContainText("Waits until the reset, then asks you.");
  await what.getByRole("button", { name: /^Change what follows/ }).click();
  await what.getByRole("radio", { name: /^Go on by itself at the reset/ }).check();
  await what.getByRole("button", { name: "Let it go on by itself" }).click();
  await expect(what).toContainText("Goes on by itself at the reset");

  await page.goto(task);
  await approve(page).click();
  const next = page.getByRole("region", { name: "Continue Implement" });
  await expect(next.getByRole("heading")).toHaveText(/^Goes on at .*\d.* with .*Stand-in, which costs nothing$/, PLAYED);
  await next.getByRole("button", { name: "Ask me instead" }).click();
  await expect(next).toContainText("Orchard asks you, because you wanted that.");
  await expect(dock(page).getByRole("button", { name: /with Stand-in$/ })).toBeVisible();
  // The choice is for the next time, and only this run asks.
  await page.goto(`${orchard.url}#/accounts`);
  await expect(what).toContainText("Goes on by itself at the reset");
});

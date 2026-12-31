// Guards tap, rights: one yes of the owner leads to the review, and what gives a reason for doubt comes to them before
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { dock, made, needsYou, step } from "../browser/orchard.ts";
import { CHECK, expect, HELD, letGo, test, toApprove, type Orchard } from "./orchard.ts";

// Three agents and their checks follow each other here.
test.describe.configure({ timeout: 180_000 });
const PLAYED = { timeout: 90_000 };

const handsIn = (gaps: string[]) => `
call get_brief {}
write notes.md right
write src/bell.test.ts right
call finish_phase {"summary": "Wrote it", "gaps": ${JSON.stringify(gaps)}}
finish
`;
const CLEAR = `
call get_brief {}
call finish_phase {"summary": "Nothing to repair", "gaps": [], "review": "clear", "scope": "inside"}
finish
`;
const tick = (page: Page) => page.getByRole("checkbox", { name: "Accept a step by itself if every check passes" });
const start = (page: Page) => dock(page).getByRole("button", { name: "Approve and start with Stand-in" }).click();
const yes = (orchard: Orchard) => orchard.sent().find(({ path }) => path.endsWith("/approve"))!.body;

async function acceptAfterReading(page: Page) {
  // The reason can arrive after the result is already on screen.
  const read = page.getByRole("button", { name: "I read what changed" });
  const accept = dock(page).getByRole("button", { name: "Accept", exact: true });
  await expect(async () => {
    if (await read.isVisible()) await read.click();
    await expect(accept).toBeEnabled({ timeout: 500 });
  }).toPass({ timeout: 30_000 });
  await accept.click();
}

test("the owner says yes once, and is asked only about the review", async ({ page, orchard }) => {
  orchard.script("review", CLEAR);
  await toApprove(page, orchard, [handsIn([])], "grep -rqx right .\n");
  await expect(tick(page)).toBeChecked();
  await start(page);
  // The last result waits there, behind its step.
  await expect(step(page, "Your OK")).toHaveText(/, needs you$/, PLAYED);
  const earlier = "Orchard accepted Implement and Verify because every check passed.";
  const files = "Changed tests that Orchard recognizes: src/bell.test.ts.";
  await expect(page.getByRole("region", { name: "What is asked of you" })).toContainText(files);
  await expect(page.getByRole("region", { name: "What is asked of you" })).toContainText(earlier);
  await expect(page.getByRole("main")).not.toContainText("There may be more.");
  expect(yes(orchard)).toMatchObject({ startsItself: { checksAccept: true } });
  expect(yes(orchard)).not.toHaveProperty("startsItself.requestChecks");
  for (const name of ["Implement", "Verify"]) await expect(await made(page, name)).toContainText("Accepted by Orchard, because every check passed");
  const task = page.url();
  await page.goto(`${orchard.url}#/needs-you`);
  await needsYou(page, 1);
  await expect(page.getByRole("main")).toContainText(files);
  await expect(page.getByRole("main")).toContainText(earlier);
  await expect(page.getByRole("main")).not.toContainText("There may be more.");
  await page.goto(task);
  await dock(page).getByRole("button", { name: "Accept", exact: true }).click();
  await expect(await made(page, "Review")).toContainText("Accepted by you");
  expect(orchard.sent().filter(({ path }) => path.endsWith("/result")), "the only step that the owner accepted").toHaveLength(1);
});

test("a named gap comes to the owner with the reason, and so does each step without the tick", async ({ page, orchard }) => {
  await toApprove(page, orchard, [handsIn(["I tried it on no phone"])], "grep -rqx right .\n");
  await start(page);
  const main = page.getByRole("main");
  await expect(main).toContainText("Why Orchard did not accept this by itself: The result names a gap.", PLAYED);
  await expect(step(page, "Implement")).toHaveText(/, needs you$/);
  await acceptAfterReading(page);
  // The yes covers the next step too, and its checks have passed already.
  await expect(step(page, "Verify")).toHaveText(/, done$/, PLAYED);
  await expect(await made(page, "Implement")).toContainText("Accepted by you");
});

test("taking back the yes while the check runs leaves the result and the next start to the owner", async ({ page, orchard }) => {
  await toApprove(page, orchard, [handsIn([])], HELD + CHECK);
  await start(page);
  const tries = page.getByRole("region", { name: "Tries" });
  await expect(tries).toContainText("If one fails", PLAYED);
  await tries.getByRole("button", { name: "Ask me first" }).click();
  await expect(tries).toHaveCount(0);
  await letGo(orchard);
  await expect(page.getByRole("region", { name: "What is asked of you" })).toContainText("The result of Implement waits for your decision", PLAYED);
  await expect(page.getByRole("link", { name: "Checks The one that must pass did" })).toBeVisible(PLAYED);
  await page.reload();
  await expect(step(page, "Implement")).toHaveText(/, needs you$/);
  await expect(step(page, "Verify")).toHaveText(/, later$/);
});

test("the end keeps the check script when the owner decides before any look", async ({ page, orchard }) => {
  orchard.script("review", CLEAR);
  const changes = handsIn([]).replace("write src/bell.test.ts right", "write check.sh grep -rqx right .");
  await toApprove(page, orchard, [changes]);
  await tick(page).uncheck();
  await start(page);
  for (const name of ["Implement", "Verify"]) {
    await expect(step(page, name)).toHaveText(/, needs you$/, PLAYED);
    await expect(page.getByRole("link", { name: "Checks The one that must pass did" })).toBeVisible(PLAYED);
    await acceptAfterReading(page);
  }
  await expect(step(page, "Your OK")).toHaveText(/, needs you$/, PLAYED);
  const files = "Changed files that the checks may use: check.sh.";
  await expect(page.getByRole("region", { name: "What is asked of you" })).toContainText(files);
  await page.goto(`${orchard.url}#/needs-you`);
  await expect(page.getByRole("main")).toContainText(files);
});

test("the final question names both a test and the file a check reads", async ({ page, orchard }) => {
  orchard.script("review", CLEAR);
  await toApprove(page, orchard, [handsIn([])], "grep -q right notes.md\n");
  await start(page);
  await expect(page.getByRole("main")).toContainText("The change touches what a check runs: notes.md.", PLAYED);
  await expect(step(page, "Implement")).toHaveText(/, needs you$/);
  await acceptAfterReading(page);
  await expect(step(page, "Your OK")).toHaveText(/, needs you$/, PLAYED);
  const asked = page.getByRole("region", { name: "What is asked of you" });
  const tests = "Changed tests that Orchard recognizes: src/bell.test.ts.";
  const files = "Changed files that the checks may use: notes.md.";
  await expect(asked.getByText(tests, { exact: true })).toBeVisible();
  await expect(asked.getByText(files, { exact: true })).toBeVisible();
  await expect(asked).not.toContainText("There may be more.");
  await page.goto(`${orchard.url}#/needs-you`);
  const home = page.getByRole("main");
  await expect(home.getByText(tests, { exact: true })).toBeVisible();
  await expect(home.getByText(files, { exact: true })).toBeVisible();
  await expect(home).not.toContainText("There may be more.");
});

test("a command that cannot be followed has its own reason, even without names", async ({ page, orchard }) => {
  orchard.script("review", CLEAR);
  writeFileSync(join(orchard.repo, "sh"), new Uint8Array([0]));
  const change = handsIn([]).replace("write src/bell.test.ts right", "");
  await toApprove(page, orchard, [change], "grep -rqx right . | cat\n");
  await start(page);
  const reason = "Orchard can't tell which files this check uses.";
  await expect(page.getByRole("main")).toContainText(reason, PLAYED);
  await expect(page.getByRole("main")).not.toContainText("Orchard could not read the change.");
  await expect(step(page, "Implement")).toHaveText(/, needs you$/);
  await acceptAfterReading(page);
  await expect(step(page, "Your OK")).toHaveText(/, needs you$/, PLAYED);
  const asked = page.getByRole("region", { name: "What is asked of you" });
  await expect(asked).toContainText(reason);
  await expect(asked).not.toContainText("There may be more.");
  await page.goto(`${orchard.url}#/needs-you`);
  await expect(page.getByRole("main")).toContainText(reason);
  await expect(page.getByRole("main")).not.toContainText("There may be more.");
});

test("a check naming more files than Orchard can read needs a person", async ({ page, orchard }) => {
  orchard.script("review", CLEAR);
  for (let i = 0; i < 64; i++) {
    const folder = join(orchard.repo, `try${i}`);
    mkdirSync(folder);
    writeFileSync(join(folder, "sh"), "exit 0");
  }
  await toApprove(page, orchard, [handsIn([])], "grep -rqx right .\n");
  await start(page);
  await expect(page.getByRole("main")).toContainText("Orchard can't tell which files this check uses.", PLAYED);
  await expect(step(page, "Implement")).toHaveText(/, needs you$/, PLAYED);
  await acceptAfterReading(page);
  await expect(step(page, "Your OK")).toHaveText(/, needs you$/, PLAYED);
  const asked = page.getByRole("region", { name: "What is asked of you" });
  await expect(asked).toContainText("Changed tests that Orchard recognizes: src/bell.test.ts.");
  await expect(asked).toContainText("There may be more.");
  await page.goto(`${orchard.url}#/needs-you`);
  await expect(page.getByRole("main")).toContainText("src/bell.test.ts.");
  await expect(page.getByRole("main")).toContainText("There may be more.");
});

for (const file of ["build[1].py", "build(1).py"]) {
  test(`a quoted file name stays whole when a check calls ${file}`, async ({ page, orchard }) => {
    writeFileSync(join(orchard.repo, file), "exit 1\n");
    const changes = handsIn([]).replace("write src/bell.test.ts right", `write ${file} exit 0`);
    await toApprove(page, orchard, [changes], `sh '${file}'\n`);
    await start(page);
    await expect(page.getByRole("main")).toContainText(`The change touches what a check runs: ${file}.`, PLAYED);
    await expect(step(page, "Implement")).toHaveText(/, needs you$/);
  });
}

test("a check can call another file through a script", async ({ page, orchard }) => {
  writeFileSync(join(orchard.repo, "run.sh"), 'sh "$1"\n');
  writeFileSync(join(orchard.repo, "build.py"), "exit 1\n");
  const changes = handsIn([]).replace("write src/bell.test.ts right", "write build.py exit 0");
  await toApprove(page, orchard, [changes], "sh run.sh build.py\n");
  await start(page);
  await expect(page.getByRole("main")).toContainText("The change touches what a check runs: build.py.", PLAYED);
  await expect(step(page, "Implement")).toHaveText(/, needs you$/);
});

test("changing the check itself waits for the owner and stays named at the end", async ({ page, orchard }) => {
  orchard.script("review", CLEAR);
  const changes = handsIn([]).replace("write src/bell.test.ts right", "write check.sh grep -rqx right .");
  await toApprove(page, orchard, [changes]);
  await start(page);
  await expect(page.getByRole("main")).toContainText("The change touches what a check runs: check.sh.", PLAYED);
  await expect(step(page, "Implement")).toHaveText(/, needs you$/);
  await acceptAfterReading(page);
  await expect(step(page, "Your OK")).toHaveText(/, needs you$/, PLAYED);
  const asked = page.getByRole("region", { name: "What is asked of you" });
  await expect(asked).toContainText("Orchard accepted Verify because every check passed.");
  await expect(asked).not.toContainText("Orchard accepted Implement");
  await expect(asked).toContainText("Changed files that the checks may use: check.sh.");
});

test("the final question names recognized tests and test data separately from files the checks use", async ({ page, orchard }) => {
  orchard.script("review", CLEAR);
  const changes = handsIn([]).replace("write src/bell.test.ts right", [
    "write src/BellTests.cs right",
    "write src/ListTest.java right",
    "write src/TimeTests.kt right",
    "write tests/fixtures/bells.json []",
    "write tests/snapshots/quiet.snap right",
  ].join("\n"));
  await toApprove(page, orchard, [changes], "grep -rqx right .\n");
  await start(page);
  await expect(step(page, "Your OK")).toHaveText(/, needs you$/, PLAYED);
  const asked = page.getByRole("region", { name: "What is asked of you" });
  await expect(asked).toContainText("Orchard accepted Implement and Verify because every check passed.");
  await expect(asked).toContainText("Changed tests that Orchard recognizes:");
  for (const name of ["src/BellTests.cs", "src/ListTest.java", "src/TimeTests.kt", "tests/fixtures/bells.json", "tests/snapshots/quiet.snap"]) {
    await expect(asked).toContainText(name);
  }
  await expect(asked).not.toContainText("Changed files that the checks may use:");
});

test("the reason names the changed program", async ({ page, orchard }) => {
  mkdirSync(join(orchard.repo, "src"));
  writeFileSync(join(orchard.repo, "src/bell.py"), "first\n", { mode: 0o755 });
  const changes = handsIn([]).replace("write src/bell.test.ts right", "write src/bell.py right");
  await toApprove(page, orchard, [changes], "grep -rqx right .\n");
  await start(page);
  const main = page.getByRole("main");
  await expect(main).toContainText("This change touches a file that can be run: src/bell.py.", PLAYED);
  await expect(main).not.toContainText("Orchard can't tell which files this check uses.");
  await expect(step(page, "Implement")).toHaveText(/, needs you$/);
});

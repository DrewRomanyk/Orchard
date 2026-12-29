// Guards tap, rights: one yes of the owner leads to the review, and what gives a reason for doubt comes to them before
import type { Page } from "@playwright/test";
import { dock, made, needsYou, step } from "../browser/orchard.ts";
import { expect, test, toApprove, type Orchard } from "./orchard.ts";

// Three agents and their checks follow each other here.
test.describe.configure({ timeout: 180_000 });
const PLAYED = { timeout: 90_000 };

const handsIn = (gaps: string[]) => `
call get_brief {}
write notes.md right
call finish_phase {"summary": "Wrote it", "gaps": ${JSON.stringify(gaps)}}
finish
`;
const CLEAR = `
call get_brief {}
call finish_phase {"summary": "Nothing to repair", "gaps": [], "review": "clear"}
finish
`;
const tick = (page: Page) => page.getByRole("checkbox", { name: "Accept a step by itself if every check passes" });
const start = (page: Page) => dock(page).getByRole("button", { name: "Approve and start with Stand-in" }).click();
const yes = (orchard: Orchard) => orchard.sent().find(({ path }) => path.endsWith("/approve"))!.body;

test("the owner says yes once, and is asked only about the review", async ({ page, orchard }) => {
  orchard.script("review", CLEAR);
  await toApprove(page, orchard, [handsIn([])]);
  await expect(tick(page)).toBeChecked();
  await start(page);
  // The last result waits there, behind its step.
  await expect(step(page, "Your OK")).toHaveText(/, needs you$/, PLAYED);
  expect(yes(orchard)).toMatchObject({ startsItself: { checksAccept: true, requestChecks: true } });
  for (const name of ["Implement", "Verify"]) await expect(await made(page, name)).toContainText("Accepted by Orchard, because every check passed");
  const task = page.url();
  await page.goto(`${orchard.url}#/needs-you`);
  await needsYou(page, 1);
  await page.goto(task);
  await dock(page).getByRole("button", { name: "Accept", exact: true }).click();
  await expect(await made(page, "Review")).toContainText("Accepted by you");
  expect(orchard.sent().filter(({ path }) => path.endsWith("/result")), "the only step that the owner accepted").toHaveLength(1);
});

test("a named gap comes to the owner with the reason, and so does each step without the tick", async ({ page, orchard }) => {
  await toApprove(page, orchard, [handsIn(["I tried it on no phone"])]);
  await start(page);
  const main = page.getByRole("main");
  await expect(main).toContainText("Why Orchard did not accept this by itself: The result names a gap.", PLAYED);
  await expect(step(page, "Implement")).toHaveText(/, needs you$/);
  await dock(page).getByRole("button", { name: "Accept", exact: true }).click();
  // The yes covers the next step too, and its checks have passed already.
  await expect(step(page, "Verify")).toHaveText(/, done$/, PLAYED);
  await expect(await made(page, "Implement")).toContainText("Accepted by you");
});

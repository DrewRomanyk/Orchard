import { execFileSync } from "node:child_process";
import { dock, needsYou, step } from "../browser/orchard.ts";
import { expect, test } from "./orchard.ts";

test.use({ prepared: true });
// Both on one worker, so the second gets the place that the first one left behind.
test.describe.configure({ mode: "serial" });

for (const which of ["first", "second"]) {
  test(`the ${which} test finds the demo as it was played, and can go on from there`, async ({ page, orchard }) => {
    const branches = () => execFileSync("git", ["branch", "--list", "--format=%(refname:short)"], { cwd: orchard.repo, encoding: "utf8" }).trim().split("\n");
    expect(branches()).toEqual(["main"]);
    await orchard.open("needs-you");
    const main = page.getByRole("main");
    await needsYou(page, 4);
    for (const what of ["Question:", "Continue:", "Design:"]) await expect(main.getByRole("link", { name: what })).toBeVisible();

    await main.getByRole("link", { name: "Result:" }).click();
    await page.getByRole("link", { name: "Open the whole task" }).click();
    // One check of the demo fails on purpose, so the page asks again.
    await dock(page).getByRole("button", { name: "Accept despite the checks…" }).click();
    await dock(page).getByRole("button", { name: "Accept despite the checks", exact: true }).click();
    await expect(step(page, "Implement")).toHaveAccessibleName(/^Implement ?, done$/);
    await expect.poll(branches).toContainEqual(expect.stringMatching(/^orchard\/.*show-free-places-before-signing-in-implement$/));

    await page.goto(`${orchard.url}#/needs-you`);
    await main.getByRole("link", { name: "Question:" }).click();
    await page.getByRole("link", { name: "Open the whole task" }).click();
    const card = page.getByRole("article", { name: "What does a member get who cancels less than two hours before?" });
    await card.getByRole("radio").first().check();
    await dock(page).getByRole("button", { name: "Answer and continue" }).click();
    // Nobody taps to continue. The same phase goes on with the same agent.
    await expect(page.getByRole("region", { name: "What else there is" }).getByRole("link", { name: "The result of Implement" })).toBeVisible();
  });
}

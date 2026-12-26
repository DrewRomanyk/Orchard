import { execFileSync } from "node:child_process";
import { dock, step } from "../browser/orchard.ts";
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
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("4 things need you");
    for (const what of ["Question:", "Continue Implement", "Read and approve the design"]) await expect(main.getByRole("link", { name: what })).toBeVisible();

    await main.getByRole("link", { name: "Review the result of Implement" }).click();
    // One check of the demo fails on purpose, so the page asks again.
    await dock(page).getByRole("button", { name: "Accept…" }).click();
    await dock(page).getByRole("button", { name: "Accept despite the checks" }).click();
    await expect(step(page, "Implement")).toHaveAccessibleName(/^Implement ?, done$/);
    await expect.poll(branches).toContainEqual(expect.stringMatching(/^orchard\/.*show-hours-in-long-durations-implement$/));

    await page.goto(`${orchard.url}#/needs-you`);
    await main.getByRole("link", { name: "Question:" }).click();
    const card = page.getByRole("article", { name: "Should the time left be rounded up or cut off?" });
    await card.getByRole("radio").first().check();
    await dock(page).getByRole("button", { name: "Answer and continue" }).click();
    // Nobody taps to continue. The same phase goes on with the same agent.
    await expect(page.getByRole("region", { name: "What else there is" }).getByRole("link", { name: "The result of Implement" })).toBeVisible();
  });
}

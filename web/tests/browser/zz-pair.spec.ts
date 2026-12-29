// A trial. Never committed.
import { appendFileSync } from "node:fs";
import { optional } from "../../mock/optional.ts";
import { dock, expect, part, startLater, test } from "./orchard.ts";
for (const how of ["asis", "front", "none"]) {
  test(`${how} 1 leaves`, async ({ page, orchard }) => {
    orchard.mock.project("prj-orchard").agent = { accountId: "acc-codex" };
    const task = optional(orchard.mock);
    await orchard.open("tasks/t-guide?show=design");
    if (how === "none") {
      orchard.mock.parts.choose(task, [{ part: "phase", name: "Rollout", on: true }, { part: "step", name: "Log check", on: false }]);
      task.design.publication = { number: 1, revision: 1, by: "Drew", at: new Date().toISOString() };
      orchard.mock.changed([task.id]);
    } else {
      const other = await page.context().newPage();
      await other.goto(`${orchard.url}#/tasks/t-guide?show=design`);
      await (await startLater(other)).click();
      await expect(other.getByRole("list", { name: "The way of this task" })).toContainText("Switch it on");
      await other.close();
      if (how === "front") await page.bringToFront();
    }
    const looks = await page.evaluate(async () => {
      const from = performance.now();
      await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
      return { state: document.visibilityState, focus: document.hasFocus(), frames: Math.round(performance.now() - from) };
    });
    appendFileSync(process.env.LOOKS!, `${how} ${JSON.stringify(looks)}\n`);
    await part(page, "Brief").getByRole("button", { name: "Change this" }).click();
    await page.getByRole("region", { name: /^Approve r/ }).getByRole("checkbox", { name: /^Include Log check/ }).click();
    await (await startLater(page)).click();
    await expect.poll(() => orchard.sent().filter(({ path }) => path.endsWith("/approve")).length).toBe(how === "none" ? 1 : 2);
  });
  test(`${how} 2 finds`, async ({ page, orchard }) => {
    await orchard.open("tasks/t-guide?show=design");
    await expect(dock(page)).toBeVisible();
  });
}

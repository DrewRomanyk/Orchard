// Guards rights: a flag goes up with its schedule, and off when it has to
import { appendFileSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { part } from "../browser/orchard.ts";
import { expect, test } from "./orchard.ts";

// The link comes once the whole story was played, and a busy computer takes its time for that.
test.describe.configure({ timeout: 180_000 });
test.use({ demo: true });
test.skip(() => test.info().project.name === "phone", "once is enough");

const DAY = 24 * 60 * 60 * 1000;

/** The gyms have a flag that opens by its schedule. Whoever turns the demo's clock sees the days go by. */
test("a flag of the demo goes up with the clock, and off when bookings fail", async ({ page, start }) => {
  const { url, dir, link } = await start();
  const demo = join(dir, readdirSync(dir).find((name) => name.startsWith("orchard-demo-"))!);
  const flags = () => {
    const { state, targeting } = JSON.parse(readFileSync(join(demo, "flags/flags.json"), "utf8")).flags["held-places"];
    return state === "ENABLED" ? targeting.fractional[1][1] : 0;
  };
  let turned = 0;
  const passes = (time: number) => writeFileSync(join(demo, "scripts/clock"), String(turned += time));

  await page.goto(await link());
  await expect(page.locator("#main")).toBeVisible();
  await page.goto(`${url}#/projects`);
  await page.getByRole("link", { name: "ridgeline-web", exact: true }).first().click();
  await page.getByRole("main").getByRole("link", { name: /^Keep a place for ten minutes/ }).click();
  const flag = part(page, "Rollout").getByRole("region", { name: "held-places" });
  await expect(flag).toContainText("10% have it", { timeout: 60_000 });
  await expect.poll(flags).toBe(10);

  // The gyms measure every five minutes, so the last of a day comes a little later.
  passes(DAY + 10 * 60_000);
  await expect(flag).toContainText("50% have it", { timeout: 60_000 });
  expect(flags()).toBe(50);

  passes(60 * 60 * 1000);
  const last = new Date(Date.now() + turned).toISOString();
  appendFileSync(join(demo, "flags/failed-bookings.jsonl"), `${JSON.stringify({ time: last, value: 0.4, count: 40 })}\n`);
  const again = page.getByRole("button", { name: "Begin again with 10%" });
  await expect(again).toBeVisible({ timeout: 60_000 });
  expect(flags()).toBe(0);
  await expect(page.getByRole("main")).toContainText("was 0.4");
  await again.click();
  await expect(flag).toContainText("10% have it", { timeout: 60_000 });
  await flag.getByRole("button", { name: "Turn off for everyone" }).click();
  await expect(again).toBeVisible();
  expect(flags()).toBe(0);
});

test("an expected deployment during a rollout needs no acknowledgement", async ({ page, start }) => {
  const { url, link } = await start();
  await page.goto(await link());
  await expect(page.locator("#main")).toBeVisible();
  await page.goto(`${url}#/projects`);
  await page.getByRole("link", { name: "ridgeline-web", exact: true }).first().click();
  await page.getByRole("main").getByRole("link", { name: /^Keep a place for ten minutes/ }).click();
  const flag = part(page, "Rollout").getByRole("region", { name: "held-places" });
  await expect(flag).toContainText("10% have it", { timeout: 60_000 });
  const row = page.getByRole("region", { name: "Linked to this task" }).getByRole("listitem").filter({ hasText: "production of web" });
  await expect(row).toBeVisible();
  await expect(row).not.toContainText("Needs you");
  const deployment = row.getByRole("link", { name: "Deployment production of web", exact: true });
  await expect(deployment).toHaveAttribute("href", /^#\/tasks\/([^?]+)\?panel=artifact\.\1\.[^&]+$/);
  await expect(row.getByRole("link", { name: "Open production of web outside", exact: true })).toHaveAttribute("href", "https://github.com/ridgeline/web/deployments/production");
  await deployment.click();
  await expect(page.getByRole("region", { name: "Does it contain this change?" })).toContainText("Yes");
  await expect(page.getByRole("button", { name: "Dismiss", exact: true })).toHaveCount(0);
  await expect(page.getByRole("tab", { selected: true })).toHaveAccessibleName(/production of web(, done)?$/);
  await expect(flag).toContainText("10% have it");
});

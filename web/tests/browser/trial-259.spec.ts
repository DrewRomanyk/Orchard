// Guards nothing: only for a trial of the search at night
import { expect, test } from "./orchard.ts";

test("a trial that fails now and then", async ({ page, orchard }, info) => {
  await orchard.open();
  const took = await page.evaluate(() => { const from = performance.now(); for (let i = 0, x = 0; i < 2e8; i++) x += i; return performance.now() - from; });
  console.log(`TRIAL ${process.env.ORCHARD_SLOWED ?? "normal"} workers ${info.config.workers}: ${Math.round(took)} ms`);
  expect(Math.random(), "a coin at /home/somebody/x with gho_abcdefghijklmnop").toBeLessThan(0.5);
});
test("a trial that always fails", async ({ orchard }) => {
  await orchard.open();
  expect(1).toBe(2);
});

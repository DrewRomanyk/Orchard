// Guards nothing: a trial of the news between tabs.
import { expect, test } from "./orchard.ts";
const KEY = "orchard.page-key";

for (const late of [0, 150]) test(`forced: the new key is seen ${late} ms after the news`, async ({ page, orchard }) => {
  await page.addInitScript(({ KEY, late }) => {
    const real = Storage.prototype.getItem;
    let until = 0;
    if (late) new BroadcastChannel("orchard").addEventListener("message", ({ data }) => { if (data === "began") until = performance.now() + late; });
    Storage.prototype.getItem = function (name) { return name === KEY && performance.now() < until ? null : real.call(this, name); };
  }, { KEY, late });
  await orchard.open("projects/new");
  const other = await page.context().newPage();
  await other.goto(`${orchard.url}#/settings`);
  await other.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByLabel("One-time code")).toBeVisible();
  await other.goto(`${orchard.url}#code=${orchard.mock.code}`);
  await expect(other.locator("#main")).toBeVisible();
  await expect(page.locator("#main")).toBeVisible();
  await other.close();
});

test("forced: the news comes while the first tab still asks who is signed in", async ({ page, orchard }) => {
  await orchard.open("projects/new");
  const other = await page.context().newPage();
  await other.goto(`${orchard.url}#/settings`);
  await other.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByLabel("One-time code")).toBeVisible();
  let go!: () => void; const goes = new Promise<void>((done) => { go = done; });
  let asked!: () => void; const asks = new Promise<void>((done) => { asked = done; });
  await page.route("**/api/session", async (route) => {
    const answer = await route.fetch(); asked(); await goes; await route.fulfill({ response: answer });
  }, { times: 1 });
  await page.reload(); await asks;
  await other.goto(`${orchard.url}#code=${orchard.mock.code}`);
  await expect(other.locator("#main")).toBeVisible();
  await page.waitForTimeout(300); go();
  await expect(page.locator("#main")).toBeVisible();
  await other.close();
});

test("count: what the first tab reads when the news comes", async ({ page, orchard }) => {
  test.setTimeout(170_000);
  await page.addInitScript((KEY) => {
    new BroadcastChannel("orchard").addEventListener("message", ({ data }) => {
      if (data !== "began") return;
      const from = performance.now(), first = localStorage.getItem(KEY);
      sessionStorage.setItem("trial", first ?? "none");
      const look = () => { if (localStorage.getItem(KEY)) sessionStorage.setItem("trial-ms", String(Math.round(performance.now() - from))); else setTimeout(look, 1); };
      look();
    });
  }, KEY);
  await orchard.open("projects/new");
  let early = 0, stayed = 0; const ms: string[] = [], N = 40;
  for (let i = 0; i < N; i++) {
    const other = await page.context().newPage();
    await other.goto(`${orchard.url}#/settings`);
    await other.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByLabel("One-time code")).toBeVisible();
    await other.goto(`${orchard.url}#code=${orchard.mock.code}`);
    await expect(other.locator("#main")).toBeVisible();
    const back = await page.locator("#main").waitFor({ timeout: 3000 }).then(() => true, () => false);
    if (!back) { stayed++; }
    const [seen, took] = await page.evaluate(() => [sessionStorage.getItem("trial"), sessionStorage.getItem("trial-ms")]);
    if (seen === "none") { early++; ms.push(`${took}`); }
    if (!back) { await page.reload(); await expect(page.locator("#main")).toBeVisible(); }
    await other.close();
  }
  console.log(`TRIAL ${test.info().project.name}: ${N} times, news before the key ${early} (seen after ms: ${ms.join(",")}), stayed signed out ${stayed}`);
});

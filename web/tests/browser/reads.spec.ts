import type { Page } from "@playwright/test";
import { expect, sidebar, test } from "./orchard.ts";

// A page rests on several reads. Each can be late, and each can be refused.

/** Holds one read back until the test lets it through. */
async function late(page: Page, what: string): Promise<() => void> {
  let go = () => {};
  const free = new Promise<void>((done) => (go = done));
  await page.route(`**/api/${what}`, async (route) => { await free; await route.continue(); });
  return go;
}
const refuse = (page: Page, what: string) => page.route(`**/api/${what}`, (route) =>
  route.fulfill({ status: 403, json: { error: "forbidden", message: `No ${what} for you.` } }));

const PACK = "Say when a council is worth it";

for (const what of ["projects", "tasks", "inbox"]) {
  test(`all work waits for ${what}, and says if they are refused`, async ({ page, orchard }) => {
    const main = page.getByRole("main");
    const go = await late(page, what);
    await orchard.open("work");
    await expect(main.getByText("Loading all work…")).toBeVisible();
    await expect(main.locator("[role=status]")).toHaveText("");
    go();
    await expect(main.getByRole("listitem")).toHaveCount(10);
    await expect(main.locator("[aria-busy]")).toHaveCount(0);

    await page.unroute(`**/api/${what}`);
    await refuse(page, what);
    await page.reload();
    await expect(main.getByText(`No ${what} for you.`)).toBeVisible();
    await expect(main.getByRole("listitem")).toHaveCount(0);
  });
}

test("what needs the owner is named before the tasks are here, and if they are refused", async ({ page, orchard }) => {
  const names = page.getByRole("table", { name: "Needs you" }).getByRole("rowheader");
  const go = await late(page, "tasks");
  await orchard.open("needs-you");
  await expect(names).toHaveCount(8);
  for (const name of await names.all()) await expect(name).toHaveText(/\S/);
  await expect(names.filter({ hasText: "Refuse late saves from a stopped worker" })).toHaveCount(1);
  go();
  await expect(page.getByRole("link", { name: "Review the result of Build Refuse late saves from a stopped worker" })).toBeVisible();

  await page.unroute("**/api/tasks");
  await refuse(page, "tasks");
  await page.reload();
  await expect(names).toHaveCount(8);
  for (const name of await names.all()) await expect(name).toHaveText(/\S/);
});

for (const what of ["projects", "tasks"]) {
  test(`one project of what needs the owner stays chosen while ${what} are on their way`, async ({ page, orchard }) => {
    const main = page.getByRole("main");
    // Whatever is shown or said meanwhile, however short.
    await page.addInitScript(() => {
      const seen = ((window as unknown as { seen: string[] }).seen = [] as string[]);
      new MutationObserver(() => {
        const rows = document.querySelectorAll("#main tbody tr").length;
        const said = document.querySelector("#main [role=status]")?.textContent;
        if (rows) seen.push(`${rows} rows`);
        if (said) seen.push(said);
      }).observe(document, { subtree: true, childList: true, characterData: true });
    });
    const go = await late(page, what);
    await page.goto(`${orchard.url}#code=${orchard.mock.code}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("8 things need you");
    await page.goto("about:blank");
    await page.goto(`${orchard.url}#/needs-you?project=prj-pack`);
    await expect(main.getByText("Loading what needs you…")).toBeVisible();
    await page.getByRole("button", { name: "Kind: " }).click();
    await page.getByRole("menuitemradio", { name: /^Questions/ }).click();
    expect(page.url()).toContain("project=prj-pack");
    expect(page.url()).toContain("kind=question");
    go();
    await expect(main.getByRole("table", { name: "Needs you" }).getByRole("rowheader")).toHaveText([PACK]);
    await expect(main.getByRole("status")).toHaveText("1 of 8");
    expect(new Set(await page.evaluate(() => (window as unknown as { seen: string[] }).seen))).toEqual(new Set(["1 rows", "1 of 8"]));
  });
}

test("a project in the address of all work stays there while projects are on their way", async ({ page, orchard }) => {
  const go = await late(page, "projects");
  await orchard.open("work?project=prj-pack");
  await page.getByRole("radio", { name: "By state" }).check();
  expect(page.url()).toContain("project=prj-pack");
  go();
  await expect(page.getByRole("main").getByRole("listitem")).toHaveCount(1);
});

test("what is on screen already is not asked for again", async ({ page, orchard }) => {
  const asked: string[] = [];
  page.on("request", (request) => { if (request.method() === "GET") asked.push(new URL(request.url()).pathname); });
  const lists = () => asked.filter((path) => /^\/api\/(projects|tasks|inbox)$/.test(path));
  await orchard.open();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("8 things need you");
  await expect(page.getByRole("main").getByRole("rowheader").first()).toBeVisible();
  // The first event of the stream makes the page look once more. Wait until that is over.
  for (let before = -1; before !== asked.length;) {
    before = asked.length;
    await page.waitForTimeout(400);
  }
  asked.length = 0;
  await (await sidebar(page)).getByRole("link", { name: "All work" }).click();
  await expect(page.getByRole("main").getByRole("listitem")).toHaveCount(10);
  await sidebar(page);
  expect(lists()).toEqual([]);
});

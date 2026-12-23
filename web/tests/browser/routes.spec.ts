import { expect, sidebar, test } from "./orchard.ts";

// An address is a promise. Each of these has to open the same page for ever. `place` is the marked row of the sidebar.
type Address = [address: string, heading: string, place: string | undefined];
const ADDRESSES: Record<string, Address[]> = {
  "from the new frame": [
    ["#/settings", "Settings", "Settings"],
    ["#/work", "All work", "All work"],
    ["#/work?state=waiting&project=prj-orchard", "All work", "All work"],
  ],
  "with a name for what needs you": [
    ["#/needs-you", "8 things need you", "Needs you"],
    ["#/projects/prj-orchard", "Orchard", "Orchard"],
    ["#/tasks/t-late", "Refuse late saves from a stopped worker", "Refuse late saves"],
    ["#/nowhere", "There is nothing at this address", undefined],
    ["#/tasks", "There is nothing at this address", undefined],
  ],
  "from before the page had a router": [
    ["", "8 things need you", "Needs you"],
    ["#/", "8 things need you", "Needs you"],
    ["#/inbox", "8 things need you", "Needs you"],
    ["#projects", "Projects", "Settings"],
    ["#/projects/", "Projects", "Settings"],
    ["#/projects/new", "Add a project", "New project"],
    ["#/projects/prj-orchard/new", "Write a task", undefined],
    ["#/tasks/t-late?phase=t-late-build&show=changes", "Refuse late saves from a stopped worker", "Refuse late saves"],
    ["#/accounts", "Accounts", "Settings"],
    ["#/packs", "Packs", "Settings"],
  ],
};

for (const [which, addresses] of Object.entries(ADDRESSES)) {
  test(`every address ${which} opens its page, also after loading it again`, async ({ page, orchard }) => {
    await orchard.open();
    for (const [address, heading, place] of addresses) {
      await test.step(address || "no address", async () => {
        const opens = async () => {
          await expect(page.locator("h1")).toHaveText(heading);
          // On a phone the inspector covers the bar that opens the sidebar.
          if (test.info().project.name === "phone" && address.includes("show=")) return;
          await expect((await sidebar(page)).locator("[aria-current]")).toHaveText(place ? [new RegExp(`^${place}`)] : []);
        };
        await page.goto(orchard.url + address);
        await opens();
        await page.reload();
        await opens();
      });
    }
  });
}

test("back and forward go through a project, a task and what needs you", async ({ page, orchard }) => {
  await orchard.open("needs-you");
  const title = page.getByRole("heading", { level: 1 });
  const way: [address: string, heading: string][] = [["#/needs-you", "8 things need you"]];
  const step = async (address: string, heading: string) => {
    way.push([address, heading]);
    await expect(title).toHaveText(heading);
    await expect(title).toBeFocused();
    expect(page.url()).toBe(orchard.url + address);
  };
  await (await sidebar(page)).getByRole("link", { name: "Settings" }).click();
  await step("#/settings", "Settings");
  await page.getByRole("link", { name: "Projects" }).click();
  await step("#/projects", "Projects");
  await page.getByRole("main").getByRole("link", { name: "Orchard", exact: true }).click();
  await step("#/projects/prj-orchard", "Orchard");
  await page.getByRole("main").getByRole("link", { name: "Refuse late saves from a stopped worker" }).click();
  await step("#/tasks/t-late", "Refuse late saves from a stopped worker");
  await (await sidebar(page)).getByRole("link", { name: "Needs you" }).click();
  await step("#/needs-you", "8 things need you");

  for (const [address, heading] of way.slice(0, -1).reverse()) {
    await page.goBack();
    await expect(title).toHaveText(heading);
    expect(page.url()).toBe(orchard.url + address);
  }
  for (const [address, heading] of way.slice(1)) {
    await page.goForward();
    await expect(title).toHaveText(heading);
    expect(page.url()).toBe(orchard.url + address);
  }
});

test("an odd name in an address reaches the Host as it is", async ({ page, orchard }) => {
  await orchard.open();
  const asked: string[] = [];
  page.on("request", (request) => asked.push(request.url().slice(orchard.url.length - 1)));
  for (const [address, path] of [
    ["#/tasks/a%2Fb%3Fc%23d%25", "/api/tasks/a%2Fb%3Fc%23d%25"], ["#/tasks/%", "/api/tasks/%25"], ["#/tasks/12", "/api/tasks/12"], ["#/tasks/$x", "/api/tasks/%24x"],
  ] as const) {
    await page.goto(orchard.url + address);
    await expect.poll(() => asked, address).toContain(path);
  }
  // A commit can look like a number. It stays the text it was.
  await page.goto(`${orchard.url}#/tasks/t-late?show=changes&of=1234e56`);
  await expect.poll(() => asked).toContain("/api/phases/t-late-build/changes?of=1234e56");
});

test("a code opened later is gone from the address before the page is drawn for it", async ({ page, orchard }) => {
  await orchard.open("tasks/t-late");
  await expect(page.locator("h1")).toHaveText("Refuse late saves from a stopped worker");
  await page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { seen });
    new MutationObserver(() => seen.push(document.querySelector("h1")?.textContent ?? "")).observe(document.body, { subtree: true, childList: true });
  });
  await page.goto(`${orchard.url}#code=a-code-that-is-over`);
  await expect(page.locator("h1")).toHaveText("8 things need you");
  expect(page.url()).toBe(orchard.url);
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).not.toContain("There is nothing at this address");
  await page.goBack();
  await expect(page.locator("h1")).toHaveText("Refuse late saves from a stopped worker");
  await page.goForward();
  expect(page.url()).toBe(orchard.url);
});

test("after loading the page again, Back still closes the inspector", async ({ page, orchard }) => {
  test.skip(test.info().project.name === "desktop", "The inspector stands beside the task here.");
  await orchard.open("tasks/t-late");
  await page.getByRole("article").getByRole("button", { name: "See changed files" }).click();
  await expect(page.getByRole("complementary")).toBeVisible();
  const steps = await page.evaluate(() => history.length);
  await page.reload();
  await page.getByRole("button", { name: "Back to the task" }).click();
  await expect(page.getByRole("complementary")).toHaveCount(0);
  await page.goForward();
  await expect(page.getByRole("complementary")).toBeVisible();
  expect(await page.evaluate(() => history.length)).toBe(steps);
});

test("opening another phase leaves the page where it is", async ({ page, orchard }) => {
  await orchard.open("tasks/t-pays");
  const build = page.getByRole("button", { name: /^Build/ });
  await expect(build).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("[aria-busy=true]")).toHaveCount(0);
  await page.evaluate(() => scrollTo(0, 100));
  await build.click();
  await expect(build).toHaveAttribute("aria-expanded", "true");
  expect(await page.evaluate(() => scrollY)).toBe(100);
});

test("a query before the # changes nothing", async ({ page, orchard }) => {
  const start = `${orchard.url}?show=log`;
  await page.goto(`${start}#code=${orchard.mock.code}`);
  await expect(page.locator("h1")).toHaveText("8 things need you");
  expect(page.url()).toBe(start);

  const asked = new Set<string>();
  page.on("request", (request) => { if (request.url().includes("/changes")) asked.add(request.url().slice(orchard.url.length - 1)); });
  const changes = `${start}#/tasks/t-late?show=changes&of=a41f09c2be70`;
  await page.goto(changes);
  await expect(page.getByRole("complementary")).toContainText("crates/store/src/saves.rs");
  expect([...asked]).toEqual(["/api/phases/t-late-build/changes?of=a41f09c2be70"]);
  expect(page.url()).toBe(changes);

  // A decision that is still on its way when the owner answers it ends where it should, and Back leads out again.
  const question = `${start}#/tasks/t-aside?question=req-keep`;
  await page.goto(question);
  orchard.mock.slow = 300;
  await page.getByRole("radio", { name: /For 30 days/ }).check();
  await page.getByRole("button", { name: "Record for r2" }).click();
  await expect(page.getByRole("article", { name: "How long should set-aside edits be kept?" })).toContainText("Your decision for r2");
  await expect.poll(() => page.url()).toBe(`${start}#/tasks/t-aside?phase=t-aside-build&question=req-keep`);
  await page.goBack();
  await expect(page.getByRole("complementary")).toContainText("crates/store/src/saves.rs");
  expect(page.url()).toBe(changes);
});

test("signing in opens the address that is asked for by then", async ({ page, orchard }) => {
  await orchard.open("tasks/t-late");
  await expect(page.locator("h1")).toHaveText("Refuse late saves from a stopped worker");
  const other = await page.context().newPage();
  await other.goto(`${orchard.url}#/settings`);
  await other.getByRole("button", { name: "Sign out" }).click();
  await expect(page.locator("h1")).toHaveText("Sign in with your one-time code");
  await page.goto(`${orchard.url}#/projects/prj-orchard`);
  await page.getByLabel("One-time code").fill(orchard.mock.code);
  await page.keyboard.press("Enter");
  await expect(page.locator("h1")).toHaveText("Orchard");
  expect(page.url()).toBe(`${orchard.url}#/projects/prj-orchard`);

  // The page still changes the address by itself in the new session.
  await page.goto(`${orchard.url}#/tasks/t-pays`);
  await page.getByRole("button", { name: /^Build/ }).click();
  await expect(page.getByRole("button", { name: /^Build/ })).toHaveAttribute("aria-expanded", "true");
  expect(page.url()).toContain("phase=t-pays-build");
});

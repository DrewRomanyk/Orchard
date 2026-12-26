import { expect, sidebar, step, test } from "./orchard.ts";

// An address is a promise. Each of these has to open the same page for ever. `place` is the marked row of the sidebar.
type Address = [address: string, heading: string, place: string | undefined];
const ADDRESSES: Record<string, Address[]> = {
  "from when a page got a panel": [
    ["#/projects/prj-orchard/write", "Write a task", undefined],
    ["#/projects/prj-orchard/proposal?message=3", "No new tasks from the Lead", "Orchard"],
  ],
  "from when artifacts came": [
    ["#/kinds", "Kinds of artifacts", "Settings"],
  ],
  "from when a thread could become a task": [
    ["#/threads/h2/task", "Turn into a task", "Why do people leave the first run?"],
    ["#/threads/h2/task?project=prj-orchard", "Turn into a task", "Why do people leave the first run?"],
    ["#/projects/new?thread=h2", "Add a project", undefined],
    ["#/projects/prj-orchard/new?thread=h2", "Write a task", undefined],
  ],
  "from when threads came": [
    ["#/threads", "Threads", "Threads"],
    ["#/threads/new", "New thread", "Threads"],
    ["#/threads/h2", "Why do people leave the first run?", "Why do people leave the first run?"],
  ],
  "from when a pull request of others could be reviewed": [
    ["#/projects/prj-orchard/review", "Review a pull request", "Orchard"],
    ["#/projects/prj-orchard/review?link=https%3A%2F%2Fgithub.com%2Ftide%2Ftimer%2Fpull%2F12", "Review a pull request", "Orchard"],
  ],
  "from the new frame": [
    ["#/settings", "Settings", "Settings"],
    ["#/settings/appearance", "Appearance", "Settings"],
    ["#/settings/notifications", "Notifications", "Settings"],
    ["#/settings/connected-tools", "Connected tools", "Settings"],
    ["#/settings/projects", "Projects", "Settings"],
    ["#/work", "All work", "All work"],
    ["#/work?state=waiting&project=prj-orchard", "All work", "All work"],
  ],
  "from when a tool could read": [
    ["#/connected-tools", "Connected tools", "Settings"],
  ],
  "from when initiatives got a page": [
    ["#/initiatives/i-handoff", "Nothing is lost when a worker stops", "Nothing is lost when a worker stops"],
    ["#/initiatives/i-handoff/change", "Change Nothing is lost when a worker stops", "Nothing is lost when a worker stops"],
    ["#/projects/prj-orchard/new-initiative", "New initiative", "Orchard"],
  ],
  "from when the Lead could propose tasks": [
    ["#/projects/prj-orchard/proposal", "No new tasks from the Lead", "Orchard"],
  ],
  "from when the Lead could accept results": [
    ["#/projects/prj-orchard/accepts", "Who accepts results", "Orchard"],
    ["#/projects/prj-orchard/accepts?workflow=flow-build", "Who accepts results", "Orchard"],
  ],
  "from when a project got settings": [
    ["#/projects/prj-orchard/lead", "The Lead of Orchard", "Orchard"],
    ["#/projects/prj-orchard/settings", "Settings of Orchard", "Orchard"],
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
    ["#/projects/new", "Add a project", undefined],
    ["#/projects/prj-orchard/new", "New task", undefined],
    ["#/tasks/t-late?phase=t-late-build&show=changes", "Changes", "Refuse late saves"],
    ["#/accounts", "Accounts", "Settings"],
    ["#/packs", "Packs and bundles", "Settings"],
  ],
};

for (const [which, addresses] of Object.entries(ADDRESSES)) {
  test(`every address ${which} opens its page, also after loading it again`, async ({ page, orchard }) => {
    await orchard.open();
    for (const [address, heading, place] of addresses) {
      await test.step(address || "no address", async () => {
        const opens = async () => {
          await expect(page.locator("h1")).toHaveText(heading);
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
  const opens = async (address: string, heading: string) => {
    way.push([address, heading]);
    await expect(title).toHaveText(heading);
    await expect(title).toBeFocused();
    expect(page.url()).toBe(orchard.url + address);
  };
  await (await sidebar(page)).getByRole("link", { name: "Settings" }).click();
  await opens("#/settings", "Settings");
  await page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Projects" }).click();
  await opens("#/settings/projects", "Projects");
  await page.getByRole("link", { name: "All projects" }).click();
  await opens("#/projects", "Projects");
  await page.getByRole("main").getByRole("link", { name: "Orchard", exact: true }).click();
  await opens("#/projects/prj-orchard", "Orchard");
  await page.getByRole("main").getByRole("link", { name: "Refuse late saves from a stopped worker" }).click();
  await opens("#/tasks/t-late", "Refuse late saves from a stopped worker");
  await (await sidebar(page)).getByRole("link", { name: "Needs you" }).click();
  await opens("#/needs-you", "8 things need you");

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

test("after loading the page again, Back still leads from the changes to the result", async ({ page, orchard }) => {
  await orchard.open("tasks/t-late");
  const title = page.locator("h1");
  await page.getByRole("button", { name: /^Changes/ }).click();
  await expect(title).toHaveText("Changes");
  const steps = await page.evaluate(() => history.length);
  await page.reload();
  await expect(title).toHaveText("Changes");
  await page.goBack();
  await expect(title).toHaveText("Refuse late saves from a stopped worker");
  await page.goForward();
  await expect(title).toHaveText("Changes");
  expect(await page.evaluate(() => history.length)).toBe(steps);
});

test("the changes of a phase lead back to that phase, and its step to the phase itself", async ({ page, orchard }) => {
  await orchard.open("tasks/t-pays");
  await step(page, "Build").click();
  await expect(step(page, "Build")).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: /^Changes/ }).click();
  await expect(page.locator("h1")).toHaveText("Changes");
  expect(page.url()).toContain("phase=t-pays-build");
  await page.goBack();
  await expect(page.getByRole("region", { name: "Result of Build" })).toBeVisible();
});

test("a query before the # changes nothing", async ({ page, orchard }) => {
  await page.goto(`${orchard.url}?show=log#code=${orchard.mock.code}`);
  await expect(page.locator("h1")).toHaveText("8 things need you");
  expect(page.url()).toBe(orchard.url);

  const asked: string[] = [];
  page.on("request", (request) => { if (/changes|design/.test(request.url())) asked.push(request.url().slice(orchard.url.length - 1)); });
  const changes = "#/tasks/t-late?show=changes&of=a41f09c2be70";
  const rightChanges = async () => {
    await expect(page.getByRole("main")).toContainText("crates/store/src/saves.rs");
    expect(new Set(asked.splice(0))).toEqual(new Set(["/api/phases/t-late-build/changes?of=a41f09c2be70"]));
    expect(page.url()).toBe(orchard.url + changes);
  };
  await page.goto(`${orchard.url}?via=test${changes}`);
  await rightChanges();
  await page.reload();
  await rightChanges();
  await page.evaluate(() => void (location.hash = "#/accounts"));
  await expect(page.locator("h1")).toHaveText("Accounts");
  await page.goBack();
  await rightChanges();

  await page.goto(`${orchard.url}?via=test#/tasks/t-late?show=design`);
  await expect(step(page, "Design")).toHaveAttribute("aria-current", "page");
  await page.reload();
  await expect(step(page, "Design")).toHaveAttribute("aria-current", "page");
});

for (const [where, address, heading] of [
  ["a project", "#/projects/prj-orchard", "Orchard"], ["the accounts", "#/accounts", "Accounts"], ["a new sign-in link", undefined, "8 things need you"],
] as const) {
  test(`signing in again opens ${where} and not the task from before`, async ({ page, orchard }) => {
    await orchard.open("tasks/t-late");
    const title = page.locator("h1");
    await expect(title).toHaveText("Refuse late saves from a stopped worker");
    const other = await page.context().newPage();
    await other.goto(`${orchard.url}#/settings`);
    await other.getByRole("button", { name: "Sign out" }).click();
    await expect(title).toHaveText("Sign in with your one-time code");
    const asked: string[] = [];
    page.on("request", (request) => asked.push(request.url()));
    await page.goto(orchard.url + (address ?? `#code=${orchard.mock.code}`));
    if (address) {
      await page.getByLabel("One-time code").fill(orchard.mock.code);
      await page.keyboard.press("Enter");
    }
    await expect(title).toHaveText(heading);
    expect(page.url()).toBe(orchard.url + (address ?? ""));
    expect(asked.filter((url) => url.includes("t-late"))).toEqual([]);

    // The page still changes the address by itself in the new session, and Back works.
    await page.goto(`${orchard.url}#/tasks/t-pays`);
    await step(page, "Build").click();
    await expect(step(page, "Build")).toHaveAttribute("aria-current", "page");
    expect(page.url()).toContain("phase=t-pays-build");
    await page.goBack();
    await expect(step(page, "Review")).toHaveAttribute("aria-current", "page");
    await page.goBack();
    await expect(title).toHaveText(heading);
  });
}

test("what is not there has a heading, a way back, and no form", async ({ page, orchard }) => {
  await orchard.open();
  const title = page.locator("h1");
  const wayBack = page.getByRole("main").getByRole("link", { name: "Go to what needs you" });
  for (const [address, heading] of [
    ["#/projects/gone/new", "This project does not exist"], ["#/projects/gone", "This project does not exist"],
    ["#/tasks/gone", "This task does not exist"], ["#/gone", "There is nothing at this address"],
  ] as const) {
    await page.goto(orchard.url + address);
    await expect(title, address).toHaveText(heading);
    await expect(title).toBeFocused();
    await expect(page.getByRole("textbox")).toHaveCount(0);
    await wayBack.click();
    await expect(title).toHaveText("8 things need you");
  }
  const asked: string[] = [];
  page.on("request", (request) => asked.push(request.url()));
  for (const address of [`#/tasks/${"x".repeat(30_000)}`, `#/tasks/t-late?show=changes&of=${"x".repeat(30_000)}`]) {
    await page.goto(orchard.url + address);
    await expect(title).toHaveText("There is nothing at this address");
    await wayBack.click();
    await expect(title).toHaveText("8 things need you");
  }
  expect(asked.filter((url) => url.includes("xxx"))).toEqual([]);
});

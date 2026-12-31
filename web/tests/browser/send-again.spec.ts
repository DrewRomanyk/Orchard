// Guards data: a project is added once
import type { Page } from "@playwright/test";
import { useRepository, expect, more, rested, SEND, test, type Orchard } from "./orchard.ts";

// "Send it again to find out. It will not be created twice." That is a promise, whatever changed since the first tap.

const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true });

/** Taps, and the answer gets lost. `meanwhile` happens before the page is back. */
async function loses({ mock }: Orchard, page: Page, name: string, meanwhile: () => void): Promise<void> {
  mock.loseAnswers = true;
  await button(page, name).click();
  await expect(page.getByText(/^It is not known whether this .* was created\./)).toBeVisible();
  meanwhile();
  mock.loseAnswers = false;
  mock.changed([], mock.world.projects.map(({ id }) => id));
}

/** The second tap sends the same change, word for word, and there is nothing left that the owner has to do before the second one. */
async function again({ sent }: Orchard, page: Page, name: string): Promise<void> {
  await expect(button(page, name)).toHaveAttribute("aria-disabled", "false", { timeout: 8_000 });
  await expect(page.getByText("Changed while you were here:")).toHaveCount(0);
  // The browser itself repeats a request whose connection broke, so the first tap can have sent several.
  const before = sent().length;
  await button(page, name).click();
  await expect.poll(() => sent().length).toBeGreaterThan(before);
  for (const one of sent()) expect(one).toEqual(sent()[0]);
}

const REPO = "/Users/drew/code/guide";
const FOLDERS = {
  "is another repository": ({ mock }: Orchard) => { mock.elsewhere.set(REPO, "/Users/drew/old/guide/.git"); },
  "is no repository any more": ({ mock }: Orchard) => { mock.folders.get("/Users/drew/code")!.others.push("guide"); },
};

for (const [what, change] of Object.entries(FOLDERS)) {
  test(`a project is added once, also if its folder ${what} before it is sent again`, async ({ page, orchard }) => {
    await orchard.open("projects/new");
    await useRepository(page);
    await page.getByLabel("Repository folder").fill(REPO);
    await page.getByLabel("Name", { exact: true }).fill("Guide");
    await loses(orchard, page, "Add project", () => change(orchard));
    await page.goto(`${orchard.url}#/settings`);
    await page.goto(`${orchard.url}#/projects/new`);
    await again(orchard, page, "Add project");
    await expect(page.locator("h1")).toHaveText("Guide");
    expect(orchard.mock.world.projects.filter(({ name }) => name === "Guide")).toHaveLength(1);
  });
}

// A note has no form that says so, but the page promises the same of every tap: it "will not happen twice".
const NOTE = "Look at the flag first", ELSEWHERE = "Look at the bell first";
/** Another worker is there from now on. */
const next = ({ mock }: Orchard) => { mock.phase("t-pays-review")[0].run!.generation += 1; mock.changed(["t-pays"]); };
/** Sends the note where the page says nothing of it itself. Stop beside it also asks to read that this is another worker. */
async function sends({ sent }: Orchard, page: Page, name: string | RegExp): Promise<unknown> {
  await expect(button(page, name)).toHaveAttribute("aria-disabled", "false", { timeout: 8_000 });
  const before = sent().length;
  await button(page, name).click();
  await expect.poll(() => sent().length).toBeGreaterThan(before);
  return sent().at(-1)!.body;
}
/** The owner reads all that changed. */
async function reads(page: Page): Promise<void> {
  const read = button(page, "I read what changed");
  await expect(read.first()).toBeVisible();
  while (await read.count()) await read.last().click();
}

for (const beside of [true, false]) {
  test(`a note ${beside ? "beside the log" : "from the menu of the task"} is left once, also if another worker is there before it is sent again`, async ({ page, orchard }) => {
    const { mock } = orchard;
    const [phase] = mock.phase("t-pays-review");
    await orchard.open(beside ? "tasks/t-pays?show=log&phase=t-pays-review" : "tasks/t-pays");
    const opens = async () => { if (!beside) await more(page, "Leave a note for the worker…"); };
    await opens();
    const [field, name] = beside ? ["Tell the worker something", SEND] as const : ["Note", "Leave this note"] as const;
    const words = page.getByRole("textbox", { name: field, exact: true });
    await words.fill(NOTE);
    // A page that sees these words among the messages takes them as left, as in the tests below. Changed elsewhere, it cannot know.
    mock.loseAnswers = mock.loseNews = true;
    const first = await sends(orchard, page, name);
    await expect(page.getByRole("alert")).toContainText("will not happen twice");
    phase.waiting.at(-1)!.text = ELSEWHERE;
    mock.loseAnswers = mock.loseNews = false;
    next(orchard);
    expect(await sends(orchard, page, name)).toEqual(first);
    // Beside the task its form goes once the note is left.
    await (beside ? expect(words).toHaveValue("") : expect(words).toHaveCount(0));
    expect(phase.waiting.map(({ text }) => text)).toEqual([ELSEWHERE]);
    // Now it is known, so the same words are another note, for the worker that the owner knows of.
    await opens();
    await words.fill(NOTE);
    if (beside) await reads(page);
    expect(await sends(orchard, page, name)).toMatchObject({ text: NOTE, generation: 2 });
    await expect.poll(() => phase.waiting.length).toBe(2);
  });
}

test("a note that never arrived is left for another worker only once the owner has read that it is another one", async ({ page, orchard }) => {
  const [phase] = orchard.mock.phase("t-pays-review");
  await orchard.open("tasks/t-pays?show=log&phase=t-pays-review");
  const words = page.getByRole("textbox", { name: "Tell the worker something" });
  await words.fill(NOTE);
  await page.route("**/notes", (route) => route.abort());
  await button(page, SEND).click();
  await expect(page.getByRole("alert")).toContainText("will not happen twice");
  await page.unroute("**/notes");
  next(orchard);
  expect(await sends(orchard, page, SEND)).toMatchObject({ generation: 1 });
  await expect(button(page, SEND)).toHaveAttribute("aria-disabled", "true");
  await expect(words).toHaveValue(NOTE);
  expect(phase.waiting).toEqual([]);
  await reads(page);
  expect(await sends(orchard, page, SEND)).toMatchObject({ generation: 2 });
  await expect(words).toHaveValue("");
  expect(phase.waiting.map(({ text }) => text)).toEqual([NOTE]);
});

test("words that the owner takes for another brief stay, also if the same ones for the one before were still on their way", async ({ page, orchard }) => {
  const { mock } = orchard, [phase] = mock.phase("t-pays-review"), { design } = mock.task("t-pays");
  const heldBack = () => orchard.sent().filter(({ path }) => path.endsWith("/notes"));
  await orchard.open("tasks/t-pays");
  await more(page, "Leave a note for the worker…");
  const words = page.getByRole("textbox", { name: "Note", exact: true });
  await words.fill(NOTE);
  let lose = () => {};
  const lost = new Promise<void>((resolve) => { lose = resolve; });
  await page.route("**/notes", async (route) => { await route.fetch(); await lost; await route.abort(); }, { times: 1 });
  await button(page, "Leave this note").click();
  await expect.poll(() => heldBack().length).toBe(1);
  design.publication = { ...design.publication!, number: design.publication!.number + 1 };
  mock.changed(["t-pays"]);
  await button(page, "Use it here").click();
  lose();
  await reads(page);
  // Now only a tap on its way keeps it off. The page has seen that the first one arrived, so nothing is unknown any more.
  await expect(button(page, "Leave this note")).toHaveAttribute("aria-disabled", "false", { timeout: 8_000 });
  await expect(page.getByText("will not happen twice")).toHaveCount(0);
  await expect(words).toHaveValue(NOTE);
  await sends(orchard, page, "Leave this note");
  await expect.poll(() => phase.waiting.map(({ text }) => text)).toEqual([NOTE, NOTE]);
  const [first, second] = heldBack().map(({ body }) => body as { requestId: string; publication: number });
  expect(second!.requestId).not.toBe(first!.requestId);
  expect(second!.publication).toBe(first!.publication + 1);
});

for (const [what, meanwhile] of Object.entries({
  "the page has seen that it arrived": async (page: Page, o: Orchard) => {
    o.mock.loseNews = false;
    o.mock.changed(["t-pays"]);
    await expect(page.getByRole("textbox", { name: "Tell the worker something" })).toHaveValue("");
    next(o);
    await page.getByRole("textbox", { name: "Tell the worker something" }).fill(NOTE);
  },
  "the owner cleared the field": async (page: Page, o: Orchard) => {
    await page.getByRole("textbox", { name: "Tell the worker something" }).fill("");
    next(o);
    await page.getByRole("textbox", { name: "Tell the worker something" }).fill(NOTE);
  },
  "the design was approved again": async (page: Page, { mock }: Orchard) => {
    const { design } = mock.task("t-pays");
    design.publication = { ...design.publication!, number: design.publication!.number + 1 };
    mock.changed(["t-pays"]);
    await button(page, "Use it here").click();
  },
})) {
  test(`the same words are another note once ${what}`, async ({ page, orchard }) => {
    const { mock } = orchard;
    const [phase] = mock.phase("t-pays-review");
    const arrives = what === "the page has seen that it arrived";
    await orchard.open("tasks/t-pays?show=log&phase=t-pays-review");
    await page.getByRole("textbox", { name: "Tell the worker something" }).fill(NOTE);
    mock.loseAnswers = mock.loseNews = arrives;
    // Otherwise it never comes to the Host, and the page knows of neither.
    let first: { requestId: string } | undefined;
    await page.route("**/notes", (route) => { first ??= route.request().postDataJSON(); return arrives ? route.fallback() : route.abort(); });
    await expect(button(page, SEND)).toHaveAttribute("aria-disabled", "false");
    await button(page, SEND).click();
    await expect(page.getByRole("alert")).toContainText("will not happen twice");
    await page.unroute("**/notes");
    expect(phase.waiting).toHaveLength(arrives ? 1 : 0);
    mock.loseAnswers = mock.loseNews = false;
    await meanwhile(page, orchard);
    await expect(page.getByText("will not happen twice")).toHaveCount(0);
    await reads(page);
    const second = await sends(orchard, page, SEND) as { requestId: string };
    expect(second.requestId).not.toBe(first!.requestId);
    expect(second).toMatchObject({ text: NOTE, generation: phase.run!.generation, publication: mock.task("t-pays").design.publication!.number });
    await expect.poll(() => phase.waiting.length).toBe(arrives ? 2 : 1);
  });
}

for (const how of ["tap", "Enter", "double tap", "double tap when the first arrived", "Space held across reconnect"]) test(`a quick retry by ${how} after a lost answer never goes unexplained`, async ({ page, orchard }) => {
  await orchard.open("threads/h2");
  const words = page.getByRole("textbox", { name: "Write back" });
  const send = button(page, SEND);
  await words.fill("Count the rows");
  await expect(send).toHaveAttribute("aria-disabled", "false");

  // Hold the reconnect until the second press. A normal Playwright click waits for it and retries a missed tap.
  const arrived = how === "double tap when the first arrived";
  orchard.mock.loseNews = arrived;
  const back = Promise.withResolvers<void>();
  const attempts: unknown[] = [];
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    if (request.method() === "POST" && request.url().endsWith("/messages")) {
      attempts.push(request.postDataJSON());
      if (attempts.length === 1) {
        if (arrived) expect((await route.fetch()).ok()).toBe(true);
        return route.abort();
      }
    }
    if (attempts.length) await back.promise;
    await route.fallback();
  });
  const held = how === "Space held across reconnect";
  const missed = page.getByText(held ? "The page had just changed here. The second tap sent nothing." : "The second tap sent nothing.", { exact: true });
  try {
    await send.click();
    await expect(page.getByText(/^It is not known whether this arrived/)).toBeVisible();
    await expect(send).toHaveAttribute("aria-disabled", "true");
    if (held) {
      await send.focus();
      await page.keyboard.down("Space");
    } else if (how === "Enter") {
      await send.focus();
      await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
    } else if (how === "tap") {
      const box = (await send.boundingBox())!;
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    }
    if (arrived) {
      expect(orchard.mock.thread("h2").talk.filter((one) => one.text === "Count the rows")).toHaveLength(1);
      const box = (await send.boundingBox())!;
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 4, { clickCount: 2 });
    }
    if (!held && how !== "double tap") {
      await expect(missed).toBeVisible();
      await expect(page.getByText(/^It is not known whether this arrived/)).toBeVisible();
    }
  } finally {
    orchard.mock.loseNews = false;
    back.resolve();
  }
  if (arrived) {
    await expect(words).toHaveValue("");
    await expect(missed).toHaveCount(0);
    expect(attempts).toHaveLength(1);
    return;
  }
  await expect(send).toHaveAttribute("aria-disabled", "false");
  if (held) await page.keyboard.up("Space");
  if (how === "double tap") {
    const box = (await send.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down({ clickCount: 2 });
    await page.mouse.up({ clickCount: 2 });
  }
  await expect(missed).toBeVisible();
  expect(attempts).toHaveLength(1);
  await expect(words).toHaveValue("Count the rows");
  await rested(send);
  await send.click();
  await expect(words).toHaveValue("");
  await expect(missed).toHaveCount(0);
  expect(attempts).toEqual([attempts[0], attempts[0]]);
});

const SAVE = "Save as a new revision";
const BEHIND = /was saved while you were editing/;
/** The owner saves an edit, and nobody knows whether it was saved. Then the page reads the task again. */
async function edits(page: Page, orchard: Orchard, meanwhile = () => {}): Promise<unknown> {
  const { mock } = orchard;
  await orchard.open("tasks/t-logs?show=design");
  await button(page, "Edit the brief").click();
  await page.getByRole("textbox", { name: "Brief" }).fill("# Mine");
  mock.loseAnswers = true;
  const first = await sends(orchard, page, SAVE);
  await expect(page.getByRole("alert")).toContainText("will not happen twice");
  mock.loseAnswers = false;
  meanwhile();
  mock.changed(["t-logs"]);
  return first;
}
const revisions = ({ mock }: Orchard) => mock.task("t-logs").design.revisions.map(({ number }) => number);

test("an edit of the brief is saved once, also if the page shows the saved one before it is sent again", async ({ page, orchard }) => {
  const first = await edits(page, orchard);
  await expect(page.getByText("r2 waits for your yes")).toBeVisible();
  await expect(page.getByText(BEHIND)).toHaveCount(0);
  expect(await sends(orchard, page, SAVE)).toEqual(first);
  await expect(page.getByRole("region", { name: "Approve r2" })).toBeVisible();
  expect(revisions(orchard)).toEqual([1, 2]);
});

test("an edit that is sent again opens as itself, also if there is a newer revision by then", async ({ page, orchard }) => {
  const { mock } = orchard;
  const first = await edits(page, orchard, () => mock.addRevision(mock.task("t-logs"), "# Theirs", "Sam"));
  await expect(page.getByText(/^r3 waits for your yes/)).toBeVisible();
  expect(await sends(orchard, page, SAVE)).toEqual(first);
  await expect(page.getByText("r3 is the newest revision and was saved after you opened this.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Mine" })).toBeVisible();
  await expect(page.getByText("r2, not the newest")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Theirs" })).toHaveCount(0);
  expect(revisions(orchard)).toEqual([1, 2, 3]);
});

test("what the owner types while an edit goes out again goes on from that one, and names a newer one", async ({ page, orchard }) => {
  const { mock } = orchard;
  await edits(page, orchard, () => mock.addRevision(mock.task("t-logs"), "# Theirs", "Sam"));
  await expect(page.getByText(/^r3 waits for your yes/)).toBeVisible();
  let answer = () => {};
  const held = new Promise<void>((go) => { answer = go; });
  await page.route(/\/tasks\/t-logs\/design$/, async (route) => { await held; await route.continue(); });
  await button(page, SAVE).click();
  const text = page.getByRole("textbox", { name: "Brief" });
  await text.fill("# Mine\n\nand more");
  answer();
  await expect(page.getByRole("heading", { name: "Editing r2" })).toBeVisible();
  await expect(page.getByText("r3 was saved while you were editing.")).toBeVisible();
  await expect(text).toHaveValue("# Mine\n\nand more");
  expect(revisions(orchard)).toEqual([1, 2, 3]);
});

test("an edit that is sent again is not called unapproved if it was approved meanwhile", async ({ page, orchard }) => {
  const { design } = orchard.mock.task("t-logs");
  const first = await edits(page, orchard, () => {
    design.publication = { number: (design.publication?.number ?? 0) + 1, revision: 2, by: orchard.mock.world.owner, at: new Date().toISOString() };
    delete design.edit;
  });
  expect(await sends(orchard, page, SAVE)).toEqual(first);
  await expect(page.getByText("Saved as a new revision, and approved since.")).toBeAttached();
  await expect(page.getByText("Approved r2")).toBeVisible();
  await expect(page.getByText("It is not approved yet.")).toHaveCount(0);
});

for (const [where, leaves] of [["on the page", false], ["who left the page meanwhile", true]] as const) for (const first of ["the edit", "the loss"] as const) test(`an edit whose answer gets lost is no news to the owner ${where}, if ${first} is known first`, async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("tasks/t-logs?show=design");
  await button(page, "Edit the brief").click();
  const text = page.getByRole("textbox", { name: "Brief" });
  await text.fill("# Mine");
  let lose = () => {};
  const lost = new Promise<void>((go) => { lose = go; });
  const save = /\/tasks\/t-logs\/design$/;
  await page.route(save, async (route) => { await route.fetch(); await lost; await route.abort(); });
  await button(page, SAVE).click();
  await expect.poll(() => revisions(orchard)).toEqual([1, 2]);
  if (leaves) {
    await page.goto(`${orchard.url}#/settings`);
    await expect(text).toHaveCount(0);
    await page.goto(`${orchard.url}#/tasks/t-logs?show=design`);
    await expect(text).toHaveValue("# Mine");
  }
  if (first === "the edit") {
    mock.changed(["t-logs"]);
    await expect(page.getByText("r2 waits for your yes")).toBeVisible();
  }
  lose();
  await expect(page.getByText("will not happen twice")).not.toHaveCount(0);
  await page.unroute(save);
  mock.changed(["t-logs"]);
  await expect(page.getByText("r2 waits for your yes")).toBeVisible();
  await text.fill("# Mine\n\nand more");
  await expect(page.getByRole("heading", { name: "Editing r2" })).toBeVisible();
  await expect(page.getByText("Changed while you were here:")).toHaveCount(0);
  expect(await sends(orchard, page, SAVE)).toMatchObject({ text: "# Mine\n\nand more", after: 2 });
  await expect(page.getByRole("region", { name: "Approve r3" })).toBeVisible();
});

test("what the owner types after an edit whose answer was lost goes on from that one", async ({ page, orchard }) => {
  await edits(page, orchard);
  await expect(page.getByText("r2 waits for your yes")).toBeVisible();
  await page.getByRole("textbox", { name: "Brief" }).fill("# Mine\n\nand more");
  await expect(page.getByRole("heading", { name: "Editing r2" })).toBeVisible();
  await expect(page.getByText(BEHIND)).toHaveCount(0);
  // It is known by now that the first one was saved, and this one is another.
  await expect(page.getByText("will not happen twice")).toHaveCount(0);
  await expect(page.getByText("Changed while you were here:")).toHaveCount(0);
  expect(await sends(orchard, page, SAVE)).toMatchObject({ text: "# Mine\n\nand more", after: 2 });
  await expect(page.getByRole("region", { name: "Approve r3" })).toBeVisible();
  expect(revisions(orchard)).toEqual([1, 2, 3]);
});

test("an edit that never arrived is not saved over one that somebody saved meanwhile", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("tasks/t-logs?show=design");
  await button(page, "Edit the brief").click();
  const text = page.getByRole("textbox", { name: "Brief" });
  await text.fill("# Mine");
  const save = /\/tasks\/t-logs\/design$/;
  await page.route(save, (route) => route.abort());
  await button(page, SAVE).click();
  await expect(page.getByRole("alert")).toContainText("will not happen twice");
  await page.unroute(save);
  mock.addRevision(mock.task("t-logs"), "# Theirs", "Sam");
  mock.changed(["t-logs"]);
  expect(await sends(orchard, page, SAVE)).toMatchObject({ text: "# Mine", after: 1 });
  await expect(page.getByText(BEHIND)).toBeVisible();
  await expect(text).toHaveValue("# Mine");
  await expect(button(page, SAVE)).toHaveAttribute("aria-disabled", "true");
  expect(revisions(orchard)).toEqual([1, 2]);
});

test("another session leaving the same note cannot settle a pending send", async ({ page, browser, orchard }) => {
  const route = "tasks/t-pays?show=log&phase=t-pays-review";
  const field = (on: Page) => on.getByRole("textbox", { name: "Tell the worker something" });
  await orchard.open(route);
  await field(page).fill(NOTE);
  await page.route("**/notes", (route) => route.abort());
  const first = page.waitForRequest("**/notes");
  await button(page, SEND).click();
  const body = (await first).postDataJSON();
  await expect(page.getByRole("alert")).toContainText("will not happen twice");
  await page.unroute("**/notes");
  const other = await browser.newPage();
  try {
    await other.goto(`${orchard.url}#code=${orchard.mock.code}`);
    await expect(other.locator("#main")).toBeVisible();
    await other.goto(`${orchard.url}#/${route}`);
    await field(other).fill(NOTE);
    await sends(orchard, other, SEND);
    await expect(field(other)).toHaveValue("");
  } finally {
    await other.close();
  }
  await expect(page.getByText(NOTE, { exact: true }).first()).toBeVisible();
  await expect(field(page)).toHaveValue(NOTE);
  expect(await sends(orchard, page, SEND)).toEqual(body);
  await expect(field(page)).toHaveValue("");
  expect(orchard.mock.phase("t-pays-review")[0].waiting.map(({ text }) => text)).toEqual([NOTE, NOTE]);
});

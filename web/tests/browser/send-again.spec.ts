// Guards data: a project is added once
import type { Page } from "@playwright/test";
import { expect, more, SEND, test, type Orchard } from "./orchard.ts";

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

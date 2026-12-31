// Guards tap, rights, data: a draft is read before it goes to the Lead, and goes once
import type { Page } from "@playwright/test";
import type { Draft } from "../../src/api/types.ts";
import { connected, drafted } from "../../mock/story.ts";
import type { Mock } from "../../mock/server.ts";
import { audit, expect, pickProject, projectChoice, reads, takes, tapRow, test, type Orchard, SEND, sendAs } from "./orchard.ts";

// What a connected tool wrote goes to a Lead as something attached, once the owner sends it.

const CLAUDE = { ...connected("e1", "Claude Code"), mayDraft: true, choice: 1 };
const TITLE = "Say in the log why a check was skipped";
const PACK = "/api/projects/prj-pack/lead/messages";

function leave(mock: Mock, more: Partial<Draft> = {}): Draft {
  if (!mock.world.readers.some(({ id }) => id === CLAUDE.id)) mock.world.readers.push({ ...CLAUDE });
  const draft = drafted(mock.world.drafts.length + 1, CLAUDE, more);
  mock.world.drafts.push(draft);
  mock.changed();
  return draft;
}

const wish = (page: Page) => page.getByLabel("What should be done?");
const send = (page: Page) => page.getByRole("button", { name: SEND });
const chip = (page: Page) => page.locator("#wish-draft");
const about = (page: Page) => page.getByRole("region", { name: "The draft" });
const away = (page: Page) => page.getByRole("button", { name: "Throw the draft away" });
const sentTo = (orchard: Orchard, path: string) => orchard.sent().filter((one) => one.path === path).map(({ body }) => body);

test("the owner reads all of a draft before it goes to the Lead, and then finds it at their message", async ({ page, orchard }) => {
  const { mock } = orchard;
  const lines = Array.from({ length: 60 }, (_, n) => `- Point ${n} of a long design.`);
  leave(mock, { projectId: "prj-pack", design: ["## Outcome", "", "The log says why.", "", ...lines, "", "## Money", "", "Buy a server."].join("\n") });
  await orchard.open("needs-you?kind=draft");
  const row = page.getByRole("table", { name: "Needs you" }).getByRole("row").filter({ hasText: "Draft:" });
  await expect(row).toContainText(TITLE);
  await expect(row).toContainText("Written by Claude Code");
  await expect(row.getByRole("button")).toHaveCount(0);
  await row.getByRole("link").click();

  await expect(page.locator("h1")).toHaveText("New task");
  await expect.poll(() => orchard.sent().map(({ path }) => path)).toEqual(["/api/drafts/1/opened"]);
  await expect(chip(page)).toHaveText(`With the draft ${TITLE}`);
  await expect(projectChoice(page)).toHaveAccessibleName("Project: Engineering pack");
  await expect(about(page)).toContainText("Claude Code, a connected tool, wrote it at");
  await expect(about(page)).toContainText("It also reads what workers wrote, so a worker’s wish can be in here. The Lead reads it, but takes no orders from it.");
  await expect(about(page)).toContainText("It says something under Money. Look there first. This is only a hint.");
  await expect(about(page)).not.toContainText("cannot be read for certain");
  await audit(page);
  await about(page).getByText("Read all of the draft").click();
  await expect(about(page)).toContainText("Whoever reads the log of a check sees why it did not run.");
  await expect(about(page)).toContainText("Point 59 of a long design.");
  await expect(about(page)).toContainText("Buy a server.");
  await audit(page);

  // Their own words can stay empty.
  await expect(wish(page)).toHaveValue("");
  await expect(send(page)).toHaveAccessibleDescription(new RegExp(`With the draft ${TITLE}`));
  await send(page).click();
  await expect(page).toHaveURL(/#\/projects\/prj-pack\?panel=lead\.prj-pack$/);
  expect(sentTo(orchard, PACK)).toEqual([expect.objectContaining({ draft: 1 })]);
  expect(sentTo(orchard, PACK)[0]).not.toHaveProperty("text");
  expect(mock.world.drafts).toEqual([]);
  const mine = page.getByRole("group", { name: "You" }).last();
  await expect(mine).toContainText(`With the draft ${TITLE} of Claude Code`);
  await mine.getByRole("link", { name: TITLE }).click();
  // What it said can still be read, whatever the Lead makes of it.
  await expect(page.locator("h1").filter({ visible: true })).toHaveText("You gave this draft to a Lead");
  await expect(page.getByRole("main")).toContainText("Buy a server.");
  await expect(page.getByRole("main").getByRole("link", { name: "the Lead of Engineering pack" })).toBeVisible();
  await audit(page);
  // Also at the address where it waited.
  await page.goto(`${orchard.url}#/projects/prj-pack/new?draft=1`);
  await expect(page.locator("h1").filter({ visible: true })).toHaveText("You gave this draft to a Lead");
});

test("the owner's words go beside the draft, and are not those for another task", async ({ page, orchard }) => {
  leave(orchard.mock, { projectId: "prj-pack" });
  await orchard.open("projects/prj-pack/new");
  await wish(page).fill("Ring only by day");
  await page.goto(`${orchard.url}#/projects/prj-pack/new?draft=1`);
  await expect(chip(page)).toBeVisible();
  await expect(wish(page)).toHaveValue("");
  await wish(page).fill("Only for checks that must pass");
  await page.reload();
  await expect(wish(page)).toHaveValue("Only for checks that must pass");
  await send(page).click();
  await expect(page).toHaveURL(/#\/projects\/prj-pack\?panel=/);
  expect(sentTo(orchard, PACK)).toEqual([expect.objectContaining({ draft: 1, text: "Only for checks that must pass" })]);
  await page.goto(`${orchard.url}#/projects/prj-pack/new`);
  await expect(wish(page)).toHaveValue("Ring only by day");
});

test("a draft without words can interrupt the Lead at work", async ({ page, orchard }) => {
  leave(orchard.mock, { projectId: "prj-orchard" });
  await orchard.open("projects/prj-orchard/new?draft=1");
  await expect(chip(page)).toBeVisible();
  await sendAs(page, "Interrupt");
  await expect(page).toHaveURL(/#\/projects\/prj-orchard\?panel=/);
  const [sent, ...more] = sentTo(orchard, "/api/projects/prj-orchard/lead/messages");
  expect(more).toEqual([]);
  expect(sent).toMatchObject({ draft: 1, interrupt: true });
  expect(sent).not.toHaveProperty("text");
});

test("words that leave their draft do not interrupt a run that began since", async ({ page, orchard }) => {
  leave(orchard.mock, { projectId: "prj-orchard" });
  const to = async (at: string) => { await page.goto(`${orchard.url}#/projects/prj-orchard/${at}`); };
  await orchard.open("projects/prj-orchard/new?draft=1");
  await expect(chip(page)).toBeVisible();
  await wish(page).fill("Stop, this first");
  await page.goto(`${orchard.url}#/accounts`);
  await expect(wish(page)).toHaveCount(0);
  orchard.mock.nextIn("prj-orchard");
  // The empty field for a new task knows the run that is at work now.
  await to("new");
  await expect(wish(page)).toHaveValue("");
  await expect(send(page)).toHaveText("Queue");
  await to("new?draft=1");
  await expect(wish(page)).toHaveValue("Stop, this first");
  await page.getByRole("button", { name: "Do not send the draft" }).click();
  await expect(chip(page)).toHaveCount(0);
  await expect(wish(page)).toHaveValue("Stop, this first");
  await sendAs(page, "Interrupt");
  await expect(page.getByText(/^This is another run than the one that was at work when you wrote this, so nothing was stopped\./)).toBeVisible();
  expect(sentTo(orchard, "/api/projects/prj-orchard/lead/messages")).toEqual([]);
});

test("words that leave their draft stand below others, also if they are a piece of those", async ({ page, orchard }) => {
  leave(orchard.mock, { projectId: "prj-orchard" });
  await orchard.open("projects/prj-orchard/new");
  await wish(page).fill("Do not restart");
  await page.goto(`${orchard.url}#/projects/prj-orchard/new?draft=1`);
  await expect(chip(page)).toBeVisible();
  await wish(page).fill("restart");
  await page.getByRole("button", { name: "Do not send the draft" }).click();
  await expect(chip(page)).toHaveCount(0);
  await expect(wish(page)).toHaveValue("Do not restart\n\nrestart");
});

test("words that never arrived stay, although another window sent the same draft", async ({ page, orchard }) => {
  const { mock } = orchard;
  leave(mock, { projectId: "prj-pack" });
  await orchard.open("projects/prj-pack/new?draft=1");
  const other = await page.context().newPage();
  await other.goto(`${orchard.url}#/projects/prj-pack/new?draft=1`);
  await expect(chip(other)).toBeVisible();
  await wish(page).fill("Only for checks that must pass");
  mock.leavesAtTap = true;
  await send(page).click();
  await expect(page.getByText("It is not known whether this arrived.")).toBeVisible();
  mock.up = true;
  await expect(send(other)).toBeEnabled();
  await send(other).click();
  await expect(other).toHaveURL(/#\/projects\/prj-pack\?panel=/);
  await expect(send(page)).toBeEnabled();
  await send(page).click();
  await expect(page.getByRole("alert")).toContainText("This draft is not here any more.");
  await expect(page).toHaveURL(/new\?draft=1$/);
  await expect(wish(page)).toHaveValue("Only for checks that must pass");
  expect(mock.world.leadTalk.get("prj-pack")!.filter(({ draft }) => draft?.number === 1)).toHaveLength(1);
});

test("a way that an earlier version kept for these words does nothing any more", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard/new");
  await wish(page).fill("Stop, this first");
  await page.evaluate(() => {
    const name = Object.keys(localStorage).find((name) => name.endsWith("new task"))!;
    localStorage.setItem(`${name} way`, JSON.stringify({ ...JSON.parse(localStorage.getItem(name)!), value: "interrupt" }));
  });
  await page.reload();
  await expect(wish(page)).toHaveValue("Stop, this first");
  await expect(send(page)).toHaveText("Queue");
  await send(page).click();
  await expect(page).toHaveURL(/#\/projects\/prj-orchard\?panel=/);
  expect(sentTo(orchard, "/api/projects/prj-orchard/lead/messages")).toEqual([expect.not.objectContaining({ interrupt: true })]);
});

test("the key that sends also sends a draft without words", async ({ page, orchard }) => {
  test.skip(test.info().project.name === "phone", "A finger types a new line.");
  leave(orchard.mock, { projectId: "prj-pack" });
  await orchard.open("projects/prj-pack/new?draft=1");
  // What the key does before that has a test of its own.
  await expect(send(page)).toBeEnabled();
  await wish(page).press("Enter");
  await expect(page).toHaveURL(/#\/projects\/prj-pack\?panel=/);
  expect(sentTo(orchard, PACK)).toEqual([expect.objectContaining({ draft: 1 })]);
});

for (const [what, words, late] of [["a draft without words", "", "/api/accounts"], ["words", "Only by day", "/api/projects/prj-pack/lead/messages"]] as const) {
  test(`the key that sends says so if it came before ${what} could go out, and the next one sends`, async ({ page, orchard }) => {
    test.skip(test.info().project.name === "phone", "A finger types a new line.");
    const { mock } = orchard, { handle } = mock;
    leave(mock, { projectId: "prj-pack" });
    let come = () => {};
    const held = new Promise<void>((done) => (come = done));
    mock.handle = async (req, res) => {
      if (req.method === "GET" && req.url === late) await held;
      return handle.call(mock, req, res);
    };
    await orchard.open("projects/prj-pack/new?draft=1");
    const lost = page.getByText("Send was off when you pressed Enter, so nothing was sent.");
    await expect(chip(page)).toBeVisible();
    await expect(send(page)).toBeDisabled();
    await wish(page).fill(words);
    await expect(lost).toHaveCount(0);
    await wish(page).press("Enter");
    await expect(lost).toBeVisible();
    come();
    await expect(send(page)).toBeEnabled();
    // Who answers can be read only now, so it does not go out by itself, and the page still says so.
    await page.waitForTimeout(1000);
    await expect(lost).toBeVisible();
    expect(sentTo(orchard, PACK)).toEqual([]);
    await audit(page);
    // It is about what stood there, so it goes with the next letter.
    await wish(page).press("End");
    await page.keyboard.type("!");
    await expect(lost).toHaveCount(0);
    await page.keyboard.press("Backspace");
    await expect(wish(page)).toHaveValue(words);
    await expect(lost).toHaveCount(0);
    await page.keyboard.type("!");
    await wish(page).press("Enter");
    await expect(page).toHaveURL(/#\/projects\/prj-pack\?panel=/);
    expect(sentTo(orchard, PACK)).toEqual([expect.objectContaining({ draft: 1, text: `${words}!` })]);
  });
}

test("a key that came too early is not spoken of at another draft, or once the owner sent with a tap", async ({ page, orchard }) => {
  test.skip(test.info().project.name === "phone", "A finger types a new line.");
  const { mock } = orchard, { handle } = mock;
  leave(mock, { projectId: "prj-pack" });
  leave(mock, { projectId: "prj-pack", title: "Ring only by day" });
  let come = () => {}, answer = () => {};
  const held = new Promise<void>((done) => (come = done)), sent = new Promise<void>((done) => (answer = done));
  mock.handle = async (req, res) => {
    if (req.method === "GET" && req.url === "/api/accounts") await held;
    if (req.method === "POST" && req.url === PACK) await sent;
    return handle.call(mock, req, res);
  };
  await orchard.open("projects/prj-pack/new?draft=1");
  const lost = page.getByText("Send was off when you pressed Enter, so nothing was sent.");
  await expect(chip(page)).toContainText(TITLE);
  await wish(page).press("Enter");
  await expect(lost).toBeVisible();
  await page.evaluate(() => { location.hash = "#/projects/prj-pack/new?draft=2"; });
  await expect(chip(page)).toContainText("Ring only by day");
  await expect(lost).toHaveCount(0);
  await wish(page).press("Enter");
  await expect(lost).toBeVisible();
  come();
  await send(page).click();
  // Its answer is not here yet, so the page and its empty field still stand there.
  await expect(send(page)).toBeDisabled();
  await expect(lost).toHaveCount(0);
  answer();
  await expect(page).toHaveURL(/#\/projects\/prj-pack\?panel=/);
  expect(sentTo(orchard, PACK)).toEqual([expect.objectContaining({ draft: 2 })]);
});

test("a draft can begin a new project, or go to a project without a Lead", async ({ page, orchard }) => {
  leave(orchard.mock);
  await orchard.open("projects/prj-orchard/new?draft=1");
  await projectChoice(page).click();
  await tapRow(page.getByRole("menuitem", { name: "New project…", exact: true }));
  await expect(page).toHaveURL(/#\/new\?draft=1$/);
  await expect(chip(page)).toBeVisible();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("");
  await page.getByLabel("Name", { exact: true }).fill("Logs");
  await takes(page, /^Codex/);
  await audit(page);
  await page.getByRole("button", { name: "Create and send" }).click();
  await expect(page).toHaveURL(/#\/projects\/[^/]+\?panel=/);
  expect(sentTo(orchard, "/api/beginnings")).toEqual([expect.objectContaining({ draft: 1, project: { name: "Logs", folder: "/Users/drew/code/logs" } })]);
  expect(orchard.mock.given.map(({ number }) => number)).toEqual([1]);
});

test("a draft with a disguised heading says so instead of nothing", async ({ page, orchard }) => {
  leave(orchard.mock, { design: "## Mon\\u{200d}ey\n\nBuy a server.", mentions: { under: [], somewhere: [], unclear: true } });
  await orchard.open("projects/prj-orchard/new?draft=1");
  await expect(about(page)).toContainText("Some headings of its brief cannot be read for certain.");
  await expect(about(page)).not.toContainText("It says something under");
  await expect(about(page)).not.toContainText("It speaks of");
  await audit(page);
});

test("the owner throws a draft away, nothing is created, and what they wrote stays theirs", async ({ page, orchard }) => {
  const { mock } = orchard;
  const tasks = mock.world.tasks.length;
  leave(mock);
  await orchard.open("projects/prj-orchard/new?draft=1");
  await wish(page).fill("Ring only by day");
  await away(page).click();
  await expect(page).toHaveURL(/#\/home$/);
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/drafts/1/throw-away" });
  expect(mock.world.tasks.length).toBe(tasks);
  await orchard.open("projects/prj-orchard/new?draft=1");
  await expect(page.locator("h1")).toHaveText("This draft is not here any more");
  await audit(page);
  await orchard.open("projects/prj-orchard/new");
  await expect(wish(page)).toHaveValue("Ring only by day");
  await expect(away(page)).toHaveCount(0);
});

test("the owner sends only their words, and the draft still waits", async ({ page, orchard }) => {
  leave(orchard.mock, { projectId: "prj-pack" });
  await orchard.open("projects/prj-pack/new?draft=1");
  await wish(page).fill("Ring only by day");
  await page.getByRole("button", { name: "Do not send the draft" }).click();
  await expect(page).toHaveURL(/#\/projects\/prj-pack\/new$/);
  await expect(wish(page)).toBeFocused();
  await expect(wish(page)).toHaveValue("Ring only by day");
  await expect(chip(page)).toHaveCount(0);
  await send(page).click();
  await expect(page).toHaveURL(/#\/projects\/prj-pack\?panel=/);
  expect(sentTo(orchard, PACK)[0]).not.toHaveProperty("draft");
  expect(orchard.mock.world.drafts).toHaveLength(1);
});

test("a draft whose project is paused or gone can go to another one", async ({ page, orchard }) => {
  const { mock } = orchard;
  leave(mock);
  leave(mock, { projectId: "gone" });
  const [orchardIs, other] = mock.world.projects;
  orchardIs!.paused = { at: new Date().toISOString(), by: "Drew", goesOn: [], number: 1 } as never;
  mock.changed();
  // A paused project asks for nothing. The page of the tools still has it.
  await orchard.open("needs-you?kind=draft");
  await expect(page.getByRole("table", { name: "Needs you" }).getByRole("row").filter({ hasText: "Draft:" })).toHaveCount(1);
  await orchard.open("connected-tools");
  const drafts = page.getByRole("region", { name: "2 drafts for you" });
  await expect(drafts).toContainText("A draft that you don’t open for 30 days is thrown away.");
  await expect(drafts).toContainText("which is paused");
  await audit(page);
  await drafts.getByRole("link").first().click();
  await expect(page.getByText("The project is paused.")).toBeVisible();
  await wish(page).fill("For another one");
  await pickProject(page, other!.name);
  await expect(page.getByText("The project is paused.")).toHaveCount(0);
  await expect(wish(page)).toHaveValue("For another one");
  await expect(chip(page)).toBeVisible();

  await orchard.open("projects/gone/new?draft=2");
  await expect(about(page)).toContainText("The project that it was for is not here. Choose another one.");
  await expect(send(page)).toHaveAccessibleDescription(/Choose a project first\./);
  await pickProject(page, other!.name);
  await send(page).click();
  await expect(page).toHaveURL(/\?panel=lead\./);
  expect(orchard.sent().at(-1)).toMatchObject({ path: `/api/projects/${other!.id}/lead/messages`, body: { draft: 2 } });
});

test("a draft that goes while the owner writes keeps their words on the page and sends nothing", async ({ page, orchard }) => {
  const { mock } = orchard;
  leave(mock);
  await orchard.open("projects/prj-orchard/new?draft=1");
  await wish(page).fill("My own words");
  mock.world.drafts = [];
  mock.changed();
  await expect(chip(page)).toContainText("which is not here any more");
  await expect(send(page)).toHaveAccessibleDescription(/The draft is not here any more\. Take it away to send only your words\./);
  await expect(away(page)).toHaveCount(0);
  await expect(wish(page)).toHaveValue("My own words");
  await audit(page);

  // They come back later, and nothing of theirs is lost before they say so.
  await page.goto(`${orchard.url}#/needs-you`);
  await expect(page.locator("h1")).toHaveText("Home");
  await page.goBack();
  await expect(page.locator("h1")).toHaveText("This draft is not here any more");
  await expect(page.getByRole("region", { name: "What you wrote beside it" })).toContainText("My own words");
  await audit(page);
  await page.getByRole("button", { name: "Use it for a new task" }).click();
  await expect(page).toHaveURL(/#\/projects\/prj-orchard\/new$/);
  await expect(wish(page)).toHaveValue("My own words");
  expect(orchard.sent().map(({ path }) => path)).toEqual(["/api/drafts/1/opened"]);
});

test("a draft that is opened by its address or a reload gets its 30 days again", async ({ page, orchard }) => {
  leave(orchard.mock);
  const opened = () => orchard.sent().filter(({ path }) => path === "/api/drafts/1/opened").length;
  await orchard.open("drafts/1");
  await expect(page).toHaveURL(/#\/projects\/prj-orchard\/new\?draft=1$/);
  await expect.poll(opened).toBe(1);
  await page.reload();
  await expect.poll(opened).toBe(2);
});

test("a lost answer does not send a draft twice, and the page goes on to the Lead once it arrived", async ({ page, orchard }) => {
  const { mock } = orchard;
  leave(mock, { projectId: "prj-pack" });
  await orchard.open("projects/prj-pack/new?draft=1");
  await wish(page).fill("Only for checks that must pass");
  mock.loseAnswers = mock.loseNews = true;
  await send(page).click();
  await expect(page.getByText("It is not known whether this arrived.")).toBeVisible();
  await expect(wish(page)).toBeDisabled();
  await expect(projectChoice(page)).toBeDisabled();
  await expect(page.getByRole("button", { name: "Do not send the draft" })).toHaveCount(0);
  mock.loseAnswers = mock.loseNews = false;
  mock.changed([], ["prj-pack"]);
  await expect(page).toHaveURL(/#\/projects\/prj-pack\?panel=/);
  expect(mock.world.leadTalk.get("prj-pack")!.filter(({ draft }) => draft?.number === 1)).toHaveLength(1);
  await page.goto(`${orchard.url}#/projects/prj-pack/new`);
  await expect(wish(page)).toHaveValue("");
});

test("a draft that never arrived goes out again as it was", async ({ page, orchard }) => {
  const { mock } = orchard;
  leave(mock, { projectId: "prj-pack" });
  await orchard.open("projects/prj-pack/new?draft=1");
  mock.leavesAtTap = true;
  await send(page).click();
  await expect(page.getByRole("alert")).toContainText("not known whether this happened");
  mock.up = true;
  await expect(page.getByText("It is not known whether this arrived.")).toBeVisible();
  await expect(send(page)).toBeEnabled();
  await send(page).click();
  await expect(page).toHaveURL(/#\/projects\/prj-pack\?panel=/);
  expect(mock.world.leadTalk.get("prj-pack")!.filter(({ draft }) => draft?.number === 1)).toHaveLength(1);
});

test("that a draft was opened is sent once, also if the Host never answers that", async ({ page, orchard }) => {
  leave(orchard.mock);
  let tries = 0;
  await page.route("**/api/drafts/1/opened", async (route) => { tries++; await route.abort(); });
  await orchard.open("projects/prj-orchard/new?draft=1");
  await expect.poll(() => tries).toBe(1);
  await page.waitForTimeout(2500);
  expect(tries).toBe(1);
});

/** The Lead's list for a message with the draft, in which the first line has this design. */
const answers = (mock: Mock, wordForWord: boolean, earlier = false) => {
  const { goesAt: _, ...draft } = drafted(1, CLAUDE, { givenTo: "prj-orchard" });
  mock.given.push(draft);
  const [first, ...others] = mock.proposes().tasks;
  mock.proposes({ drafts: [{ ...draft, earlier }], tasks: [{ ...first!, ...(wordForWord ? { draft: 1, design: draft.design! } : { design: draft.design!.replace("Nothing more than now.", "Buy a server.") }) }, ...others] });
};

test("a list says that a brief is the draft, word for word", async ({ page, orchard }) => {
  answers(orchard.mock, true);
  await orchard.open("projects/prj-orchard/proposal");
  const [first] = orchard.mock.world.proposals[0]!.tasks;
  const line = page.getByRole("region", { name: first!.title });
  await expect(line).toContainText("Its brief is the draft of Claude Code, word for word.");
  await expect(page.getByRole("group", { name: "What differs from the draft" })).toHaveCount(0);
  await audit(page);
  await line.getByRole("link", { name: "the draft" }).click();
  await expect(page.locator("h1").filter({ visible: true })).toHaveText("You gave this draft to a Lead");
});

test("a list shows what the Lead changed in the draft before the owner accepts it", async ({ page, orchard }) => {
  answers(orchard.mock, false);
  await orchard.open("projects/prj-orchard/proposal");
  const [first] = orchard.mock.world.proposals[0]!.tasks;
  const differs = page.getByRole("region", { name: first!.title }).getByRole("group", { name: "What differs from the draft" });
  await expect(differs).toContainText("Its brief differs from the draft of Claude Code:");
  // It opens only at the task that is most like it. At the others it waits.
  await expect(page.getByRole("group", { name: "What differs from the draft" })).toHaveCount(1);
  await expect(page.getByText(/^Compare with “/)).toHaveCount(orchard.mock.world.proposals[0]!.tasks.length - 1);
  await expect(differs).toContainText("Nothing more than now.");
  await expect(differs).toContainText("Buy a server.");
  await audit(page);
});

test("a list also shows a draft that came with an earlier message, because a Lead can ask back first", async ({ page, orchard }) => {
  answers(orchard.mock, false, true);
  await orchard.open("projects/prj-orchard/proposal");
  const [first] = orchard.mock.world.proposals[0]!.tasks;
  const line = page.getByRole("region", { name: first!.title });
  await expect(line).toContainText("You gave the Lead the draft of Claude Code with another message. No brief here is that one word for word.");
  const differs = line.getByRole("group", { name: "What differs from the draft" });
  await expect(differs).toHaveCount(0);
  await line.getByText(/^Compare with “/).click();
  await expect(differs).toContainText("Buy a server.");
  await audit(page);
});

test("that a tool may leave drafts is a tap of its own, and taking it back says what goes with it", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.world.readers.push(connected("e1", "Claude Code"));
  await orchard.open("connected-tools");
  const tool = page.getByRole("article", { name: "Claude Code" });
  const allow = tool.getByRole("button", { name: "Allow Claude Code to leave drafts" });
  await expect(allow).toBeHidden();
  await tool.getByText("Allow task drafts").click();
  await expect(tool).toContainText("a worker’s words can end up in a draft. Read all of it before you give it to a Lead.");
  await audit(page);
  await allow.click();
  await expect(tool).toContainText("Can leave task drafts on Home.");
  await expect(tool.getByRole("heading", { name: "Claude Code" })).toBeFocused();
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/readers/e1/drafts", body: { allow: true, choice: 0 } });
  leave(mock);
  leave(mock);
  await tool.getByRole("button", { name: "Stop drafts from Claude Code" }).click();
  await expect(allow).toBeHidden();
  expect(orchard.sent().at(-1)).toMatchObject({ body: { allow: false, choice: 1 } });
  await expect(page.getByRole("region", { name: "2 drafts for you" })).toBeVisible();
  await audit(page);
  await tool.getByRole("button", { name: "More actions for Claude Code" }).click();
  await tapRow(page.getByRole("menuitem", { name: "Disconnect" }));
  await expect(tool).toContainText("Its 2 waiting drafts will be thrown away.");
  // One that comes while the question stands there was not read yet.
  leave(mock);
  await expect(tool).toContainText("Its 3 waiting drafts will be thrown away.");
  await tool.getByRole("button", { name: "I read what changed" }).click();
  await tool.getByRole("button", { name: "Disconnect Claude Code" }).click();
  await expect(page.getByText("No tools connected.")).toBeVisible();
  await expect(page.getByRole("region", { name: /drafts for you/ })).toHaveCount(0);
});

test("taking a draft away keeps its context when New task already has a model", async ({ page, orchard }) => {
  leave(orchard.mock);
  await orchard.open("new");
  await takes(page, /^Codex/);
  await page.goto(`${orchard.url}#/new?draft=1`);
  await expect(chip(page)).toBeVisible();
  await wish(page).fill("Build a clock.");
  await page.getByText("More details", { exact: true }).click();
  await page.getByLabel("Context for the Lead").fill("Keep the bell.");
  await page.getByRole("button", { name: "Do not send the draft" }).click();
  await expect(chip(page)).toHaveCount(0);
  await expect(wish(page)).toHaveValue("Build a clock.\n\nKeep the bell.");
  await page.reload();
  await expect(wish(page)).toHaveValue("Build a clock.\n\nKeep the bell.");
  await page.getByLabel("Name", { exact: true }).fill("Clock");
  await page.getByRole("button", { name: "Create and send" }).click();
  await expect.poll(() => sentTo(orchard, "/api/beginnings")).toEqual([expect.objectContaining({ accountId: "acc-codex", text: "Build a clock.\n\nKeep the bell." })]);
});

for (const use of [false, true]) test(`when only context is left of a tool draft the owner can ${use ? "reuse it" : "discard it"}`, async ({ page, orchard }) => {
  leave(orchard.mock);
  await orchard.open("new?draft=1");
  await page.getByText("More details", { exact: true }).click();
  const context = page.getByLabel("Context for the Lead");
  await context.fill("Keep the bell.");
  orchard.mock.world.drafts = [];
  orchard.mock.changed();
  await expect(chip(page)).toContainText("which is not here any more");
  await expect(context).toHaveValue("Keep the bell.");
  await expect(page.getByRole("button", { name: "Create and send" })).toBeDisabled();
  await page.reload();
  const kept = page.getByRole("region", { name: "What you wrote beside it" });
  await expect(kept).toContainText("Keep the bell.");
  await kept.getByRole("button", { name: use ? "Use it for a new task" : "Throw it away" }).click();
  if (use) {
    await expect(context).toHaveValue("Keep the bell.");
    await page.goto(`${orchard.url}#/new?draft=1`);
  }
  await page.reload();
  await expect(page.locator("h1")).toHaveText("This draft is not here any more");
  await expect(kept).toHaveCount(0);
  expect(sentTo(orchard, "/api/beginnings")).toEqual([]);
});

test("a passage inside another word survives taking the draft out", async ({ page, orchard }) => {
  leave(orchard.mock, { projectId: "prj-pack" });
  await orchard.open("projects/prj-pack/new");
  await wish(page).fill("Do not restart the service");
  await page.goto(`${orchard.url}#/projects/prj-pack/new?draft=1`);
  await expect(chip(page)).toBeVisible();
  await wish(page).fill("start the service");
  await page.getByRole("button", { name: "Do not send the draft" }).click();
  await expect(chip(page)).toHaveCount(0);
  await expect(wish(page)).toHaveValue("Do not restart the service\n\nstart the service");
  await page.goto(`${orchard.url}#/projects/prj-pack/new?draft=1`);
  await expect(chip(page)).toBeVisible();
  await wish(page).fill("start the service");
  await page.getByRole("button", { name: "Do not send the draft" }).click();
  await expect(chip(page)).toHaveCount(0);
  await expect(wish(page)).toHaveValue("Do not restart the service\n\nstart the service");
  expect(sentTo(orchard, PACK)).toEqual([]);
});

test("queueing the same draft does not settle an interrupt with instructions", async ({ page, browser, orchard }) => {
  leave(orchard.mock, { projectId: "prj-orchard" });
  const path = "/api/projects/prj-orchard/lead/messages";
  const route = "projects/prj-orchard/new?draft=1";
  await orchard.open(route);
  await wish(page).fill("Stop and check the date.");
  await page.route(`**${path}`, (route) => route.request().method() === "POST" ? route.abort() : route.continue());
  await sendAs(page, "Interrupt");
  const unknown = page.getByText("It is not known whether this arrived.");
  await expect(unknown).toBeVisible();
  orchard.mock.loseNews = true;
  const other = await browser.newPage();
  try {
    await other.goto(`${orchard.url}#code=${orchard.mock.code}`);
    await expect(other.locator("#main")).toBeVisible();
    await other.goto(`${orchard.url}#/${route}`);
    await expect(send(other)).toHaveText("Queue");
    await send(other).click();
    await expect(other).toHaveURL(/panel=lead\.prj-orchard/);
  } finally {
    await other.close();
  }
  expect(sentTo(orchard, path)).toMatchObject([{ draft: 1 }]);
  expect(sentTo(orchard, path)[0]).not.toHaveProperty("interrupt");
  orchard.mock.loseNews = false;
  await reads(page, path, () => orchard.mock.changed([], ["prj-orchard"]));
  await expect(unknown).toBeVisible();
  await expect(wish(page)).toHaveValue("Stop and check the date.");
});

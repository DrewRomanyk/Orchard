// Guards nothing
import type { Locator, Page } from "@playwright/test";
import { connected, drafted } from "../../mock/story.ts";
import { audit, dock, doing, expect, more, pick, sidebar, styled, test, turning, type Orchard } from "./orchard.ts";

// What comes by itself never takes the keyboard out of what the owner is in. Each test types on after it came.

// While Orchard's service worker takes the page over, a request can go past `page.route`, and then nothing holds it back.
test.use({ serviceWorkers: "block" });

const phone = () => test.info().project.name === "phone";
const title = (page: Page) => page.locator("#main h1").filter({ visible: true });
const field = (page: Page) => page.getByRole("combobox", { name: "Search" });
const LATE = "Refuse late saves from a stopped worker";

/** Holds the answers to a read back until the returned function is called. */
async function hold(page: Page, path: string): Promise<() => void> {
  let go = () => {};
  const free = new Promise<void>((done) => (go = done));
  await page.route(path, async (route) => { await free; await route.continue(); });
  return go;
}

/** Refuses every change from now on, but only once the returned function is called. */
async function refuses(page: Page, message: string): Promise<() => void> {
  let go = () => {};
  const free = new Promise<void>((done) => (go = done));
  await page.route("**/api/**", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await free;
    await route.fulfill({ status: 409, json: { error: "blocked", message } });
  });
  return go;
}

/** Opens a task that is still on its way, once the frame around it is there. */
async function onItsWay(page: Page, orchard: Orchard): Promise<() => void> {
  const arrives = await hold(page, "**/api/tasks/t-late");
  await orchard.open("tasks/t-late");
  // The bar on top of a phone leaves its room to the page of a task from the first moment.
  await expect(page.getByRole("button", { name: phone() ? /^Open the sidebar/ : "New", exact: !phone() })).toBeVisible();
  await expect(page.getByText("Loading the task…")).toBeVisible();
  return arrives;
}

async function search(page: Page, words: string): Promise<void> {
  await page.keyboard.press("ControlOrMeta+k");
  await expect(field(page)).toBeFocused();
  await page.keyboard.type(words);
}

async function closeSearch(page: Page): Promise<void> {
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

/** What the page says to a screen reader, whatever lies above it. */
const said = (page: Page) => page.locator("p.unseen[role=status]");
const hidden = (page: Page) => page.locator("[aria-hidden=true]").filter({ has: said(page) });

/** The note of a refusal that is out of sight, and leads there. */
const line = (page: Page) => page.locator(".warning").getByRole("button", { name: "Show it" });

test("a page that arrives leaves the search its focus, and gets it once the search closes", async ({ page, orchard }) => {
  const arrives = await onItsWay(page, orchard);
  await search(page, "late");
  arrives();
  await expect(title(page)).toHaveText(LATE);
  await page.keyboard.type(" saves");
  await expect(field(page)).toHaveValue("late saves");
  await closeSearch(page);
  await expect(title(page)).toBeFocused();
});

test("a page that arrives after the search has closed takes the focus", async ({ page, orchard }) => {
  const arrives = await onItsWay(page, orchard);
  await search(page, "late");
  await closeSearch(page);
  // Nothing on the page had the focus, so nothing outside of it gets it.
  await expect(page.locator("body")).toBeFocused();
  arrives();
  await expect(title(page)).toHaveText(LATE);
  await expect(title(page)).toBeFocused();
});

test("the focus goes back to where it was before the search, also if a page arrived meanwhile", async ({ page, orchard }) => {
  const arrives = await onItsWay(page, orchard);
  // On a phone the page of a task has the room of the button, which is in the drawer instead.
  const button = (phone() ? await sidebar(page) : page.locator("[data-frame]")).getByRole("button", { name: "Search", exact: true });
  await button.click();
  await expect(field(page)).toBeFocused();
  await page.keyboard.type("late");
  arrives();
  await expect(title(page)).toHaveText(LATE);
  await page.keyboard.type(" saves");
  await expect(field(page)).toHaveValue("late saves");
  await closeSearch(page);
  // The drawer closed when the search opened.
  await expect(phone() ? title(page) : button).toBeFocused();
});

test("a page that arrives leaves the open sidebar its focus", async ({ page, orchard }) => {
  test.skip(!phone(), "Only a small screen has it in a drawer.");
  const arrives = await onItsWay(page, orchard);
  const nav = await sidebar(page);
  const link = nav.getByRole("link", { name: "All work" });
  await link.focus();
  arrives();
  await expect(title(page)).toHaveText(LATE);
  await page.waitForTimeout(100);
  await expect(link).toBeFocused();
  // The search that is opened from there closes on the page that came meanwhile.
  await page.getByRole("dialog").evaluate((drawer: HTMLElement) => { drawer.style.transitionDuration = "800ms"; });
  await nav.getByRole("button", { name: "Search", exact: true }).click();
  await expect(field(page)).toBeFocused();
  // The sidebar goes away while the search still closes, and leaves it to the search where the focus goes.
  await page.getByRole("dialog", { name: "Search" }).evaluate(async (popup: HTMLElement) => {
    // One that is still opening would close faster than this says.
    await Promise.all(popup.getAnimations().map((one) => one.finished));
    popup.style.transitionDuration = "1600ms";
  });
  await closeSearch(page);
  await expect(title(page)).toBeFocused();
});

test("the browser's Back closes the changes behind the open sidebar, which keeps its focus", async ({ page, orchard }) => {
  test.skip(!phone(), "Only a small screen has it in a drawer.");
  await orchard.open("tasks/t-late");
  await page.getByRole("link", { name: /^Changes/ }).click();
  await expect(title(page)).toHaveText(/^Changes/);
  await expect(title(page)).toBeFocused();
  const link = (await sidebar(page)).getByRole("link", { name: "All work" });
  await link.focus();
  await page.goBack();
  await expect(title(page)).toHaveText(LATE);
  await page.waitForTimeout(100);
  await expect(link).toBeFocused();
});

test("an answer leaves an open menu its focus", async ({ page, orchard }) => {
  await orchard.open("needs-you");
  const answers = await hold(page, "**/answer");
  await page.getByRole("button", { name: /, suggested$/ }).first().click();
  const button = page.getByRole("button", { name: /^Order:/ });
  await button.focus();
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  answers();
  await expect(page.getByText("Decided", { exact: true })).toBeAttached();
  await page.waitForTimeout(150);
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(button).toBeFocused();
});

test("an answer and a refusal leave the search its focus", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard/settings/work");
  const save = page.getByRole("button", { name: "Save the settings" });
  await page.getByLabel("Branch new work starts from").fill("main");
  const answers = await hold(page, "**/api/projects/prj-orchard/settings");
  await save.click();
  await search(page, "late");
  answers();
  await expect(said(page)).toHaveText("Settings saved");
  await expect(hidden(page)).toHaveCount(0);
  await page.waitForTimeout(150);
  await page.keyboard.type(" saves");
  await expect(field(page)).toHaveValue("late saves");
  await closeSearch(page);
  // Nothing is left to save, so the button is gone.
  await expect(page.locator("#main h1")).toBeFocused();

  await orchard.open("tasks/t-council");
  await page.getByRole("radio", { name: /Yes, always/ }).check();
  const refusal = await hold(page, "**/api/requests/*/answer");
  const record = page.getByRole("button", { name: "Answer and continue" });
  await record.click();
  await search(page, "late");
  // It is not only about fields.
  const close = page.getByRole("button", { name: "Close search" });
  await close.focus();
  refusal();
  // The alert itself lies behind the search, where a screen reader hears nothing.
  await expect(page.locator("[aria-hidden=true] [role=alert]")).toContainText("Your answer was not recorded.");
  await expect(said(page)).toContainText("Your answer was not recorded.");
  await expect(hidden(page)).toHaveCount(0);
  await page.waitForTimeout(100);
  await expect(close).toBeFocused();
  await closeSearch(page);
  await expect(record).toBeFocused();
});

test("an answer and a refusal leave the field its focus in which the owner writes by now", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard/settings/work");
  await page.getByRole("button", { name: "Change how a result is tried" }).click();
  const line = page.getByLabel("A line beside the link, if you want one");
  await page.getByLabel("Branch new work starts from").fill("main");
  const answers = await hold(page, "**/api/projects/prj-orchard/settings");
  await page.getByRole("button", { name: "Save the settings" }).click();
  await line.fill("");
  await page.keyboard.type("Open the");
  answers();
  await expect(page.getByText("Settings saved", { exact: true })).toBeAttached();
  await page.waitForTimeout(150);
  await page.keyboard.type(" list");
  await expect(line).toHaveValue("Open the list");

  await orchard.open("tasks/t-council");
  await page.getByRole("radio", { name: /Yes, always/ }).check();
  const own = page.getByLabel("Add a note (optional)");
  const refusal = await hold(page, "**/api/requests/*/answer");
  await page.getByRole("button", { name: "Answer and continue" }).click();
  await own.focus();
  await page.keyboard.type("Only if ");
  refusal();
  await expect(page.getByRole("alert")).toContainText("Your answer was not recorded.");
  // The question reads differently by now. What was written for the one before stands beside the field, and nothing is lost.
  await expect(page.getByRole("blockquote").filter({ hasText: "Only if" })).toBeVisible();
  await page.keyboard.type("it breaks");
  await expect(own).toHaveValue("it breaks");
  // The alert is heard where it is, so it is not said twice.
  await expect(said(page)).not.toContainText("Your answer was not recorded.");
});

test("a refusal out of sight of the field in which the owner writes is named, with a way there", async ({ page, orchard }) => {
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 500 });
  // On the page of a task the decision and its refusal are always in sight, as in the bar that saves the settings.
  await orchard.open("projects/prj-orchard/settings/work");
  await page.getByRole("button", { name: "Change Repository checks" }).click();
  // Far above the checks.
  const own = page.getByLabel("Branch new work starts from");
  const refusal = await refuses(page, "Somebody holds it.");
  await page.getByRole("button", { name: "Try Repository checks" }).click();
  await own.focus();
  await own.evaluate((field) => field.scrollIntoView({ block: "center" }));
  refusal();
  const alert = page.getByRole("alert");
  await expect(alert).toBeAttached();
  await expect(alert).not.toBeInViewport();
  await expect(line(page)).toBeInViewport({ ratio: 1 });
  await expect(page.locator(".warning")).toContainText("Somebody holds it.");
  await expect(own).toBeFocused();
  await expect(own).toBeInViewport({ ratio: 1 });
  await audit(page);
  await line(page).click();
  await expect(alert).toBeFocused();
  await expect(alert).toBeInViewport({ ratio: 1 });
  // Once it was in sight it stands only there.
  await own.focus();
  await own.evaluate((field) => field.scrollIntoView({ block: "center" }));
  await expect(alert).not.toBeInViewport();
  await page.waitForTimeout(100);
  await expect(line(page)).toHaveCount(0);
});

test("a refusal leaves the panel its focus in which the owner writes by now", async ({ page, orchard }) => {
  test.skip(phone(), "There the panel takes the place of the task, so nothing is sent beside it.");
  const { artifacts } = orchard.mock;
  artifacts.fill();
  artifacts.files.set("orchard/flag-file", `<!doctype html><input aria-label="Reason"><script>
    for (const method of ["ui/initialize", "ui/notifications/initialized"]) parent.postMessage({ jsonrpc: "2.0", method, params: {}, ...(method === "ui/initialize" && { id: 1 }) }, "*");
  </script>`);
  const [review, task] = orchard.mock.phase("t-pays-review");
  orchard.mock.finish(review, task);
  await orchard.open("tasks/t-pays?panel=artifact.t-pays.art-flag");
  const reason = page.frameLocator("iframe[data-shown]").getByLabel("Reason");
  await expect(reason).toBeVisible();
  const back = dock(page).getByRole("button", { name: "Ask for changes" });
  await back.click();
  await dock(page).getByRole("textbox").fill("Look at the flag first");
  const refusal = await refuses(page, "The worker has just ended.");
  await back.click();
  await reason.click();
  refusal();
  await expect(page.getByRole("alert")).toContainText("The worker has just ended.");
  await page.waitForTimeout(100);
  await page.keyboard.type("Too many");
  await expect(reason).toHaveValue("Too many");
});

test("what came behind the search and is hidden again leaves its focus to the title", async ({ page, orchard }) => {
  const arrives = await hold(page, "**/api/tasks/t-aside");
  await orchard.open("tasks/t-aside?question=req-keep");
  await expect(page.getByText("Loading the task…")).toBeVisible();
  await search(page, "late");
  // A question does not even ask while somebody writes.
  await page.getByRole("button", { name: "Close search" }).focus();
  arrives();
  const heading = page.locator("#q-req-keep");
  await expect(heading).toBeVisible();
  await page.waitForTimeout(100);
  await heading.evaluate((one: HTMLElement) => { one.hidden = true; });
  await closeSearch(page);
  await expect(title(page)).toBeFocused();
});

test("a question that another window answered leaves the field its focus in which the owner writes", async ({ page, orchard }) => {
  test.skip(phone(), "There the Lead takes the place of the question.");
  await orchard.open("tasks/t-aside?question=req-keep&panel=lead.prj-orchard");
  const link = page.getByRole("complementary", { name: "The Lead" }).getByRole("textbox");
  await link.focus();
  await page.keyboard.type("https://");
  orchard.mock.leadAnswers("req-keep", "keep-2b", "Design r2, Scope 1.");
  await expect(page.getByText("Design r2, Scope 1.")).toBeVisible();
  await page.keyboard.type("example.com");
  await expect(link).toHaveValue("https://example.com");
});

for (const [what, path, address] of [
  ["a task", "tasks/t-aside", ""], ["a task at its design", "tasks/t-aside", "show=design&"], ["a thread", "threads/h2", ""],
] as const) test(`${what} that arrives leaves the field its focus in which the owner writes to the Lead`, async ({ page, orchard }) => {
  test.skip(phone(), "There the Lead takes the place of the page.");
  const arrives = await hold(page, `**/api/${path}`);
  await orchard.open(`${path}?${address}panel=lead.prj-orchard`);
  const words = page.getByRole("complementary", { name: "The Lead" }).getByRole("textbox");
  await words.focus();
  await expect(page.locator("#main").getByText(/^Loading the (task|thread)…/)).toBeVisible();
  await page.keyboard.type("https://");
  arrives();
  await expect(page.locator("#main h1")).toBeAttached();
  // Whatever takes the focus once the page is drawn has done so by then.
  await page.waitForTimeout(100);
  await page.keyboard.type("example.com");
  await expect(words).toHaveValue("https://example.com");
});

for (const [what, path] of [["a new thread", "threads/new"], ["a new task", "projects/prj-orchard/new"]] as const) test(`going back to ${what} leaves the field its focus in which the owner writes to the Lead`, async ({ page, orchard }) => {
  test.skip(phone(), "There the Lead takes the place of the page.");
  await orchard.open(`${path}?panel=lead.prj-orchard`);
  await expect(page.locator("#main").getByRole("textbox")).toBeVisible();
  await page.evaluate(() => { location.hash = "#/work?panel=lead.prj-orchard"; });
  await expect(title(page)).toHaveText("All work");
  const words = page.getByRole("complementary", { name: "The Lead" }).getByRole("textbox");
  await words.focus();
  await page.keyboard.type("https://");
  await page.goBack();
  await expect(page.locator("#main").getByRole("textbox")).toBeVisible();
  await page.waitForTimeout(100);
  await page.keyboard.type("example.com");
  await expect(words).toHaveValue("https://example.com");
});

test("a thread that the search led to has the focus in its field", async ({ page, orchard }) => {
  await orchard.open("work");
  await expect(title(page)).toHaveText("All work");
  await search(page, "why do people");
  await expect(page.getByRole("option", { name: /^Why do people leave/ })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("#main").getByRole("textbox")).toBeFocused();
});

test("a panel that takes the place of the page takes the focus from the field that it hides", async ({ page, orchard }) => {
  test.skip(!phone(), "Else it stands beside the page.");
  await orchard.open("threads/h2");
  const words = page.locator("#main").getByRole("textbox");
  await expect(words).toBeFocused();
  await page.evaluate(() => { location.hash += "?panel=lead.prj-orchard"; });
  await expect(page.getByRole("heading", { level: 1 }).filter({ visible: true })).toBeFocused();
});

test("a draft that is gone says so behind the search", async ({ page, orchard }) => {
  const { mock } = orchard;
  const tool = { ...connected("e1", "Claude Code"), mayDraft: true, choice: 1 };
  mock.world.readers.push(tool);
  mock.world.drafts.push(drafted(1, tool, {}));
  await orchard.open("projects/prj-orchard/new?draft=1");
  const wish = page.locator("#wish");
  await wish.fill("Ring later");
  await search(page, "late");
  mock.world.drafts = [];
  mock.changed();
  await expect(page.locator("#main").getByText("which is not here any more")).toBeVisible();
  await page.keyboard.type(" saves");
  await expect(field(page)).toHaveValue("late saves");
  await closeSearch(page);
  await expect(wish).toBeFocused();
  await expect(wish).toHaveValue("Ring later");
});

test("a dialog whose opener is gone gives its focus to the title", async ({ page, orchard }) => {
  const { artifacts } = orchard.mock;
  artifacts.fill();
  await orchard.open("tasks/t-pays?panel=artifact.t-pays.art-pull");
  const button = page.getByRole("link", { name: "Open outside" });
  await button.focus();
  await search(page, "late");
  await expect(page.getByRole("dialog")).toBeVisible();
  const pull = artifacts.all.get("art-pull")!;
  delete pull.link;
  artifacts.changed(pull);
  await expect(page.locator("a[aria-label='Open outside']")).toHaveCount(0);
  await closeSearch(page);
  await expect(title(page)).toBeFocused();
});

test("a click gives the focus to its button also where the browser does not, as in Safari", async ({ page, orchard }) => {
  await page.addInitScript(() => addEventListener("mousedown", (event) => {
    event.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur();
  }, true));
  await orchard.open("tasks/t-council");
  await page.getByRole("radio", { name: /Yes, always/ }).check();
  await expect(page.getByRole("radio", { name: /Yes, always/ })).toBeFocused();
  const refusal = await hold(page, "**/api/requests/*/answer");
  const record = page.getByRole("button", { name: "Answer and continue" });
  await record.click();
  await expect(record).toBeFocused();
  // A tap is no reason to draw the ring that a keyboard needs.
  expect(await record.evaluate((el) => el.matches(":focus-visible"))).toBe(false);
  await search(page, "late");
  await closeSearch(page);
  await expect(record).toBeFocused();
  refusal();
});

/**
 * Holds the projects back that come after a tap has `changed` them, until the first returned function is called. News makes the page read once
 * more after that, and this read never ends.
 */
async function slowProjects(page: Page, mock: Orchard["mock"], tap: () => Promise<void>, changed: () => boolean): Promise<() => void> {
  let [arrives, reads] = [() => {}, 0];
  const free = new Promise<void>((done) => (arrives = done));
  await page.route("**/api/projects", async (route) => {
    if (changed() && reads++ > 0) return;
    if (reads) await free;
    await route.continue();
  });
  // The news of the tap itself could come before its answer, and then the first read would not count.
  mock.loseNews = true;
  await tap();
  await expect.poll(() => reads).toBe(1);
  mock.loseNews = false;
  mock.changed([], ["prj-pack"]);
  return arrives;
}

test("the card of a pause gets the focus as soon as it is there, also after a slow menu has gone", async ({ page, orchard }) => {
  await orchard.open("projects/prj-pack");
  await styled(page, "[role=menu] { transition-duration: 1s !important; }");
  const arrives = await slowProjects(page, orchard.mock, () => pick(page, "Pause"), () => orchard.mock.project("prj-pack").paused !== undefined);
  // The menu gives the focus back to its button, which is no step of the owner.
  await expect(page.locator("[role=menu]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "More", exact: true })).toBeFocused();
  await expect(page.locator("#paused")).toHaveCount(0);
  arrives();
  await expect(page.locator("#paused")).toBeFocused();
});

/** Types this into whatever has the focus, right after the page has drawn the field anew. No key of a person can come sooner. */
const typeAsItIsExchanged = (page: Page, letter: string) => page.evaluate((letter) => {
  const was = document.getElementById("wish")!;
  const look = new MutationObserver(() => {
    if (was.isConnected || !document.getElementById("wish")) return;
    look.disconnect();
    // After what the page itself does as soon as all is drawn, and before any task, such as a timer.
    queueMicrotask(() => { document.execCommand("insertText", false, letter); document.body.dataset.exchanged = "yes"; });
  });
  look.observe(document, { subtree: true, childList: true });
}, letter);
const exchanged = (page: Page) => expect(page.locator("body")).toHaveAttribute("data-exchanged", "yes");

/** Takes the Lead of this project away, and gives back what it was. */
function withoutLead(mock: Orchard["mock"], id = "prj-pack") {
  const lead = mock.project(id).lead!;
  mock.world.leadTalk.delete(id);
  delete mock.project(id).lead;
  return lead;
}

for (const [what, change] of [
  ["the project gets its first Lead", (mock: Orchard["mock"], lead: ReturnType<typeof withoutLead>) => { mock.project("prj-pack").lead = lead; }],
  ["the project loses its Lead", (mock: Orchard["mock"]) => { withoutLead(mock); }],
] as const) test(`no letter is lost while ${what} in another window`, async ({ page, orchard }) => {
  const { mock } = orchard;
  const wish = page.locator("#wish");
  const without = page.getByText("has no Lead yet");
  const gets = what.includes("first");
  const lead = gets ? withoutLead(mock) : mock.project("prj-pack").lead!;
  await orchard.open("projects/prj-pack/new");
  await expect(without).toHaveCount(gets ? 1 : 0);
  await expect(wish).toBeFocused();
  // In the middle of the text, where one that only gets the focus back would write at its start or end.
  await page.keyboard.type("Rin by day");
  for (let i = 0; i < 7; i++) await page.keyboard.press("ArrowLeft");
  await typeAsItIsExchanged(page, "g");
  change(mock, lead);
  mock.changed([], ["prj-pack"]);
  await exchanged(page);
  await page.keyboard.type(" only");
  await expect(wish).toHaveValue("Ring only by day");
  await expect(without).toHaveCount(gets ? 0 : 1);
});

test("a letter for one project is not written to another one that the owner went to", async ({ page, orchard }) => {
  const { mock } = orchard;
  withoutLead(mock);
  await orchard.open("projects/prj-pack/new");
  await expect(page.locator("#wish")).toBeFocused();
  await typeAsItIsExchanged(page, "g");
  await page.evaluate(() => { location.hash = "#/projects/prj-orchard/new"; });
  await exchanged(page);
  await expect(page.locator("#wish")).toHaveValue("");
});

test("what was marked in the field stays marked when it is drawn anew", async ({ page, orchard }) => {
  const { mock } = orchard;
  const lead = withoutLead(mock);
  await orchard.open("projects/prj-pack/new");
  const wish = page.locator("#wish");
  await expect(wish).toBeFocused();
  await page.keyboard.type("Ring by day");
  for (let i = 0; i < 3; i++) await page.keyboard.press("Shift+ArrowLeft");
  const marked = () => wish.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd, el.selectionDirection]);
  expect(await marked()).toEqual([8, 11, "backward"]);
  mock.project("prj-pack").lead = lead;
  mock.changed([], ["prj-pack"]);
  await expect(page.getByText("has no Lead yet")).toHaveCount(0);
  // On some computers the next key would otherwise take from the other end of it.
  expect(await marked()).toEqual([8, 11, "backward"]);
  await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.type(" at night");
  await expect(wish).toHaveValue("Ring by at night");
});

// Two fields to a Lead stand beside each other there. On a phone the panel takes the place of the page.
for (const [whose, project] of [["another project", "Orchard"], ["the same project", "Engineering pack"]] as const)
  for (const gets of [true, false]) test(`who writes in the panel for ${whose} stays there while the project of the page ${gets ? "gets its first" : "loses its"} Lead`, async ({ page, orchard }) => {
    test.skip(phone(), "There is one field at a time.");
    const { mock } = orchard;
    const lead = gets ? withoutLead(mock) : undefined;
    await orchard.open("projects/prj-pack?panel=turn.h2");
    const field = turning(page).getByRole("textbox", { name: "What do you want from the Lead?" });
    const beside = page.locator("#main").getByRole("textbox", { name: "Ask the Lead of Engineering pack" });
    await turning(page).getByRole("button", { name: /^Project: / }).click();
    await page.getByRole("menuitemradio", { name: project, exact: true }).click();
    await expect(turning(page).getByRole("button", { name: `Project: ${project}` })).toBeVisible();
    await expect(beside).toBeVisible();
    await field.click();
    await page.keyboard.type("Rin");
    await typeAsItIsExchanged(page, "g");
    if (lead) mock.project("prj-pack").lead = lead;
    else withoutLead(mock);
    mock.changed([], ["prj-pack"]);
    await exchanged(page);
    await page.keyboard.type(" only by day");
    await expect(field).toHaveValue("Ring only by day");
    await expect(beside).toHaveValue("");
  });

test("two threads beside each other have a field of their own each, so no letter can go on in the other one", async ({ page, orchard }) => {
  test.skip(phone(), "There is one field at a time.");
  await orchard.open("threads/h1?panel=thread.h2");
  const fields = page.getByRole("textbox", { name: "Write back" });
  await expect(fields).toHaveCount(2);
  const ids = await fields.evaluateAll((all) => all.map(({ id }) => id));
  expect(new Set(ids).size, ids.join(" and ")).toBe(2);
});

for (const [where, address, name] of [
  ["a thread", "threads/h1?panel=thread.h2", "Write back"],
  ["a new task", "projects/prj-pack/new?panel=thread.h2", "What should be done?"],
] as const) test(`who writes in ${where} does not write on in the thread beside it when only that has room`, async ({ page, orchard }) => {
  test.skip(phone(), "There is one field at a time.");
  await orchard.open(address);
  const mine = page.locator("#main").getByRole("textbox", { name });
  const beside = page.locator("#in-thread-h2");
  await expect(beside).toBeVisible();
  await mine.click();
  await page.keyboard.type("Only for this");
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 700, height: 800 });
  await expect(page.locator("#main").locator(beside)).toBeVisible();
  // Nothing shows that something does not come.
  await page.waitForTimeout(300);
  await expect(beside).not.toBeFocused();
  await page.keyboard.type(" one");
  await expect(beside).toHaveValue("");
  // It takes the keyboard as soon as they choose it.
  await beside.click();
  await page.keyboard.type("Now you");
  await expect(beside).toHaveValue("Now you");
  await page.setViewportSize(size);
  await expect(mine).toHaveValue("Only for this");
  await expect(mine).not.toBeFocused();
});

for (const [whose, panel, field] of [["a thread", "thread.h2", "#in-thread-h2"], ["the Lead", "lead.prj-orchard", "#to-lead"]] as const)
  test(`who writes in the panel of ${whose} goes on there when it takes the place of the page, and again beside it`, async ({ page, orchard }) => {
    test.skip(phone(), "There is one field at a time.");
    await orchard.open(`threads/h1?panel=${panel}`);
    const beside = page.locator(field);
    await beside.click();
    await page.keyboard.type("Only it");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: 700, height: 800 });
    await expect(page.locator("#main").locator(beside)).toBeFocused();
    await page.keyboard.type("for ");
    await page.setViewportSize(size);
    await expect(page.locator("#in-thread-h1")).toBeVisible();
    await expect(beside).toBeFocused();
    await page.keyboard.type("this and ");
    await expect(beside).toHaveValue("Only for this and it");
    await expect(page.locator("#in-thread-h1")).toHaveValue("");
  });

test("a page that has room again gives the keyboard back to the field that they wrote in", async ({ page, orchard }) => {
  test.skip(phone(), "There is one field at a time.");
  await orchard.open("threads/h1?panel=thread.h2");
  const mine = page.locator("#main #in-thread-h1");
  await mine.click();
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 700, height: 800 });
  await expect(page.locator("#main #in-thread-h2")).toBeVisible();
  await page.setViewportSize(size);
  await expect(mine).toBeFocused();
  await expect(page.locator("#in-thread-h2")).toBeVisible();
});

test("a field that comes back later does not take the keyboard", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [phase, task] = mock.phase("t-pays-review");
  await orchard.open("tasks/t-pays?panel=talk.t-pays.t-pays-review");
  const field = page.getByRole("textbox", { name: "Tell the worker something" });
  await field.click();
  // A question of the worker takes its place.
  const asked = mock.world.tasks.flatMap(({ requests }) => requests).find(({ state }) => state === "open")!;
  task.requests.push({ ...structuredClone(asked), id: "req-pays", taskId: task.id, phaseId: phase.id });
  phase.run!.endedAt = new Date().toISOString();
  phase.status = "asks";
  mock.changed(["t-pays"]);
  await expect(field).toHaveCount(0);
  await page.waitForTimeout(100);
  task.requests.pop();
  phase.status = "working";
  delete phase.run!.endedAt;
  mock.changed(["t-pays"]);
  await expect(field).toBeVisible();
  // Nothing shows that something does not come.
  await page.waitForTimeout(300);
  await expect(field).not.toBeFocused();
});

test("a thread that the owner opens after that takes the keyboard as ever", async ({ page, orchard }) => {
  test.skip(phone(), "There is one field at a time.");
  await orchard.open("threads/h1?panel=thread.h2");
  await page.locator("#main").getByRole("textbox", { name: "Write back" }).click();
  await page.setViewportSize({ width: 700, height: 800 });
  await expect(page.locator("#main #in-thread-h2")).toBeVisible();
  await page.evaluate(() => { location.hash = "#/threads/h2"; });
  await expect(page.locator("#in-thread-h2")).toBeFocused();
});

test("who goes to another page while they write gets the field of that page, also with Back", async ({ page, orchard }) => {
  test.skip(phone(), "A field takes no keyboard by itself there.");
  await orchard.open("threads/h2");
  await expect(page.locator("#in-thread-h2")).toBeFocused();
  await page.evaluate(() => { location.hash = "#/threads/h1"; });
  await expect(page.locator("#in-thread-h1")).toBeFocused();
  await page.keyboard.type("Half a");
  await page.goBack();
  await expect(page.locator("#in-thread-h2")).toBeFocused();
  await page.goForward();
  await expect(page.locator("#in-thread-h1")).toBeFocused();
});

test("what was not to take the keyboard takes it once the owner went away and comes back", async ({ page, orchard }) => {
  test.skip(phone(), "There is one field at a time.");
  await orchard.open("threads/h1?panel=thread.h2");
  await page.locator("#main #in-thread-h1").click();
  await page.setViewportSize({ width: 700, height: 800 });
  const beside = page.locator("#main #in-thread-h2");
  await expect(beside).toBeVisible();
  await expect(beside).not.toBeFocused();
  await page.evaluate(() => { location.hash = "#/home"; });
  await expect(beside).toHaveCount(0);
  await page.goBack();
  await expect(beside).toBeFocused();
});

for (const stays of [true, false]) test(`who ${stays ? "writes" : "left the field"} while another window gives the project its first Lead ${stays ? "goes on in the same place" : "does not get it back"}`, async ({ page, orchard }) => {
  const { mock } = orchard;
  const wish = page.locator("#wish");
  const lead = mock.project("prj-pack").lead!;
  mock.world.leadTalk.delete("prj-pack");
  delete mock.project("prj-pack").lead;
  await orchard.open("projects/prj-pack/new");
  const without = page.getByText("has no Lead yet");
  await expect(without).toBeVisible();
  await expect(wish).toBeFocused();
  const arrives = await hold(page, "**/api/projects");
  mock.project("prj-pack").lead = lead;
  mock.changed([], ["prj-pack"]);
  await page.keyboard.type("Ring by day");
  for (let i = 0; i < 7; i++) await page.keyboard.press("ArrowLeft");
  // As the button of a phone that puts its keyboard away.
  if (!stays) await wish.blur();
  arrives();
  await expect(without).toHaveCount(0);
  await expect(wish).toHaveValue("Ring by day");
  if (stays) {
    await expect(wish).toBeFocused();
    await page.keyboard.type(" only");
    await expect(wish).toHaveValue("Ring only by day");
  } else {
    // Nothing shows that something does not come.
    await page.waitForTimeout(500);
    await expect(wish).not.toBeFocused();
  }
});

test("the first Lead takes the keyboard from a control that goes away", async ({ page, orchard }) => {
  const { mock } = orchard;
  const lead = withoutLead(mock);
  await orchard.open("projects/prj-pack/new");
  const wish = page.getByRole("textbox", { name: "What should be done?" });
  await expect(wish).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator("#ask-project")).toBeFocused();
  mock.project("prj-pack").lead = lead;
  mock.changed([], ["prj-pack"]);
  await expect(page.getByText("has no Lead yet")).toHaveCount(0);
  await expect(wish).toBeFocused();
  await page.keyboard.type("Ring by day");
  await expect(wish).toHaveValue("Ring by day");
});

test("who leaves the replacement field as the project gets its first Lead stays out of it", async ({ page, orchard }) => {
  const { mock } = orchard;
  const lead = withoutLead(mock);
  await orchard.open("projects/prj-pack/new");
  const wish = page.locator("#wish");
  await expect(wish).toBeFocused();
  await page.keyboard.type("Ring by day");
  // Dismiss the keyboard just after the new field takes over, before the next frame.
  await wish.evaluate((old) => {
    const leave = (event: FocusEvent) => {
      const field = event.target;
      if (!(field instanceof HTMLTextAreaElement) || field.id !== old.id || field === old) return;
      document.removeEventListener("focusin", leave);
      queueMicrotask(() => {
        field.blur();
        field.dataset.left = "yes";
      });
    };
    document.addEventListener("focusin", leave);
  });
  mock.project("prj-pack").lead = lead;
  mock.changed([], ["prj-pack"]);
  await expect(wish).toHaveAttribute("data-left", "yes");
  await twoFrames(page);
  await expect(wish).toHaveValue("Ring by day");
  await expect(wish).not.toBeFocused();
});

/** And what each of them began. The page itself waits for one. */
const twoFrames = (page: Page) => page.evaluate(async () => { for (let i = 0; i < 2; i++) await new Promise((done) => requestAnimationFrame(() => setTimeout(done))); });

/** Drops a task while the browser takes its time with the step back that closes the panel, and waits until the page could have given up on it. */
async function dropsAndWaits(page: Page, orchard: Orchard): Promise<() => Promise<void>> {
  await orchard.open("tasks/t-aside");
  const panel = await more(page, "Drop this task…");
  await page.evaluate(() => {
    const steps: (() => void)[] = [];
    const real = history.go.bind(history);
    history.go = (by) => { steps.push(() => real(by)); };
    history.back = () => history.go(-1);
    Object.assign(window, { letStep: () => { for (const step of steps.splice(0)) step(); }, stepsHeld: () => steps.length });
  });
  await panel.getByRole("button", { name: "Drop this task" }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { stepsHeld: () => number }).stepsHeld())).toBe(1);
  await twoFrames(page);
  return () => page.evaluate(() => { (window as unknown as { letStep: () => void }).letStep(); });
}
const dropped = (page: Page) => page.getByRole("main").getByRole("heading", { name: "This task is dropped" });

test("what a drop leads to gets the focus, however late the browser closes the panel", async ({ page, orchard }) => {
  const letStep = await dropsAndWaits(page, orchard);
  await letStep();
  await expect(page).not.toHaveURL(/panel=/);
  await expect(dropped(page)).toBeFocused();
});

test("a key and a tap that lead nowhere before the panel closes leave the focus to what the drop leads to", async ({ page, orchard }) => {
  const letStep = await dropsAndWaits(page, orchard);
  await page.keyboard.press("Shift");
  await doing(page).locator("p").first().click();
  await letStep();
  await expect(page).not.toHaveURL(/panel=/);
  await expect(dropped(page)).toBeFocused();
});

for (const key of [true, false]) test(`${key ? "who went elsewhere with a key before the panel closed stays there" : "what moved the focus by itself before the panel closed does not keep it"}`, async ({ page, orchard }) => {
  test.skip(phone(), "There the page comes back only then, and the title of a page that comes takes the focus from a button anyway.");
  const letStep = await dropsAndWaits(page, orchard);
  const to = (await sidebar(page)).getByRole("link").first();
  // As Tab does, without counting what lies between.
  if (key) await page.keyboard.press("Shift");
  await to.focus();
  await letStep();
  await expect(dropped(page)).toBeVisible();
  await twoFrames(page);
  await expect(key ? to : dropped(page)).toBeFocused();
});

test("who went to another page before the panel closed gets nothing of the drop there", async ({ page, orchard }) => {
  test.skip(phone(), "The sidebar is a window there, which has the focus until it is gone.");
  const late = orchard.mock.task("t-late");
  late.stage = "dropped";
  late.plan.dropped = { at: new Date().toISOString(), by: "Sam" };
  await dropsAndWaits(page, orchard);
  await page.evaluate(() => {
    const link = document.createElement("a");
    link.href = "#/tasks/t-late";
    document.body.append(link);
    link.click();
  });
  await expect(title(page)).toHaveText(late.title);
  await expect(dropped(page)).toBeVisible();
  await twoFrames(page);
  await expect(title(page)).toBeFocused();
});

/** Goes to and fro between two tabs until the browser has forgotten the steps before them. The drop is the second one, and is open. */
async function pastWhatIsKept(page: Page, orchard: Orchard): Promise<Locator> {
  await orchard.open("tasks/t-aside");
  await more(page, "Add an artifact…");
  // On a phone the menu is on the page. Back leaves the tab open.
  await page.goBack();
  await more(page, "Drop this task…");
  const tabs = page.getByRole("tab");
  await expect(tabs).toHaveCount(2);
  // Each is a step, and Chrome keeps 50.
  for (let i = 0; i < 52; i++) await tabs.nth(i % 2).evaluate((tab: HTMLElement) => tab.click());
  return tabs;
}

test("a panel closes after a drop also if the browser has forgotten the step before it", async ({ page, orchard }) => {
  await pastWhatIsKept(page, orchard);
  await doing(page).getByRole("button", { name: "Drop this task" }).click();
  await expect(page).not.toHaveURL(/panel=/);
  await expect(dropped(page)).toBeFocused();
});

test("Back ends at the page if all that the browser still knows are steps to closed tabs, and a drop after that works as ever", async ({ page, orchard }) => {
  const tabs = await pastWhatIsKept(page, orchard);
  await tabs.nth(0).press("Delete");
  await expect(tabs).toHaveCount(1);
  await tabs.press("Delete");
  await expect(tabs).toHaveCount(0);
  await page.goBack();
  // Not only until the next of them.
  await expect.poll(() => page.evaluate(() => (history.state as { at: number }).at)).toBeLessThan(10);
  await expect(page).not.toHaveURL(/panel=/);
  await (await more(page, "Drop this task…")).getByRole("button", { name: "Drop this task" }).click();
  await expect(page).not.toHaveURL(/panel=/);
  await expect(dropped(page)).toBeFocused();
});

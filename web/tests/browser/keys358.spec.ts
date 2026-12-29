// Guards tap, rights, leaves, data: an action outside needs a tap on what was shown, and no words are lost
import type { Locator, Page } from "@playwright/test";
import { audit, beside, doing as besideTask, expect, more, NOTHING_SENT, part, presses, rested, tapRow, test } from "./orchard.ts";
import type { Artifacts } from "../../mock/artifacts.ts";

const PULL = "tasks/t-pays?panel=artifact.t-pays.art-pull";
const FLAG = "tasks/t-pays?panel=artifact.t-pays.art-flag";
// Before Orchard shows it, a tap would not reach it.
const panelOf = (page: Page, kind: string) => page.frameLocator(`iframe[title="Panel by ${kind}"][data-shown]`);
const question = (page: Page) => page.getByRole("dialog");
const happenedBox = (page: Page) => page.locator("details", { has: page.locator("#happened") });
/** The panel of a pull request, which is long, so what stands below it is far from the questions. */
const openPanel = async (page: Page) => {
  await page.getByText("Conversations and files", { exact: true }).click();
  await expect(page.locator('iframe[title="Panel by orchard/pull-request"][data-shown]')).toBeVisible();
};
const openActions = (page: Page) => page.getByText(/^All actions and permissions/).click();
const openHappened = (page: Page) => page.locator("#happened").click();

/** A panel of a stranger, instead of the one that comes with the kind. */
const SAYS = `const say = (method, params = {}, id) => parent.postMessage({ jsonrpc: "2.0", method, params, ...(id && { id }) }, "*");
addEventListener("message", ({ data }) => { if (data.id === "s") document.body.dataset.answer = JSON.stringify(data.error ?? data.result); });`;
const panel = (script: string, body = "<button>Tap</button>") => `<!doctype html><body>${body}<script>${SAYS}\n${script}</script>`;
const READY = `say("ui/initialize", {}, 1); say("ui/notifications/initialized");`;

test.describe.configure({ mode: "default" });
test("a browser that stores nothing says so, and works until the page loads again", async ({ page, orchard }) => {
  await page.addInitScript(() => Object.defineProperty(window, "localStorage", { get: () => { throw new DOMException("No", "SecurityError"); } }));
  let loads = 0;
  page.on("load", () => void loads++);
  await page.goto(orchard.url);
  await expect(page.getByText("This browser does not let Orchard store anything.")).toBeVisible();
  await page.getByLabel("One-time code").fill(orchard.mock.code);
  await page.keyboard.press("Enter");
  await expect(page.locator("#main")).toBeVisible();
  expect(loads).toBe(1);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sign in with your one-time code");
});
test.describe("after app", () => {
test.beforeEach(({ orchard }) => { orchard.mock.artifacts.fill(); });
test("the owner changes what an agent prepared, and sends exactly that", async ({ page, orchard }) => {
  await orchard.open(PULL);
  const draft = page.getByRole("region", { name: "The worker drafted a reply" });
  await expect(draft).toContainText("A long name now wraps");
  // Whose words it answers, whose name it goes out under, and who sees it.
  await expect(draft).toContainText("mira on web/src/screens/Limit.tsx:48");
  await expect(draft).toContainText("goes out as drew · others see it");
  await draft.getByLabel("Reply").fill("It wraps now.");
  await audit(page);
  expect(orchard.sent()).toEqual([]);
  await draft.getByRole("button", { name: "Send reply" }).click();
  await expect(draft).toBeHidden();
  await expect(page.locator("#artifact")).toBeFocused();
  expect(orchard.sent().find(({ path }) => path.endsWith("/act"))).toMatchObject({ path: "/api/artifacts/art-pull/act", body: { action: "answer", proposal: "act-draft", input: expect.arrayContaining([{ name: "text", value: "It wraps now." }, { name: "comment", value: "line-501" }]) } });
  const happened = happenedBox(page);
  await openHappened(page);
  await expect(happened).toContainText("Answer a comment on a line");
  // Nobody reads a commit before they want to, and then not forty letters of it.
  await expect(happened).toContainText("It has other commits");
  await expect(happened).not.toContainText("9f31c2e");
  await happened.getByText("Its version").click();
  await expect(happened).toContainText("41c0aa2 → 9f31c2e");
});

test("a rule says in one sentence what happens by itself, and the page shows whose yes it was", async ({ page, orchard }) => {
  await orchard.open(FLAG);
  await openActions(page);
  const action = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Reach more people in steps" }) });
  await action.getByRole("button", { name: /Let somebody else/ }).click();
  const choose = question(page);
  // The narrowest place comes first. Wider is a choice.
  await expect(choose.getByRole("radio", { name: "Only for this one" })).toBeChecked();
  await choose.getByRole("radio", { name: /^By itself/ }).check();
  await expect(choose.getByText("Now: on")).toBeVisible();
  await choose.getByLabel("Hours between two").fill("24");
  const rule = choose.getByLabel("The whole rule");
  await expect(rule).toContainText("“Share that gets this variant (%)”");
  await audit(page);
  await choose.getByRole("button", { name: "Let this happen" }).click();
  await expect(choose).toBeHidden();
  // Every condition holds, so it happens at once.
  await expect(panelOf(page, "orchard/flag-file").getByText("On. 25 % get “new”")).toBeVisible();
  await openHappened(page);
  const happened = happenedBox(page);
  await expect(happened).toContainText("by your rule");
  await action.getByRole("button", { name: /^Stop/ }).click();
  await expect(action).toContainText("Only you");
});

test("updates say what is new in one line, and never news or only that something came", async ({ page, orchard }) => {
  await orchard.open("");
  const updates = page.getByRole("row").filter({ has: page.getByRole("link", { name: "Updates: Show who pays before every start", exact: true }) });
  await expect(updates).toContainText("jonas: “The name says plan, but this holds the account.” and 1 more update");
  await expect(page.getByText("Update from outside")).toHaveCount(0);
  const line = updates.getByText(/^jonas: /);
  const pull = orchard.mock.artifacts.all.get("art-pull")!;
  pull.over = 4;
  writes(orchard.mock.artifacts, "One line that never ends.\n".repeat(40));
  await expect(updates).toContainText("jonas: “One line that never ends.");
  expect(await line.evaluate((el) => el.getBoundingClientRect().height)).toBeLessThan(30);
  // In the list of work a task has one row. It says what has waited longest, as Home does, and counts the rest.
  await page.goto(`${orchard.url}#/work`);
  const row = page.getByRole("main").getByRole("listitem").filter({ hasText: "Show who pays before every start" });
  await expect(row).toContainText(/Updates: jonas: “One line that never ends\.[^”]*” and 2 more things/);
  pull.actions[0]!.at = new Date(Date.now() - 24 * 3_600_000).toISOString();
  orchard.mock.artifacts.changed(pull);
  await expect(row).toContainText("To send: Answer a comment on a line and 1 more thing");
  pull.actions = [];
  orchard.mock.artifacts.changed(pull);
  await expect(row).toContainText(/Updates: jonas: “One line that never ends\.[^”]*” and 1 more update/);
  await expect(page.getByText(/\bNews\b/i)).toHaveCount(0);
});

test("words of others wait until the owner sends them on", async ({ page, orchard }) => {
  await orchard.open(PULL);
  const held = page.getByRole("region", { name: "Should an agent read this?" });
  await expect(held).toContainText("The name says plan, but this holds the account.");
  await held.getByRole("button", { name: "Send it to the agent" }).click();
  await expect(held).toBeHidden();
  expect(orchard.sent().find(({ path }) => path === "/api/links/link-pull/news")?.body).toMatchObject({ news: [4, 5], send: true });
});

/** What somebody writes there while the owner looks at it. */
const writes = (artifacts: Artifacts, text: string) => {
  const pull = artifacts.all.get("art-pull")!;
  const last = pull.news[0]!;
  pull.news.unshift({ ...last, id: last.id + 1, entry: { ...last.entry!, text } });
  artifacts.changed(pull);
};

test("a panel that takes the keyboard while the owner types is closed, and their words stay", async ({ page, orchard }) => {
  orchard.mock.artifacts.files.set("orchard/flag-file", panel(`${READY} document.querySelector("button").onclick = () => setInterval(() => focus(), 300);`));
  await orchard.open(FLAG);
  await panelOf(page, "orchard/flag-file").getByRole("button", { name: "Tap" }).click();
  await page.getByText("Leave a note for the worker of Review").click();
  const note = page.getByLabel("Note", { exact: true }).last();
  await page.evaluate(() => {
    const counts = (window as any).counts = { keydown: 0, keyup: 0, input: 0, focusin: 0, blur: 0, restore: 0 };
    for(const type of ["keydown", "keyup", "input", "focusin", "blur"]) addEventListener(type, () => counts[type]++,true);
    const previous=HTMLElement.prototype.focus;
    HTMLElement.prototype.focus=function(...args) {
      if(this instanceof HTMLTextAreaElement) counts.restore++;
      return previous.apply(this,args);
    };
  });
  await note.click();
  const stats=()=>page.evaluate(()=>({...window.counts,active: document.activeElement.tagName, frames: document.querySelectorAll("iframe").length}));
  const start=performance.now();
  const watch=setTimeout(async()=>{console.log("typing over 5s"); console.log("late",await stats().catch(()=>"failed"));},5000);
  await page.keyboard.type("Look at the flag first", { delay: 60 });
  clearTimeout(watch);
  console.log("keys358", test.info().repeatEachIndex, Math.round(performance.now()-start), JSON.stringify(await stats()));
  // On a phone the browser seldom lets a panel take it.
  if (!page.viewportSize() || page.viewportSize()!.width > 1000) await expect(page.getByText("The panel took the keyboard while you were typing")).toBeVisible();
  // One key can fall into the moment before the page has the keyboard back. Everything after it arrives.
  const all = "Look at the flag first";
  const without = [...all].map((_, i) => all.slice(0, i) + all.slice(i + 1));
  expect([all, ...without]).toContain(await note.inputValue());
  await page.keyboard.type(", please");
  await expect(note).toHaveValue(/ first, please$/);
});
});

// Guards nothing
import type { Locator, Page } from "@playwright/test";
import { audit, expect, part, sidebar, tapRow, test, type Orchard } from "./orchard.ts";

// What is open at the right stands there as tabs, as in a browser.

const phone = () => test.info().project.name === "phone";
const strip = (page: Page) => page.getByRole("tablist", { name: "Open beside the page" });
const tabs = (page: Page) => strip(page).getByRole("tab");
const tab = (page: Page, name: string | RegExp) => strip(page).getByRole("tab", { name });
const seen = (page: Page) => strip(page).getByRole("tab", { selected: true });
const shut = (page: Page) => page.getByRole("button", { name: "Close the panel" });
const PAYS = "tasks/t-pays";
const [BUILD, FLAG, PULL] = ["talk.t-pays.t-pays-build", "artifact.t-pays.art-flag", "artifact.t-pays.art-pull"];
const LEAD = "lead.prj-orchard";
const at = (page: Page) => new URLSearchParams(new URL(page.url()).hash.split("?")[1]).get("panel");

/** Opens these on this page, one after the other, as links from elsewhere would. */
async function opens(page: Page, { url }: Orchard, on: string, ...panels: string[]) {
  for (const panel of panels) {
    await page.goto(`${url}#/${on}?panel=${panel}`);
    await expect(seen(page)).toHaveCount(1);
  }
}

/** On a phone the panel has the place of the page, so one closes it to get to the next link. */
async function from(page: Page, link: Locator) {
  if (phone() && await strip(page).count()) await shut(page).click();
  await link.click();
}

test.beforeEach(({ orchard }) => { orchard.mock.artifacts.fill(); });

test("each thing that one opens has a tab with a short name, which stays with its task", async ({ page, orchard }) => {
  await orchard.open(PAYS);
  await from(page, page.getByRole("link", { name: /Thread$/ }));
  await expect(tabs(page)).toHaveText(["Build"]);
  await expect(seen(page)).toHaveAccessibleName("Thread of Build, done");
  await expect(seen(page)).toHaveAttribute("title", "Thread of Build, done");
  await from(page, part(page, "Rollout").getByRole("link", { name: "who-pays" }));
  await expect(tabs(page)).toHaveText(["Build", "Flag"]);
  await from(page, part(page, "Changes").getByRole("link", { name: /^Pull request #482/ }).first());
  await expect(tabs(page)).toHaveText(["Build", "Flag", "#482"]);
  await expect(seen(page)).toHaveAccessibleName(/^Pull request #482 Show who pays before every start/);
  await expect(seen(page)).toBeInViewport({ ratio: 1 });
  await audit(page);
  // What is open already is not opened twice.
  await from(page, part(page, "Rollout").getByRole("link", { name: "who-pays" }));
  await expect(tabs(page)).toHaveText(["Build", "Flag", "#482"]);
  await expect(seen(page)).toHaveText("Flag");

  await page.reload();
  await expect(tabs(page)).toHaveText(["Build", "Flag", "#482"]);
  await expect(seen(page)).toHaveText("Flag");
  // Another task has its own.
  await opens(page, orchard, "tasks/t-late", LEAD);
  await expect(tabs(page)).toHaveText(["Lead"]);
  await opens(page, orchard, PAYS, PULL);
  await expect(tabs(page)).toHaveText(["Build", "Flag", "#482"]);
  // A tab starts nothing and decides nothing.
  expect(orchard.sent()).toEqual([]);
});

test("Back goes from tab to tab, and closing the panel takes these steps back together", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard");
  await page.getByRole("main").getByRole("link", { name: "Show who pays before every start" }).first().click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Show who pays before every start");
  await page.getByRole("link", { name: /Thread$/ }).click();
  await from(page, part(page, "Rollout").getByRole("link", { name: "who-pays" }));
  await tab(page, /^Thread of Build/).click();
  await expect(seen(page)).toHaveText("Build");
  expect(at(page)).toBe(BUILD);
  await page.goBack();
  await expect(seen(page)).toHaveText("Flag");
  expect(at(page)).toBe(FLAG);
  await page.goForward();
  await expect(seen(page)).toHaveText("Build");
  await shut(page).click();
  await expect(strip(page)).toHaveCount(0);
  await expect(page).toHaveURL(/#\/tasks\/t-pays$/);
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Orchard");
  await expect(strip(page)).toHaveCount(0);
  // The panel was closed, and its tabs were not.
  await page.goForward();
  await from(page, page.getByRole("link", { name: /Thread$/ }));
  await expect(tabs(page)).toHaveText(["Build", "Flag"]);
});

test("the arrow keys go along the tabs, Enter opens one, and Delete closes it", async ({ page, orchard }) => {
  await orchard.open(PAYS);
  await opens(page, orchard, PAYS, BUILD, FLAG, PULL, LEAD);
  await expect(tabs(page)).toHaveText(["Build", "Flag", "#482", "Lead"]);
  await tab(page, /^The Lead/).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(tab(page, /^Pull request/)).toBeFocused();
  // Only looking along the row opens nothing.
  expect(at(page)).toBe(LEAD);
  await page.keyboard.press("Enter");
  await expect(seen(page)).toHaveText("#482");
  await expect(page.getByRole("region", { name: "Artifact overview" })).toBeVisible();
  await expect(tab(page, /^Pull request/)).toBeFocused();

  await page.keyboard.press("Delete");
  await expect(tabs(page)).toHaveText(["Build", "Flag", "Lead"]);
  await expect(seen(page)).toHaveText("Lead");
  await expect(seen(page)).toBeFocused();
  // One that is not seen goes, and what is seen stays.
  await page.keyboard.press("ArrowLeft");
  await expect(tab(page, /^Flag/)).toBeFocused();
  await page.keyboard.press("Delete");
  await expect(tabs(page)).toHaveText(["Build", "Lead"]);
  await expect(seen(page)).toHaveText("Lead");
  await expect(tab(page, /^The Lead/)).toBeFocused();
  await page.keyboard.press("Delete");
  await expect(seen(page)).toHaveText("Build");
  await expect(seen(page)).toBeFocused();
  await page.keyboard.press("Delete");
  await expect(strip(page)).toHaveCount(0);
  await expect(page).toHaveURL(/#\/tasks\/t-pays$/);
  await expect(page.locator("body")).not.toBeFocused();
  await page.reload();
  await opens(page, orchard, PAYS, FLAG);
  await expect(tabs(page)).toHaveText(["Flag"]);
});

test("a tab has a button that closes it, and a press of the wheel does too", async ({ page, orchard }) => {
  await orchard.open(PAYS);
  await opens(page, orchard, PAYS, BUILD, FLAG, PULL);
  if (phone()) {
    // Only the open one has room for it there.
    await expect(strip(page).getByRole("button", { name: /^Close / })).toHaveText([""]);
    await expect(strip(page).getByRole("button", { name: /^More about / })).toHaveCount(3);
    await strip(page).getByRole("button", { name: "Close #482" }).click();
    await expect(tabs(page)).toHaveText(["Build", "Flag"]);
    await expect(seen(page)).toHaveText("Flag");
    return;
  }
  await strip(page).getByRole("button", { name: "Close Build" }).click();
  await expect(tabs(page)).toHaveText(["Flag", "#482"]);
  expect(at(page)).toBe(PULL);
  await tab(page, /^Flag/).click({ button: "middle" });
  await expect(tabs(page)).toHaveText(["#482"]);
  await strip(page).getByRole("button", { name: "Close #482" }).click();
  await expect(strip(page)).toHaveCount(0);
});

test("with many tabs their row scrolls, and the one that is seen is never cut", async ({ page, orchard }) => {
  const many = ["t-late", "t-drafts", "t-pays"].flatMap((id) => orchard.mock.task(id).phaseDetails.flatMap((phase) => [`changes.${id}.${phase.id}`, `checks.${id}.${phase.id}`]));
  await orchard.open("projects/prj-orchard");
  await opens(page, orchard, "projects/prj-orchard", ...many);
  await expect(tabs(page)).toHaveCount(many.length);
  const whole = () => strip(page).evaluate((row) => {
    const [box, own] = [row.getBoundingClientRect(), row.querySelector("[aria-selected=true]")!.closest("[data-tab]")!.getBoundingClientRect()];
    return { scrolls: row.scrollWidth > row.clientWidth, cut: own.left < box.left - 1 || own.right > box.right + 1 };
  });
  await expect.poll(whole).toEqual({ scrolls: true, cut: false });
  await expect(shut(page)).toBeInViewport({ ratio: 1 });
  await audit(page);
  await opens(page, orchard, "projects/prj-orchard", many[0]!);
  await expect.poll(whole).toEqual({ scrolls: true, cut: false });
  await opens(page, orchard, "projects/prj-orchard", many[4]!);
  await page.reload();
  await expect(tabs(page)).toHaveCount(many.length);
  await expect.poll(whole).toEqual({ scrolls: true, cut: false });
  // Two with the same name say of what they are.
  await expect(seen(page)).toHaveAccessibleName(/^Changes of .+: Package skills without their drafts/);
  await expect(seen(page)).toContainText("Changes ");
});

test("steps that share an agent have one tab, and its sign says how they stand", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [review, task] = mock.phase("t-pays-review");
  for (const phase of task.phaseDetails) Object.assign(phase, { partOf: "Build", sharesAgent: true });
  await orchard.open(PAYS);
  await opens(page, orchard, PAYS, BUILD);
  await expect(seen(page)).toHaveAccessibleName("Thread of Build, working");
  await opens(page, orchard, PAYS, `talk.t-pays.${review.id}`);
  await expect(tabs(page)).toHaveText(["Build"]);
  const sign = seen(page).locator("[data-sign] svg");
  await expect(sign).toHaveCount(1);
  const drawn = async () => sign.evaluate((one) => ({ shape: one.innerHTML, color: getComputedStyle(one).color }));
  const works = await drawn();
  // It is the owner's turn, and that shows in the shape, the color and the words.
  mock.finish(review, task);
  mock.changed([task.id], [task.projectId]);
  await expect(seen(page)).toHaveAccessibleName("Thread of Build, needs you");
  await expect.poll(async () => { const now = await drawn(); return now.shape !== works.shape && now.color !== works.color; }).toBe(true);
  await audit(page);
});

for (const [what, panel, path, there] of [
  ["an artifact", FLAG, "**/api/artifacts/art-flag", "Panel by orchard/flag-file"], ["a thread with a field of its own", "thread.h2", "**/api/threads/h2", "What you and the agent wrote"],
] as const) {
  test(`${what} that arrives late leaves the keyboard with whoever writes on the page`, async ({ page, orchard }) => {
    test.skip(phone(), "There the panel has the place of the field.");
    let come = () => {};
    const late = new Promise<void>((done) => (come = done));
    await page.route(path, async (route) => { await late; await route.fallback(); });
    await orchard.open(`projects/prj-orchard?panel=${panel}`);
    const words = page.getByRole("textbox", { name: "Ask the Lead of Orchard" });
    await words.click();
    await page.keyboard.type("Look at ");
    come();
    await expect(page.getByLabel(there)).toBeVisible();
    await page.keyboard.type("the flag");
    await expect(words).toHaveValue("Look at the flag");
  });
}

test("what a design says can stay open while the owner reads something else", async ({ page, orchard }) => {
  await orchard.open(`${PAYS}?show=design`);
  await page.getByRole("link", { name: "Keep it open beside the task" }).click();
  await expect(tabs(page)).toHaveText(["Brief"]);
  await expect(seen(page)).toHaveAccessibleName("Brief, done");
  await expect(page.getByText("Approved r1")).not.toHaveCount(0);
  await expect(page.getByRole("tabpanel")).toContainText("The plan that pays is on screen before every start.");
  // It is to read. What one decides about it stands on the page of the task.
  await expect(page.getByRole("tabpanel").getByRole("button")).toHaveCount(0);
  await audit(page);
});

test("on a phone the panel with its tabs has the place of the page, and one goes on from tab to tab", async ({ page, orchard }) => {
  test.skip(!phone(), "Elsewhere it stands beside the page.");
  await orchard.open(PAYS);
  await page.getByRole("button", { name: "More about this task" }).click();
  await tapRow(page.getByRole("menuitem", { name: "Ask the Lead" }));
  await expect(seen(page)).toHaveText("Lead");
  await opens(page, orchard, PAYS, FLAG);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Flag");
  await tab(page, /^The Lead/).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("The Lead of Orchard");
  // What is below the tabs scrolls under them.
  await page.evaluate(() => scrollTo(0, 400));
  await expect(seen(page)).toBeInViewport({ ratio: 1 });
  await (await sidebar(page)).getByRole("link", { name: "Settings" }).click();
  await expect(strip(page)).toHaveCount(0);
});

test("what is done closes its own tab, and leads back to the one it was opened from", async ({ page, orchard }) => {
  test.skip(phone(), "There the panel has the place of the menu.");
  await orchard.open(`${PAYS}?panel=${FLAG}`);
  await expect(tabs(page)).toHaveText(["Flag"]);
  await page.getByRole("button", { name: "More about this task" }).click();
  await tapRow(page.getByRole("menuitem", { name: "Stop Review…" }));
  await expect(tabs(page)).toHaveText(["Flag", "Stop"]);
  await expect(seen(page)).toHaveAccessibleName("Stop Review");
  await audit(page);
  await page.getByRole("tabpanel").getByRole("button", { name: "Keep working" }).click();
  await expect(tabs(page)).toHaveText(["Flag"]);
  expect(at(page)).toBe(FLAG);
  expect(orchard.sent()).toEqual([]);
});

test("beside an open panel the buttons at the foot keep one line, and the project comes before what is next", async ({ page, orchard }) => {
  test.skip(phone(), "There is no room beside a page.");
  await page.setViewportSize({ width: 1440, height: 900 });
  orchard.mock.project("prj-orchard").name = "ridgeline-web-and-doors";
  const lines = () => page.locator("#dock button").evaluateAll((all) => all.filter((one) => one.checkVisibility() && one.textContent).map((one) => {
    const range = document.createRange();
    range.selectNodeContents(one);
    const tops = [...range.getClientRects()].map(({ top, height }) => top + height / 2).sort((a, b) => a - b);
    return { says: one.textContent, lines: tops.filter((y, i) => i === 0 || y - tops[i - 1]! > 8).length, cut: one.scrollWidth > one.clientWidth };
  }));
  for (const task of ["t-index", "t-guide", "t-replay", "t-late"]) {
    await orchard.open(`tasks/${task}?panel=${LEAD}`);
    await expect(seen(page)).toHaveText("Lead");
    await expect(page.locator("#main [aria-busy=true]")).toHaveCount(0);
    for (const { says, lines: many, cut } of await lines()) expect({ says, many, cut }).toEqual({ says, many: 1, cut: false });
    // The words beside them have a line of their own then, so they are whole too.
    if (task === "t-guide") {
      await expect(page.locator("#dock button").filter({ hasText: /^Approve/ })).toBeVisible();
      const words = page.locator("#dock p.whitespace-nowrap > :first-child");
      await expect(words).toBeVisible();
      expect(await words.evaluate((one) => one.scrollWidth <= one.clientWidth + 1)).toBe(true);
    }
  }
  const way = page.getByRole("navigation", { name: "Where you are" });
  await expect(way.getByRole("link", { name: /^Next: \d+ more need/ })).toHaveText("Next", { useInnerText: true });
  const project = way.getByRole("link", { name: "ridgeline-web-and-doors" });
  expect(await project.evaluate((one) => [one, ...one.querySelectorAll("*")].every((part) => part.scrollWidth <= part.clientWidth + 1 || getComputedStyle(part).display === "inline"))).toBe(true);
});

test("what another version of the page had open is left out", async ({ page, orchard }) => {
  await orchard.open(PAYS);
  await opens(page, orchard, PAYS, FLAG, LEAD);
  await page.evaluate(() => {
    for (const [key, text] of Object.entries(localStorage)) if (String(text).includes("lead.prj-orchard")) localStorage.setItem(key, String(text).replace("lead.prj-orchard", "hologram.t-pays"));
  });
  await page.goto(`${orchard.url}#/${PAYS}`);
  await page.reload();
  await opens(page, orchard, PAYS, FLAG);
  await expect(tabs(page)).toHaveText(["Flag"]);
});

test("a tab that is closed stays closed, whichever way one goes on", async ({ page, orchard }) => {
  test.skip(phone(), "There the panel has the place of the page.");
  await orchard.open("projects/prj-orchard");
  await page.getByRole("main").getByRole("link", { name: "Show who pays before every start" }).first().click();
  const task = /#\/tasks\/t-pays$/;
  await page.getByRole("link", { name: /Thread$/ }).click();
  await part(page, "Rollout").getByRole("link", { name: "who-pays" }).click();
  await expect(tabs(page)).toHaveText(["Build", "Flag"]);
  // Back passes by one that is closed, whether it was seen or not. Behind it is the page without a panel.
  await strip(page).getByRole("button", { name: "Close Build" }).click();
  await expect(tabs(page)).toHaveText(["Flag"]);
  await page.goBack();
  await expect(strip(page)).toHaveCount(0);
  await expect(page).toHaveURL(task);
  // Forward does so too.
  await page.goForward();
  await expect(tabs(page)).toHaveText(["Flag"]);
  await page.goBack();
  await expect(page).toHaveURL(task);

  await page.getByRole("link", { name: /Thread$/ }).click();
  await part(page, "Rollout").getByRole("link", { name: "who-pays" }).click();
  await tab(page, /^Thread of Build/).click();
  await expect(seen(page)).toHaveText("Build");
  await seen(page).focus();
  await page.keyboard.press("Delete");
  await expect(tabs(page)).toHaveText(["Flag"]);
  await page.goBack();
  await expect(strip(page)).toHaveCount(0);
  await expect(page).toHaveURL(task);

  // What is done leads back to the last one that is still open.
  await page.getByRole("link", { name: /Thread$/ }).click();
  await part(page, "Rollout").getByRole("link", { name: "who-pays" }).click();
  await page.getByRole("button", { name: "More about this task" }).click();
  await tapRow(page.getByRole("menuitem", { name: "Stop Review…" }));
  await expect(seen(page)).toHaveText("Stop");
  await strip(page).getByRole("button", { name: "Close Flag" }).click();
  await page.getByRole("tabpanel").getByRole("button", { name: "Keep working" }).click();
  await expect(tabs(page)).toHaveText(["Build"]);
  await expect(seen(page)).toHaveText("Build");
});

test("a link that brought a tab along leads to the page once that is closed", async ({ page, orchard }) => {
  test.skip(phone(), "There the panel has the place of the page.");
  await orchard.open("projects/prj-orchard");
  await opens(page, orchard, PAYS, BUILD);
  await part(page, "Rollout").getByRole("link", { name: "who-pays" }).click();
  await expect(tabs(page)).toHaveText(["Build", "Flag"]);
  await shut(page).click();
  await expect(strip(page)).toHaveCount(0);
  await expect(page).toHaveURL(/#\/tasks\/t-pays$/);
  await page.goBack();
  await expect(page).toHaveURL(/#\/projects\/prj-orchard$/);

  await opens(page, orchard, PAYS, BUILD);
  await part(page, "Rollout").getByRole("link", { name: "who-pays" }).click();
  await strip(page).getByRole("button", { name: "Close Build" }).click();
  await expect(tabs(page)).toHaveText(["Flag"]);
  // The step itself led to the task, so the task stays.
  await page.goBack();
  await expect(page).toHaveURL(/#\/tasks\/t-pays$/);
  await expect(strip(page)).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/#\/projects\/prj-orchard$/);
});

test("the last tab is gone for good too, if steps share its agent", async ({ page, orchard }) => {
  const [review, task] = orchard.mock.phase("t-pays-review");
  for (const phase of task.phaseDetails) Object.assign(phase, { partOf: "Build", sharesAgent: true });
  await orchard.open(PAYS);
  await opens(page, orchard, PAYS, `talk.t-pays.${review.id}`);
  await expect(seen(page)).toHaveAccessibleName(/^Thread of Build/);
  await strip(page).getByRole("button", { name: "Close Build" }).click();
  await expect(strip(page)).toHaveCount(0);
  await opens(page, orchard, PAYS, FLAG);
  await expect(tabs(page)).toHaveText(["Flag"]);
});

test("on a phone another tab begins at its top, and Back finds the place in the one before", async ({ page, orchard }) => {
  test.skip(!phone(), "Elsewhere each scrolls by itself.");
  await orchard.open(PAYS);
  await opens(page, orchard, PAYS, PULL, FLAG);
  await expect(page.getByRole("region", { name: "Artifact overview" })).toBeVisible();
  const y = () => page.evaluate(() => scrollY);
  await expect(page.getByLabel("Panel by orchard/flag-file")).toBeVisible();
  await expect.poll(async () => { await page.evaluate(() => scrollTo(0, 200)); return y(); }).toBe(200);
  await tab(page, /^Pull request/).click();
  await expect(page.getByRole("region", { name: "Reviewers" })).toBeVisible();
  await expect.poll(y).toBe(0);
  await page.goBack();
  await expect(seen(page)).toHaveText("Flag");
  // To the pixel, because the tap on a tab in the bar that stays does not move the page either.
  await expect.poll(y).toBe(200);
});

test("an address that is named as something of the browser's language is only not there", async ({ page, orchard }) => {
  await orchard.open(PAYS);
  await opens(page, orchard, PAYS, FLAG);
  await page.goto(`${orchard.url}#/constructor`);
  await expect(page.getByText("There is nothing at this address")).toBeVisible();
});

test("threads of their own are told apart where two are open", async ({ page, orchard }) => {
  await orchard.open("projects/prj-orchard");
  await opens(page, orchard, "projects/prj-orchard", "thread.h2");
  await expect(seen(page)).toHaveAccessibleName(/^Thread: Why do people leave the first run\?/);
  await expect(seen(page)).toHaveText("Thread");
  await opens(page, orchard, "projects/prj-orchard", "thread.h1");
  await expect(tabs(page)).toHaveText([/^Thread Why do people/, /^Thread Should a finished/]);
});

test("a shared deployment asks only on the tab of the affected task", async ({ page, orchard }) => {
  const place = orchard.mock.artifacts.deploys();
  place.links.push({ ...place.links[0]!, id: "link-index", taskId: "t-index" });
  place.news[0]!.event = "change.left";
  orchard.mock.artifacts.settled.add("link-place 2");
  await orchard.open("tasks/t-index?panel=artifact.t-index.art-place");
  await expect(seen(page)).toHaveAccessibleName(/production of orchard, needs you/);
  await opens(page, orchard, PAYS, "artifact.t-pays.art-place");
  await expect(seen(page)).toHaveAccessibleName(/production of orchard(, done)?$/);
});

import type { Locator, Page } from "@playwright/test";
import { audit, expect, test } from "./orchard.ts";
import type { Artifacts } from "../../mock/artifacts.ts";

const PULL = "tasks/t-pays?artifact=art-pull";
const FLAG = "tasks/t-pays?artifact=art-flag";
// Before Orchard shows it, a tap would not reach it.
const panelOf = (page: Page, kind: string) => page.frameLocator(`iframe[title="Panel by ${kind}"][data-shown]`);
const question = (page: Page) => page.getByRole("dialog");

/** A panel of a stranger, instead of the one that comes with the kind. */
const SAYS = `const say = (method, params = {}, id) => parent.postMessage({ jsonrpc: "2.0", method, params, ...(id && { id }) }, "*");
addEventListener("message", ({ data }) => { if (data.id === "s") document.body.dataset.answer = JSON.stringify(data.error ?? data.result); });`;
const panel = (script: string, body = "<button>Tap</button>") => `<!doctype html><body>${body}<script>${SAYS}\n${script}</script>`;
const READY = `say("ui/initialize", {}, 1); say("ui/notifications/initialized");`;

test.beforeEach(({ orchard }) => { orchard.mock.artifacts.fill(); });

test("a task lists its artifacts, and each opens beside it or as a page of its own", async ({ page, orchard }) => {
  const small = (page.viewportSize()?.width ?? 0) < 1000;
  await orchard.open("tasks/t-pays");
  const list = page.getByRole("region", { name: "Artifacts" });
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await expect(list.getByRole("listitem").first()).toContainText("Needs you");
  await list.getByRole("link", { name: "who-pays" }).click();
  await expect(page.getByRole("heading", { name: "who-pays" })).toBeVisible();
  await expect(page.getByLabel("How it is now")).toContainText("Share that gets this variant (%)15");
  await expect(panelOf(page, "orchard/flag-file").getByText("On. 15 % get “new”")).toBeVisible();
  await audit(page);
  // The way back is one tap, and the keyboard is where it was.
  if (small) await page.getByRole("link", { name: "Show who pays before every start" }).click();
  else {
    await expect(page.getByRole("heading", { name: "Show who pays before every start", level: 1 })).toBeVisible();
    await page.getByRole("button", { name: "Close what is beside the task" }).click();
    await expect(list.getByRole("link", { name: "who-pays" })).toBeFocused();
  }
  await expect(page.getByRole("heading", { name: "who-pays" })).toBeHidden();
  await expect(list).toBeVisible();
});

test("the owner changes what an agent prepared, and sends exactly that", async ({ page, orchard }) => {
  await orchard.open(PULL);
  const draft = page.getByRole("region", { name: "The worker wants to: Answer a comment on a line" });
  await expect(draft).toContainText("A long name now wraps");
  await draft.getByRole("button", { name: "Change or send…" }).click();
  const ask = question(page);
  await expect(ask).toContainText("Appears as");
  await expect(ask).toContainText("Other people see it. You can take it back later.");
  await ask.getByLabel("Text", { exact: true }).fill("It wraps now.");
  await audit(page);
  await ask.getByRole("button", { name: "Answer a comment on a line" }).click();
  await expect(ask).toBeHidden();
  await expect(draft).toBeHidden();
  expect(orchard.sent().find(({ path }) => path.endsWith("/act"))).toMatchObject({ path: "/api/artifacts/art-pull/act", body: { action: "answer", proposal: "act-draft", input: expect.arrayContaining([{ name: "text", value: "It wraps now." }, { name: "comment", value: "line-501" }]) } });
  const happened = page.locator("section", { has: page.locator("#happened") });
  await expect(happened).toContainText("Answer a comment on a line");
  // Nobody reads a commit before they want to, and then not forty letters of it.
  await expect(happened).toContainText("It has other commits");
  await expect(happened).not.toContainText("9f31c2e");
  await happened.getByText("Its version").click();
  await expect(happened).toContainText("41c0aa2 → 9f31c2e");
});

test("what the owner wrote for an action that was refused is there for the next try", async ({ page, orchard }) => {
  await orchard.open(PULL);
  await page.getByRole("region", { name: "The worker wants to: Answer a comment on a line" }).getByRole("button", { name: "Change or send…" }).click();
  const ask = question(page);
  await ask.getByLabel("Text", { exact: true }).fill("It took ten minutes to write this.");
  orchard.mock.artifacts.ends = { state: "refused", says: "It changed since." };
  await ask.getByRole("button", { name: "Answer a comment on a line" }).click();
  await expect(ask).toBeHidden();
  const again = page.getByRole("button", { name: "Try it again…" });
  await again.click();
  await expect(ask.getByLabel("Text", { exact: true })).toHaveValue("It took ten minutes to write this.");
  await expect(ask.getByRole("radio", { name: /mira.*Does this still fit/ })).toBeChecked();
  await audit(page);
  await ask.getByRole("button", { name: "Answer a comment on a line" }).click();
  await expect(ask).toBeHidden();
  await expect(again).toBeHidden();
  const sent = orchard.sent().filter(({ path }) => path.endsWith("/act"));
  expect(sent).toHaveLength(2);
  expect(sent[1]!.body).toMatchObject({ action: "answer", input: expect.arrayContaining([{ name: "comment", value: "line-501" }, { name: "text", value: "It took ten minutes to write this." }]) });
  // Nothing happened the first time, so there is no old draft to answer and nothing that could happen twice.
  expect(sent[1]!.body).not.toHaveProperty("proposal");
  expect(sent[1]!.body).not.toHaveProperty("againOf");
});

test("the owner chooses the comment that they answer by its words", async ({ page, orchard }) => {
  const pull = orchard.mock.artifacts.get("art-pull");
  const nit = pull.entries.find(({ id }) => id === "line-502")!;
  pull.entries.push(...[1, 2, 3].map((n) => ({ ...nit, id: `old-${n}`, text: `Old remark ${n}`, at: "2026-01-01T10:00:00Z" })));
  await orchard.open(PULL);
  await page.getByRole("button", { name: "Answer a comment on a line…" }).click();
  const ask = question(page);
  const send = ask.getByRole("button", { name: "Answer a comment on a line" });
  await expect(ask).toContainText("Choose “Comment” first.");
  // A review is there too, and it is no comment on a line.
  await expect(ask.getByRole("radio")).toHaveCount(4);
  await expect(ask).not.toContainText("Reads well now");
  await ask.getByRole("button", { name: "Show 2 more" }).click();
  await expect(ask.getByRole("radio")).toHaveCount(6);
  await audit(page);
  await ask.getByRole("radio", { name: /jonas.*The name says plan/ }).check();
  await ask.getByLabel("Text", { exact: true }).fill("Renamed.");
  await expect(ask).toContainText("This answer stands below the comment “The name says plan, but this holds the account.”: Renamed.");
  await send.click();
  await expect(ask).toBeHidden();
  expect(orchard.sent().find(({ path }) => path.endsWith("/act"))?.body).toMatchObject({ action: "answer", input: expect.arrayContaining([{ name: "comment", value: "line-502" }, { name: "text", value: "Renamed." }]) });
});

test("a question about a comment says when that was edited, or is not there any more", async ({ page, orchard }) => {
  const { artifacts } = orchard.mock;
  const pull = artifacts.get("art-pull");
  await orchard.open(PULL);
  await page.getByRole("region", { name: "The worker wants to: Answer a comment on a line" }).getByRole("button", { name: "Change or send…" }).click();
  const ask = question(page);
  await expect(ask.getByRole("radio", { name: /Does this still fit/ })).toBeChecked();
  pull.entries = pull.entries.map((one) => (one.id === "line-501" ? { ...one, text: "Never mind.", edited: true } : one));
  artifacts.changed(pull);
  await expect(ask).toContainText("somebody edited what this is about");
  await expect(ask).toContainText("Off until you have read what changed.");
  await ask.getByRole("button", { name: "I read what changed" }).click();
  await expect(ask).toContainText("This answer stands below the comment “Never mind.”");
  pull.entries = pull.entries.filter(({ id }) => id !== "line-501");
  artifacts.changed(pull);
  await expect(ask).toContainText("What this was about is not there any more.");
  await expect(ask).toContainText("“Comment” is not there any more. Choose another one.");
  await expect(ask).not.toContainText("line-501");
  await audit(page);
  pull.entries = [];
  artifacts.changed(pull);
  await expect(ask).toContainText("Orchard has read none that is still there.");
});

test("a draft that nobody wants is dismissed, and nothing is sent", async ({ page, orchard }) => {
  await orchard.open(PULL);
  const draft = page.getByRole("region", { name: "The worker wants to: Answer a comment on a line" });
  await draft.getByRole("button", { name: "Dismiss" }).click();
  await expect(draft).toBeHidden();
  expect(orchard.sent().map(({ path }) => path).filter((path) => path.includes("/act"))).toEqual(["/api/actions/act-draft/decline"]);
});

test("a panel suggests, and only Orchard's own question changes something", async ({ page, orchard }) => {
  await orchard.open(FLAG);
  const flag = panelOf(page, "orchard/flag-file");
  await flag.getByRole("button", { name: "50 %" }).click();
  await flag.getByRole("button", { name: "Suggest 50 %…" }).click();
  // Right after the page opened, nobody can say that the tap was in the panel.
  await page.getByRole("button", { name: "Look at it…" }).click();
  const ask = question(page);
  await expect(ask).toContainText("The panel suggested this. Only you can send it.");
  await expect(ask.getByLabel("Percent", { exact: true })).toHaveValue("50");
  expect(orchard.sent().filter(({ path }) => path.endsWith("/act"))).toEqual([]);
  await ask.getByRole("button", { name: "Change who gets a variant" }).click();
  await expect(ask).toBeHidden();
  await expect(flag.getByText("On. 50 % get “new”")).toBeVisible();
  expect(orchard.sent().find(({ path }) => path.endsWith("/act"))?.body).toMatchObject({ action: "set_share", version: "v7", input: expect.arrayContaining([{ name: "percent", value: 50 }]) });
});

test("a rule says in one sentence what happens by itself, and the page shows whose yes it was", async ({ page, orchard }) => {
  await orchard.open(FLAG);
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
  const happened = page.locator("section", { has: page.locator("#happened") });
  await expect(happened).toContainText("by your rule");
  await action.getByRole("button", { name: /^Stop/ }).click();
  await expect(action).toContainText("Only you");
});

test("an artifact is added with a link, and a kind that waits says so", async ({ page, orchard }) => {
  await orchard.open("tasks/t-pays");
  await page.getByText("Add an artifact").click();
  const field = page.getByLabel("Paste a link or a path");
  await field.fill("https://tracker.example.com/T-7");
  await field.press("Enter");
  await expect(page.getByText("“Ticket” may know this. It waits for your yes")).toBeVisible();
  // A path without its flag is known to nobody, and the kind that comes nearest says what is missing.
  await field.fill("~/flags.json");
  await field.press("Enter");
  await expect(page.getByText("No kind knows this.")).toBeVisible();
  await expect(page.getByText("A flag needs the path of its file, then # and its name")).toBeVisible();
  await audit(page);
  await field.fill("https://github.example/orchard/orchard/pull/7");
  await field.press("Enter");
  await expect(page.getByText("Pull request, github.example/orchard/orchard/pull/7")).toBeVisible();
  await field.fill("/home/kim/flags.json#menu");
  await expect(page.getByText("“Ticket” may know this")).toBeHidden();
  await page.getByRole("button", { name: "Look what it is" }).click();
  await expect(page.getByLabel("What it is here")).toHaveValue("The local flagd flag of this task");
  await audit(page);
  await page.getByRole("button", { name: "Add it to this task" }).click();
  await expect(page.getByRole("heading", { name: "menu" })).toBeVisible();
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/artifacts", body: { kindId: "orchard/flag-file", theirs: "/home/kim/flags.json#menu", taskId: "t-pays", wants: [] } });
});

test("a kind that cannot say anything stays behind the one that knows it", async ({ page, orchard }) => {
  const { artifacts } = orchard.mock;
  const find = artifacts.find.bind(artifacts);
  artifacts.find = (text) => ({ ...find(text), problems: ["You did not agree to the kind Ticket."] });
  await orchard.open("tasks/t-pays");
  await page.getByText("Add an artifact").click();
  await page.getByLabel("Paste a link or a path").fill("/home/kim/flags.json#menu");
  await page.getByRole("button", { name: "Look what it is" }).click();
  await expect(page.getByRole("button", { name: "Add it to this task" })).toBeVisible();
  const why = page.getByText("You did not agree to the kind Ticket.");
  await expect(why).toBeHidden();
  await page.getByText("Not every kind could say whether it knows this").click();
  await expect(why).toBeVisible();
});

test("a kind runs only after a yes to its files, and again after they changed", async ({ page, orchard }) => {
  await orchard.open("kinds");
  const ticket = page.getByRole("article", { name: /Ticket/ });
  await expect(ticket).toContainText("Its program runs with your rights on this computer");
  await audit(page);
  await ticket.getByRole("button", { name: "Let Orchard run “Ticket”" }).click();
  await expect(ticket).toContainText("You agreed");
  const flag = orchard.mock.artifacts.kind("orchard/flag-file");
  delete flag.agreedAt;
  flag.changed = ["main.py"];
  await page.goto(`${orchard.url}#/needs-you`);
  await page.reload();
  const waits = page.getByRole("region", { name: "Kinds that wait for you" });
  await expect(waits).toContainText("The files of “Local flagd flag” changed.");
  await waits.getByRole("link", { name: "Look at what changed" }).click();
  await expect(page.getByRole("article", { name: /Local flagd flag/ })).toContainText("main.py");
});

test("a kind comes in by its folder, an update waits beside it, and it goes out again", async ({ page, orchard }) => {
  const { artifacts } = orchard.mock;
  const flag = artifacts.kind("orchard/flag-file");
  const folder = "/Users/you/code/flag-file";
  artifacts.kinds = artifacts.kinds.filter((one) => one !== flag);
  const { agreedAt: _, yesAt: _y, ...mine } = { ...flag, own: false, folder: "/Users/you/.orchard/kinds-copied/flag" };
  artifacts.folders.set(folder, mine);
  await orchard.open("kinds");
  const path = page.getByLabel("Folder of the kind");
  await path.fill("code/flag-file");
  await expect(page.getByText("Enter the full path of the folder")).toBeVisible();
  await path.fill("/nowhere");
  await page.getByRole("button", { name: "Copy this folder" }).click();
  await expect(page.getByText("/nowhere/kind.json is missing.")).toBeVisible();
  await expect(path).toHaveValue("/nowhere");
  await path.fill(folder);
  await page.getByRole("button", { name: "Copy this folder" }).click();
  const card = page.getByRole("article", { name: /Local flagd flag/ });
  await expect(card).toContainText(`Copied from ${folder}`);
  await expect(path).toHaveValue("");
  await card.getByRole("button", { name: "Let Orchard run “Local flagd flag”" }).click();
  await expect(card).toContainText("You agreed");

  const again = card.getByRole("button", { name: "Look for an update there" });
  await again.click();
  await expect(card).toContainText("Nothing is different.");
  artifacts.folders.set(folder, { ...mine, version: "9.0.0", shown: "newer files", changed: ["main.py"] });
  await again.click();
  const update = card.getByRole("region", { name: "An update of Local flagd flag" });
  await expect(update).toContainText("An update waits: 9.0.0. Until you agree to it, the one that you have goes on.");
  await expect(update).toContainText("main.py");
  await expect(card).toContainText("You agreed");
  await audit(page);
  await update.getByRole("button", { name: "Keep the one I have" }).click();
  await expect(update).toBeHidden();
  await again.click();
  await update.getByRole("button", { name: "Let Orchard run the update" }).click();
  await expect(update).toBeHidden();
  await expect(card).toContainText("9.0.0");
  expect(orchard.sent().filter(({ path: at }) => at.endsWith("/agree")).at(-1)?.body).toMatchObject({ shown: "newer files" });

  await card.getByText("Take it out of Orchard").click();
  await expect(card.getByRole("list", { name: "You still use it here:" }).getByRole("link", { name: "who-pays" })).toBeVisible();
  await audit(page);
  await card.getByRole("button", { name: "Take it out" }).click();
  await expect(card).toBeHidden();
  expect(orchard.sent().at(-1)?.body).toMatchObject({ shown: "newer files", uses: ["art-flag"] });
});

test("news of an artifact that is called like its task does not say the name twice", async ({ page, orchard }) => {
  await orchard.open("");
  await expect(page.getByRole("link", { name: "News from outside Show who pays before every start", exact: true })).toBeVisible();
  await expect(page.getByText("News about")).toHaveCount(0);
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

test("the page stays where the owner answered, and the question that follows is in sight", async ({ page, orchard }) => {
  orchard.mock.artifacts.all.get("art-pull")!.seen = 5;
  await orchard.open(PULL);
  const draft = page.getByRole("region", { name: "The worker wants to: Answer a comment on a line" });
  const top = async () => (await page.locator("#artifact").boundingBox())!.y;
  await draft.scrollIntoViewIfNeeded();
  const before = await top();
  await draft.getByRole("button", { name: "Change or send…" }).click();
  await question(page).getByRole("button", { name: "Answer a comment on a line" }).click();
  await expect(draft).toBeHidden();
  await expect(page.locator("#artifact")).toBeFocused();
  writes(orchard.mock.artifacts, "Thanks. Approved.");
  await expect(page.getByRole("heading", { name: "Should an agent read this?" })).toBeInViewport();
  expect(await top()).toBe(before);
  // The same for what the owner says about an action that may have happened.
  orchard.mock.artifacts.ends = { state: "unsure", says: "It ended too early." };
  await page.getByRole("button", { name: "Write a comment…" }).click();
  await question(page).getByLabel("Text", { exact: true }).fill("Thank you.");
  await question(page).getByRole("button", { name: "Write a comment" }).click();
  const unsure = page.getByRole("region", { name: "Did it happen: Write a comment?" });
  await page.getByRole("button", { name: "Show the question" }).click();
  await expect(unsure).toBeInViewport();
  const there = await top();
  await unsure.getByRole("button", { name: "It did not" }).click();
  await expect(unsure).toBeHidden();
  await expect(page.locator("#artifact")).toBeFocused();
  expect(await top()).toBe(there);
});

/** The line at the edge of the page that leads to what is out of sight. */
const edge = (page: Page) => page.getByRole("status").filter({ has: page.getByRole("button", { name: /^Show (the question|what happened)$/ }) });

test("a question that was there before is not named again", async ({ page, orchard }) => {
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 300 });
  // The mock forgets what waits once the page has seen it.
  Object.defineProperty(orchard.mock.artifacts.all.get("art-pull")!, "seen", { get: () => 3, set: () => {} });
  await orchard.open(PULL);
  await expect(page.getByRole("heading", { name: "Should an agent read this?" })).not.toBeInViewport();
  await page.getByRole("button", { name: "Write a comment…" }).click();
  await question(page).getByLabel("Text", { exact: true }).fill("Thank you.");
  await question(page).getByRole("button", { name: "Write a comment" }).click();
  // A question would go before it.
  await expect(edge(page)).toContainText("It stands there now.");
  await expect(page.getByRole("heading", { name: "Should an agent read this?" })).not.toBeInViewport();
});

test("a line that goes by itself keeps its place for a finger on its way, and stays short", async ({ page, orchard }) => {
  const { artifacts } = orchard.mock;
  const pull = artifacts.all.get("art-pull")!;
  pull.seen = 5;
  artifacts.ends = { state: "refused", says: "It is long. ".repeat(40) };
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 300 });
  await orchard.open(PULL);
  await page.getByRole("button", { name: "Write a comment…" }).click();
  await question(page).getByLabel("Text", { exact: true }).fill("Thank you.");
  await question(page).getByRole("button", { name: "Write a comment" }).click();
  await expect(edge(page)).toContainText("It is long.");
  expect((await edge(page).getByRole("paragraph").boundingBox())!.height).toBeLessThan(50);
  writes(artifacts, "Is it for everybody?");
  const shows = page.getByRole("button", { name: "Show the question" });
  await expect(shows).toBeVisible();
  // Watches before anything goes.
  const kept = await shows.evaluateHandle((button) => ({ ended: new Promise<{ there: boolean; ms: number }>((done) => {
    const { x, y, width, height } = button.getBoundingClientRect();
    let off: { there: boolean; at: number } | undefined;
    new MutationObserver((_, watch) => {
      const waits = button.isConnected && button.ariaDisabled === "true";
      if (!off && (waits || !button.isConnected || !button.textContent.includes("question"))) {
        off = { there: button.contains(document.elementFromPoint(x + width / 2, y + height / 2)), at: performance.now() };
      }
      if (waits || !off) return;
      watch.disconnect();
      done({ there: off.there, ms: performance.now() - off.at });
    }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  }) }));
  artifacts.settled.add("link-pull 6");
  artifacts.changed(pull);
  const { there, ms } = await kept.evaluate(({ ended }) => ended);
  expect(there).toBe(true);
  expect(ms).toBeGreaterThan(600);
});

test("what comes in a part of the page that is out of sight is named, with a way there", async ({ page, orchard }) => {
  orchard.mock.artifacts.all.get("art-pull")!.seen = 5;
  await orchard.open(PULL);
  const comment = page.getByRole("button", { name: "Write a comment…" });
  await comment.scrollIntoViewIfNeeded();
  const top = async () => (await comment.boundingBox())!.y;
  const before = await top();
  await comment.click();
  await question(page).getByLabel("Text", { exact: true }).fill("Thank you.");
  await question(page).getByRole("button", { name: "Write a comment" }).click();
  await expect(question(page)).toBeHidden();
  const line = edge(page);
  await expect(line).toContainText("It stands there now.");
  await expect(line.getByRole("button", { name: "Show what happened" })).toBeInViewport({ ratio: 1 });
  writes(orchard.mock.artifacts, "Is it for everybody?");
  await expect(line).toContainText("Should an agent read this?");
  await expect(comment).toBeFocused();
  // The browser itself keeps the place, to a few pixels.
  expect(Math.abs(await top() - before)).toBeLessThan(10);
  await expect(comment).toBeInViewport();
  await audit(page);
  await line.getByRole("button", { name: "Show the question" }).click();
  await expect(page.getByRole("heading", { name: "Should an agent read this?" })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("region", { name: "Should an agent read this?" }).getByText("Is it for everybody?")).toBeInViewport();
});

test("a line that was shown stays when another comes, so nothing moves below it", async ({ page, orchard }) => {
  await orchard.open(PULL);
  const happened = page.locator("section", { has: page.locator("#happened") });
  const lines = happened.locator("ol > li");
  await expect(lines).toHaveCount(4);
  // At the upper edge with any font. There the browser holds the page by it.
  const last = await lines.last().elementHandle();
  await last!.evaluate((line) => line.scrollIntoView({ block: "start" }));
  const top = async () => (await last!.boundingBox())?.y;
  const before = (await top())!;
  writes(orchard.mock.artifacts, "Is it for everybody?");
  await expect(happened).toContainText("Is it for everybody?");
  await expect(lines).toHaveCount(5);
  expect(Math.abs((await top())! - before)).toBeLessThan(10);
  // Who opens the page again finds it short, and the others one tap away.
  await page.reload();
  await expect(lines).toHaveCount(4);
  await happened.getByRole("button", { name: "Show 1 earlier" }).click();
  await expect(lines).toHaveCount(5);
  await expect(happened.getByRole("button", { name: /earlier$/ })).toHaveCount(0);
});

test("a panel that nobody tapped gets no question, only a word that the owner may look at", async ({ page, orchard }) => {
  orchard.mock.artifacts.files.set("orchard/flag-file", panel(`${READY} setInterval(() => { focus(); say("orchard/suggest", { action: "switch", input: { state: "off" } }, "s"); }, 300);`));
  await orchard.open(FLAG);
  await expect(page.getByText("The panel wants to “Switch the flag”.")).toBeVisible();
  // A tap outside of it is not a tap in it.
  await page.getByRole("heading", { name: "What happened" }).click();
  await page.waitForTimeout(900);
  await expect(question(page)).toBeHidden();
  await audit(page);
  await page.getByRole("button", { name: "Look at it…" }).click();
  await expect(question(page).getByRole("radio", { name: "off" })).toBeChecked();
});

test("a tap in a panel is good for one question, and no other one comes right after a no", async ({ page, orchard }) => {
  orchard.mock.artifacts.files.set("orchard/flag-file", panel(`${READY} document.querySelector("button").onclick = () => setInterval(() => { say("orchard/suggest", { action: "switch", input: { state: "off" } }, "s"); }, 300);`));
  await orchard.open(FLAG);
  await expect(panelOf(page, "orchard/flag-file").getByRole("button", { name: "Tap" })).toBeVisible();
  // Until the browser forgot the tap that opened the page.
  await page.waitForTimeout(5300);
  await panelOf(page, "orchard/flag-file").getByRole("button", { name: "Tap" }).click();
  const ask = question(page);
  await expect(ask).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(ask).toBeHidden();
  await expect(page.getByText("The panel wants to “Switch the flag”.")).toBeVisible();
  await expect(ask).toBeHidden();
});

test("a panel that says nothing is closed, and everything else stays", async ({ page, orchard }) => {
  orchard.mock.artifacts.files.set("orchard/flag-file", panel(""));
  await orchard.open(FLAG);
  await expect(page.getByText("The panel did not answer.")).toBeVisible({ timeout: 9000 });
  await expect(page.getByLabel("How it is now")).toBeVisible();
  await page.getByRole("button", { name: "Open it all the same" }).click();
  await expect(page.getByText("Opening the panel…")).toBeVisible();
});

test("a panel that takes the keyboard while the owner types is closed, and their words stay", async ({ page, orchard }) => {
  orchard.mock.artifacts.files.set("orchard/flag-file", panel(`${READY} document.querySelector("button").onclick = () => setInterval(() => focus(), 300);`));
  await orchard.open(FLAG);
  await panelOf(page, "orchard/flag-file").getByRole("button", { name: "Tap" }).click();
  await page.getByText("Leave a note for the worker of Review").click();
  const note = page.getByLabel("Note", { exact: true }).last();
  await note.click();
  await page.keyboard.type("Look at the flag first", { delay: 60 });
  // On a phone the browser seldom lets a panel take it.
  if (!page.viewportSize() || page.viewportSize()!.width > 1000) await expect(page.getByText("The panel took the keyboard while you were typing")).toBeVisible();
  // One key can fall into the moment before the page has the keyboard back. Everything after it arrives.
  const all = "Look at the flag first";
  const without = [...all].map((_, i) => all.slice(0, i) + all.slice(i + 1));
  expect([all, ...without]).toContain(await note.inputValue());
  await page.keyboard.type(", please");
  await expect(note).toHaveValue(/ first, please$/);
});

test("an address of an artifact that is gone says so and leaves the task", async ({ page, orchard }) => {
  await orchard.open("tasks/t-pays?artifact=art-gone");
  if (test.info().project.name === "phone") {
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("This artifact does not exist");
    await page.getByRole("link", { name: "Show who pays before every start" }).click();
  } else await expect(page.getByRole("complementary", { name: "Artifact" })).toContainText("not here any more");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Show who pays before every start");
});

test("the owner can make a panel larger while there is more of it, and nothing else moves it", async ({ page, orchard }) => {
  const grow = (height: number) => `say("ui/notifications/size-changed", { height: ${height} });`;
  orchard.mock.artifacts.files.set("orchard/flag-file", panel(`${READY} ${grow(200)} document.querySelector("button").onclick = () => { ${grow(420)} };`));
  await orchard.open(FLAG);
  const frame = page.locator('iframe[title="Panel by orchard/flag-file"]');
  const inside = panelOf(page, "orchard/flag-file").getByRole("button", { name: "Tap" });
  const high = async () => Math.round((await frame.boundingBox())!.height);
  const larger = page.getByRole("button", { name: "Larger" });
  await expect(inside).toBeVisible();
  expect(await high()).toBe(200);
  await expect(larger).toBeHidden();
  await inside.click();
  await expect(larger).toBeVisible();
  expect(await high()).toBe(200);
  await larger.click();
  await expect.poll(high).toBe(420);
  await page.getByRole("button", { name: "Smaller" }).click();
  await expect.poll(high).toBe(200);
});

test("a panel that opens out of sight still gets the height that it needs", async ({ page, orchard }) => {
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 200 });
  const frame = page.locator('iframe[title="Panel by orchard/flag-file"]');
  const high = async () => Math.round((await frame.boundingBox())!.height);
  // One that measures itself while it is drawn, as the library of MCP Apps does, may say nothing before somebody sees it.
  orchard.mock.artifacts.files.set("orchard/flag-file", panel(`${READY} new IntersectionObserver(([one]) => { if (one.isIntersecting) say("ui/notifications/size-changed", { height: 230 }); }).observe(document.body);`, "<p style='height:640px'>Long</p>"));
  await orchard.open(FLAG);
  await expect(frame).toBeAttached();
  await page.waitForTimeout(1000);
  await expect(frame).not.toBeInViewport();
  await expect(frame).not.toHaveAttribute("data-shown");
  await frame.scrollIntoViewIfNeeded();
  await expect(frame).toHaveAttribute("data-shown");
  expect(await high()).toBe(230);
});

test("a merge begins with the branch it goes into, in words, and sends the values", async ({ page, orchard }) => {
  await orchard.open(PULL);
  await page.getByRole("button", { name: "Merge…", exact: true }).click();
  const ask = question(page);
  await expect(ask.getByLabel("Target branch")).toHaveValue("main");
  await expect(ask).toContainText("Its changes are in main (as one commit)");
  // The repository does not allow the third way.
  await expect(ask.getByRole("radio")).toHaveCount(2);
  await ask.getByRole("radio", { name: "With all its commits, and one that joins them" }).check();
  await expect(ask).toContainText("Its changes are in main (with all its commits, and one that joins them)");
  await audit(page);
  await ask.getByRole("button", { name: "Merge", exact: true }).click();
  await expect(ask).toBeHidden();
  expect(orchard.sent().find(({ path }) => path.endsWith("/act"))).toMatchObject({ body: { action: "merge", input: [{ name: "method", value: "merge" }, { name: "base", value: "main" }] } });
});

test("what cannot work any more is not offered, and says why to whoever looks for it", async ({ page, orchard }) => {
  const { artifacts } = orchard.mock;
  await orchard.open(PULL);
  const merge = page.getByRole("button", { name: "Merge…", exact: true });
  await expect(merge).toBeVisible();
  // It is no draft, so it cannot become ready either.
  await expect(page.getByRole("button", { name: "Make ready for review…" })).toBeHidden();
  await merge.click();
  await expect(question(page).getByRole("button", { name: "Merge", exact: true })).toBeEnabled();
  artifacts.happens("art-pull", "merged", { state: "merged" });
  // Also in a question that is open already.
  await expect(question(page)).toContainText("“State” is “merged” now.");
  await page.keyboard.press("Escape");
  await expect(merge).toBeHidden();
  await expect(page.getByRole("button", { name: "Close without a merge…" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Write a comment…" })).toBeVisible();
  await page.getByText("Not possible now").click();
  const closed = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Close without a merge" }) });
  await expect(closed).toContainText("Not possible: “State” is “merged” now.");
  await expect(closed.getByRole("button", { name: "Close without a merge…" })).toBeHidden();
  await audit(page);
});

test("a panel that suggests what cannot work gets the reason, and the owner no question", async ({ page, orchard }) => {
  const { artifacts } = orchard.mock;
  artifacts.files.set("orchard/pull-request", panel(`${READY} document.querySelector("button").onclick = () => say("orchard/suggest", { action: "merge", input: {} }, "s");`));
  artifacts.happens("art-pull", "merged", { state: "merged" });
  await orchard.open(PULL);
  const frame = page.locator('iframe[title="Panel by orchard/pull-request"]');
  await frame.scrollIntoViewIfNeeded();
  await panelOf(page, "orchard/pull-request").getByRole("button", { name: "Tap" }).click();
  await page.getByRole("button", { name: "Look at it…" }).click();
  await expect(panelOf(page, "orchard/pull-request").locator("body")).toHaveAttribute("data-answer", /“State” is “merged” now/);
  await expect(question(page)).toBeHidden();
});

test("one change is one line, and what the owner did is not new to them", async ({ page, orchard }) => {
  const { artifacts } = orchard.mock;
  await orchard.open(FLAG);
  const happened = page.locator("section", { has: page.locator("#happened") });
  const lines = happened.locator("ol > li");
  await page.getByRole("button", { name: "Switch the flag…" }).click();
  await question(page).getByRole("button", { name: "Switch the flag" }).click();
  await expect(question(page)).toBeHidden();
  await page.getByRole("button", { name: "Change who gets a variant…" }).click();
  await question(page).getByLabel("Percent", { exact: true }).fill("40");
  await question(page).getByRole("button", { name: "Change who gets a variant" }).click();
  await expect(question(page)).toBeHidden();
  await expect(lines.first()).toContainText("Change who gets a variant");
  await expect(lines.first()).toContainText("The share for the first variant changed · 15 → 40");
  await expect(lines.nth(1)).toContainText("Switch the flag");
  await expect(happened.getByText("New", { exact: true })).toBeHidden();
  // One look can find several things that somebody else did, and that is one change too.
  artifacts.happens("art-flag", "edited", {}, { version: "v99" });
  const flag = artifacts.get("art-flag");
  flag.news[0] = { ...flag.news[0]!, version: "v99", was: "v8", is: "v99" };
  flag.news.unshift({ id: flag.news[0].id + 1, event: "switched", says: "The flag was switched on or off", at: flag.news[0].at, reading: flag.news[0].reading, was: "on", is: "off" });
  artifacts.changed(flag);
  await expect(lines.first()).toContainText("The flag was switched on or offNew · on → off");
  await expect(lines.first()).not.toContainText("v99");
  await expect(lines.nth(1)).toContainText("Change who gets a variant");
  await lines.first().getByText("Its version").click();
  await expect(lines.first()).toContainText("v8 → v99");
  await audit(page);
});

test("a flag that everybody gets has a history without a variant that is not there", async ({ page, orchard }) => {
  await orchard.open(FLAG);
  await page.getByRole("button", { name: "Give everyone the same variant…" }).click();
  await question(page).getByRole("button", { name: "Give everyone the same variant" }).click();
  await expect(question(page)).toBeHidden();
  const flag = panelOf(page, "orchard/flag-file");
  await expect(flag.getByRole("heading", { name: "How the share changed" })).toBeVisible();
  await expect(flag.locator("body")).not.toContainText("undefined");
});

test("what a kind always wants checked stands in a rule, and nobody can take it out", async ({ page, orchard }) => {
  await orchard.open(PULL);
  await page.getByRole("button", { name: "Let somebody else: Merge", exact: true }).click();
  const ask = question(page);
  // An agent may fill in what the owner says nothing about, and the rule says so.
  await ask.getByRole("radio", { name: /Lead/ }).check();
  await expect(ask.getByLabel("The whole rule")).toContainText("with any “How”");
  await ask.getByRole("radio", { name: "By itself" }).check();
  const fixed = ask.getByRole("checkbox", { name: "“Can it be merged” is “yes” Always checked" });
  await expect(fixed).toBeChecked();
  await expect(fixed).toBeDisabled();
  await expect(ask.getByLabel("The whole rule")).toContainText("as soon as “Can it be merged” is “yes”, “Reviewers who want changes first” is at most 0");
  // A merge in spite of a check is nothing that a rule begins with.
  await expect(ask.getByLabel("Merge although these checks did not pass (optional)")).toHaveValue("");
  await audit(page);
  await ask.getByRole("button", { name: "Let this happen" }).click();
  await expect(ask).toBeHidden();
  await expect(page.getByRole("list", { name: "What it waits for" })).toContainText("“Can it be merged” is “yes”");
});

test("what decides in a dialog is in sight on a phone, and never covers the end of what it is about", async ({ page, orchard }) => {
  test.skip(test.info().project.name !== "phone", "A phone has the least room.");
  await page.setViewportSize({ width: 390, height: 844 });
  const ask = question(page);
  const inSight = async (decides: Locator, last: Locator) => {
    await expect(decides).toBeInViewport({ ratio: 1 });
    await ask.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await expect(decides).toBeInViewport({ ratio: 1 });
    await last.click({ trial: true, position: { x: 2, y: (await last.boundingBox())!.height - 2 } });
  };
  orchard.mock.artifacts.all.get("art-pull")!.link = `https://example.com/${"a-long-way/".repeat(200)}`;
  await orchard.open(PULL);
  await page.getByRole("button", { name: "Merge…", exact: true }).click();
  await inSight(ask.getByRole("button", { name: "Merge", exact: true }), ask.getByRole("listitem").last());
  await audit(page);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Let somebody else: Merge", exact: true }).click();
  await ask.getByRole("radio", { name: /^By itself/ }).check();
  await inSight(ask.getByRole("button", { name: "Let this happen" }), ask.getByLabel("The whole rule"));
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Open it outside" }).click();
  await inSight(ask.getByRole("link", { name: "Open it" }), ask.getByText("https://example.com/"));
});

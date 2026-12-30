// Guards rights, tap, room: a plugin runs only after a yes to it, its account and its closed room
import { attached, offered, roomy } from "../../mock/story.ts";
import type { Account } from "../../src/api/types.ts";
import { about, audit, dock, expect, more, needsYou, standing, test, type Orchard, takes, asksFor, chosen, effortOf, picker, beside } from "./orchard.ts";
import { CANNOT } from "../../mock/fates.ts";

const FULL = "The agent can read and change everything that you can, not only its project.";

/** Its account, as the owner took it. */
function confirmed(orchard: Orchard) {
  const { mock } = orchard;
  const plugin = attach(orchard);
  const theirs = offered();
  Object.assign(plugin, { agreedAt: "2026-12-23T09:00:00Z", yesAt: "2026-12-23T09:00:00Z", accounts: [{ ...theirs, account: "plugin-t3-code", confirmedAt: "2026-12-23T09:30:00Z" }] });
  const account: Account = {
    id: "plugin-t3-code", name: theirs.name, kind: "codex", cannot: CANNOT, available: true, budget: "not_set", starts: "ask", pays: theirs.pays, billed: "plan", reach: FULL, plugin: plugin.id, signedIn: "confirmed-0", confirmedAt: "2026-12-23T09:30:00Z",
    risk: { number: 0, says: "T3 Code can't prove that every program has ended." },
  };
  mock.world.accounts.push(account);
  return { plugin, account };
}

const attach = ({ mock }: Orchard) => {
  const plugin = attached();
  mock.world.plugins.attached.push(plugin);
  return plugin;
};

test("the owner agrees to a plugin, takes its account and accepts how a run on it ends", async ({ page, orchard }) => {
  attach(orchard);
  await orchard.open("accounts");
  const plugin = page.getByRole("article", { name: "t3-code" });
  await expect(plugin).toContainText("It can read and change everything that you can.");
  await expect(plugin).toContainText("/Users/drew/orchard/runners/t3-code/runner.mjs");
  await audit(page);
  await plugin.getByRole("button", { name: "Let Orchard run t3-code" }).click();
  await expect(plugin.getByText("You agreed to it at")).toBeVisible();
  await expect(plugin).toContainText("ORCHARD_PLUGIN_DATA=/Users/drew/.orchard/private/plugins/t3-code node");

  const account = plugin.getByRole("region", { name: "Codex through t3-code" });
  await expect(account).toContainText(FULL);
  await expect(account).toContainText("Only work that you started or approved runs on it.");
  await audit(page);
  await account.getByRole("button", { name: "Use Codex through t3-code" }).click();
  await expect(account).toContainText("You confirmed it at");

  const row = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Codex through t3-code", level: 2 }) });
  await expect(row).toContainText(FULL);
  await row.getByText("Access and billing", { exact: true }).click();
  await expect(row).toContainText("When you tap, or where you approved it beforehand. A project’s Lead never starts by itself on it.");
  await expect(row).toContainText("can't prove that every program it started has ended.");
  await row.getByRole("button", { name: "Accept that for Codex through t3-code" }).click();
  await expect(row).toContainText("You accepted that at");
  await audit(page);
  await row.getByRole("button", { name: "Take that back for Codex through t3-code" }).click();
  await expect(row.getByRole("button", { name: "Accept that for Codex through t3-code" })).toBeVisible();

  const [agree, confirm, accept, back] = orchard.sent();
  expect(agree).toMatchObject({ path: "/api/plugins/t3-code/agree", body: { needs: "n1" } });
  expect(confirm).toMatchObject({ path: "/api/plugins/t3-code/accounts", body: { theirs: "codex-abc", shown: "f1" } });
  expect(accept).toMatchObject({ path: "/api/accounts/plugin-t3-code/risk", body: { accept: true, number: 0 } });
  expect(back!.body).toMatchObject({ accept: false, number: 1 });

  // The same sentence stands at the start, and what the owner has not accepted.
  await page.goto(`${orchard.url}#/tasks/t-logs`);
  const card = page.getByRole("region", { name: "Start Build" });
  await takes(card, /Codex through t3-code/);
  await expect(card).toContainText(FULL);
  await expect(card).toContainText("This one starts. Nothing else starts in this task after it until you accept that on Agents and plans.");
  await dock(page).getByRole("button", { name: "Start with Codex through t3-code" }).click();
  await expect.poll(() => orchard.sent().at(-1)).toMatchObject({ path: "/api/phases/t-logs-build/start", body: { accountId: "plugin-t3-code" } });
});

test("what an agent without a sandbox can reach stands before each start, also where the owner chooses nothing", async ({ page, orchard }) => {
  const { account } = confirmed(orchard);
  const { mock } = orchard;
  account.kept = { at: "2026-12-23T09:40:00Z", why: "T3 Code was restarted." };
  const NOT_YET = "until you accept that on Agents and plans.";
  mock.project("prj-orchard").agent = { accountId: account.id };
  await orchard.open("tasks/t-logs");
  const start = page.getByRole("region", { name: "Start Build" });
  await expect(chosen(start)).toHaveAttribute("aria-expanded", "false");
  for (const words of [FULL, NOT_YET]) await expect(start).toContainText(words);

  await page.goto(`${orchard.url}#/tasks/t-guide?show=design`);
  const approve = page.getByRole("region", { name: /^Approve r/ });
  await expect(chosen(approve)).toHaveAttribute("aria-expanded", "false");
  for (const words of [FULL, NOT_YET]) await expect(approve).toContainText(words);

  const list = mock.proposes();
  for (const { starts } of list.tasks) if (starts) starts.accountId = account.id;
  await page.goto(`${orchard.url}#/projects/prj-orchard/proposal`);
  const starts = page.getByRole("group", { name: `Starts with ${account.name}` });
  for (const words of [FULL, NOT_YET]) await expect(starts).toContainText(words);
  await audit(page);

  const [asks, about] = [mock.request("req-keep")[0], mock.phase("t-aside-build")[0]];
  const [result] = mock.phase("t-late-build");
  for (const { run } of [about, result]) Object.assign(run!, { accountId: account.id, signedIn: account.signedIn });
  await page.goto(`${orchard.url}#/tasks/${asks.taskId}`);
  const main = page.getByRole("main");
  await expect(dock(page).getByRole("button", { name: "Answer and continue" })).toBeVisible();
  for (const words of [FULL, NOT_YET, "Since then: T3 Code was restarted."]) await expect(main).toContainText(words);
  await audit(page);

  await page.goto(`${orchard.url}#/tasks/t-late`);
  await dock(page).getByRole("button", { name: "Ask for changes" }).click();
  for (const words of [FULL, NOT_YET, "Since then: T3 Code was restarted."]) await expect(dock(page)).toContainText(words);
  await audit(page);
});

test("a plugin that changed while the owner reads is not agreed to", async ({ page, orchard }) => {
  const plugin = attach(orchard);
  await orchard.open("accounts");
  await expect(page.getByRole("button", { name: "Let Orchard run t3-code" })).toBeVisible();
  Object.assign(plugin, { needs: "n2", changed: ["Its files are others."] });
  orchard.mock.changed();
  await expect(page.getByRole("status").filter({ hasText: "Changed while you were here:" })).toContainText("what is in its folder");
  await expect(page.getByRole("button", { name: "Let Orchard run t3-code" })).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("button", { name: "I read what changed" }).click();
  await page.getByRole("button", { name: "Let Orchard run t3-code" }).click();
  await expect.poll(() => orchard.sent()[0]?.body).toMatchObject({ needs: "n2" });
});

test("a plugin that holds an agent needs the owner, and says where", async ({ page, orchard }) => {
  const plugin = attach(orchard);
  Object.assign(plugin, { holdsAgent: true, changed: ["Its files are others."] });
  await orchard.open("needs-you");
  const waits = page.getByRole("region", { name: "Plugins that wait for you" });
  await expect(waits).toContainText("The plugin t3-code waits for your agreement.");
  await needsYou(page, 9);
  await audit(page);
  await waits.getByRole("link", { name: "Agents and plans" }).click();
  const card = page.getByRole("article", { name: "t3-code" });
  await expect(card).toContainText("An agent that it started may still be working.");
  await card.getByRole("button", { name: "Let Orchard run t3-code" }).click();
  await expect(card.getByText("You agreed to it at")).toBeVisible();
  await page.goto(`${orchard.url}#/needs-you`);
  await needsYou(page, 8);
});

test("an account that waits for its sign-in shows by itself that it is ready", async ({ page, orchard }) => {
  const plugin = attach(orchard);
  Object.assign(plugin, { agreedAt: "2026-12-23T09:00:00Z", accounts: [{ ...offered(), why: "Orchard is not signed in to T3 Code yet." }] });
  await page.clock.install();
  await orchard.open("accounts");
  const card = page.getByRole("article", { name: "t3-code" });
  const use = card.getByRole("button", { name: "Use Codex through t3-code" });
  await expect(use).toHaveAttribute("aria-disabled", "true");
  // The owner signs in elsewhere, and nothing says so.
  delete plugin.accounts[0]!.why;
  await page.clock.runFor(7000);
  await expect(use).toHaveAttribute("aria-disabled", "false");
});

test("the page does not ask on and on about an account that only waits for Orchard", async ({ page, orchard }) => {
  const plugin = attach(orchard);
  const waiting = { ...roomy(), account: "plugin-t3-code", confirmedAt: "2026-12-23T09:30:00Z", why: "Orchard cannot start an agent in a closed room yet." };
  Object.assign(plugin, { agreedAt: "2026-12-23T09:00:00Z", accounts: [waiting] });
  let asked = 0;
  page.on("request", (request) => { if (new URL(request.url()).pathname === "/api/plugins") asked++; });
  await page.clock.install();
  await orchard.open("accounts");
  await expect(page.getByRole("region", { name: "Codex through t3-code" })).toContainText(waiting.why);
  // Whatever it asked for until then is counted.
  const later = async (time: number) => {
    await page.clock.runFor(time);
    await page.evaluate(() => fetch("/api/accounts"));
    return asked;
  };
  // It may read everything once more after it has opened.
  const before = await later(1000);
  expect(before).toBeGreaterThan(0);
  expect(await later(25_000)).toBe(before);
  // Signed out, the owner can do something about it elsewhere, and nobody tells the page.
  plugin.accounts = [{ ...waiting, why: "Orchard is not signed in to T3 Code yet." }];
  orchard.mock.changed();
  await expect(page.getByRole("region", { name: "Codex through t3-code" })).toContainText("not signed in");
  const then = asked;
  await page.clock.runFor(7000);
  await expect.poll(() => asked).toBeGreaterThan(then);
});

test("a plugin that is broken or missing says what to do, also if nobody can read about it", async ({ page, orchard }) => {
  const plugin = attach(orchard);
  Object.assign(plugin, { holdsAgent: true, changed: ["Its files are others."], blocked: "It needs the program node, which is not on Orchard's PATH." });
  orchard.mock.world.plugins.missing.push({ id: "workshop", name: "workshop", folder: "/Users/drew/workshop" });
  await orchard.open("accounts");
  const card = page.getByRole("article", { name: "t3-code" });
  await expect(card).toContainText("which is not on Orchard's PATH.");
  await expect(card.getByRole("button", { name: "Let Orchard run t3-code" })).toHaveAccessibleDescription("Not possible yet. The reason is above.");
  await expect(page.getByRole("article", { name: "workshop" })).toContainText("--runner /Users/drew/workshop");
  await audit(page);
  await page.goto(`${orchard.url}#/needs-you`);
  const waits = page.getByRole("region", { name: "Plugins that wait for you" });
  await expect(waits).toContainText("The plugin t3-code waits for you.");
  await expect(waits).toContainText("The plugin workshop is missing.");
  await expect(waits).toContainText("stop the agent in the product itself");
  await page.route("**/api/plugins", (route) => route.fulfill({ status: 500, json: { error: "failed", message: "It cannot be read." } }));
  await page.reload();
  await expect(waits).toContainText("plugins wait for you.");
  await expect(waits.getByRole("link", { name: "Agents and plans" })).toBeVisible();
});

test("an accepted risk that somebody changes meanwhile turns no button round unseen", async ({ page, orchard }) => {
  const { account } = confirmed(orchard);
  await orchard.open("accounts");
  const accept = page.getByRole("button", { name: "Accept that for Codex through t3-code" });
  await expect(accept).toBeVisible();
  Object.assign(account.risk!, { number: 1, acceptedAt: "2026-12-23T10:00:00Z" });
  orchard.mock.changed();
  await expect(page.getByRole("status").filter({ hasText: "Changed while you were here:" })).toContainText("whether you accepted it");
  await expect(accept).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("button", { name: "I read what changed" }).click();
  await page.getByRole("button", { name: "Take that back for Codex through t3-code" }).click();
  await expect.poll(() => orchard.sent()[0]?.body).toMatchObject({ accept: false, number: 1 });
});

test("the owner looks for an agent that nobody noted, and says so about exactly that run", async ({ page, orchard }) => {
  const { account } = confirmed(orchard);
  account.lost = { phaseId: "p7", generation: 2, says: "The start of Build of \"Quiet hours\" broke off, and the plugin never showed its agent at work." };
  await orchard.open("accounts");
  const row = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Codex through t3-code", level: 2 }) });
  await expect(row).toContainText("An agent may still be working");
  await expect(row).toContainText("The start of Build of \"Quiet hours\" broke off");
  await audit(page);
  const looked = row.getByRole("button", { name: "I looked, and no agent of Codex through t3-code works there" });
  // Another one waits by now, and nobody has looked for that.
  account.lost = { ...account.lost, generation: 3 };
  orchard.mock.changed();
  await expect(looked).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("button", { name: "I read what changed" }).click();
  await looked.click();
  await expect(row).not.toContainText("An agent may still be working");
  expect(orchard.sent()).toMatchObject([{ path: "/api/accounts/plugin-t3-code/lost", body: { run: { phaseId: "p7", generation: 3 } } }]);
  await expect(row.getByRole("button", { name: "Accept that for Codex through t3-code" })).toBeVisible();
});

test("an account that is confirmed again asks again about the risk", async ({ page, orchard }) => {
  const { plugin, account } = confirmed(orchard);
  Object.assign(plugin.accounts[0]!, { changed: "Since you confirmed this account, this has changed: who pays.", shown: "f2" });
  Object.assign(account.risk!, { number: 1, acceptedAt: "2026-12-23T10:00:00Z" });
  await orchard.open("accounts");
  await expect(page.getByRole("button", { name: "Take that back for Codex through t3-code" })).toBeVisible();
  await page.getByRole("button", { name: "Go on using Codex through t3-code" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Changed while you were here:" })).toContainText("whether you accepted it");
  await page.getByRole("button", { name: "I read what changed" }).click();
  await page.getByRole("button", { name: "Accept that for Codex through t3-code" }).click();
  await expect.poll(() => orchard.sent()[1]?.body).toMatchObject({ accept: true, number: 2 });
});

/** A phase, the Lead of Orchard and a thread work on it. */
function working({ mock }: Orchard) {
  const [review, task] = mock.phase("t-pays-review");
  const { lead, name } = mock.project(task.projectId);
  for (const run of [review.run!, lead!.run!]) run.accountId = "plugin-t3-code";
  const { id } = mock.threads.start({ text: "Why is it slow?\nIt was fast.", accountId: "plugin-t3-code" });
  return { review, task, name, thread: id };
}

test("the owner takes back an account of a plugin, and reads which agents end with it", async ({ page, orchard }) => {
  const { account } = confirmed(orchard);
  const { review, task, name, thread } = working(orchard);
  await orchard.open("accounts");
  const row = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: account.name, level: 2 }) });
  await row.getByRole("button", { name: `Take back your yes to ${account.name}` }).click();
  const ask = page.getByRole("region", { name: `Take back your yes to ${account.name}?` });
  await expect(ask.getByRole("heading")).toBeFocused();
  await expect(ask).toContainText("3 are at work there now, and Orchard ends them:");
  await expect(ask).toContainText(`Review of ${task.title}`);
  await expect(ask).toContainText(`The Lead of ${name}`);
  await expect(ask).toContainText("The thread Why is it slow?");
  await expect(ask.getByRole("link", { name: "Why is it slow?" })).toHaveAttribute("href", `#/threads/${thread}`);
  await expect(ask).toContainText("Only the plugin can stop an agent. If it does not answer, or something in its folder has changed, the agent may work on");
  await audit(page);

  // Another one begins there while the owner reads.
  const [late] = orchard.mock.phase("t-late-build");
  Object.assign(late, { status: "working", run: { ...late.run!, accountId: account.id } });
  delete late.run!.endedAt;
  orchard.mock.changed();
  const back = ask.getByRole("button", { name: "Take it back and end them" });
  await expect(ask.getByRole("status").filter({ hasText: "Changed while you were here:" })).toContainText("who is at work there");
  await expect(back).toHaveAttribute("aria-disabled", "true");
  await ask.getByRole("button", { name: "I read what changed" }).click();
  await expect(ask).toContainText("4 are at work there now");
  await back.click();

  await expect(page.getByRole("heading", { name: account.name, level: 2 })).toBeFocused();
  const [{ path, body }] = orchard.sent() as [{ path: string; body: Record<string, unknown> }];
  expect(path).toBe("/api/accounts/plugin-t3-code/take-back");
  expect(body).toMatchObject({ at: "2026-12-23T09:30:00Z" });
  expect(body.stops).toHaveLength(4);
  await expect(ask).toHaveCount(0);
  await expect(row).toContainText("You took back your yes to this account. Nothing starts on it before you confirm it again");
  await expect(row).not.toContainText("What it can reach");
  await expect(row.getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("main")).not.toContainText(/stopped/i);
  // It is as new, and all of it stands there again.
  const offers = page.getByRole("region", { name: account.name });
  await expect(offers).toContainText(FULL);
  await expect(offers.getByRole("button", { name: `Use ${account.name}` })).toBeVisible();
  await audit(page);

  // The plugin has not said yet that nothing of it is left.
  await page.goto(`${orchard.url}#/tasks/${task.id}`);
  const card = page.getByRole("region", { name: "Continue Review" });
  await expect(card).toContainText("The last worker was told to stop");
  await expect(card).toContainText("Orchard ends this run, because you took back your yes to its account.");
  await expect(card).toContainText("Orchard has not confirmed yet that the last worker stopped.");
  await audit(page);
  delete review.run!.closing;
  delete review.handoffBlocked;
  orchard.mock.changed([task.id]);
  await expect(standing(page)).toContainText("Stopped");
  await expect(card).toContainText("The last worker was stopped");
});

test("the owner takes back a plugin that has changed, with its account, and says yes to all of it again", async ({ page, orchard }) => {
  const { plugin, account } = confirmed(orchard);
  // It does not run now, and would again if somebody undid the change.
  delete plugin.agreedAt;
  Object.assign(plugin, { changed: ["Its files are others."], accounts: [] });
  await orchard.open("accounts");
  const card = page.getByRole("article", { name: "t3-code" });
  await expect(card).toContainText("That yes counts again if the plugin comes back unchanged.");
  await card.getByRole("button", { name: "Take back your yes to t3-code" }).click();
  const ask = card.getByRole("region", { name: "Take back your yes to t3-code?" });
  await expect(ask).toContainText("Nothing is at work there now.");
  await expect(ask).toContainText("Orchard does not run it for anything else than to end what works there.");
  await ask.getByRole("button", { name: "Not now" }).click();
  await expect(card.getByRole("button", { name: "Take back your yes to t3-code" })).toBeFocused();
  expect(orchard.sent()).toEqual([]);
  await card.getByRole("button", { name: "Take back your yes to t3-code" }).click();
  await ask.getByRole("button", { name: "Take it back", exact: true }).click();
  await expect(card.getByRole("heading", { level: 3 })).toBeFocused();
  expect(orchard.sent()[0]).toMatchObject({ path: "/api/plugins/t3-code/take-back", body: { at: "2026-12-23T09:00:00Z", stops: [] } });
  await expect(card).not.toContainText("It is not what you agreed to before");
  await expect(card.getByRole("button", { name: /Take back/ })).toHaveCount(0);
  const row = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: account.name, level: 2 }) });
  await expect(row).toContainText("You took back your yes to the plugin t3-code. Agree to it again on the Agents and plans page first, and then confirm this account again.");
  await audit(page);

  await card.getByRole("button", { name: "Let Orchard run t3-code" }).click();
  await expect(card.getByRole("button", { name: "Take back your yes to t3-code" })).toBeVisible();
  await expect(row).toContainText("You took back your yes to this account.");
  await card.getByRole("button", { name: `Use ${account.name}` }).click();
  await expect(row.getByRole("button", { name: `Take back your yes to ${account.name}` })).toBeVisible();
});

test("a yes that was taken back on another device is not taken back twice", async ({ page, orchard }) => {
  const { account } = confirmed(orchard);
  await orchard.open("accounts");
  const open = page.getByRole("button", { name: `Take back your yes to ${account.name}` });
  await open.click();
  const ask = page.getByRole("region", { name: `Take back your yes to ${account.name}?` });
  await expect(ask.getByRole("heading")).toBeFocused();
  await expect(ask.getByRole("button", { name: "Take it back" })).toHaveAttribute("aria-disabled", "false");
  orchard.mock.takeBack("accounts", account.id, { at: "2026-12-23T09:30:00Z", stops: [] });
  await expect(ask).toHaveCount(0);
  await expect(page.getByRole("heading", { name: account.name, level: 2 })).toBeFocused();

  // And one that the owner gave again meanwhile is another yes.
  await page.getByRole("button", { name: `Use ${account.name}` }).click();
  await open.click();
  await expect(ask.getByRole("button", { name: "Take it back" })).toHaveAttribute("aria-disabled", "false");
  orchard.mock.world.accounts.find((one) => one.id === account.id)!.confirmedAt = "2026-12-24T09:00:00Z";
  await ask.getByRole("button", { name: "Take it back" }).click();
  await expect(ask).toContainText("or said yes again since");
  await expect(page.getByRole("status").filter({ hasText: "Changed while you were here:" })).toContainText("your yes");
});

test("a start is for the confirmation of the account that was on screen", async ({ page, orchard }) => {
  const { account } = confirmed(orchard);
  account.risk!.acceptedAt = "2026-12-23T10:00:00Z";
  await orchard.open("tasks/t-logs");
  const card = page.getByRole("region", { name: "Start Build" });
  await takes(card, /Codex through t3-code/);
  const go = dock(page).getByRole("button", { name: "Start with Codex through t3-code" });
  // The owner confirms it again on another device, and this page has not heard of it yet.
  account.signedIn = "confirmed-1";
  await go.click();
  await expect(page.getByRole("main")).toContainText("You confirmed this account again since this page showed it.");
  expect(orchard.sent()[0]?.body).toMatchObject({ accountId: account.id, signedIn: "confirmed-0" });
  orchard.mock.changed();
  await expect(page.getByRole("status").filter({ hasText: "Changed while you were here:" })).toContainText("what you confirmed about Codex through t3-code");
  await page.getByRole("button", { name: "I read what changed" }).click();
  await go.click();
  await expect.poll(() => orchard.sent()[1]?.body).toMatchObject({ signedIn: "confirmed-1" });
});

test("a list of a plugin that leaves models out helps, and another name still goes through", async ({ page, orchard }) => {
  const { account } = confirmed(orchard);
  account.risk!.acceptedAt = "2026-12-23T10:00:00Z";
  orchard.mock.offers.set(account.id, [
    { name: "gpt-large", title: "<b>Large</b>", efforts: ["low", "high"] }, { name: "gpt-plain", efforts: [] },
  ]);
  orchard.mock.cutBy.set(account.id, "T3 Code");
  await orchard.open("tasks/t-logs");
  const card = page.getByRole("region", { name: "Start Build" });
  await asksFor(card, "<b>Large</b>", "high");
  await expect(chosen(card)).toHaveAccessibleName("Agent and model: Codex through t3-code · <b>Large</b> · high");
  await expect(card).toContainText("ChatGPT plan, as its plugin says");
  const open = await picker(card);
  await expect(open).toContainText("T3 Code does not list all models. Search for the name of another one.");
  const efforts = open.getByRole("radiogroup", { name: "Effort" });
  await expect(efforts.getByRole("radio", { name: "medium" })).toHaveCount(0);
  await audit(page);
  await open.getByRole("searchbox").fill("gpt-older");
  await open.getByRole("button", { name: "Ask Codex through t3-code for “gpt-older”" }).click();
  await expect(open).toHaveCount(0);
  // Nobody knows what this one has, so the list of the others does not limit it.
  await picker(card);
  await expect(open).toContainText("Effort (unconfirmed)");
  await effortOf(card, "medium");
  await dock(page).getByRole("button", { name: "Start with Codex through t3-code" }).click();
  await expect.poll(() => orchard.sent()[0]?.body.asks).toEqual({ model: "gpt-older", effort: "medium" });

  await orchard.open("accounts");
  const row = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Codex through t3-code", exact: true }) });
  await row.getByText("Models").click();
  await expect(page.getByRole("main")).toContainText("T3 Code does not list all models. You can search for another name there.");
});

test("a start notices that the owner took a risk back", async ({ page, orchard }) => {
  const { account } = confirmed(orchard);
  Object.assign(account.risk!, { number: 1, acceptedAt: "2026-12-23T10:00:00Z" });
  await orchard.open("tasks/t-logs");
  const card = page.getByRole("region", { name: "Start Build" });
  await takes(card, /Codex through t3-code/);
  account.risk = { number: 2, says: account.risk!.says };
  orchard.mock.changed();
  await expect(dock(page).getByRole("button", { name: "Start with Codex through t3-code" })).toHaveAttribute("aria-disabled", "true");

  // The owner's yes to the design also counts there, for exactly this account.
  const offer = await more(page, "Let phases start by themselves…");
  await takes(offer, /Codex through t3-code/);
  await expect(offer).toContainText(FULL);
  await expect(page.getByRole("button", { name: "Let them start by themselves" })).toHaveAttribute("aria-disabled", "false");
});

test("a Lead through a plugin says what it can reach, where it is chosen and where it is asked", async ({ page, orchard }) => {
  confirmed(orchard);
  await orchard.open("projects/prj-pack/settings/lead");
  await page.getByRole("button", { name: "Change the Lead" }).click();
  await takes(page, /Codex through t3-code/);
  await expect(page.getByRole("main")).toContainText(FULL);
  await expect(page.getByRole("main")).toContainText("The Lead starts this time, but not again until you accept that on Agents and plans.");
  await audit(page);
  orchard.mock.project(orchard.mock.task("t-council").projectId).lead!.accountId = "plugin-t3-code";
  orchard.mock.changed();
  await page.goto(`${orchard.url}#/tasks/t-council`);
  await page.getByText("Ask the Lead instead").click();
  await expect(page.getByRole("button", { name: "Ask the Lead", exact: true })).toBeVisible();
  await expect(page.getByRole("main")).toContainText(FULL);
});

test("what the program in a closed room printed is folded away, and open at once when the run failed", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [phase] = mock.phase("t-drafts-build");
  const lines = mock.world.logs.get(phase.id)!;
  const last = lines.at(-1)!;
  lines.push({ ...last, n: last.n + 1, kind: "room", text: "Connected as orchard-c8b79fe7" }, { ...last, n: last.n + 2, text: "The worker ended." });
  phase.run!.ending = "finished";
  await orchard.open("tasks/t-drafts");
  await page.getByRole("link", { name: /Thread$/ }).first().click();
  const title = page.getByText("What the program in the closed room printed (1 line)");
  const line = page.getByText("Connected as orchard-c8b79fe7");
  await expect(title).toBeVisible();
  await expect(line).toBeHidden();
  await page.getByRole("log").getByText(/^Worked/).click();
  await expect(page.getByText("The worker ended.", { exact: true })).toBeVisible();
  await title.click();
  await expect(line).toBeVisible();
  await audit(page);
  phase.run!.ending = "failed";
  await page.reload();
  await expect(line).toBeVisible();
});

// More than the page shows at first, and more than it gets at once.
for (const many of [300, 1200]) test(`a problem before ${many} lines of the closed room is on screen, and the room unfolds`, async ({ page, orchard }) => {
  const { mock } = orchard;
  const [phase] = mock.phase("t-drafts-build");
  const { at } = mock.world.logs.get(phase.id)![0]!;
  const room = Array.from({ length: many }, (_, i) => ({ n: i + 2, run: 1, at, kind: "room" as const, text: `Connected ${i + 1}.` }));
  mock.world.logs.set(phase.id, [{ n: 1, run: 1, at, kind: "problem", text: "It lost some lines." }, ...room]);
  phase.run!.ending = "finished";
  await orchard.open("tasks/t-drafts");
  await page.getByRole("link", { name: /Thread$/ }).first().click();
  const log = beside(page, "Thread");
  await expect(log.getByText("It lost some lines.")).toBeInViewport();
  await log.getByText(/^What the program in the closed room printed/).click();
  await expect(log.getByText(`Connected ${many}.`)).toBeAttached();
  await expect(log.getByText("Connected 1.", { exact: false }).first()).toBeAttached();
});

test("a run says which model worked, in the details and among the workers so far", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [review, task] = mock.phase("t-pays-review");
  const main = page.getByRole("main");
  await orchard.open("tasks/t-pays");
  const agent = (await about(page)).getByRole("definition").filter({ hasText: /^Claude Code/ });
  // Nobody chose or named one.
  await expect(agent).toHaveText("Claude Code");
  const models = (...named: [string, boolean][]) => {
    review.run!.models = named.map(([name, answered]) => ({ name, answered }));
    mock.changed([task.id]);
  };
  models();
  await expect(agent).toContainText("Model not known");
  models(["gpt-one", false]);
  await expect(agent).toContainText("Asked for the model gpt-one. Nobody said which one answered");
  models(["gpt-one", false], ["gpt-one", true], ["gpt-two", true]);
  await expect(agent).toContainText("Model: gpt-one, then gpt-two");
  models(["gpt-one", false], ["<b>gpt-two</b>", true]);
  await expect(agent).toContainText("Asked for the model gpt-one, but <b>gpt-two</b> answered");
  await audit(page);
  // A tool of Orchard's own that does not say it.
  delete review.run!.models;
  review.run!.asks = { model: "gpt-one" };
  mock.changed([task.id]);
  await expect(agent).toContainText("Asked for the model gpt-one. Nobody said which one answered");

  const [build] = mock.phase("t-late-build");
  build.run!.models = [{ name: "gpt-one", answered: true }];
  await page.goto(`${orchard.url}#/tasks/t-late`);
  await main.getByText("Details", { exact: true }).click();
  await expect(main.getByRole("definition").filter({ hasText: /^Codex/ })).toContainText("Model: gpt-one");
  await expect(main.getByRole("heading", { name: "2 workers so far" })).toBeVisible();
  await expect(main.getByRole("listitem").filter({ hasText: "Worker 2" })).toContainText("Model: gpt-one.");
  await audit(page);
});

test("the owner reads all that is in the closed room of an agent before they confirm it", async ({ page, orchard }) => {
  const plugin = attach(orchard);
  Object.assign(plugin, { agreedAt: "2026-12-23T09:00:00Z", accounts: [roomy()] });
  await orchard.open("accounts");
  const account = page.getByRole("region", { name: "Codex through t3-code" });
  const room = account.getByRole("region", { name: "Its closed room" });
  await expect(room).toContainText("/opt/agent/bin/host --server https://agents.example.com");
  const beside = (text: string) => room.getByRole("listitem").filter({ hasText: text });
  await expect(beside("/home/drew/.codex/auth.json")).toContainText("Your sign-in to Codex is in here. The agent can read all of it, also the part that renews it.");
  await expect(beside("agents.example.com:443")).toContainText("This server is in your own network.");
  await expect(beside("chatgpt.com:443")).toContainText("This server is on the internet.");
  await expect(room).toContainText("Whoever runs one of these servers can steer the program in this room.");
  await expect(room).toContainText("if you may use this account there");
  await expect(room.getByRole("link")).toHaveCount(0);
  await expect(room).toContainText("A program that listens in one of these folders can be reached too. Orchard compares the paths, not what is in them.");
  await expect(account).toContainText("The plugin fills the agent's home folder. Orchard does not check what it puts there.");
  await expect(account).toContainText("It rests while Orchard runs without this plugin.");
  await expect(account).not.toContainText(FULL);
  await audit(page);

  // Orchard was started with a proxy for these rooms, while the owner still reads.
  const now = roomy();
  const [near, far] = now.room!.servers;
  near!.place = "This server is in your own network. Orchard connects to it directly, and not through your proxy.";
  far!.place = "Through your proxy proxy.example:3128. The proxy decides where this name leads.";
  const decides = "The proxy decides where such a name leads, also to a server inside your company, and Orchard cannot check or prevent that.";
  now.room!.warnings.splice(1, 0, `Your proxy proxy.example:3128 is a computer in your own network that passes your connections on. Through it go the connections to chatgpt.com:443. ${decides} If this proxy opens encrypted connections, its operator can read your token and work, change replies and steer the agent. Orchard cannot tell whether it does this.`);
  plugin.accounts = [{ ...now, shown: "r2" }];
  orchard.mock.changed();
  const use = account.getByRole("button", { name: "Use Codex through t3-code" });
  await expect(page.getByRole("status").filter({ hasText: "Changed while you were here:" })).toContainText("its closed room");
  await expect(use).toHaveAttribute("aria-disabled", "true");
  await expect(beside("agents.example.com:443")).toContainText("Orchard connects to it directly, and not through your proxy.");
  await expect(beside("chatgpt.com:443")).toContainText("Through your proxy proxy.example:3128.");
  await expect(room).toContainText(decides);
  await audit(page);
  await page.getByRole("button", { name: "I read what changed" }).click();
  await use.click();
  await expect.poll(() => orchard.sent()[0]?.body).toMatchObject({ theirs: "codex-abc", shown: "r2" });

  // It is confirmed, and nobody is told that work can start.
  await expect(account).toContainText("You confirmed it at");
  await expect(account).toContainText("Orchard cannot start an agent in a closed room yet.");
  await expect(page.getByRole("main")).not.toContainText("Choose it when you start a phase");
  await audit(page);
});

test("a computer that gives no closed room says so in one sentence, and nobody can confirm it", async ({ page, orchard }) => {
  const plugin = attach(orchard);
  const { room: _, ...account } = roomy();
  Object.assign(plugin, { agreedAt: "2026-12-23T09:00:00Z", accounts: [{ ...account, why: "Orchard cannot give an agent a closed room: that needs Linux with bubblewrap." }] });
  await orchard.open("accounts");
  const shown = page.getByRole("region", { name: "Codex through t3-code" });
  await expect(shown).toContainText("that needs Linux with bubblewrap.");
  await expect(shown.getByRole("region", { name: "Its closed room" })).toHaveCount(0);
  await expect(shown.getByRole("button", { name: "Use Codex through t3-code" })).toHaveAttribute("aria-disabled", "true");
  await audit(page);
});

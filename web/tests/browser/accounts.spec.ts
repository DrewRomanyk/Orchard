// Guards rights, tap: an account that is paid by use starts only after a yes, and a run that a plugin left is over only after one
import type { Account, LeftOf } from "../../src/api/types.ts";
import { audit, dock, expect, picker, test, takes } from "./orchard.ts";
import { CANNOT } from "../../mock/fates.ts";

const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();

test("the page says how to pay by use, and an account that is gone only says that", async ({ page, orchard }) => {
  const why = "It was not among your accounts when Orchard started.";
  orchard.mock.world.accounts.push({
    id: "by-use-0123456789ab", name: "Old work", kind: "codex", cannot: CANNOT, available: false, why, budget: "not_set", starts: "ask", pays: "", billed: "by_use", reach: "",
    runsAs: "Orchard cannot tell who is signed in to Old work, so it runs as whoever that is then.",
  });
  await orchard.open("accounts");
  await page.getByText("Details", { exact: true }).click();
  await expect(page.getByText("target/release/orchard account add")).toBeVisible();
  await expect(page.getByText(/in Orchard’s own folder, then restart Orchard/)).toBeVisible();
  const gone = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Old work" }) });
  await expect(gone).toContainText(why);
  await expect(gone).not.toContainText(/Billing|Access/);
  await expect(gone).not.toContainText("it runs as");
  await expect(gone.getByRole("button", { name: "Allow without a limit" })).toHaveCount(0);
  await expect(gone).toContainText("Paid by use");
  await expect(gone.getByText("Access and automatic starts")).toHaveCount(0);
  await audit(page);
});

test("an account shows its name, access and any charge or uncertainty before consent", async ({ page, orchard }) => {
  orchard.mock.world.accounts.push({
    id: "by-use-0123456789ab", name: "Work", kind: "claude", cannot: CANNOT, available: true, budget: "not_set", starts: "ask", byUse: { mark: "m1", number: 0 },
    pays: "By use, whoever gets the bill of https://gateway.example.", billed: "by_use", reach: "Its own copy of the repository.",
  });
  await orchard.open("accounts");
  const row = (name: string) => page.getByRole("listitem").filter({ has: page.getByRole("heading", { name, exact: true }) });
  await expect(row("Codex").getByRole("heading", { name: "Codex", exact: true })).toBeVisible();
  await expect(page.getByRole("main")).not.toContainText(/Who pays|Can reach|Would pay|Agents run with tools|ChatGPT plan/);
  await expect(row("Antigravity")).toContainText("Extra credits stay off.");
  await expect(row("Work")).toContainText(/^Work\s*Paid by use/);
  // Who gets the bill, and where that account leads, stand in front of the yes to it. Of a plan both are one tap away.
  await expect(row("Work")).toContainText("BillingBy use, whoever gets the bill of https://gateway.example.");
  await expect(row("Codex")).not.toContainText("No network");
  await row("Codex").getByText("Access and automatic starts", { exact: true }).click();
  for (const words of ["AccessOnly the folder", "No network", "Only if the project allows it."]) await expect(row("Codex")).toContainText(words);
  await expect(row("Work")).toContainText("AccessIts own copy of the repository.");
  await expect(row("Codex")).not.toContainText(/Who pays|Can reach|Each run uses its limits/);
  Object.assign(orchard.mock.world.accounts.find(({ id }) => id === "acc-claude")!, { billed: "unknown", budget: "not_set" });
  orchard.mock.changed();
  await expect(row("Claude Code")).toContainText(/^Claude Code\s*Billing unknown/);
  await expect(row("Claude Code")).toContainText("AccessOnly the folder");
  await expect(row("Claude Code")).not.toContainText(/Would pay|Your Claude plan/);
  await audit(page);
});

test("the first answer of a tool holds back no choice of the budget, and another payer does", async ({ page, orchard }) => {
  const { mock } = orchard;
  const codex = mock.world.accounts.find(({ id }) => id === "acc-codex")!;
  Object.assign(codex, { billed: "unknown", budget: "no_limit" });
  await orchard.open("accounts");
  const row = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Codex", exact: true }) });
  const off = row.getByRole("button", { name: "Turn off automatic starts" });
  await expect(row).toContainText("Billing unknown");
  await expect(off).toBeEnabled();
  codex.billed = "plan";
  mock.changed();
  await expect(row).not.toContainText("Billing unknown");
  await expect(row.getByRole("heading", { name: "Codex", exact: true })).toBeVisible();
  await expect(off).toBeEnabled();
  Object.assign(codex, { billed: "by_use", pays: "By use, with a key." });
  mock.changed();
  await expect(row).toContainText("billing");
  await expect(off).toHaveAttribute("aria-disabled", "true");
  await row.getByRole("button", { name: "I read what changed" }).click();
  await expect(off).toBeEnabled();
  expect(orchard.sent()).toEqual([]);
});

test("an account that is paid by use starts by itself only after the owner allowed that, and says what is missing", async ({ page, orchard }) => {
  const account: Account = {
    id: "by-use-0123456789ab", name: "Work", kind: "claude", cannot: CANNOT, available: true, budget: "not_set", starts: "ask", byUse: { mark: "m1", number: 0 },
    pays: "By use, whoever gets the bill of https://gateway.example.", billed: "by_use", reach: "Its own copy of the repository.",
  };
  orchard.mock.world.accounts.push(account);
  await orchard.open("accounts");
  const row = (name: string) => page.getByRole("listitem").filter({ has: page.getByRole("heading", { name, exact: true }) });
  const work = row("Work");
  await expect(work).toContainText("Each run costs money, and Orchard does not count it.");
  await expect(work).toContainText("Nothing would start by itself yet, because you did not allow this account without a limit.");
  await expect(row("Claude Code").getByRole("button", { name: "Let it start by itself" })).toHaveCount(0);
  await expect(row("Codex").getByRole("button", { name: "Ask me first again" })).toHaveCount(0);
  await audit(page);

  // Other settings than those on screen: the owner reads first.
  account.byUse = { mark: "m2", number: 1 };
  orchard.mock.changed();
  await expect(work).toContainText("the settings of the account");
  await page.reload();
  await work.getByRole("button", { name: "Let it start by itself" }).click();
  await expect(work).toContainText("You let this account start by itself.");
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/accounts/by-use-0123456789ab/starts", body: { starts: "balanced", byUse: { mark: "m2", number: 1 } } });
  await expect(work).toContainText("Nothing starts by itself yet");
  await work.getByRole("button", { name: "Allow without a limit" }).click();
  await expect(work).not.toContainText("Nothing starts by itself yet");
  await work.getByRole("button", { name: "Ask me first again" }).click();
  await expect(work).toContainText("This account asks you first.");

  // The project's own yes can be given before, and says what else it needs.
  await orchard.open("projects/prj-pack/settings/lead");
  await page.getByRole("button", { name: "Change the Lead" }).click();
  await takes(page.getByRole("region", { name: "Project Lead" }), /Work/);
  await page.getByRole("checkbox", { name: "A worker’s question may start the Lead" }).check();
  await expect(page.getByText("This account asks you first, so the Lead will not start by itself until you allow that for the account too.")).toBeVisible();
  await audit(page);
  await page.getByRole("button", { name: "Save and let questions start it" }).click();
  const lead = page.getByRole("region", { name: "Project Lead" });
  await expect(lead).toContainText("Only when you tap, until you allow it for the account too");
  await expect(lead).not.toContainText("By itself, when a worker asks");
  account.starts = "balanced";
  orchard.mock.changed();
  await expect(lead).toContainText("By itself, when a worker asks");
});

test("the tap that allows an account names the approved work that it starts, and nothing that came later", async ({ page, orchard }) => {
  const { mock } = orchard;
  const approve = (id: string) => {
    const task = mock.task(id);
    const [first, ...later] = task.phaseDetails;
    Object.assign(first!, { status: "ready", baseCommit: "a4576e12c3d4" });
    delete first!.run;
    delete first!.blockedBy;
    for (const phase of later) phase.status = "blocked";
    task.requests = [];
    task.startsItself = { number: 1, accountId: "acc-claude", phaseIds: [first!.id], by: "Drew", at: "2026-12-21T09:00:00Z", holds: true, tries: 0, triesUsed: 0, says: "" };
    mock.changed([id]);
  };
  await orchard.open("accounts");
  const claude = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Claude Code", exact: true }) });
  await expect(claude.getByRole("button", { name: "Allow without a limit", exact: true })).toBeEnabled();
  await expect(claude).not.toContainText("as soon as you tap");
  approve("t-logs");
  await expect(claude).toContainText("One agent starts as soon as you tap, because you approved that before:");
  await expect(claude).toContainText("Build of Keep long logs readable, on Claude Code (Claude plan), approved");
  const allow = claude.getByRole("button", { name: "Allow without a limit and start 1 agent" });
  // It came while the page was open, so the tap means something else now.
  await expect(claude.getByRole("status").filter({ hasText: "Changed while you were here:" })).toContainText("what starts then");
  await expect(allow).toHaveAttribute("aria-disabled", "true");
  await audit(page);
  await claude.getByRole("button", { name: "I read what changed" }).click();
  await allow.click();
  await expect(claude).toContainText("No limit, chosen by you");
  expect(orchard.sent()).toHaveLength(1);
  expect(orchard.sent()[0]).toMatchObject({
    path: "/api/accounts/acc-claude/budget", body: { budget: "no_limit", was: "not_set", starts: [{ phaseId: "t-logs-build", approval: 1 }] },
  });
});

test("the tap that allows an account names the agents that go on, and says what happens to those that still wait", async ({ page, orchard }) => {
  const { mock } = orchard;
  const later = "agents on this account that wait for something go on by themselves once it has come";
  const row = (name: string) => page.getByRole("listitem").filter({ has: page.getByRole("heading", { name, exact: true }) });
  await orchard.open("accounts");
  await expect(row("Antigravity")).toContainText(later);
  // Nothing goes on by itself on this one, whatever its budget is.
  await expect(row("Claude Code").getByRole("button", { name: "Allow without a limit" })).toBeVisible();
  await expect(row("Claude Code")).not.toContainText(later);

  // Also not on one that is paid by use, although it may start by itself.
  const google = mock.world.accounts.find(({ id }) => id === "acc-google")!;
  google.byUse = { mark: "a", number: 1 };
  mock.changed();
  await expect(row("Antigravity")).not.toContainText(later);
  delete google.byUse;
  mock.changed();
  await expect(row("Antigravity")).toContainText(later);

  const task = mock.world.tasks.find(({ phaseDetails }) => phaseDetails.some(({ run }) => run))!;
  const phase = task.phaseDetails.find(({ run }) => run)!;
  const at = ago(600);
  phase.run!.accountId = "acc-google";
  delete phase.run!.asks;
  Object.assign(phase, {
    status: "continue", waitsFor: { on: [{ artifactId: "art-41", title: "#41", events: ["merged"] }], since: at, until: at, ended: "What it waited for has happened: “It was merged” at “#41”." },
  });
  mock.changed([task.id]);
  await expect(row("Antigravity")).toContainText("What this agent waited for has happened, so it goes on then:");
  await row("Antigravity").getByRole("button", { name: "I read what changed" }).click();
  // A newer agent of the same phase is another one, so the owner looks again.
  phase.run!.generation += 1;
  mock.changed([task.id]);
  await row("Antigravity").getByRole("button", { name: "I read what changed" }).click();
  await audit(page);
  await row("Antigravity").getByRole("button", { name: /^Allow without a limit/ }).click();
  await expect(row("Antigravity")).toContainText("No limit, chosen by you");
  expect(orchard.sent()).toHaveLength(1);
  expect(orchard.sent()[0]).toMatchObject({ path: "/api/accounts/acc-google/budget", body: { budget: "no_limit", was: "not_set", goesOn: [{ phaseId: phase.id, generation: phase.run!.generation }], later: true } });
});

test("an agent that a pause holds is not named when its account is allowed, so it asks", async ({ page, orchard }) => {
  const { mock } = orchard;
  const row = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Antigravity", exact: true }) });
  const task = mock.task("t-logs"), phase = task.phaseDetails[0]!, at = ago(600);
  Object.assign(phase, {
    status: "continue", run: { generation: 1, accountId: "acc-google", ownLogins: false, startedAt: at, endedAt: at, ending: "finished", publication: 1, revision: 1 },
    waitsFor: { on: [{ artifactId: "art-41", title: "#41", events: ["merged"] }], since: at, until: at, ended: "What it waited for has happened: “It was merged” at “#41”." },
  });
  task.requests = [];
  mock.pause("prj-orchard");
  await orchard.open("accounts");
  await row.getByRole("button", { name: "Allow without a limit", exact: true }).click();
  await expect(row).toContainText("No limit, chosen by you");
  expect(phase.waitsFor!.ended).toBe("You allowed its account without a limit meanwhile.");
  await page.goto(`${orchard.url}#/projects/prj-orchard`);
  await expect(page.getByRole("region", { name: /paused$/i })).toContainText("Nothing is waiting to go on.");
});

test("an account shows which models its tool offers, and nobody asks before that is opened", async ({ page, orchard }) => {
  await orchard.open("accounts");
  const row = (name: string) => page.getByRole("listitem").filter({ has: page.getByRole("heading", { name, exact: true }) });
  const claude = row("Claude Code");
  await expect(claude.getByText("Models")).toBeVisible();
  // The way here led over Home, which asks for the names that it shows.
  orchard.mock.askedForModels = 0;
  await page.reload();
  await expect(claude.getByText("Models")).toBeVisible();
  expect(orchard.mock.askedForModels).toBe(0);
  await claude.getByText("Models").click();
  await expect(claude).toContainText("Opus 9Effort: low");
  await expect(claude).not.toContainText("claude-opus-9");
  await expect(claude).toContainText("Effort: low, medium, high, max");
  await expect(claude).toContainText("Haiku 9No choice of effort");
  await audit(page);
  // A script asks no model, and a tool that is signed out has nothing to say.
  await expect(row("Stand-in").getByText("Models")).toHaveCount(0);
  await expect(row("Antigravity").getByText("Models")).toHaveCount(0);

  orchard.mock.offers.delete("acc-codex");
  await row("Codex").getByText("Models").click();
  await expect(row("Codex")).toContainText("Codex does not say which models it has.");
});

test("hiding a reading leaves the warning and the waiting work in place", async ({ page, orchard }) => {
  const { left, world } = orchard.mock;
  const account = world.accounts.find(({ id }) => id === "acc-codex")!;
  delete account.limit;
  account.waitingAtLimit = [
    { taskId: "t-logs", phaseId: "p-build", title: "Alarms", step: "Build", model: "Large", until: ago(-3600) },
    { taskId: "t-logs", phaseId: "p-read", title: "Alarms", step: "Read", why: "5% left, you keep 10%" },
  ];
  const weekly = { name: "Weekly", of: "Large models", total: "100", unit: "%" };
  const first = { ...weekly, key: "one", left: 11, used: "89" };
  const other = { ...weekly, key: "two", left: 70, used: "30" };
  left.set(account.id, { limits: [first, other] });
  await orchard.open("accounts");
  const wait = page.getByRole("link", { name: "Alarms — Build" });
  await expect(wait).toHaveAttribute("href", /tasks\/t-logs.*p-build/);
  await expect(wait.locator("..")).toContainText("Alarms — Build · Large · until ");
  await expect(page.getByRole("link", { name: "Alarms — Read" }).locator("..")).toHaveText("Alarms — Read · 5% left, you keep 10%");
  const hide = page.getByRole("button", { name: "Hide Weekly · Large models" });
  await expect(page.getByText(/Weekly 11% left/)).toBeVisible();
  await hide.first().click();
  left.set(account.id, { limits: [other, first] });
  orchard.mock.changed();
  await expect(page.getByText("1 hidden")).toBeVisible();
  await expect(page.getByText(/Weekly 11% left/)).toHaveCount(0);
  await expect(page.getByText(/Weekly 70% left/)).toBeVisible();
  await expect(wait).toBeVisible();
  await orchard.open("tasks/t-logs");
  const card = page.getByRole("region", { name: "Start Build" });
  await takes(card, /Codex/);
  await expect(card.getByText("Little is left on Codex:")).toContainText("Weekly 11% left");
  await orchard.open("accounts");
  await page.getByText("1 hidden").click();
  await audit(page);
  await page.getByRole("button", { name: "Show Weekly · Large models" }).click();
  await expect(hide).toHaveCount(2);
  await expect(page.getByText("1 hidden")).toHaveCount(0);
});

test("what is left of the limits stands on Accounts, with its age, and beside Start only once little is left of the agent that starts", async ({ page, orchard }) => {
  const { left } = orchard.mock;
  const soon = (hours: number) => ago(-hours * 3600);
  left.set("acc-codex", { more: true, limits: [
    { of: "Large models", name: "Five hours", left: 81, resets: soon(3) }, { of: "Large models", name: "Weekly", left: 11, resets: soon(90) },
    { of: "Small models", name: "Weekly", left: 100 },
  ] });
  await orchard.open("accounts");
  const row = (name: string) => page.getByRole("listitem").filter({ has: page.getByRole("heading", { name, exact: true }) });
  await expect(row("Codex")).toContainText("Large models: Five hours 81% left, starts again");
  await expect(row("Codex")).toContainText("Large models: Weekly 11% left, starts again");
  await expect(row("Codex")).toContainText("Small models: Weekly 100% left");
  await expect(row("Codex")).toContainText("something else about its limits that Orchard does not know");
  await expect(row("Codex")).not.toContainText("Read ");
  await expect(row("Claude Code")).toContainText("Unknown. This tool says what is left only while an agent works.");
  await expect(row("Claude Code")).not.toContainText("%");
  // Signed out, and a script: nobody asks these.
  await expect(page.getByText("What is left", { exact: true })).toHaveCount(2);
  await audit(page);

  await orchard.open("tasks/t-logs");
  const card = page.getByRole("region", { name: "Start Build" });
  await takes(card, /Codex/);
  const line = card.getByText("Little is left on Codex:");
  await expect(line).toContainText("Large models, Weekly 11% left, starts again");
  await expect(line).not.toContainText("Small models");
  await expect(line).not.toContainText("81%");
  await takes(card, /Claude Code/);
  await expect(card.getByText(/% left/)).toHaveCount(0);
  await expect(card.getByText("Orchard does not know what is left on Claude Code.")).toBeVisible();
  await takes(card, /Stand-in/);
  await expect(card.getByText(/what is left/)).toHaveCount(0);
  await takes(card, /Codex/);
  await expect(card.getByText(/what is left/)).toHaveCount(0);
  await audit(page);

  left.set("acc-codex", { limits: [{ name: "Weekly", left: 20 }], readAt: ago(14 * 60) });
  orchard.mock.changed();
  await expect(line).toContainText("Weekly 20% left. Read 14 minutes ago.");

  left.set("acc-codex", { why: "Codex did not answer in time." });
  orchard.mock.changed();
  await expect(card.getByText(/% left/)).toHaveCount(0);
  await expect(card.getByText("Orchard does not know what is left on Codex.")).toBeVisible();
  await audit(page);

  // Enough is left, and that needs no word.
  left.set("acc-codex", { limits: [{ name: "Weekly", left: 21 }] });
  orchard.mock.changed();
  await expect(card.getByText(/what is left|% left/)).toHaveCount(0);
});

test("every limit has a bar and says in words whether it is used faster than its time goes by", async ({ page, orchard }) => {
  const { left } = orchard.mock;
  const soon = (hours: number) => ago(-hours * 3600);
  const limits: LeftOf[] = [
    { of: "Large models", name: "Five hours", left: 81, resets: soon(3), pace: { is: "under", even: 60 } },
    { of: "Large models", name: "Weekly", left: 11, resets: soon(90), pace: { is: "over", even: 53, runsOut: soon(9) } },
    { of: "Small models", name: "Weekly", left: 55, resets: soon(90), pace: { is: "on", even: 53 } },
    { name: "Requests of the <b>new</b> kind that nobody here ever heard of", left: 100 },
    { name: "Daily", left: 0, resets: soon(5), pace: { is: "over", even: 20, runsOut: ago(60) } },
  ];
  left.set("acc-codex", { limits });
  await orchard.open("accounts");
  const codex = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Codex", exact: true }) });
  const meter = (name: string) => codex.getByRole("meter", { name, exact: true });
  await expect(codex.getByRole("meter")).toHaveCount(5);
  const says = (name: string, text: string) => expect(meter(name)).toHaveAttribute("aria-valuetext", text);
  await says("Large models: Five hours", "81% left, under pace. With even use 60% would be left");
  await says("Large models: Weekly", "11% left, over pace. With even use 53% would be left");
  await says("Small models: Weekly", "55% left, on pace. With even use 53% would be left");
  await says("Requests of the <b>new</b> kind that nobody here ever heard of", "100% left");
  await expect(meter("Large models: Weekly")).toHaveAttribute("aria-valuenow", "11");
  const one = (name: string) => codex.getByRole("listitem").filter({ has: page.getByRole("meter", { name, exact: true }) });
  await expect(one("Large models: Five hours")).toContainText("↓ Under pace");
  await expect(one("Small models: Weekly")).toContainText("≈ On pace");
  await expect(one("Large models: Weekly")).toContainText(/↑ Over pace.*At this speed it runs out .*\d\d:\d\d\./);
  await expect(one("Large models: Five hours")).not.toContainText("runs out");
  await expect(one("Daily")).toContainText("Over pace");
  await expect(one("Daily")).not.toContainText("At this speed");
  await expect(one("Requests of the <b>new</b> kind that nobody here ever heard of")).not.toContainText("pace");
  // The bar ends where its number says, and the line stands at even use.
  const { bar, line, width } = await meter("Large models: Five hours").evaluate((svg) => {
    const [all, filled, even] = [...svg.children].map((el) => el.getBoundingClientRect());
    return { width: all!.width, bar: filled!.width, line: even!.left + even!.width / 2 - all!.left };
  });
  expect(bar / width).toBeCloseTo(0.81, 1);
  expect(line / width).toBeCloseTo(0.6, 1);
  await expect(codex).toContainText("The line in a bar shows where it would end if you used the plan evenly until it starts again.");
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    // The owner wants bars that stay as they are. Only the word for the pace has another color for each.
    const fills = await codex.getByRole("meter").evaluateAll((all) => all.flatMap((svg) => [...svg.querySelectorAll("rect + rect")].map((one) => getComputedStyle(one).fill)));
    expect([fills.length, new Set(fills).size]).toEqual([4, 1]);
    const parts = fills[0]!.match(/\d+/g)!.map(Number);
    expect(Math.max(...parts) - Math.min(...parts), `${fills[0]} is a gray`).toBeLessThanOrEqual(10);
    const words = await codex.getByText(/^(Under|On|Over) pace$|^[↓≈↑] (Under|On|Over) pace$/).evaluateAll((all) => all.map((one) => `${one.textContent} ${getComputedStyle(one).color}`));
    expect([words.length, new Set(words).size, new Set(words.map((one) => one.replace(/^.*pace /, ""))).size]).toEqual([4, 3, 3]);
    await audit(page);
  }

  // One that was read a while ago says nothing about now.
  left.set("acc-codex", { limits, readAt: ago(11 * 60) });
  orchard.mock.changed();
  await expect(codex).toContainText("Read 11 minutes ago.");
  await expect(codex.getByRole("meter")).toHaveCount(5);
  await expect(codex).not.toContainText("pace");
  await expect(codex).not.toContainText("runs out");
  await says("Large models: Weekly", "11% left");
});

test("the pace goes away by itself once its reading is old, and what was to run out by then is said so", async ({ page, orchard }) => {
  const { left } = orchard.mock;
  left.set("acc-codex", { limits: [{ name: "Weekly", left: 1, resets: ago(-90 * 3600), pace: { is: "over", even: 53, runsOut: ago(-6) } }], readAt: ago(8 * 60 + 50) });
  await page.clock.install();
  await orchard.open("accounts");
  const codex = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Codex", exact: true }) });
  await expect(codex).toContainText("At this speed it runs out");
  await expect(page.getByText("Off until Orchard answers again.")).toHaveCount(0);
  // No event tells the page of this, and a newer reading would hide it.
  left.set("acc-codex", { ...left.get("acc-codex")!, reading: true });
  await page.clock.runFor(14_000);
  await expect(codex).toContainText("Over pace");
  await expect(codex).toContainText("At this speed it may have run out by now.");
  // The page finds its connection quiet by then and asks again, so the time has to have passed for the Host too.
  orchard.mock.ahead = 90_000;
  await page.clock.runFor(75_000);
  await expect(codex).toContainText("Weekly 1% left");
  await expect(codex).not.toContainText("pace");
  await expect(codex).not.toContainText("At this speed");
});

test("the line beside Start names the pace of the limit that it shows", async ({ page, orchard }) => {
  const { left } = orchard.mock;
  const resets = ago(-90 * 3600);
  left.set("acc-codex", { limits: [{ name: "Weekly", left: 11, resets, pace: { is: "over", even: 53, runsOut: ago(-9 * 3600) } }] });
  await orchard.open("tasks/t-logs");
  const card = page.getByRole("region", { name: "Start Build" });
  await takes(card, /Codex/);
  const line = card.getByText("Little is left on Codex:");
  await expect(line).toHaveText(/^Little is left on Codex: Weekly 11% left, starts again .*, over pace\.\s*$/);
  await expect(card.getByRole("meter")).toHaveCount(0);
  await audit(page);
  left.set("acc-codex", { limits: [{ name: "Weekly", left: 11, resets, pace: { is: "over", even: 53 } }], readAt: ago(11 * 60) });
  orchard.mock.changed();
  await expect(line).toContainText("Read 11 minutes ago.");
  await expect(line).not.toContainText("pace");
});

test("nothing on the page waits while a tool hangs over what is left, also with more than one tab", async ({ page, orchard }) => {
  const { left } = orchard.mock;
  for (const { id } of orchard.mock.world.accounts) left.set(id, { reading: true });
  await orchard.open("tasks/t-logs");
  const other = await page.context().newPage();
  await other.goto(new URL("#/accounts", page.url()).href);
  const codex = other.getByRole("listitem").filter({ has: other.getByRole("heading", { name: "Codex", exact: true }) });
  await expect(codex).toContainText("Orchard is asking its tool…");
  await expect(codex).not.toContainText("Unknown");
  const card = page.getByRole("region", { name: "Start Build" });
  await expect(card).toBeVisible();
  await expect(card.getByText(/left on|% left/)).toHaveCount(0);
  // The other tab opened in front, and Chrome draws one behind only about once a second. A person taps only the one in front.
  await page.bringToFront();
  await takes(card, /Codex/);
  left.set("acc-codex", { limits: [{ name: "Weekly", left: 12 }] });
  orchard.mock.changed();
  await expect(codex).toContainText("Weekly 12% left");
  await expect(card.getByText("Little is left on Codex:")).toContainText("Weekly 12% left");
  await dock(page).getByRole("button", { name: "Start with Codex" }).click();
  await expect.poll(() => orchard.sent().at(-1)?.path).toContain("/start");
});

test("the page asks once more after a limit started again, whatever is drawn meanwhile", async ({ page, orchard }) => {
  const { left } = orchard.mock;
  left.set("acc-claude", { limits: [{ name: "Weekly", left: 12 }] });
  // Without an agent of the project there is a box to tick beside the choice.
  delete orchard.mock.project("prj-orchard").agent;
  await page.clock.install();
  await orchard.open("tasks/t-logs");
  const card = page.getByRole("region", { name: "Start Build" });
  await takes(card, /Claude Code/);
  const line = card.getByText("Little is left on Claude Code:");
  await expect(line).toContainText("Weekly 12% left");
  // While it opens, the page reads everything a second time. After that only an event or its own clock makes it ask.
  await expect(page.getByText("Off until Orchard answers again.")).toHaveCount(0);
  left.set("acc-claude", { limits: [{ name: "Five hours", left: 3, resets: ago(-8) }, { name: "Weekly", left: 12 }], readAt: ago(41) });
  orchard.mock.changed();
  await expect(line).toContainText("Five hours 3% left");
  // No event tells the page of this.
  left.set("acc-claude", { limits: [{ name: "Five hours", left: 100 }, { name: "Weekly", left: 11 }] });
  // The limit has started again by then, and the Host asks the tool only a minute after it last did.
  await page.clock.fastForward(9000);
  // This asks for nothing. An answer would set the page's clock back.
  await card.getByRole("checkbox", { name: "Use for all new tasks in this project" }).check();
  await expect(line).toContainText("Weekly 12% left");
  await page.clock.runFor(12_000);
  await expect(line).toContainText("Weekly 11% left");
});

test("the page asks for a new reading once the one it has is old, and says nothing of its age before", async ({ page, orchard }) => {
  const { left } = orchard.mock;
  left.set("acc-codex", { limits: [{ name: "Weekly", left: 12 }], readAt: ago(9 * 60 + 45) });
  await page.clock.install();
  await orchard.open("tasks/t-logs");
  const card = page.getByRole("region", { name: "Start Build" });
  await takes(card, /Codex/);
  const line = card.getByText("Little is left on Codex:");
  await expect(line).toContainText("Weekly 12% left");
  await expect(page.getByText("Off until Orchard answers again.")).toHaveCount(0);
  await expect(line).not.toContainText("Read");
  // No event tells the page of this.
  left.set("acc-codex", { limits: [{ name: "Weekly", left: 11 }] });
  await page.clock.runFor(17_000);
  await expect(line).toContainText("Weekly 11% left");
  await expect(line).not.toContainText("Read");
});

test("a limit says when it was read while Orchard is away and nobody knows how old it is", async ({ page, orchard }) => {
  orchard.mock.left.set("acc-codex", { limits: [{ name: "Weekly", left: 42 }], readAt: ago(120) });
  await orchard.open("accounts");
  const codex = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Codex", exact: true }) });
  await expect(codex).toContainText("Weekly 42% left");
  await expect(codex).not.toContainText("Read ");
  orchard.mock.up = false;
  orchard.mock.dropStreams();
  await expect(page.getByText("Orchard is not answering.")).toBeVisible();
  await expect(codex).toContainText(/Weekly 42% left.*Read at .*\d\d:\d\d\./);
});

test("a run that a plugin left behind says where to look, and is over only once the owner says so", async ({ page, orchard }) => {
  const { mock } = orchard;
  const left = (phaseId: string, what: string) => ({
    phaseId, generation: 2, since: "2026-12-23T09:00:00Z", folder: `/Users/drew/.orchard/work/${phaseId}`,
    account: "Codex <i>there</i>", ...(phaseId === "t-late-build" && { plugin: "/Users/drew/plugins/mine", notes: `/Users/drew/.orchard/private/plugin-notes/${phaseId}-2` }),
    says: `Orchard started the agent of ${what} through T3 Code. It cannot ask any more whether that agent still works. First look in T3 Code.`,
  });
  mock.world.leftRuns.push(left("t-late-build", 'Build of "<b>Late</b>"'), left("lead-prj-orchard", "a Lead"));
  await orchard.open("");
  const needs = page.getByRole("region", { name: "Agents that may still work" });
  await expect(needs).toContainText("2 agents of plugins may still work.");
  await audit(page);
  await needs.getByRole("link", { name: "Agents and plans" }).click();

  const all = page.getByRole("region", { name: "Agents that may still work" });
  const first = all.getByRole("article").filter({ hasText: "<b>Late</b>" });
  await expect(first).toContainText("First look in T3 Code.");
  await expect(first).toContainText("/Users/drew/.orchard/work/t-late-build");
  await expect(first).toContainText("Codex <i>there</i>");
  await expect(first).toContainText("/Users/drew/plugins/mine");
  await expect(first).toContainText("/Users/drew/.orchard/private/plugin-notes/t-late-build-2");
  await expect(all.getByRole("article").filter({ hasText: "a Lead" })).not.toContainText("notes");
  await audit(page);
  // Another run of the same phase is another agent, so the yes to the one before does not count for it.
  mock.world.leftRuns[0]!.generation = 3;
  await first.getByRole("button", { name: "I looked, and it does not work any more" }).click();
  await expect(all.getByRole("article")).toHaveCount(2);
  expect(mock.world.leftRuns).toHaveLength(2);
  mock.changed();
  await first.getByRole("button", { name: "I read what changed" }).click();
  await first.getByRole("button", { name: "I looked, and it does not work any more" }).click();
  await expect(all.getByRole("article")).toHaveCount(1);
  expect(orchard.sent().at(-1)).toMatchObject({ body: { generation: 3 } });
  await expect(page.getByRole("heading", { name: "Agents that may still work" })).toBeFocused();
  await all.getByRole("button").click();
  await expect(all).toHaveCount(0);
  expect(mock.world.leftRuns).toEqual([]);
});

test("an account of a plugin says that nothing starts on it, and stands in no list to choose from", async ({ page, orchard }) => {
  const why = "Orchard started agents here through T3 Code. Now it starts them only by itself, so nothing starts on this account any more.";
  orchard.mock.world.accounts.push({
    id: "plugin-t3-code", name: "Codex through t3-code", kind: "codex", cannot: CANNOT, available: false, why, budget: "no_limit", starts: "ask", billed: "unknown", pays: "", reach: "", plugin: "t3-code",
  });
  await orchard.open("accounts");
  const gone = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Codex through t3-code" }) });
  await expect(gone).toContainText(why);
  await expect(gone.getByText("Billing unknown", { exact: true })).toBeVisible();
  await expect(gone.getByText("Billing", { exact: true })).toHaveCount(0);
  await expect(gone.getByRole("button", { name: /Ask/ })).toHaveCount(0);
  await orchard.open("tasks/t-logs");
  const open = await picker(page.getByRole("region", { name: "Start Build" }));
  await expect(open.getByRole("button", { name: "Claude Code chooses the model" })).toBeVisible();
  await expect(open).not.toContainText("through t3-code");
});

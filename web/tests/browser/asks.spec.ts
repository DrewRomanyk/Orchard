import type { Page } from "@playwright/test";

import type { Mock } from "../../mock/server.ts";
import { about, audit, dock, expect, more, test, takes } from "./orchard.ts";

const PLAN = "on your ChatGPT plan · Change";

/** Something that the owner began would keep the page from loading itself again after an update. */
async function loadsANewerPage(page: Page, { mock }: { mock: Mock }) {
  mock.build = (html) => html.replace("<html", '<html data-build="newer"');
  mock.endSessions();
  await page.getByLabel("One-time code").fill(mock.code);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator("html[data-build=newer]")).toHaveCount(1);
}

test("the owner chooses the model and the effort of a start, and the page always says what is chosen", async ({ page, orchard }) => {
  await orchard.open("tasks/t-logs");
  const card = page.getByRole("region", { name: "Start Build" });
  await expect(card).toContainText(`Codex, Default model, ${PLAN}`);
  // The way here led over Home, which names others.
  orchard.mock.modelsAskedOf.clear();
  await page.reload();
  await expect(card).toContainText(`Codex, Default model, ${PLAN}`);
  await expect.poll(() => [...orchard.mock.modelsAskedOf], "only the tool that stands there is asked, for the name of its default").toEqual(["acc-codex"]);
  const agent = card.getByRole("group", { name: "Which agent?" });
  await takes(card, /Codex/);
  const chosen = card.getByRole("region", { name: "Model and effort" });
  await expect(card).toContainText(`Codex, Default model, ${PLAN}`);
  await chosen.getByRole("radio", { name: /GPT Large/ }).check();
  const efforts = chosen.getByRole("radiogroup", { name: "Effort" });
  await expect(efforts.getByRole("radio")).toHaveCount(5);
  await efforts.getByRole("radio", { name: "xhigh" }).check();
  await expect(card).toContainText(`Codex, gpt-large · xhigh, ${PLAN}`);
  await audit(page);
  // This one does not have it, so the choice of the effort goes.
  await chosen.getByRole("radio", { name: /GPT Small/ }).check();
  await expect(card).toContainText(`Codex, gpt-small, ${PLAN}`);
  await efforts.getByRole("radio", { name: "low" }).check();

  // Another tool has other models. What was chosen for the first one is still there on the way back.
  await agent.getByRole("radio", { name: /Claude Code/ }).check();
  await expect(card).toContainText("Claude Code, Default model, on your Claude plan · Change");
  await agent.getByRole("radio", { name: /Codex/ }).check();
  await expect(card).toContainText(`Codex, gpt-small · low, ${PLAN}`);
  await dock(page).getByRole("button", { name: "Start with Codex" }).click();
  await expect(page.getByText("Codex is working on Build")).toBeAttached();
  expect(orchard.sent()[0]!.body.asks).toEqual({ model: "gpt-small", effort: "low" });
  await about(page);
  await expect(page.getByRole("definition").filter({ hasText: "gpt-small with low effort" })).toBeVisible();

  await loadsANewerPage(page, orchard);
});

test("a choice that the owner takes back is no unfinished work", async ({ page, orchard }) => {
  await orchard.open("tasks/t-logs");
  const card = page.getByRole("region", { name: "Start Build" });
  await takes(card, /Codex/);
  const chosen = card.getByRole("region", { name: "Model and effort" });
  await chosen.getByRole("radio", { name: /GPT Large/ }).check();
  await expect(card).toContainText("Codex, gpt-large, ");
  await chosen.getByRole("radio", { name: "Default Codex chooses." }).check();
  await expect(card).toContainText(`Codex, Default model, ${PLAN}`);
  await loadsANewerPage(page, orchard);
});

test("an effort that the model does not have any more can be taken away", async ({ page, orchard }) => {
  const [phase] = orchard.mock.phase("t-drafts-build");
  phase.run!.asks = { model: "gpt-large", effort: "high" };
  orchard.mock.offers.set("acc-codex", [{ name: "gpt-large", efforts: [] }]);
  await orchard.open("tasks/t-drafts");
  const panel = page.getByRole("region", { name: "Continue Build" });
  await panel.getByRole("button", { name: "Change", exact: true }).click();
  await expect(panel).toContainText("This model has no choice of effort.");
  await panel.getByRole("radiogroup", { name: "Effort" }).getByRole("radio", { name: "Default" }).click();
  await expect(panel).toContainText(`Codex, gpt-large, ${PLAN}`);
  await expect(panel.getByRole("radiogroup", { name: "Effort" })).toHaveCount(0);
  await dock(page).getByRole("button", { name: "Continue with Codex" }).click();
  await expect(page.getByText("Codex is working on Build")).toBeAttached();
  expect(orchard.sent()[0]!.body.asks).toEqual({ model: "gpt-large" });
});

test("a model that is in no list goes to the tool as the owner writes it", async ({ page, orchard }) => {
  orchard.mock.offers.delete("acc-codex");
  await orchard.open("tasks/t-logs");
  const card = page.getByRole("region", { name: "Start Build" });
  await takes(card, /Codex/);
  const chosen = card.getByRole("region", { name: "Model and effort" });
  await expect(chosen).toContainText("Codex does not say which models it has. You can still write a name.");
  await chosen.getByRole("radio", { name: /Another one/ }).check();
  const go = dock(page).getByRole("button", { name: "Start with Codex" });
  await expect(go).toHaveAccessibleDescription("Write the name of the model first.");
  await chosen.getByLabel("Its name").fill("--sandbox");
  await expect(go).toHaveAccessibleDescription("The name of a model has no spaces and no special letters.");
  await chosen.getByLabel("Its name").fill("gpt-next");
  await audit(page);
  await go.click();
  await expect(page.getByText("Codex is working on Build")).toBeAttached();
  expect(orchard.sent()[0]!.body.asks).toEqual({ model: "gpt-next" });
});

/** Its agent did Reproduce with Claude Code, and can go on with Build. */
function goesOnWithClaude({ mock }: { mock: Mock }) {
  const [fresh, task] = mock.phase("t-logs-build");
  const [late] = mock.phase("t-late-build");
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const before = (id: string, accountId: string, minutes: number, more: Partial<typeof late>) => ({
    ...structuredClone(late), id: `t-logs-${id}`, taskId: task.id, name: id, status: "done" as const, partOf: "Build", ...more,
    run: { ...structuredClone(late.run!), accountId, startedAt: ago(minutes), endedAt: ago(minutes - 1) },
  });
  Object.assign(fresh, { partOf: "Build", sharesAgent: true, sameAgent: { phaseId: "t-logs-Reproduce", generation: late.run!.generation } });
  // Verify came last, but it has an agent of its own.
  task.phaseDetails.unshift(before("Reproduce", "acc-claude", 40, { sharesAgent: true }), before("Verify", "acc-codex", 20, {}));
}

test("a step starts with the agent of its phase, and the page says when a choice begins a new one", async ({ page, orchard }) => {
  goesOnWithClaude(orchard);
  await orchard.open("tasks/t-logs");
  const start = page.getByRole("region", { name: "Start Build" });
  const note = start.getByText("With this choice a new agent takes over from the saved work.");
  await expect(start).toContainText("Claude Code, Same model, on your Claude plan · Change");
  await expect(note).toHaveCount(0);
  await takes(start, /Claude Code/);
  const model = start.getByRole("region", { name: "Model and effort" });
  await expect(model.getByRole("radio", { name: "Default If the same agent goes on, it keeps its model. For a new one, Claude Code" })).toBeChecked();
  await audit(page);
  await model.getByRole("radio").nth(1).check();
  await expect(note).toBeVisible();
  await model.getByRole("radio", { name: /^Default/ }).first().check();
  await expect(note).toHaveCount(0);
  await takes(start, /Codex/);
  await expect(note).toBeVisible();
  await expect(model).not.toContainText("keeps its model");
  await audit(page);
  await takes(start, /Claude Code/);
  await dock(page).getByRole("button", { name: "Start with Claude Code" }).click();
  await expect(page.getByText("Claude Code is working on Build")).toBeAttached();
  expect(orchard.sent()[0]!.body).toMatchObject({ accountId: "acc-claude" });
});

test("the next worker of a phase asks for the same, and an older choice is one tap away", async ({ page, orchard }) => {
  const [phase] = orchard.mock.phase("t-drafts-build");
  phase.run!.asks = { model: "gpt-large", effort: "high" };
  const [fresh] = orchard.mock.phase("t-logs-build");
  fresh.chosenBefore = [{ accountId: "acc-codex", asks: { effort: "low" } }];

  await orchard.open("tasks/t-logs");
  const start = page.getByRole("region", { name: "Start Build" });
  await takes(start, /Codex/);
  await expect(start).toContainText(`Codex, Default model, ${PLAN}`);
  await start.getByRole("button", { name: "As before: the default model with low effort" }).click();
  await expect(start).toContainText(`Codex, Default model · low, ${PLAN}`);
  await expect(start.getByRole("button", { name: /As before/ })).toHaveCount(0);
  await expect(start.getByRole("region", { name: "Model and effort" })).toBeFocused();

  await orchard.open("tasks/t-drafts");
  const panel = page.getByRole("region", { name: "Continue Build" });
  await expect(panel).toContainText(`Codex, gpt-large · high, ${PLAN}`);
  // The tool may have changed since. Then nothing starts, and the choice is still there.
  orchard.mock.offers.set("acc-codex", [{ name: "gpt-large", efforts: ["low"] }]);
  await dock(page).getByRole("button", { name: "Continue with Codex" }).click();
  await expect(page.getByRole("alert")).toContainText("gpt-large does not have the effort high. It has low.");
  await panel.getByRole("button", { name: "Change", exact: true }).click();
  await panel.getByRole("radiogroup", { name: "Effort" }).getByRole("radio", { name: "low" }).check();
  await dock(page).getByRole("button", { name: "Continue with Codex" }).click();
  await expect(page.getByText("Codex is working on Build")).toBeAttached();
  expect(orchard.sent().map((one) => one.body.asks)).toEqual([{ model: "gpt-large", effort: "high" }, { model: "gpt-large", effort: "low" }]);
});

test("what starts by itself is asked for exactly what the owner approved, or nothing starts", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.world.accounts.find((one) => one.id === "acc-codex")!.budget = "no_limit";
  await orchard.open("tasks/t-logs");
  const offer = await more(page, "Let phases start by themselves…");
  await takes(offer, /Codex/);
  const chosen = offer.getByRole("region", { name: "Model and effort" });
  await expect(offer).toContainText(`Codex, Default model, ${PLAN}`);
  await expect(chosen.getByRole("radio", { name: /GPT Large/ })).toBeVisible();
  // A mistake in a name would only be noticed while nobody looks on.
  await expect(chosen.getByRole("radio", { name: /Another one/ })).toHaveCount(0);
  await chosen.getByRole("radio", { name: /GPT Large/ }).check();
  await chosen.getByRole("radiogroup", { name: "Effort" }).getByRole("radio", { name: "high", exact: true }).check();
  await expect(chosen).toContainText("If Codex does not list this model any more by then, nothing starts and you read why.");
  await audit(page);
  await page.getByRole("button", { name: "Let them start by themselves" }).click();
  const itself = page.getByRole("region", { name: "Starts by itself" });
  await itself.getByText("Who and what").click();
  await expect(itself).toContainText("Asks forgpt-large with high effort");
  const asks = { model: "gpt-large", effort: "high" };
  expect(orchard.sent()[0]!.body.asks).toEqual(asks);

  const task = mock.task("t-logs");
  mock.offers.set("acc-codex", [{ name: "gpt-new", efforts: ["low"] }]);
  mock.startApproved(task);
  await expect(itself).toContainText("It could not start yet: Codex does not list the model gpt-large. You can still try it with a tap on Start.");
  expect(task.phaseDetails[0]!.run).toBeUndefined();
  mock.offers.set("acc-codex", [{ name: "gpt-large", efforts: ["high"] }]);
  mock.startApproved(task);
  await about(page);
  await expect(page.getByRole("definition").filter({ hasText: "gpt-large with high effort" })).toBeVisible();
});

test("the agent that goes on has its own model, and the page says which one a new agent would take", async ({ page, orchard }) => {
  const { mock } = orchard;
  goesOnWithClaude(orchard);
  const [fresh, task] = mock.phase("t-logs-build");
  const before = task.phaseDetails[0]!.run!;
  // Another one stepped in, and the agent keeps its own.
  before.models = [{ name: "claude-sonnet-5-6", answered: true }];
  fresh.sameAgent!.model = "claude-opus-5-6";
  mock.offers.set("acc-claude", [{ name: "sonnet", standsFor: "claude-sonnet-5-6", isDefault: true, efforts: ["low"] }, { name: "opus", standsFor: "claude-opus-5-6", efforts: ["low"] }]);
  await orchard.open("tasks/t-logs");
  const start = page.getByRole("region", { name: "Start Build" });
  const instead = start.getByText("If it cannot go on, a new agent takes over with Sonnet 5.6.");
  await expect(start).toContainText("Claude Code, Opus 5.6, on your Claude plan · Change");
  await expect(instead).toBeVisible();
  await audit(page);
  await takes(start, /Claude Code/);
  const model = start.getByRole("region", { name: "Model and effort" });
  // The choices say it themselves.
  await expect(instead).toHaveCount(0);
  await expect(model.getByRole("radio", { name: /^Default.*For a new one, Claude Code takes Sonnet 5\.6\.$/ })).toBeChecked();
  await model.getByRole("radio", { name: "opus", exact: true }).check();
  await expect(start.getByText("With this choice a new agent takes over from the saved work.")).toBeVisible();

  // The Host knows that nobody goes on, so it is the default of today, and nobody's place is taken.
  delete fresh.sameAgent;
  fresh.run = { ...structuredClone(before), startedAt: new Date().toISOString() };
  fresh.status = "stopped";
  mock.changed([task.id]);
  await page.reload();
  const again = page.getByRole("region", { name: "Continue Build" });
  await expect(again).toContainText("Claude Code, Sonnet 5.6, on your Claude plan · Change");
  await expect(again).not.toContainText("takes over");
});

test("an agent that the owner chose stays chosen if it never got to work, and takes the place of the one before", async ({ page, orchard }) => {
  goesOnWithClaude(orchard);
  const [fresh, task] = orchard.mock.phase("t-logs-build");
  const now = new Date().toISOString();
  Object.assign(fresh, { status: "stopped", run: { ...structuredClone(task.phaseDetails[0]!.run!), generation: 1, accountId: "acc-codex", startedAt: now, endedAt: now } });
  await orchard.open("tasks/t-logs");
  const start = page.getByRole("region", { name: "Continue Build" });
  await expect(start).toContainText(`Codex, Default model, ${PLAN}`);
  await expect(start.getByText("With this choice a new agent takes over from the saved work.")).toBeVisible();
  await takes(start, /Claude Code/);
  await expect(start).toContainText("Claude Code, Same model, on your Claude plan");
  await expect(start.getByText("With this choice")).toHaveCount(0);
});

test("an answer names the model of the agent that goes on with it", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [asks] = mock.phase("t-aside-build");
  delete asks.run!.asks;
  Object.assign(asks.run!, { accountId: "acc-claude", signedIn: "somebody-1" });
  mock.world.accounts.find(({ id }) => id === "acc-claude")!.signedIn = "somebody-1";
  asks.sameAgent = { phaseId: asks.id, generation: asks.run!.generation, model: "claude-opus-5-6" };
  mock.offers.set("acc-claude", [{ name: "sonnet", standsFor: "claude-sonnet-5-6", isDefault: true }]);
  await orchard.open("tasks/t-aside?question=req-keep");
  const card = page.getByRole("article", { name: "How long should set-aside edits be kept?" });
  await expect(card).toContainText("goes on with Claude Code, Opus 5.6, on your Claude plan.");
  await expect(card).toContainText("If it cannot go on, a new agent takes over with Sonnet 5.6.");
});

test("what starts by itself begins with the agent of its phase too", async ({ page, orchard }) => {
  goesOnWithClaude(orchard);
  await orchard.open("tasks/t-logs");
  const offer = await more(page, "Let phases start by themselves…");
  const note = offer.getByText("With this choice a new agent takes over from the saved work.");
  await expect(offer).toContainText("Claude Code, Same model, on your Claude plan · Change");
  await expect(note).toHaveCount(0);
  await takes(offer, /Codex/);
  await expect(note).toBeVisible();
  // The review never goes on with anybody, so there is no other agent whose place somebody takes.
  await offer.getByRole("checkbox", { name: "Build" }).uncheck();
  await expect(note).toHaveCount(0);

  await offer.getByRole("checkbox", { name: "Build" }).check();
  await takes(offer, /Claude Code/);
  await offer.getByRole("button", { name: "Let them start by themselves" }).click();
  const itself = page.getByRole("region", { name: "Starts by itself" });
  await itself.getByText("Who and what").click();
  await expect(itself).toContainText("the default model and effort. An agent that goes on keeps its model.");
});

test("each phase that starts by itself has the model that its own agent begins with", async ({ page, orchard }) => {
  const { mock } = orchard;
  goesOnWithClaude(orchard);
  const [build, task] = mock.phase("t-logs-build");
  build.sameAgent!.model = "claude-opus-5-6";
  mock.offers.set("acc-claude", [{ name: "sonnet", standsFor: "claude-sonnet-5-6", isDefault: true, efforts: ["low"] }, { name: "opus", standsFor: "claude-opus-5-6", efforts: ["low"] }]);
  await orchard.open("tasks/t-logs");
  const offer = await more(page, "Let phases start by themselves…");
  const review = offer.getByText("Review starts with Claude Code, Sonnet 5.6, on your Claude plan.");
  await expect(offer).toContainText("Claude Code, Opus 5.6, on your Claude plan · Change");
  await expect(review).toBeVisible();
  await audit(page);
  // Alone it stands in the line above.
  await offer.getByRole("checkbox", { name: "Build" }).uncheck();
  await expect(offer).toContainText("Claude Code, Sonnet 5.6, on your Claude plan · Change");
  await expect(review).toHaveCount(0);
  // With a chosen model all begin alike.
  await offer.getByRole("checkbox", { name: "Build" }).check();
  await takes(offer, /Claude Code/);
  await offer.getByRole("radio", { name: "opus", exact: true }).check();
  await expect(offer.getByText(/Review starts with/)).toHaveCount(0);

  // The other way round, the line of the one that goes on says what a new agent would take.
  const after = task.phaseDetails.at(-1)!;
  after.sameAgent = build.sameAgent!;
  delete build.sameAgent;
  mock.changed([task.id]);
  await page.reload();
  const again = await more(page, "Let phases start by themselves…");
  await takes(again, /Claude Code/);
  await expect(again).toContainText("Review starts with Claude Code, Opus 5.6, on your Claude plan.");
  await expect(again.getByText("If it cannot go on, a new agent takes over with Sonnet 5.6.")).toHaveCount(1);
});

test("a chosen short name counts as what it stands for today, also for the agent that goes on", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [asks] = mock.phase("t-aside-build");
  Object.assign(asks.run!, { accountId: "acc-claude", signedIn: "somebody-1", asks: { model: "opus" }, models: [{ name: "claude-opus-5-5", answered: true }] });
  mock.world.accounts.find(({ id }) => id === "acc-claude")!.signedIn = "somebody-1";
  asks.sameAgent = { phaseId: asks.id, generation: asks.run!.generation, model: "claude-opus-5-5" };
  mock.offers.set("acc-claude", [{ name: "opus", standsFor: "claude-opus-5-6", isDefault: true }]);
  await orchard.open("tasks/t-aside?question=req-keep");
  const card = page.getByRole("article", { name: "How long should set-aside edits be kept?" });
  await expect(card).toContainText("goes on with Claude Code, Opus 5.6, on your Claude plan.");
});

test("the owner chooses the model for what a list of the Lead starts by itself", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.proposes();
  mock.project("prj-orchard").agent = { accountId: "acc-codex" };
  await orchard.open("projects/prj-orchard/proposal");
  const starts = page.getByRole("group", { name: "Starts with Codex" });
  await expect(starts).toContainText("Codex, Default model, on your ChatGPT plan · Change");
  await starts.getByRole("button", { name: "Change" }).click();
  await starts.getByRole("radio", { name: /GPT Small/ }).check();
  await expect(starts).toContainText("Codex, gpt-small, on your ChatGPT plan · Change");
  await audit(page);
  await page.getByRole("button", { name: "Accept and start when ready" }).click();
  await expect(page.getByText("Accepted", { exact: true })).toBeVisible();
  expect(orchard.sent().at(-1)!.body.starts).toMatchObject(["format", "kept"].map((key) => ({ key, accountId: "acc-codex", asks: { model: "gpt-small" } })));
  const made = mock.world.tasks.find((task) => task.title === "Write a month as CSV")!;
  expect(made.startsItself?.asks ?? made.phaseDetails[0]!.run?.asks).toEqual({ model: "gpt-small" });
});

test("the owner chooses the model of the Lead with its account, and it counts from the next run", async ({ page, orchard }) => {
  const { mock } = orchard;
  const project = mock.project("prj-pack");
  project.lead = { accountId: "acc-codex", startsItself: false, status: "idle", isEnding: false, had: 0, waiting: [] };
  await orchard.open("projects/prj-pack/settings");
  const change = page.getByRole("button", { name: "Change the Lead" });
  const panel = page.locator(".panel").filter({ hasText: "Who sees questions first?" });
  await change.click();
  await expect(panel.getByRole("radio", { name: "Default Codex chooses." })).toBeChecked();
  await panel.getByRole("radio", { name: /GPT Large/ }).check();
  await panel.getByRole("button", { name: "Cancel" }).click();
  await change.click();
  await expect(panel.getByRole("radio", { name: "Default Codex chooses." })).toBeChecked();

  await panel.getByRole("radio", { name: /GPT Large/ }).check();
  Object.assign(project.lead, { status: "working", run: { generation: 1, accountId: "acc-codex", startedAt: "2026-12-23T10:00:00Z", publication: 0, revision: 0 } });
  mock.changed([], [project.id]);
  await expect(panel).toContainText("The Lead at work goes on with what it has. Its next run asks for this.");
  await audit(page);
  await panel.getByRole("button", { name: "I read what changed" }).click();
  await panel.getByRole("button", { name: "Save this Lead" }).click();
  await expect(panel).toHaveCount(0);
  await page.getByText("What it did and what it may do").click();
  await expect(page.getByRole("region", { name: "Project Lead" })).toContainText("Asks forgpt-large with the default effort");
  expect(orchard.sent().at(-1)!.body).toMatchObject({ accountId: "acc-codex", asks: { model: "gpt-large" }, was: { accountId: "acc-codex", startsItself: false } });

  // The same choice is there when the owner comes back, and goes along as what they saw.
  await change.click();
  await expect(panel.getByRole("radio", { name: "GPT Large" })).toBeChecked();
  await panel.getByRole("radio", { name: /Claude Code/ }).check();
  await expect(panel.getByRole("radio", { name: "Default Claude Code chooses." })).toBeChecked();
  await panel.getByRole("button", { name: "Save this Lead" }).click();
  await expect(panel).toHaveCount(0);
  const { body } = orchard.sent().at(-1)!;
  expect(body.asks).toBeUndefined();
  expect(body.was).toEqual({ accountId: "acc-codex", startsItself: false, asks: { model: "gpt-large" } });
});

test("the most usual models stand first, the rest behind a tap, and the chosen one always in sight", async ({ page, orchard }) => {
  const names = ["One", "Two", "Three", "Four", "Five", "Six"];
  orchard.mock.offers.set("acc-codex", names.map((title) => ({ name: `gpt-${title.toLowerCase()}`, title, standsFor: `gpt-${title.toLowerCase()}-2026`, efforts: ["low"] })));
  await orchard.open("tasks/t-logs");
  const card = page.getByRole("region", { name: "Start Build" });
  await takes(card, /Codex/);
  const models = card.getByRole("region", { name: "Model and effort" }).getByRole("group", { name: "Which model?" });
  const called = () => models.getByRole("listitem").allTextContents();
  await expect(models.getByRole("radio", { name: "Default Codex chooses." })).toBeChecked();
  expect(await called()).toEqual(["DefaultCodex chooses.", "One", "Two", "Three"]);
  await audit(page);
  await card.getByRole("button", { name: "All models" }).press("Enter");
  await expect(models.getByRole("radio", { name: "Six" })).toBeVisible();
  await expect(models.getByRole("radio", { name: /^Another one/ })).toBeVisible();
  await expect(card.getByRole("button", { name: "All models" })).toHaveCount(0);
  await expect(models.locator("legend")).toBeFocused();
  await models.getByRole("radio", { name: "Six" }).check();
  await expect(card).toContainText("gpt-six");
  // The list folds with the choices, and what is chosen does not go with the others.
  await card.getByRole("button", { name: "Change", exact: true }).click();
  await card.getByRole("button", { name: "Change", exact: true }).click();
  await expect(models.getByRole("radio", { name: "Six" })).toBeChecked();
  expect(await called()).toEqual(["DefaultCodex chooses.", "One", "Two", "Three", "Six"]);
});

/** The Lead starts by itself on Codex with this, and the owner opens its settings. */
async function changesLead(page: Page, orchard: { mock: Mock; open: (at: string) => Promise<unknown> }, asks: { model?: string; effort?: string }) {
  const { mock } = orchard;
  Object.assign(mock.world.accounts.find((one) => one.id === "acc-codex")!, { starts: "balanced", budget: "no_limit" });
  mock.project("prj-pack").lead = { accountId: "acc-codex", startsItself: true, asks, status: "idle", isEnding: false, had: 0, waiting: [] };
  await orchard.open("projects/prj-pack/settings");
  await page.getByRole("button", { name: "Change the Lead" }).click();
  const panel = page.locator(".panel").filter({ hasText: "Who sees questions first?" });
  await expect(panel.getByRole("checkbox", { name: /may start the Lead/ })).toBeChecked();
  return panel;
}

test("a saved model or effort that the tool does not list any more is named before it is saved again", async ({ page, orchard }) => {
  const { mock } = orchard;
  const panel = await changesLead(page, orchard, { model: "gpt-old", effort: "high" });
  const chosen = panel.getByText(/^Chosen: /);
  await expect(chosen).toHaveText("Chosen: gpt-old with high effort. Codex does not list it now.");
  await expect(panel.getByRole("group", { name: "Which model?" }).getByRole("radio", { checked: true })).toHaveCount(0);
  await audit(page);
  // The model is back, but without that effort.
  mock.offers.set("acc-codex", [{ name: "gpt-old", title: "GPT Old", efforts: ["low"] }]);
  await page.reload();
  await page.getByRole("button", { name: "Change the Lead" }).click();
  await expect(panel.getByRole("radio", { name: "GPT Old" })).toBeChecked();
  await expect(chosen).toHaveText("Chosen: gpt-old with high effort. Codex does not list this effort now.");
  // What the list shows needs no such line.
  await panel.getByRole("radiogroup", { name: "Effort" }).getByRole("radio", { name: "low" }).check();
  await expect(chosen).toHaveCount(0);
});

test("a chosen model is named while the tool's list loads and when it is refused", async ({ page, orchard }) => {
  let answer = () => {};
  const late = new Promise<void>((done) => (answer = done));
  await page.route("**/api/accounts/acc-codex/models", async (route) => {
    await late;
    await route.fulfill({ status: 409, json: { error: "blocked", message: "Codex cannot be asked now." } });
  });
  const panel = await changesLead(page, orchard, { model: "gpt-large", effort: "high" });
  const chosen = panel.getByText(/^Chosen: /);
  await expect(panel.getByText("Loading what Codex offers…")).toBeVisible();
  await expect(chosen).toHaveText("Chosen: gpt-large with high effort.");
  answer();
  await expect(panel.getByText("Codex cannot be asked now.")).toBeVisible();
  await expect(chosen).toHaveText("Chosen: gpt-large with high effort.");
  await audit(page);
});

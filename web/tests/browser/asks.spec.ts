// Guards tap: a tap starts exactly the model that its button names
import type { Page } from "@playwright/test";

import type { Mock } from "../../mock/server.ts";
import { about, asksFor, audit, chosen, dock, effortOf, expect, more, picker, takeRow, takes, tapRow, test, SEND } from "./orchard.ts";

const start = (page: Page) => page.getByRole("region", { name: "Start Build" });
const says = (part: ReturnType<typeof start>, words: string) => expect(chosen(part)).toHaveAccessibleName(`Agent and model: ${words}`);

/** Something that the owner began would keep the page from loading itself again after an update. */
async function loadsANewerPage(page: Page, { mock }: { mock: Mock }) {
  mock.build = (html) => html.replace("<html", '<html data-build="newer"');
  mock.endSessions();
  await page.getByLabel("One-time code").fill(mock.code);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator("html[data-build=newer]")).toHaveCount(1);
}

/** Where the Lead answers: beside the page, or in its place on a phone. */
const theLead = (page: Page) => (test.info().project.name === "phone" ? page.getByRole("main") : page.getByRole("complementary", { name: "The Lead" }));

test("the owner chooses the model and the effort of a start, and the page always says what is chosen", async ({ page, orchard }) => {
  await orchard.open("tasks/t-logs");
  const card = start(page);
  await says(card, "Codex chooses the model");
  await expect(card).not.toContainText(/ChatGPT plan|Who pays|Can reach/);
  await asksFor(card, "GPT Large");
  await says(card, "Codex, GPT Large");
  const open = await picker(card);
  const efforts = open.getByRole("radiogroup", { name: "Effort" });
  await expect(efforts.getByRole("radio")).toHaveCount(5);
  await expect(efforts.getByRole("radio", { name: "Auto" })).toBeChecked();
  await efforts.getByRole("radio", { name: "xhigh" }).check();
  // The effort leaves the list open, so that both can be compared.
  await expect(open).toBeVisible();
  await says(card, "Codex, GPT Large · xhigh");
  await audit(page);
  // This one does not have it, so the choice of the effort goes.
  await asksFor(card, "GPT Small");
  await says(card, "Codex, GPT Small");
});

test("an effort goes along to a model that has it, and falls away with one that has none", async ({ page, orchard }) => {
  await orchard.open("tasks/t-logs");
  const card = start(page);
  await asksFor(card, "GPT Small", "low");
  await says(card, "Codex, GPT Small · low");
  await asksFor(card, "GPT Large");
  await says(card, "Codex, GPT Large · low");
  // Another tool has other models, and one without efforts keeps none.
  await asksFor(card, "Haiku 9");
  await says(card, "Claude Code, Haiku 9");
  await expect(card).toContainText("Claude plan");
  // Nothing stands where there is nothing to choose.
  const open = await picker(card);
  await expect(open.getByRole("region", { name: "Claude Code", exact: true })).toBeVisible();
  await expect(open.getByRole("region", { name: "Effort" })).toHaveCount(0);
});

test("a start asks for exactly what stands there, and then nothing is left of the choice", async ({ page, orchard }) => {
  await orchard.open("tasks/t-logs");
  await asksFor(start(page), "GPT Small", "low");
  await says(start(page), "Codex, GPT Small · low");
  await dock(page).getByRole("button", { name: "Start with Codex" }).click();
  await expect(page.getByText("Codex is working on Build")).toBeAttached();
  expect(orchard.sent()[0]!.body).toMatchObject({ accountId: "acc-codex", asks: { model: "gpt-small", effort: "low" } });
  await about(page);
  await expect(page.getByRole("definition").filter({ hasText: "gpt-small with low effort" })).toBeVisible();
  await loadsANewerPage(page, orchard);
});

test("before the picker opens only the tool that stands there is asked, for the name of its default", async ({ page, orchard }) => {
  await orchard.open("tasks/t-logs");
  await says(start(page), "Codex chooses the model");
  // The way here led over Home, which names others.
  orchard.mock.modelsAskedOf.clear();
  await page.reload();
  await says(start(page), "Codex chooses the model");
  await expect.poll(() => [...orchard.mock.modelsAskedOf], "only the tool that stands there is asked, for the name of its default").toEqual(["acc-codex"]);
  await picker(start(page));
  await expect.poll(() => orchard.mock.modelsAskedOf.size, "and then the others, side by side").toBeGreaterThan(1);
});

test("a choice that the owner takes back is no unfinished work", async ({ page, orchard }) => {
  await orchard.open("tasks/t-logs");
  const card = start(page);
  await asksFor(card, "GPT Large");
  await says(card, "Codex, GPT Large");
  await takes(card, /^Codex/);
  await says(card, "Codex chooses the model");
  await loadsANewerPage(page, orchard);
});

test("Continue keeps the same conversation when the owner supplies the missing model", async ({ page, orchard }) => {
  const [phase] = orchard.mock.phase("t-drafts-build");
  delete phase.run!.asks;
  phase.sameAgent = { phaseId: phase.id, generation: phase.run!.generation };
  await orchard.open("tasks/t-drafts");
  const panel = page.getByRole("region", { name: "Continue Build" });
  await says(panel, "Choose a model for Build");
  await asksFor(panel, "GPT Small");
  await says(panel, "Codex, GPT Small");
  await expect(panel).not.toContainText("With this choice a new agent takes over");
  await dock(page).getByRole("button", { name: "Continue with Codex" }).click();
  await expect(page.getByText("Codex is working on Build")).toBeAttached();
  expect(orchard.sent()[0]!.body).toMatchObject({ accountId: "acc-codex", asks: { model: "gpt-small" } });
});

test("an effort that the model does not have any more can be taken away", async ({ page, orchard }) => {
  const [phase] = orchard.mock.phase("t-drafts-build");
  phase.run!.asks = { model: "gpt-large", effort: "high" };
  orchard.mock.offers.set("acc-codex", [{ name: "gpt-large", efforts: [] }]);
  await orchard.open("tasks/t-drafts");
  const panel = page.getByRole("region", { name: "Continue Build" });
  await says(panel, "Codex, gpt-large · high");
  const open = await picker(panel);
  await expect(open).toContainText("high is not listed now");
  await open.getByRole("radiogroup", { name: "Effort" }).getByRole("radio", { name: "Auto" }).click();
  await says(panel, "Codex, gpt-large");
  await expect(open).toContainText("No choice of effort");
  await expect(open.getByRole("radiogroup", { name: "Effort" })).toHaveCount(0);
  // What had the focus is gone, and the picker keeps it.
  await expect(open.locator(":focus")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await dock(page).getByRole("button", { name: "Continue with Codex" }).click();
  await expect(page.getByText("Codex is working on Build")).toBeAttached();
  expect(orchard.sent()[0]!.body.asks).toEqual({ model: "gpt-large" });
});

test("a model that is in no list goes to the tool as the owner writes it", async ({ page, orchard }) => {
  orchard.mock.offers.delete("acc-codex");
  await orchard.open("tasks/t-logs");
  const card = start(page);
  const open = await picker(card);
  await expect(open.getByRole("region", { name: "Codex", exact: true })).toContainText("Codex does not say which models it has.");
  const search = open.getByRole("searchbox", { name: "Find a model" });
  await search.fill("--sandbox");
  await expect(open).toContainText("The name of a model has no spaces and no special letters.");
  await expect(open.locator("[data-row]")).toHaveCount(0);
  await search.press("Enter");
  await expect(open).toBeVisible();
  await search.fill("gpt-next");
  const written = open.getByRole("region", { name: "As it is written" });
  await expect(written).toContainText("The name goes to the tool as you write it, and it can refuse it.");
  await audit(page);
  // Nobody takes a name that is in no list without a tap on it.
  await search.press("Enter");
  await expect(open).toBeVisible();
  await written.getByRole("button", { name: "Ask Codex for “gpt-next”" }).click();
  await says(card, "Codex, gpt-next");
  await dock(page).getByRole("button", { name: "Start with Codex" }).click();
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

test("a step starts with the agent of its phase, and nobody makes up a name for a model that is not known", async ({ page, orchard }) => {
  goesOnWithClaude(orchard);
  await orchard.open("tasks/t-logs");
  const start = page.getByRole("region", { name: "Start Build" });
  await expect(chosen(start)).toHaveAccessibleName("Agent and model: Choose a model for Build");
  await expect(start).not.toContainText("a new agent takes over");
  await expect(dock(page).getByRole("button", { name: "Start with Claude Code" })).toHaveAccessibleDescription("Choose a model for Build.");
  const open = await picker(start);
  await expect(open.locator("[aria-current]")).toHaveCount(0);
  await expect(open).not.toContainText("Same model");
  await audit(page);
});

test("the page says when a choice begins a new agent, and the way back to the same one", async ({ page, orchard }) => {
  goesOnWithClaude(orchard);
  orchard.mock.phase("t-logs-build")[0].sameAgent!.model = "claude-opus-9";
  await orchard.open("tasks/t-logs");
  const start = page.getByRole("region", { name: "Start Build" });
  const note = start.getByText("With this choice a new agent takes over from the saved work.");
  await expect(chosen(start)).toHaveAccessibleName("Agent and model: Claude Code, Opus 9");
  await expect(note).toHaveCount(0);
  await asksFor(start, "Haiku 9");
  await expect(note).toBeVisible();
  await takes(start, /^Codex/);
  await expect(note).toBeVisible();
  await takeRow((await picker(start)).getByRole("button", { name: "Same model The same agent goes on with Opus 9" }));
  await expect(note).toHaveCount(0);
  await dock(page).getByRole("button", { name: "Start with Claude Code" }).click();
  await expect(page.getByText("Claude Code is working on Build")).toBeAttached();
  expect(orchard.sent()[0]!.body).toMatchObject({ accountId: "acc-claude" });
  expect(orchard.sent()[0]!.body.asks).toEqual({ model: "claude-opus-9" });
});

test("the next worker of a phase asks for the same, and an older choice is one tap away", async ({ page, orchard }) => {
  const [phase] = orchard.mock.phase("t-drafts-build");
  phase.run!.asks = { model: "gpt-large", effort: "high" };
  const [fresh] = orchard.mock.phase("t-logs-build");
  fresh.chosenBefore = [{ accountId: "acc-codex", asks: { effort: "low" } }, { accountId: "acc-claude", asks: { model: "opus", effort: "max" } }];

  await orchard.open("tasks/t-logs");
  const card = start(page);
  await says(card, "Codex chooses the model");
  const earlier = (await picker(card)).getByRole("region", { name: "Chosen before" });
  await earlier.locator("[data-row]").filter({ hasText: "Opus 9 · max" }).click();
  await says(card, "Claude Code, Opus 9 · max");
  // With another effort the same model is not what is chosen, and which effort that is stands above the list.
  const open = await picker(card);
  const max = earlier.locator("[data-row]").filter({ hasText: "Opus 9 · max" });
  await expect(max).toHaveAttribute("aria-current", "true");
  await tapRow(open.getByRole("radiogroup", { name: "Effort" }).getByRole("radio", { name: "low" }));
  await says(card, "Claude Code, Opus 9 · low");
  await expect(earlier.locator("[aria-current]")).toHaveCount(0);
  await expect(open.getByRole("radio", { name: "low" })).toBeChecked();
  await earlier.getByRole("button", { name: "Codex chooses the model · low" }).click();
  await says(card, "Codex chooses the model · low");
  await expect(chosen(card)).toBeFocused();

  await orchard.open("tasks/t-drafts");
  const panel = page.getByRole("region", { name: "Continue Build" });
  await says(panel, "Codex, GPT Large · high");
  // The tool may have changed since. Then nothing starts, and the choice is still there.
  orchard.mock.offers.set("acc-codex", [{ name: "gpt-large", title: "GPT Large", efforts: ["low"] }]);
  await dock(page).getByRole("button", { name: "Continue with Codex" }).click();
  await expect(page.getByRole("alert")).toContainText("gpt-large does not have the effort high. It has low.");
  await effortOf(panel, "low");
  await dock(page).getByRole("button", { name: "Continue with Codex" }).click();
  await expect(page.getByText("Codex is working on Build")).toBeAttached();
  expect(orchard.sent().map((one) => one.body.asks)).toEqual([{ model: "gpt-large", effort: "high" }, { model: "gpt-large", effort: "low" }]);
});

test("a tap starts exactly the model that its button names, by its full name, also where the tool chose it", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.offers.set("acc-codex", [{ name: "gpt-large", title: "GPT Large", isDefault: true, efforts: ["low"] }, { name: "gpt-small", title: "GPT Small" }]);
  await orchard.open("tasks/t-logs");
  const card = start(page);
  // The tool says which one it takes by itself, so nobody reads that it chooses.
  await says(card, "Codex, GPT Large");
  const open = await picker(card);
  await expect(open.getByRole("button", { name: "Codex, GPT Large · usual" })).toHaveAttribute("aria-current", "true");
  await expect(open.getByRole("button", { name: "Codex chooses the model" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await dock(page).getByRole("button", { name: "Start with Codex" }).click();
  await expect.poll(() => orchard.sent()[0]?.body.asks).toEqual({ model: "gpt-large" });

  await orchard.open("tasks/t-drafts");
  const panel = page.getByRole("region", { name: "Continue Build" });
  await asksFor(panel, "Opus 9", "max");
  await dock(page).getByRole("button", { name: "Continue with Claude Code" }).click();
  // "opus" is another model once there is a newer one.
  await expect.poll(() => orchard.sent()[1]?.body.asks).toEqual({ model: "claude-opus-9", effort: "max" });
});

for (const which of ["the usual one of its tool", "one with a short name"]) {
  test(`${which} is another model by now, so nothing starts until the owner read that`, async ({ page, orchard }) => {
    const { mock } = orchard;
    const usual = which.startsWith("the usual");
    const offers = (now: string) => mock.offers.set("acc-codex", usual
      ? ["gpt-large", "gpt-small"].map((name) => ({ name, title: name === "gpt-large" ? "GPT Large" : "GPT Small", ...(name === now && { isDefault: true as const }) }))
      : [{ name: "large", standsFor: now }]);
    offers("gpt-large");
    if (!usual) mock.phase("t-drafts-build")[0].run!.asks = { model: "large" };
    await orchard.open("tasks/t-drafts");
    const go = dock(page).getByRole("button", { name: "Continue with Codex" });
    await expect(go).toHaveAttribute("aria-disabled", "false");
    offers("gpt-small");
    mock.changed();
    const news = dock(page).getByRole("group", { name: "What changed" });
    await expect(news).toContainText("the model that it starts with, from gpt-large to gpt-small");
    await go.click({ force: true });
    expect(orchard.sent()).toEqual([]);
    await news.getByRole("button", { name: "I read what changed" }).click();
    await go.click();
    await expect.poll(() => orchard.sent()[0]?.body.asks).toEqual({ model: "gpt-small" });
  });
}

test("the button names the model that starts, and not the one that the last run had by the same short name", async ({ page, orchard }) => {
  const { mock } = orchard;
  const old = { asks: { model: "opus" }, models: [{ name: "claude-opus-8", answered: true }] };
  Object.assign(mock.phase("t-drafts-build")[0].run!, { accountId: "acc-claude", ...old });
  await orchard.open("tasks/t-drafts");
  await says(page.getByRole("region", { name: "Continue Build" }), "Claude Code, Opus 9");
  await dock(page).getByRole("button", { name: "Continue with Claude Code" }).click();
  await expect.poll(() => orchard.sent()[0]?.body.asks).toEqual({ model: "claude-opus-9" });

  Object.assign(mock.world.threads.find(({ id }) => id === "h2")!.run!, old);
  await orchard.open("threads/h2");
  await expect(chosen(page)).toHaveAccessibleName("Who answers: Claude Code, Opus 9");
  await page.getByRole("textbox", { name: "Write back" }).fill("Go on.");
  await page.getByRole("button", { name: SEND }).click();
  await expect.poll(() => orchard.sent()[1]?.body).toMatchObject({ accountId: "acc-claude", asks: { model: "claude-opus-9" } });
});

test("where the tap sends no model the page says that the tool chooses, and names the one it takes now beside that", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.offers.set("acc-codex", [{ name: "gpt-large", title: "GPT Large", isDefault: true }]);
  mock.project("prj-orchard").agent = { accountId: "acc-codex" };
  await orchard.open("projects/prj-orchard/lead");
  await expect(theLead(page).getByRole("button", { name: /^Who answers: / })).toHaveAccessibleName("Who answers: Codex chooses the model (now GPT Large)");
  // A setting without a model stays one, until the owner takes a line.
  await orchard.open("projects/prj-orchard/settings/work");
  await page.getByRole("button", { name: "Change the agent for new tasks" }).click();
  await expect(chosen(page)).toHaveAccessibleName("Agent for new tasks: Codex chooses the model (now GPT Large)");
  await expect(page.getByRole("button", { name: "Save this agent" })).toHaveCount(0);
  await asksFor(page, "GPT Large");
  await expect(chosen(page)).toHaveAccessibleName("Agent for new tasks: Codex, GPT Large");
  await expect(page.getByRole("region", { name: "Agent for new tasks" })).toContainText("Saved");
  await expect.poll(() => orchard.sent()[0]?.body.agent).toEqual({ accountId: "acc-codex", asks: { model: "gpt-large" } });
});

test("a model that its tool does not list any more is named beside the start, and is off among those chosen before", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [phase] = mock.phase("t-drafts-build");
  phase.run!.asks = { model: "gpt-old" };
  phase.sameAgent = { phaseId: phase.id, generation: phase.run!.generation, model: "gpt-old" };
  mock.phase("t-logs-build")[0].chosenBefore = [{ accountId: "acc-codex", asks: { model: "gpt-old" } }];
  await orchard.open("tasks/t-logs");
  const earlier = (await picker(start(page))).getByRole("region", { name: "Chosen before" }).locator("[data-row]");
  await expect(earlier).toHaveAccessibleDescription("Not listed now");
  await earlier.click({ force: true });
  await says(start(page), "Codex chooses the model");

  await orchard.open("tasks/t-drafts");
  const panel = page.getByRole("region", { name: "Continue Build" });
  await says(panel, "Codex, gpt-old");
  await expect(panel).toContainText("Codex does not list gpt-old now. Choose a model from the list first.");
  await expect(panel).not.toContainText("It is asked for it all the same");
  await audit(page);
  await asksFor(panel, "GPT Small");
  await expect(panel).not.toContainText("does not list");
  await expect(panel.getByText(NEW_ONE)).toBeVisible();

  Object.assign(mock.world.threads.find(({ id }) => id === "h2")!.run!, { asks: { model: "claude-opus-4" } });
  await orchard.open("threads/h2");
  await expect(page.getByRole("main")).toContainText("Claude Code does not list Opus 4 now.");
});

test("a start of the Lead, an answer, and a tap at a usage limit say too that the model is not listed", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [codex, project] = [mock.world.accounts.find(({ id }) => id === "acc-codex")!, mock.project("prj-orchard")];
  Object.assign(project.lead!, { asks: { model: "gpt-old" }, status: "idle" });
  mock.phase("t-replay-build")[0].run!.asks = { model: "gpt-older" };
  mock.project("prj-pack").lead!.asks = { model: "claude-opus-4" };
  mock.phase("t-drafts-build")[0].run!.asks = { model: "gpt-old" };
  await orchard.open("projects/prj-orchard/lead");
  await expect(theLead(page)).toContainText("Codex does not list gpt-old now.");
  await orchard.open("tasks/t-replay");
  await expect(page.getByText("Codex does not list gpt-older now. So nothing starts by itself with it.")).toBeVisible();
  // What the tap on this one starts is the Lead of its project.
  await orchard.open("tasks/t-council");
  await page.getByText("Ask the Lead instead").click();
  await expect(page.getByRole("article")).toContainText("Claude Code does not list Opus 4 now. It is asked for it all the same, and can refuse it.");

  Object.assign(codex, { available: false, why: "Usage limit reached.", limit: { until: new Date(Date.now() + 3_600_000).toISOString(), guessed: false } });
  await orchard.open("tasks/t-drafts");
  await expect(page.getByRole("region", { name: "Continue Build" })).toContainText("Codex does not list gpt-old now. It is asked for it all the same, and can refuse it.");
});

test("what a tool chooses by itself has the same name in the picker, beside the tap and in what is sent", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.offers.set("acc-codex", [{ name: "gpt-large", title: "GPT Large", isDefault: true }]);
  mock.proposes();
  mock.project("prj-orchard").agent = { accountId: "acc-codex" };
  await orchard.open("projects/prj-orchard/proposal");
  const line = page.getByRole("region", { name: "Write a month as CSV", exact: true });
  await expect(chosen(line)).toHaveAccessibleName("Who starts “Write a month as CSV”: Codex, GPT Large");
  await expect((await picker(line)).getByRole("region", { name: "The Lead suggests" }).locator("[data-row]")).toHaveAccessibleName("Codex, GPT Large");
  await page.keyboard.press("Escape");
  const decision = page.getByRole("region", { name: "Your decision" });
  await expect(decision).toContainText("with Codex, GPT Large");
  await expect(decision).not.toContainText("chooses the model");
  await page.getByRole("button", { name: "Accept and start when ready" }).click();
  await expect.poll(() => (orchard.sent().at(-1)?.body.starts as { asks?: object }[] | undefined)?.map(({ asks }) => asks)).toEqual([{ model: "gpt-large" }, { model: "gpt-large" }]);
});

test("another change of the Lead leaves its model as the owner chose it", async ({ page, orchard }) => {
  const { mock } = orchard;
  Object.assign(mock.world.accounts.find((one) => one.id === "acc-claude")!, { budget: "no_limit" });
  mock.project("prj-pack").lead = { accountId: "acc-claude", startsItself: false, asks: { model: "opus" }, status: "idle", isEnding: false, had: 0, waiting: [] };
  await orchard.open("projects/prj-pack/settings/lead");
  await page.getByRole("button", { name: "Change the Lead" }).click();
  const panel = page.locator(".panel").filter({ hasText: "Who sees questions first?" });
  await expect(chosen(panel)).toHaveAccessibleName("Agent for the Lead: Claude Code, Opus 9");
  await effortOf(panel, "low");
  await panel.getByRole("button", { name: "Save this Lead" }).click();
  await expect.poll(() => orchard.sent()[0]?.body.asks).toEqual({ model: "opus", effort: "low" });
});

test("what starts by itself is asked for exactly what the owner approved, or nothing starts", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.world.accounts.find((one) => one.id === "acc-codex")!.budget = "no_limit";
  await orchard.open("tasks/t-logs");
  const offer = await more(page, "Let phases start by themselves…");
  await says(offer, "Codex chooses the model");
  const open = await picker(offer);
  await expect(open.getByRole("button", { name: "Codex, GPT Large", exact: true })).toBeVisible();
  // A mistake in a name would only be noticed while nobody looks on.
  await open.getByRole("searchbox").fill("gpt-next");
  await expect(open).toContainText("No model of the lists fits “gpt-next”.");
  await expect(open.getByRole("region", { name: "As it is written" })).toHaveCount(0);
  await expect(open.locator("[data-row]")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(open).toHaveCount(0);
  // The window around it stays.
  await expect(offer).toBeVisible();
  await asksFor(offer, "GPT Large", "high");
  await expect(offer).toContainText("If Codex does not list this model any more by then, nothing starts and you read why.");
  await audit(page);
  await page.getByRole("button", { name: "Let them start by themselves" }).click();
  const itself = page.getByRole("region", { name: "Starts by itself" });
  await itself.getByText("Who and what").click();
  await expect(itself).toContainText("Modelgpt-large with high effort");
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

const OFFERS = [{ name: "sonnet", standsFor: "claude-sonnet-5-6", isDefault: true, efforts: ["low"] }, { name: "opus", standsFor: "claude-opus-5-6", efforts: ["low"] }];
const NEW_ONE = "With this choice a new agent takes over from the saved work.";

test("the agent that goes on has its own model, and the tap asks for exactly that one", async ({ page, orchard }) => {
  const { mock } = orchard;
  goesOnWithClaude(orchard);
  const [fresh, task] = mock.phase("t-logs-build");
  // Another one stepped in, and the agent keeps its own.
  task.phaseDetails[0]!.run!.models = [{ name: "claude-sonnet-5-6", answered: true }];
  fresh.sameAgent!.model = "claude-opus-5-6";
  mock.offers.set("acc-claude", OFFERS);
  await orchard.open("tasks/t-logs");
  const start = page.getByRole("region", { name: "Start Build" });
  await expect(chosen(start)).toHaveAccessibleName("Agent and model: Claude Code, Opus 5.6");
  await expect(start.getByText(/takes over/)).toHaveCount(0);
  await audit(page);
  await asksFor(start, "Sonnet 5.6");
  await expect(start.getByText(NEW_ONE)).toBeVisible();
  const open = await picker(start);
  await takeRow(open.getByRole("button", { name: "Same model The same agent goes on with Opus 5.6" }));
  await expect(chosen(start)).toHaveAccessibleName("Agent and model: Claude Code, Opus 5.6");
  await expect(start.getByText(NEW_ONE)).toHaveCount(0);
  await dock(page).getByRole("button", { name: "Start with Claude Code" }).click();
  await expect(page.getByText("Claude Code is working on Build")).toBeAttached();
  expect(orchard.sent()[0]!.body).toMatchObject({ accountId: "acc-claude", asks: { model: "claude-opus-5-6" } });
});

test("a phase with which nobody goes on takes the default of today, and nobody's place is taken", async ({ page, orchard }) => {
  const { mock } = orchard;
  goesOnWithClaude(orchard);
  const [fresh, task] = mock.phase("t-logs-build");
  delete fresh.sameAgent;
  Object.assign(fresh, { status: "stopped", run: { ...structuredClone(task.phaseDetails[0]!.run!), startedAt: new Date().toISOString() } });
  mock.offers.set("acc-claude", OFFERS);
  await orchard.open("tasks/t-logs");
  const again = page.getByRole("region", { name: "Continue Build" });
  await expect(chosen(again)).toHaveAccessibleName("Agent and model: Claude Code, Sonnet 5.6");
  await expect(again).not.toContainText("takes over");
});

test("an agent that the owner chose stays chosen if it never got to work, and takes the place of the one before", async ({ page, orchard }) => {
  goesOnWithClaude(orchard);
  const [fresh, task] = orchard.mock.phase("t-logs-build");
  fresh.sameAgent!.model = "claude-opus-9";
  const now = new Date().toISOString();
  Object.assign(fresh, { status: "stopped", run: { ...structuredClone(task.phaseDetails[0]!.run!), generation: 1, accountId: "acc-codex", startedAt: now, endedAt: now } });
  await orchard.open("tasks/t-logs");
  const start = page.getByRole("region", { name: "Continue Build" });
  await expect(chosen(start)).toHaveAccessibleName(/^Agent and model: Codex/);
  await expect(start.getByText(NEW_ONE)).toBeVisible();
  await takeRow((await picker(start)).getByRole("button", { name: "Same model The same agent goes on with Opus 9" }));
  await expect(chosen(start)).toHaveAccessibleName("Agent and model: Claude Code, Opus 9");
  await expect(start.getByText(NEW_ONE)).toHaveCount(0);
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
  orchard.mock.phase("t-logs-build")[0].sameAgent!.model = "claude-opus-9";
  await orchard.open("tasks/t-logs");
  const offer = await more(page, "Let phases start by themselves…");
  const note = offer.getByText(NEW_ONE);
  await expect(chosen(offer)).toHaveAccessibleName("Agent and model: Claude Code, Opus 9");
  await expect(note).toHaveCount(0);
  await takes(offer, /^Codex/);
  await expect(note).toBeVisible();
  // The review never goes on with anybody, so there is no other agent whose place somebody takes.
  await offer.getByRole("checkbox", { name: "Build" }).uncheck();
  await expect(note).toHaveCount(0);

  await offer.getByRole("checkbox", { name: "Build" }).check();
  await takeRow((await picker(offer)).getByRole("button", { name: "Same model The same agent goes on with Opus 9" }));
  await offer.getByRole("button", { name: "Let them start by themselves" }).click();
  const itself = page.getByRole("region", { name: "Starts by itself" });
  await itself.getByText("Who and what").click();
  await expect(itself).toContainText("Modelclaude-opus-9, and Claude Code chooses the effort");
  expect(orchard.sent()[0]!.body.asks).toEqual({ model: "claude-opus-9" });
});

test("each phase that starts by itself says with which model, and whose agent goes on or is replaced", async ({ page, orchard }) => {
  const { mock } = orchard;
  goesOnWithClaude(orchard);
  const [build, task] = mock.phase("t-logs-build");
  mock.offers.set("acc-claude", OFFERS);
  await orchard.open("tasks/t-logs");
  const offer = await more(page, "Let phases start by themselves…");
  // Nobody knows what the first one keeps, so nothing can be asked for, and the next one gets the default.
  const review = offer.getByText("Review starts with Claude Code, which chooses the model (now Sonnet 5.6), on your Claude plan.");
  await expect(review).toBeVisible();
  await expect(chosen(offer)).toHaveAccessibleName("Agent and model: Choose a model for Build");
  await expect(offer.getByText("If it cannot go on, a new agent takes over with Sonnet 5.6.")).toHaveCount(0);
  await audit(page);
  // Alone it stands in the line above.
  await offer.getByRole("checkbox", { name: "Build" }).uncheck();
  await expect(chosen(offer)).toHaveAccessibleName("Agent and model: Claude Code, Sonnet 5.6");
  await expect(review).toHaveCount(0);
  // With a model by its name all begin alike.
  await offer.getByRole("checkbox", { name: "Build" }).check();
  await asksFor(offer, "Opus 5.6");
  await expect(offer.getByText(/Review starts with/)).toHaveCount(0);

  // The other way round, the agent of the later one has another model than what is asked for.
  const after = task.phaseDetails.at(-1)!;
  after.sameAgent = { ...build.sameAgent!, model: "claude-opus-5-6" };
  delete build.sameAgent;
  mock.changed([task.id]);
  await expect(offer.getByText(/new agent takes over/)).toHaveCount(0);
  await asksFor(offer, "Sonnet 5.6");
  await expect(offer.getByText("With this choice a new agent takes over Review from the saved work.")).toBeVisible();
});

test("an answer checks the recorded model even when its short name now means another", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [asks] = mock.phase("t-aside-build");
  Object.assign(asks.run!, { accountId: "acc-claude", signedIn: "somebody-1", asks: { model: "opus" }, models: [{ name: "claude-opus-5-5", answered: true }] });
  mock.world.accounts.find(({ id }) => id === "acc-claude")!.signedIn = "somebody-1";
  asks.sameAgent = { phaseId: asks.id, generation: asks.run!.generation, model: "claude-opus-5-5" };
  mock.offers.set("acc-claude", [{ name: "opus", standsFor: "claude-opus-5-6", isDefault: true }]);
  await orchard.open("tasks/t-aside?question=req-keep");
  const card = page.getByRole("article", { name: "How long should set-aside edits be kept?" });
  const recorded = "goes on with Claude Code, Opus 5.5, on your Claude plan.";
  const missing = "Claude Code does not list Opus 5.5 now. So nothing starts by itself with it.";
  await expect(card).toContainText(recorded);
  await expect(card).toContainText(missing);
  await expect(card).not.toContainText("Opus 5.6");

  mock.offers.set("acc-claude", [{ name: "opus", standsFor: "claude-opus-5-6", isDefault: true }, { name: "claude-opus-5-5" }]);
  await page.reload();
  await expect(card).toContainText(recorded);
  await expect(card).not.toContainText(missing);
  await expect(card).not.toContainText("Opus 5.6");
});

test("the owner chooses the model for what a list of the Lead starts by itself, for each task alone", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.proposes();
  mock.project("prj-orchard").agent = { accountId: "acc-codex" };
  await orchard.open("projects/prj-orchard/proposal");
  const line = (title: string) => page.getByRole("region", { name: title, exact: true });
  await asksFor(line("Write a month as CSV"), "GPT Small", "low");
  await expect(chosen(line("Write a month as CSV"))).toHaveAccessibleName("Who starts “Write a month as CSV”: Codex, GPT Small · low");
  await expect(chosen(line("Name the kept edits in the export"))).toHaveAccessibleName("Who starts “Name the kept edits in the export”: Codex chooses the model");
  await audit(page);
  await page.getByRole("button", { name: "Accept and start when ready" }).click();
  await expect(page.getByText("Accepted", { exact: true })).toBeVisible();
  const starts = orchard.sent().at(-1)!.body.starts as object[];
  expect(starts).toMatchObject([{ key: "format", accountId: "acc-codex", asks: { model: "gpt-small", effort: "low" } }, { key: "kept", accountId: "acc-codex" }]);
  expect(starts[1]).not.toHaveProperty("asks");
  const made = mock.world.tasks.find((task) => task.title === "Write a month as CSV")!;
  expect(made.startsItself?.asks ?? made.phaseDetails[0]!.run?.asks).toEqual({ model: "gpt-small", effort: "low" });
});

test("the owner chooses the model of the Lead with its account, and it counts from the next run", async ({ page, orchard }) => {
  const { mock } = orchard;
  const project = mock.project("prj-pack");
  project.lead = { accountId: "acc-codex", startsItself: false, status: "idle", isEnding: false, had: 0, waiting: [] };
  await orchard.open("projects/prj-pack/settings/lead");
  const change = page.getByRole("button", { name: "Change the Lead" });
  const panel = page.locator(".panel").filter({ hasText: "Who sees questions first?" });
  const lead = (words: string) => expect(chosen(panel)).toHaveAccessibleName(`Agent for the Lead: ${words}`);
  await change.click();
  await lead("Codex chooses the model");
  await asksFor(panel, "GPT Large");
  await panel.getByRole("button", { name: "Cancel" }).click();
  await change.click();
  await lead("Codex chooses the model");

  await asksFor(panel, "GPT Large");
  Object.assign(project.lead, { status: "working", run: { generation: 1, accountId: "acc-codex", startedAt: "2026-12-23T10:00:00Z", publication: 0, revision: 0 } });
  mock.changed([], [project.id]);
  await expect(panel).toContainText("The Lead at work goes on with what it has. Its next run asks for this.");
  await audit(page);
  await panel.getByRole("button", { name: "I read what changed" }).click();
  await panel.getByRole("button", { name: "Save this Lead" }).click();
  await expect(panel).toHaveCount(0);
  await page.getByText("What it did and what it may do").click();
  await expect(page.getByRole("region", { name: "Project Lead" })).toContainText("gpt-large. Starts only when you tap");
  expect(orchard.sent().at(-1)!.body).toMatchObject({ accountId: "acc-codex", asks: { model: "gpt-large" }, was: { accountId: "acc-codex", startsItself: false } });
});

test("in the settings the right to start by itself stays with its account, and another one needs a tick of its own", async ({ page, orchard }) => {
  const project = orchard.mock.project("prj-pack");
  Object.assign(orchard.mock.world.accounts.find((one) => one.id === "acc-demo")!, { starts: "balanced", budget: "no_limit" });
  project.lead = { accountId: "acc-codex", startsItself: true, status: "idle", isEnding: false, had: 0, waiting: [] };
  await orchard.open("projects/prj-pack/settings/lead");
  await page.getByRole("button", { name: "Change the Lead" }).click();
  const panel = page.locator(".panel").filter({ hasText: "Who sees questions first?" });
  const may = panel.getByRole("checkbox", { name: "A worker’s question may start the Lead" });
  await expect(may).toBeChecked();
  await takes(panel, "Stand-in");
  await expect(may).not.toBeChecked();
  // Neither does a tick go along, and back on the first account it is as it was.
  await may.check();
  await takes(panel, "Codex");
  await expect(may).toBeChecked();
  await may.uncheck();
  await takes(panel, "Stand-in");
  await expect(may).not.toBeChecked();
  await may.check();
  await takes(panel, "Codex");
  await takes(panel, "Stand-in");
  await expect(may).not.toBeChecked();
  await panel.getByRole("button", { name: "Save this Lead" }).click();
  await expect(panel).toHaveCount(0);
  expect(orchard.sent().at(-1)!.body).toMatchObject({ accountId: "acc-demo", startsItself: false, was: { accountId: "acc-codex", startsItself: true } });
});

test("a tick that is not saved yet does not go to an account that somebody else made the Lead meanwhile", async ({ page, orchard }) => {
  const { mock } = orchard;
  const project = mock.project("prj-pack");
  Object.assign(mock.world.accounts.find((one) => one.id === "acc-demo")!, { starts: "balanced", budget: "no_limit" });
  project.lead = { accountId: "acc-codex", startsItself: false, status: "idle", isEnding: false, had: 0, waiting: [] };
  await orchard.open("projects/prj-pack/settings/lead");
  await page.getByRole("button", { name: "Change the Lead" }).click();
  const panel = page.locator(".panel").filter({ hasText: "Who sees questions first?" });
  const may = panel.getByRole("checkbox", { name: "A worker’s question may start the Lead" });
  await may.check();
  project.lead.accountId = "acc-demo";
  mock.changed([], ["prj-pack"]);
  await expect(panel).toContainText("the Lead of this project");
  await expect(may).not.toBeChecked();
  expect(orchard.sent()).toEqual([]);
});

test("what the owner chose for the Lead is there when they come back, and goes along as what they saw", async ({ page, orchard }) => {
  orchard.mock.project("prj-pack").lead = {
    accountId: "acc-codex", asks: { model: "gpt-large" }, startsItself: false, status: "working", isEnding: false, had: 0, waiting: [],
    run: { generation: 1, accountId: "acc-codex", startedAt: "2026-12-23T10:00:00Z", publication: 0, revision: 0, ownLogins: false },
  };
  await orchard.open("projects/prj-pack/settings/lead");
  const panel = page.locator(".panel").filter({ hasText: "Who sees questions first?" });
  const lead = (words: string) => expect(chosen(panel)).toHaveAccessibleName(`Agent for the Lead: ${words}`);
  await page.getByRole("button", { name: "Change the Lead" }).click();
  await lead("Codex, GPT Large");
  await takes(panel, /^Claude Code/);
  await lead("Claude Code chooses the model");
  await panel.getByRole("button", { name: "Save this Lead" }).click();
  await expect(panel).toHaveCount(0);
  const { body } = orchard.sent().at(-1)!;
  expect(body.asks).toBeUndefined();
  expect(body.was).toEqual({ accountId: "acc-codex", startsItself: false, asks: { model: "gpt-large" } });
});

/** The Lead starts by itself on Codex with this, and the owner opens its settings. */
async function changesLead(page: Page, orchard: { mock: Mock; open: (at: string) => Promise<unknown> }, asks: { model?: string; effort?: string }) {
  const { mock } = orchard;
  Object.assign(mock.world.accounts.find((one) => one.id === "acc-codex")!, { starts: "balanced", budget: "no_limit" });
  mock.project("prj-pack").lead = { accountId: "acc-codex", startsItself: true, asks, status: "idle", isEnding: false, had: 0, waiting: [] };
  await orchard.open("projects/prj-pack/settings/lead");
  await page.getByRole("button", { name: "Change the Lead" }).click();
  const panel = page.locator(".panel").filter({ hasText: "Who sees questions first?" });
  await expect(panel.getByRole("checkbox", { name: /may start the Lead/ })).toBeChecked();
  return panel;
}

test("a saved model or effort that the tool does not list any more is named, and nothing takes its place", async ({ page, orchard }) => {
  const { mock } = orchard;
  const panel = await changesLead(page, orchard, { model: "gpt-old", effort: "high" });
  const lead = (words: string) => expect(chosen(panel)).toHaveAccessibleName(`Agent for the Lead: ${words}`);
  await lead("Codex, gpt-old · high");
  const open = await picker(panel);
  await expect(open).toContainText("gpt-old is not listed now");
  await expect(open.getByText("Model not listed", { exact: true })).toBeVisible();
  await expect(open.locator("[data-row][aria-current]")).toHaveCount(0);
  await audit(page);
  // The model is back, but without that effort.
  mock.offers.set("acc-codex", [{ name: "gpt-old", title: "GPT Old", efforts: ["low"] }]);
  await page.reload();
  await page.getByRole("button", { name: "Change the Lead" }).click();
  await lead("Codex, GPT Old · high");
  await picker(panel);
  await expect(open.getByRole("button", { name: "Codex, GPT Old", exact: true })).toHaveAttribute("aria-current", "true");
  await expect(open).toContainText("high is not listed now");
  await expect(open.getByRole("radiogroup", { name: "Effort" }).getByRole("radio", { checked: true })).toHaveCount(0);
  await open.getByRole("radio", { name: "low" }).check();
  await expect(open).not.toContainText("is not listed now");
  await lead("Codex, GPT Old · low");
});

test("whoever lets a Lead start by itself on an account that is paid by use reads whose bill it is there", async ({ page, orchard }) => {
  const codex = orchard.mock.world.accounts.find(({ id }) => id === "acc-codex")!;
  const panel = await changesLead(page, orchard, {});
  await expect(panel).not.toContainText(/By use|Paid by use/);
  Object.assign(codex, { starts: "balanced", billed: "by_use", byUse: { mark: "m", number: 1 }, pays: "By use, whoever gets the bill of gateway.example." });
  await page.reload();
  await page.getByRole("button", { name: "Change the Lead" }).click();
  await expect(panel.getByRole("checkbox", { name: /may start the Lead/ })).toBeChecked();
  await expect(panel).toContainText("Paid by use");
  await expect(panel).toContainText("By use, whoever gets the bill of gateway.example.");
  await expect(panel).not.toContainText(codex.reach);
});

test("a chosen model is named while the tool's list loads and when it is refused", async ({ page, orchard }) => {
  let answer = () => {};
  const late = new Promise<void>((done) => (answer = done));
  await page.route("**/api/accounts/acc-codex/models", async (route) => {
    await late;
    await route.fulfill({ status: 409, json: { error: "blocked", message: "Codex cannot be asked now." } });
  });
  const panel = await changesLead(page, orchard, { model: "gpt-large", effort: "high" });
  const named = () => expect(chosen(panel)).toHaveAccessibleName("Agent for the Lead: Codex, gpt-large · high");
  await named();
  const open = await picker(panel);
  await expect(open).toContainText("Asking Codex which models it has…");
  await expect(open).toContainText("Asking Codex how much effort there is…");
  answer();
  await expect(open.getByRole("region", { name: "Codex", exact: true })).toContainText("Codex cannot be asked now.");
  await named();
  await audit(page);
});

test("an ended approval keeps the other choices while the owner replaces a lost reviewer", async ({ page, orchard }) => {
  const task = orchard.mock.task("t-logs");
  const [build, review] = task.phaseDetails;
  task.startsBefore = { number: 3, holds: false };
  task.startsItself = {
    ...task.startsBefore, phaseIds: [build!.id, review!.id], accountId: "acc-codex", asks: { model: "gpt-large", effort: "high" },
    agents: [{ phaseId: review!.id, accountId: "lost", asks: { model: "former" } }],
    by: "owner", at: new Date().toISOString(), tries: 1, triesUsed: 0, says: "Review stopped automatic starts. The old account changed.",
  };
  task.suggestedModels = [{ step: "Build", accountId: "acc-claude", model: "opus" }];
  await orchard.open("tasks/t-logs");
  await expect(start(page)).toContainText(task.startsItself.says);
  const offer = await more(page, "Let phases start by themselves…");
  const send = offer.getByRole("button", { name: "Let them start by themselves" });
  await expect(send).toHaveAccessibleDescription("Choose another agent for the step.");
  await expect(offer).toContainText("former · Choose an account.");
  await expect(offer.getByRole("button", { name: /^Agent for Build:/ })).toHaveCount(0);
  await offer.getByRole("button", { name: /^Agent for Review:/ }).click();
  const models = page.getByRole("dialog", { name: "Agent for Review" });
  await takeRow(models.getByRole("button", { name: "Codex, GPT Small", exact: true }).last());
  await send.click();
  await expect(offer).toHaveCount(0);
  expect(orchard.sent().at(-1)!.body).toMatchObject({
    before: { number: 3, holds: false }, tries: 1, accountId: "acc-codex", asks: { model: "gpt-large", effort: "high" },
    agents: [{ phaseId: review!.id, accountId: "acc-codex", asks: { model: "gpt-small" } }],
  });
});

test("Who and what names the reviewer when only a retry is left", async ({ page, orchard }) => {
  const task = orchard.mock.task("t-logs");
  const [build, review] = task.phaseDetails;
  build!.status = "done";
  review!.status = "ready";
  task.startsItself = { number: 3, holds: true, phaseIds: [review!.id], accountId: "acc-codex", agents: [{ phaseId: review!.id, accountId: "acc-claude", asks: { model: "claude-opus-5" } }], by: "owner", at: new Date().toISOString(), tries: 2, triesUsed: 0, says: "Review can try again." };
  orchard.mock.world.accounts.find((a) => a.id === "acc-claude")!.budget = "no_limit";
  orchard.mock.offers.set("acc-claude", [{ name: "claude-opus-5" }]);
  orchard.mock.startApproved(task);
  expect(task.startsItself?.phaseIds).toEqual([]);
  await orchard.open("tasks/t-logs?phase=t-logs-review");
  await page.getByText("What comes by itself after this").click();
  const itself = page.getByRole("region", { name: "Starts by itself" });
  await itself.getByText("Who and what", { exact: true }).click();
  await expect(itself).toContainText("Claude Code");
  await expect(itself).toContainText("claude-opus-5");
});

test("a project keeps the chosen model and effort even when all steps have other agents", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = mock.task("t-logs");
  const project = mock.project(task.projectId);
  delete project.agent;
  task.suggestedModels = task.phaseDetails.map(({ name: step }) => ({ step, accountId: "acc-codex", model: "gpt-small" }));
  mock.offers.set("acc-claude", OFFERS);
  await orchard.open("tasks/t-logs");
  const offer = await more(page, "Let phases start by themselves…");
  await asksFor(offer, "Opus 5.6", "low");
  await offer.getByRole("checkbox", { name: "Use for all new tasks in this project" }).check();
  await expect(offer.getByRole("button", { name: /^Agent for (Build|Review):/ })).toHaveCount(2);
  await offer.getByRole("button", { name: "Let them start by themselves" }).click();
  const asks = { model: "claude-opus-5-6", effort: "low" };
  await expect.poll(() => project.agent).toEqual({ accountId: "acc-claude", asks });
  expect(orchard.sent()[0]!.body).toMatchObject({ keep: true, asks, agents: task.phaseDetails.map(({ id }) => ({ phaseId: id, accountId: "acc-codex", asks: { model: "gpt-small" } })) });
});

test("the unused task account holds back no step on the task", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = mock.task("t-logs");
  task.suggestedModels = task.phaseDetails.map(({ name: step }) => ({ step, accountId: "acc-claude", model: "claude-opus-5" }));
  mock.offers.set("acc-claude", [{ name: "claude-opus-5" }]);
  mock.world.accounts.find((a) => a.id === "acc-claude")!.budget = "no_limit";
  mock.world.accounts.find((a) => a.id === "acc-codex")!.budget = "not_set";
  Object.assign(mock.world.accounts.find((a) => a.id === "acc-codex")!, { available: false, why: "Signed out." });
  await orchard.open("tasks/t-logs");
  const offer = await more(page, "Let phases start by themselves…");
  await expect(offer.getByRole("button", { name: /^Agent for Review:/ })).toBeVisible();
  await expect(offer).not.toContainText("Nothing starts");
  await expect(offer).not.toContainText("what Codex may spend");
  await expect(offer.getByRole("button", { name: "Let them start by themselves" })).toBeEnabled();
});

test("Who and what names a funded retry before a review that waits", async ({ page, orchard }) => {
  const task = orchard.mock.task("t-logs");
  const [build, review] = task.phaseDetails;
  build!.status = "ready";
  task.startsItself = { number: 3, holds: true, phaseIds: [build!.id, review!.id], accountId: "acc-codex", asks: { model: "gpt-large" }, agents: [{ phaseId: review!.id, accountId: "acc-claude", asks: { model: "claude-opus-5" } }], by: "owner", at: new Date().toISOString(), tries: 2, triesUsed: 0, says: "Build can try again. Review waits." };
  orchard.mock.world.accounts.find((a) => a.id === "acc-claude")!.budget = "not_set";
  orchard.mock.startApproved(task);
  expect(task.startsItself?.phaseIds).toEqual([review!.id]);
  await orchard.open("tasks/t-logs?phase=t-logs-build");
  await page.getByText("What comes by itself after this").click();
  const itself = page.getByRole("region", { name: "Starts by itself" });
  await itself.getByText("Who and what", { exact: true }).click();
  await expect(itself).toContainText("If Build fails, Codex tries again.");
  await expect(itself).not.toContainText("Review starts");
  await expect(itself).not.toContainText("chooses the effort");
  await expect(itself.getByRole("link", { name: "decide what Claude Code may spend" })).toHaveAttribute("href", /accounts/);
  await expect(itself).toContainText("Review waits");
  await expect(itself).toContainText("gpt-large");
  await expect(itself).toContainText("claude-opus-5");
});

test("Same model never sends the new default to a returning conversation", async ({ page, orchard }) => {
  goesOnWithClaude(orchard);
  orchard.mock.offers.set("acc-claude", OFFERS);
  await orchard.open("tasks/t-logs");
  const offer = await more(page, "Let phases start by themselves…");
  await expect(chosen(offer)).toHaveAccessibleName("Agent and model: Choose a model for Build");
  const tap = offer.getByRole("button", { name: "Let them start by themselves" });
  await expect(tap).toHaveAccessibleDescription("Choose a model for Build.");
  expect(orchard.sent()).toHaveLength(0);
  await asksFor(offer, "Opus 5.6");
  await expect(offer.getByText(NEW_ONE)).toHaveCount(0);
  await tap.click();
  await expect.poll(() => orchard.sent().length).toBe(1);
  const { choices, agents } = orchard.sent()[0]!.body;
  expect(choices).toContainEqual(expect.objectContaining({ phaseId: "t-logs-build", source: "same" }));
  expect(agents).toContainEqual(expect.objectContaining({ phaseId: "t-logs-build", asks: { model: "claude-opus-5-6" } }));
  expect(JSON.stringify(agents)).not.toContain("sonnet");
});

test("approving again never fills in an unknown conversation model from the task", async ({ page, orchard }) => {
  goesOnWithClaude(orchard);
  orchard.mock.offers.set("acc-claude", OFFERS);
  const task = orchard.mock.task("t-logs");
  task.startsBefore = { number: 3, holds: false };
  task.startsItself = {
    ...task.startsBefore, phaseIds: ["t-logs-build"], accountId: "acc-claude", asks: { model: "sonnet" },
    agents: [{ phaseId: "t-logs-build", accountId: "acc-claude", same: true }],
    by: "owner", at: new Date().toISOString(), tries: 1, triesUsed: 0, says: "Choose a model for Build.",
  };
  await orchard.open("tasks/t-logs");
  const offer = await more(page, "Let phases start by themselves…");
  const tap = offer.getByRole("button", { name: "Let it start by itself" });
  await expect(tap).toHaveAccessibleDescription("Choose a model for Build.");
  await expect(chosen(offer)).toHaveAccessibleName("Agent and model: Choose a model for Build");
  expect(orchard.sent()).toHaveLength(0);
  await asksFor(offer, "Opus 5.6");
  await tap.click();
  await expect.poll(() => orchard.sent().length).toBe(1);
  expect(orchard.sent()[0]!.body).toMatchObject({
    before: { number: 3, holds: false },
    choices: [{ phaseId: "t-logs-build", source: "same", model: "claude-opus-5-6" }],
    agents: [{ phaseId: "t-logs-build", asks: { model: "claude-opus-5-6" } }],
  });
});

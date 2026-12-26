import type { Page } from "@playwright/test";

import type { Mock } from "../../mock/server.ts";
import { audit, dock, expect, more, test } from "./orchard.ts";

const asksFor = "It asks for";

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
  await card.getByRole("radio", { name: /Codex/ }).check();
  const chosen = card.getByRole("region", { name: "Model and effort" });
  await expect(chosen).toContainText(`${asksFor} the model and effort that Codex takes by itself.`);
  expect(orchard.mock.askedForModels, "nobody asks a tool before the list is opened").toBe(0);

  await chosen.getByText("Choose the model and the effort").click();
  await chosen.getByRole("radio", { name: /GPT Large/ }).check();
  const efforts = chosen.getByRole("radiogroup", { name: "Effort" });
  await expect(efforts.getByRole("radio")).toHaveCount(5);
  await efforts.getByRole("radio", { name: "xhigh" }).check();
  await expect(chosen).toContainText(`${asksFor} gpt-large with xhigh effort.`);
  await audit(page);
  // This one does not have it, so the choice of the effort goes.
  await chosen.getByRole("radio", { name: /GPT Small/ }).check();
  await expect(chosen).toContainText(`${asksFor} gpt-small, with the effort that Codex takes by itself.`);
  await efforts.getByRole("radio", { name: "low" }).check();

  // Another tool has other models. What was chosen for the first one is still there on the way back.
  await card.getByRole("radio", { name: /Claude Code/ }).check();
  await expect(chosen).toContainText(`${asksFor} the model and effort that Claude Code takes by itself.`);
  await card.getByRole("radio", { name: /Codex/ }).check();
  await expect(chosen).toContainText(`${asksFor} gpt-small with low effort.`);
  await dock(page).getByRole("button", { name: "Start with Codex" }).click();
  await expect(page.getByText("Codex is working on Build")).toBeAttached();
  expect(orchard.sent()[0]!.body.asks).toEqual({ model: "gpt-small", effort: "low" });
  await page.getByText("Details", { exact: true }).click();
  await expect(page.getByRole("definition").filter({ hasText: "gpt-small with low effort" })).toBeVisible();

  await loadsANewerPage(page, orchard);
});

test("a choice that the owner takes back is no unfinished work", async ({ page, orchard }) => {
  await orchard.open("tasks/t-logs");
  const card = page.getByRole("region", { name: "Start Build" });
  await card.getByRole("radio", { name: /Codex/ }).check();
  const chosen = card.getByRole("region", { name: "Model and effort" });
  await chosen.getByText("Choose the model and the effort").click();
  await chosen.getByRole("radio", { name: /GPT Large/ }).check();
  await chosen.getByRole("radio", { name: /takes by itself/ }).check();
  await expect(chosen).toContainText(`${asksFor} the model and effort that Codex takes by itself.`);
  await loadsANewerPage(page, orchard);
});

test("an effort that the model does not have any more can be taken away", async ({ page, orchard }) => {
  const [phase] = orchard.mock.phase("t-drafts-build");
  phase.run!.asks = { model: "gpt-large", effort: "high" };
  orchard.mock.offers.set("acc-codex", [{ name: "gpt-large", efforts: [] }]);
  await orchard.open("tasks/t-drafts");
  const panel = page.getByRole("region", { name: "Continue Build" });
  await panel.getByText("With Codex, gpt-large with high effort").click();
  await panel.getByText("Choose the model and the effort").click();
  await expect(panel).toContainText("This model has no choice of effort.");
  await panel.getByRole("radiogroup", { name: "Effort" }).getByRole("radio", { name: "As it is" }).click();
  await expect(panel).toContainText(`${asksFor} gpt-large, with the effort that Codex takes by itself.`);
  await expect(panel.getByRole("radiogroup", { name: "Effort" })).toHaveCount(0);
  await dock(page).getByRole("button", { name: "Continue with Codex" }).click();
  await expect(page.getByText("Codex is working on Build")).toBeAttached();
  expect(orchard.sent()[0]!.body.asks).toEqual({ model: "gpt-large" });
});

test("a model that is in no list goes to the tool as the owner writes it", async ({ page, orchard }) => {
  orchard.mock.offers.delete("acc-codex");
  await orchard.open("tasks/t-logs");
  const card = page.getByRole("region", { name: "Start Build" });
  await card.getByRole("radio", { name: /Codex/ }).check();
  const chosen = card.getByRole("region", { name: "Model and effort" });
  await chosen.getByText("Choose the model and the effort").click();
  await expect(chosen).toContainText("Codex does not say which models it has. You can still write a name.");
  await chosen.getByRole("radio", { name: /Another one/ }).check();
  const go = dock(page).getByRole("button", { name: "Start with Codex" });
  await expect(chosen).toContainText(`${asksFor} a model that you still have to name.`);
  await expect(go).toHaveAccessibleDescription("Write the name of the model first.");
  await chosen.getByLabel("Its name").fill("--sandbox");
  await expect(go).toHaveAccessibleDescription("The name of a model has no spaces and no special letters.");
  await chosen.getByLabel("Its name").fill("gpt-next");
  await audit(page);
  await go.click();
  await expect(page.getByText("Codex is working on Build")).toBeAttached();
  expect(orchard.sent()[0]!.body.asks).toEqual({ model: "gpt-next" });
});

test("the next worker of a phase asks for the same, and an older choice is one tap away", async ({ page, orchard }) => {
  const [phase] = orchard.mock.phase("t-drafts-build");
  phase.run!.asks = { model: "gpt-large", effort: "high" };
  const [fresh] = orchard.mock.phase("t-logs-build");
  fresh.chosenBefore = [{ accountId: "acc-codex", asks: { effort: "low" } }];

  await orchard.open("tasks/t-logs");
  const start = page.getByRole("region", { name: "Start Build" });
  await start.getByRole("radio", { name: /Codex/ }).check();
  await expect(start).toContainText(`${asksFor} the model and effort that Codex takes by itself.`);
  await start.getByRole("button", { name: "As before: the model that Codex takes by itself, with low effort" }).click();
  await expect(start).toContainText(`${asksFor} the model that Codex takes by itself, with low effort.`);
  await expect(start.getByRole("button", { name: /As before/ })).toHaveCount(0);
  await expect(start.getByText(asksFor)).toBeFocused();

  await orchard.open("tasks/t-drafts");
  const panel = page.getByRole("region", { name: "Continue Build" });
  await panel.getByText("With Codex, gpt-large with high effort").click();
  await expect(panel).toContainText(`${asksFor} gpt-large with high effort.`);
  // The tool may have changed since. Then nothing starts, and the choice is still there.
  orchard.mock.offers.set("acc-codex", [{ name: "gpt-large", efforts: ["low"] }]);
  await dock(page).getByRole("button", { name: "Continue with Codex" }).click();
  await expect(page.getByRole("alert")).toContainText("gpt-large does not have the effort high. It has low.");
  await panel.getByText("Choose the model and the effort").click();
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
  await offer.getByRole("radio", { name: /Codex/ }).check();
  const chosen = offer.getByRole("region", { name: "Model and effort" });
  await expect(chosen).toContainText(`${asksFor} the model and effort that Codex takes by itself.`);
  await chosen.getByText("Choose the model and the effort").click();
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
  await page.getByText("Details", { exact: true }).click();
  await expect(page.getByRole("definition").filter({ hasText: "gpt-large with high effort" })).toBeVisible();
});

test("the owner chooses the model for what a list of the Lead starts by itself", async ({ page, orchard }) => {
  const { mock } = orchard;
  mock.proposes();
  await orchard.open("projects/prj-orchard/proposal");
  const starts = page.getByRole("group", { name: "Starts with Codex" });
  await expect(starts).toContainText(`${asksFor} the model and effort that Codex takes by itself.`);
  await starts.getByText("Choose the model and the effort").click();
  await starts.getByRole("radio", { name: /GPT Small/ }).check();
  await expect(starts).toContainText(`${asksFor} gpt-small, with the effort that Codex takes by itself.`);
  await audit(page);
  await page.getByRole("button", { name: "Accept all 3 tasks" }).click();
  await expect(page.getByText("Accepted", { exact: true })).toBeVisible();
  expect(orchard.sent().at(-1)!.body.starts).toMatchObject([{ key: "format", accountId: "acc-codex", asks: { model: "gpt-small" } }]);
  const made = mock.world.tasks.find((task) => task.title === "Write a month as CSV")!;
  expect(made.startsItself?.asks ?? made.phaseDetails[0]!.run?.asks).toEqual({ model: "gpt-small" });
});

test("the owner chooses the model of the Lead with its account, and it counts from the next run", async ({ page, orchard }) => {
  const { mock } = orchard;
  const project = mock.project("prj-pack");
  project.lead = { accountId: "acc-codex", startsItself: false, status: "idle", isEnding: false, had: 0, waiting: [] };
  await orchard.open("projects/prj-pack");
  const change = page.getByRole("button", { name: "Change the Lead" });
  const panel = page.locator(".panel").filter({ hasText: "Who sees questions first?" });
  await change.click();
  await expect(panel).toContainText(`${asksFor} the model and effort that Codex takes by itself.`);
  await panel.getByText("Choose the model and the effort").click();
  await panel.getByRole("radio", { name: /GPT Large/ }).check();
  await panel.getByRole("button", { name: "Cancel" }).click();
  await change.click();
  await expect(panel).toContainText(`${asksFor} the model and effort that Codex takes by itself.`);

  await panel.getByText("Choose the model and the effort").click();
  await panel.getByRole("radio", { name: /GPT Large/ }).check();
  Object.assign(project.lead, { status: "working", run: { generation: 1, accountId: "acc-codex", startedAt: "2026-12-23T10:00:00Z", publication: 0, revision: 0 } });
  mock.changed([], [project.id]);
  await expect(panel).toContainText("The Lead at work goes on with what it has. Its next run asks for this.");
  await audit(page);
  await panel.getByRole("button", { name: "I read what changed" }).click();
  await panel.getByRole("button", { name: "Save this Lead" }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Project Lead" })).toContainText("Asks forgpt-large, with the effort that Codex takes by itself");
  expect(orchard.sent().at(-1)!.body).toMatchObject({ accountId: "acc-codex", asks: { model: "gpt-large" }, was: { accountId: "acc-codex", startsItself: false } });

  // The same choice is there when the owner comes back, and goes along as what they saw.
  await change.click();
  await expect(panel).toContainText(`${asksFor} gpt-large, with the effort that Codex takes by itself.`);
  await panel.getByRole("radio", { name: /Claude Code/ }).check();
  await expect(panel).toContainText(`${asksFor} the model and effort that Claude Code takes by itself.`);
  await panel.getByRole("button", { name: "Save this Lead" }).click();
  await expect(panel).toHaveCount(0);
  const { body } = orchard.sent().at(-1)!;
  expect(body.asks).toBeUndefined();
  expect(body.was).toEqual({ accountId: "acc-codex", startsItself: false, asks: { model: "gpt-large" } });
});

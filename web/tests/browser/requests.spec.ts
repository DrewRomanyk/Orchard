// Guards tap, data: a merge that was only asked for never reads as done, and asking again says that it could happen twice
import type { Page } from "@playwright/test";
import { audit, expect, test } from "./orchard.ts";

const PULL = "tasks/t-pays?panel=artifact.t-pays.art-pull";
const question = (page: Page) => page.getByRole("dialog");
const merge = (page: Page) => page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Merge with the bot", exact: true }) });
const happened = (page: Page) => page.locator("details", { has: page.locator("#happened") });
const openActions = (page: Page) => page.getByText(/^All actions and permissions/).click();
const openHappened = (page: Page) => page.locator("#happened").click();

/** A made-up company merges by a comment, and a check of its own tells how it went. */
const ACME = {
  format: 1, kind: "orchard/pull-request",
  defaults: { actions: { merge: { title: "Merge with the bot", does: "comment", with: { text: "/merge" }, later: { part: "acme/merge" } } } },
};

test.beforeEach(({ orchard }) => {
  orchard.mock.artifacts.fill();
  orchard.mock.artifacts.change(["kinds", "orchard/pull-request", "override"], { text: JSON.stringify(ACME), after: 0, files: "files-of-pull-request" } as never);
});

test("a merge by a comment was only asked for, until its own check says how it went", async ({ page, orchard }) => {
  const { artifacts } = orchard.mock;
  await orchard.open(PULL);
  await openActions(page);
  await merge(page).getByRole("button", { name: "Merge with the bot…" }).click();
  const ask = question(page);
  await ask.getByText("Details").click();
  await expect(ask).toContainText("Tracked via “acme/merge”.");
  await audit(page);
  await ask.getByRole("button", { name: "Merge with the bot" }).click();
  await expect(ask).toBeHidden();
  await expect(page.getByRole("status").filter({ hasText: "Waiting for “Merge with the bot” to happen." })).toBeVisible();
  await openHappened(page);
  await expect(happened(page)).toContainText("Merge with the bot was asked for, and nobody answered yet by you");
  await expect(happened(page)).toContainText("Waiting for acme/merge");
  await audit(page);

  // A second one has to wait for the end of the first.
  await merge(page).getByRole("button", { name: "Merge with the bot…" }).click();
  await expect(ask).toContainText("Already in progress.");
  await expect(ask.getByRole("button", { name: "Merge with the bot" })).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");

  artifacts.answers("art-pull", { state: "running" });
  await expect(happened(page)).toContainText("somebody is at work on it");
  artifacts.answers("art-pull", { state: "happened", happenedTo: "aaaaaaaaaaaaaaaaaaaa" });
  await expect(happened(page)).toContainText("was asked for, and it happened");
  await expect(happened(page)).toContainText("Asked on 9f31c2e, applied to aaaaaaa.");
});

test("each try stands there with its own link, and after the last one a tap asks again", async ({ page, orchard }) => {
  const { artifacts } = orchard.mock;
  await orchard.open(PULL);
  await openActions(page);
  await openHappened(page);
  await merge(page).getByRole("button", { name: /Let somebody else/ }).click();
  const choose = question(page);
  await choose.getByRole("radio", { name: /^By itself/ }).check();
  await choose.getByRole("radio", { name: /^As soon as it can/ }).check();
  await choose.getByLabel("Tries in all").fill("0");
  await expect(choose.getByText("It can try 1 to 10 times")).toBeVisible();
  await choose.getByLabel("Tries in all").fill("2");
  await expect(choose.getByLabel("The whole rule")).toContainText("If that fails, it tries once more after 5 minutes.");
  await choose.getByRole("button", { name: "Let this happen" }).click();
  await expect(choose).toBeHidden();
  expect(orchard.sent().at(-1)).toMatchObject({ body: { when: "as_soon_as_possible", conditions: [], again: { tries: 2, minutes: 5 } } });
  await expect(merge(page).getByRole("list", { name: "What it waits for" })).toContainText("“All checks ended, and none failed” is “yes” (now: no)");

  artifacts.happens("art-pull", "checks_passed", { checks: "passed", checks_ended_well: true, merge: "ready" });
  await expect(merge(page).getByRole("status")).toContainText("It was asked for, and nobody answered yet");
  artifacts.answers("art-pull", { state: "failed", why: "flaky", outcome: "timed_out", link: "https://ci.example.com/1", nextAt: new Date(Date.now() + 300_000).toISOString() });
  await expect(happened(page)).toContainText("“acme/merge” ran out of time. It looks like a fault of the machines.");
  await expect(happened(page)).toContainText("Next retry");
  await expect(merge(page).getByRole("status")).toContainText("The next try comes");
  const held = "The retry waits for the task to come back.";
  const prior = artifacts.get("art-pull").actions.find((one) => one.request?.tries.length)!;
  delete prior.request!.nextAt;
  artifacts.answers("art-pull", { retryWaits: held });
  await expect(happened(page)).toContainText(held);
  await expect(happened(page)).not.toContainText("Next retry");
  await expect(merge(page).getByRole("status")).toContainText(held);
  await expect(merge(page).getByRole("status")).not.toContainText("The next try comes");
  artifacts.asksAgain("art-pull");
  await expect(merge(page).getByRole("status")).toContainText("as try 2");
  artifacts.answers("art-pull", { state: "failed", why: "unknown", outcome: "failure", link: "https://ci.example.com/2", stopped: "last_try" });

  const needs = page.getByRole("region", { name: "Merge with the bot failed" });
  await expect(needs).toContainText("“acme/merge” failed. Nobody can tell why. There is no try left.");
  await needs.getByText("2 attempts").click();
  await expect(needs.getByRole("list", { name: "Attempts" }).getByRole("listitem")).toHaveCount(2);
  await audit(page);
  const attempt = needs.getByRole("link", { name: /^View ?: attempt 1 of acme.merge$/ });
  await expect(attempt).toHaveAttribute("href", "https://ci.example.com/1");
  await expect(attempt).toHaveAttribute("rel", "noopener noreferrer");
  await expect(needs).toContainText("https://ci.example.com/1");
  await needs.getByRole("button", { name: "Retry…" }).click();
  await question(page).getByRole("button", { name: "Merge with the bot" }).click();
  await expect(needs).toBeHidden();
});

for (const state of ["refused", "did_not"] as const) for (const answer of ["Dismiss", "It happened"]) {
  test(`the owner settles a failed request when an old answer ends its retries: ${state}, ${answer}`, async ({ page, orchard }) => {
    const { artifacts } = orchard.mock;
    await orchard.open(PULL);
    await openActions(page);
    await openHappened(page);
    await merge(page).getByRole("button", { name: "Merge with the bot…" }).click();
    await question(page).getByRole("button", { name: "Merge with the bot" }).click();
    await expect(question(page)).toBeHidden();
    const action = artifacts.get("art-pull").actions.find((one) => one.request?.tries.length)!;
    action.state = state;
    artifacts.answers("art-pull", { state: "failed", why: "unknown", stopped: "last_try" });
    const needs = page.getByRole("region", { name: "Merge with the bot failed" });
    await expect(needs).toContainText("There is no try left.");
    await needs.getByRole("button", { name: answer }).click();
    await expect(needs).toBeHidden();
    if (answer === "Dismiss") {
      expect(action.request?.stopped).toBe("settled");
      await expect(happened(page)).toContainText("did not happen, as you said");
    } else {
      await expect(happened(page)).toContainText("it happened");
      await expect(happened(page)).not.toContainText("was refused");
      await expect(happened(page)).not.toContainText("did not happen");
      await expect(happened(page).getByText("Try it again…")).toBeHidden();
    }
  });
}

test("nobody answered: the owner says how it went, or asks again and reads what that can do", async ({ page, orchard }) => {
  const { artifacts } = orchard.mock;
  await orchard.open(PULL);
  await openActions(page);
  await openHappened(page);
  await merge(page).getByRole("button", { name: "Merge with the bot…" }).click();
  await question(page).getByRole("button", { name: "Merge with the bot" }).click();
  await expect(question(page)).toBeHidden();
  const run = "https://ci.example.com/retained-run";
  artifacts.answers("art-pull", { state: "no_answer", why: "silent", link: run });
  const needs = page.getByRole("region", { name: "Did “Merge with the bot” happen?" });
  const link = needs.getByRole("link", { name: "View run" });
  await expect(link).toHaveAttribute("href", run);
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  await expect(needs).toContainText(run);
  await expect(needs).toContainText("It was asked for, and nobody answered in time.");
  await audit(page);
  await needs.getByRole("button", { name: "Retry…" }).click();
  await expect(question(page)).toContainText("The previous attempt may have succeeded. Running again could repeat it.");
  await expect(question(page).getByRole("button", { name: "Merge with the bot" })).not.toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");
  await needs.getByRole("button", { name: "It did not" }).click();
  await expect(needs).toBeHidden();
  await expect(happened(page)).toContainText("did not happen, as you said");
});

test("the owner takes a ready-made choice, and sees whom it still waits for", async ({ page, orchard }) => {
  await orchard.open(PULL);
  await openActions(page);
  await merge(page).getByRole("button", { name: /Let somebody else/ }).click();
  const choose = question(page);
  await expect(choose.getByRole("group", { name: "When?" })).toBeHidden();
  await choose.getByRole("radio", { name: /^By itself/ }).check();
  await expect(choose.getByRole("radio", { name: /^My own conditions/ })).toBeChecked();
  await choose.getByRole("radio", { name: /^When all reviewers agreed/ }).check();
  const part = choose.getByRole("checkbox", { name: /^“Asked for a review and did not approve what it is now” is at most 0/ });
  await expect(part).toBeChecked();
  await expect(part).toBeDisabled();
  await audit(page);
  await choose.getByRole("radio", { name: "Everywhere" }).check();
  await choose.getByRole("button", { name: "See what would change" }).click();
  await choose.getByRole("button", { name: "Let this happen" }).click();
  await expect(choose).toBeHidden();
  const text = JSON.parse(orchard.mock.artifacts.kind("orchard/pull-request").override!.text) as { defaults: { actions: { merge: { who: object } } } };
  expect(text.defaults.actions.merge.who).toEqual({ may: "by_itself", when: "all_agreed", again: { tries: 3, minutes: 5 } });
  await expect(merge(page).getByRole("list", { name: "What it waits for" })).toContainText("“Asked for a review and did not approve what it is now” is at most 0 (now: 1)");
  // Whoever opens it again finds the same choice.
  await merge(page).getByRole("button", { name: /Change this/ }).click();
  await expect(choose.getByRole("radio", { name: /^When all reviewers agreed/ })).toBeChecked();
});

test("a panel hears that it was asked for, and not that it is done", async ({ page, orchard }) => {
  const { artifacts } = orchard.mock;
  artifacts.files.set("orchard/pull-request", `<!doctype html><body><button>Tap</button><p id="said"></p><script>
    const say = (method, params = {}, id) => parent.postMessage({ jsonrpc: "2.0", method, params, ...(id && { id }) }, "*");
    say("ui/initialize", {}, 1); say("ui/notifications/initialized"); say("ui/notifications/size-changed", { height: 120 });
    document.querySelector("button").onclick = () => say("orchard/suggest", { action: "merge", input: {} }, 7);
    addEventListener("message", ({ data }) => { if (data.id === 7) document.querySelector("#said").textContent = JSON.stringify(data.result); });
  </script>`);
  await orchard.open(PULL);
  await page.getByText("Conversations and files", { exact: true }).click();
  const panel = page.frameLocator('iframe[title="Panel by orchard/pull-request"][data-shown]');
  await panel.getByRole("button", { name: "Tap" }).click();
  const look = page.getByRole("button", { name: "Look at it…" });
  await expect(look.or(question(page))).toBeVisible();
  if (await look.isVisible()) await look.click();
  await question(page).getByRole("button", { name: "Merge with the bot" }).click();
  await expect(panel.locator("#said")).toContainText('"state":"asked"');
});

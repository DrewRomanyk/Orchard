// Guards tap: a hold says who set it, and what can happen after release
import type { Page } from "@playwright/test";
import type { ArtifactField } from "../../src/api/types.ts";
import { audit, expect, test, type Orchard } from "./orchard.ts";

const PULL = "tasks/t-pays?panel=artifact.t-pays.art-pull";
const held = (page: Page) => page.getByRole("region", { name: "On hold", exact: true });
const overview = (page: Page) => page.getByRole("region", { name: "Artifact overview" });
const menu = (page: Page) => overview(page).getByRole("button", { name: /^More actions for / });
const merges = (page: Page) => page.getByRole("button", { name: "Merge…", exact: true });

/** What a new reading says about it. */
function reads({ mock }: Orchard, values: Record<string, string | boolean | undefined>) {
  const pull = mock.artifacts.all.get("art-pull")!;
  pull.fields = pull.fields.map(({ value, ...field }): ArtifactField => {
    const now = field.name in values ? values[field.name] : value;
    return { ...field, ...(now !== undefined && { value: now }) };
  });
  mock.artifacts.changed(pull);
}

test.beforeEach(({ orchard }) => { orchard.mock.artifacts.fill(); });

test("the owner holds a merge with one tap, sees who did, and takes it away again", async ({ page, orchard }) => {
  await orchard.open(PULL);
  await page.getByText(/^All actions and permissions/).click();
  await expect(merges(page)).toHaveCount(1);
  await expect(held(page)).toHaveCount(0);
  await menu(page).click();
  await page.getByRole("menuitem", { name: "Hold the merge" }).click();
  await expect(held(page)).toContainText(`, by ${orchard.mock.artifacts.owner}.`);
  await expect(page.getByText("On hold. Nothing merges it now.")).toBeAttached();
  await expect(held(page)).toContainText("On hold since");
  await expect(held(page)).toContainText("Nothing in Orchard merges this.");
  await expect(held(page)).toBeFocused();
  await expect(overview(page).getByRole("status")).toContainText("On hold");
  await expect(merges(page)).toHaveCount(0);
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/artifacts/art-pull/hold" });
  await menu(page).click();
  // Before it is there it lacks the item too, and Escape would close the panel behind it.
  await expect(page.locator("[role=menu]:focus, [role=menu] :focus")).toHaveCount(1);
  await expect(page.getByRole("menuitem", { name: "Hold the merge" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await audit(page);

  await expect(held(page)).not.toContainText("it merges by itself");
  await expect(held(page)).toContainText("Without the hold you merge it with a tap.");
  await held(page).getByRole("button", { name: "Take the hold away" }).click();
  await expect(held(page)).toHaveCount(0);
  await expect(merges(page)).toHaveCount(1);
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/artifacts/art-pull/hold/end", body: { number: 1 } });
  expect(orchard.sent().filter(({ path }) => path.endsWith("/act"))).toHaveLength(0);
});

test("a label that holds it says who set it, and only its source can take it away", async ({ page, orchard }) => {
  reads(orchard, { on_hold: true, held_by: "the label “hold <b>”, set by kim" });
  await orchard.open(PULL);
  await expect(held(page)).toContainText("On hold where it is: the label “hold <b>”, set by kim.");
  await expect(held(page).getByRole("button")).toHaveCount(0);
  await page.getByText(/^All actions and permissions/).click();
  await expect(merges(page)).toHaveCount(0);
  await audit(page);
  // The owner can hold it too, and then both have to go.
  await menu(page).click();
  await page.getByRole("menuitem", { name: "Hold the merge" }).click();
  await expect(held(page)).toContainText("On hold since");
  reads(orchard, { on_hold: false, held_by: undefined });
  await expect(held(page)).not.toContainText("set by kim");
  await expect(held(page)).toContainText("On hold since");
});

test("what nobody can tell is no yes, and a merge under way is not stopped by a hold", async ({ page, orchard }) => {
  reads(orchard, { on_hold: undefined });
  await orchard.open(PULL);
  await expect(held(page)).toContainText("Nobody can tell now whether somebody holds this merge.");
  await page.getByText(/^All actions and permissions/).click();
  await expect(merges(page)).toHaveCount(0);
  reads(orchard, { on_hold: false, auto_merge: true });
  await expect(held(page)).toHaveCount(0);
  await menu(page).click();
  await page.getByRole("menuitem", { name: "Hold the merge" }).click();
  await expect(held(page)).toContainText("It can still be merged outside Orchard. Stop it there.");
  await expect(page.getByText("What goes on already can still merge it.")).toBeAttached();
  await audit(page);
});

test("a hold on another artifact with the same change says on which one, and can end here", async ({ page, orchard }) => {
  const pull = orchard.mock.artifacts.all.get("art-pull")!;
  pull.held = { number: 5, by: orchard.mock.artifacts.owner, at: "2026-12-28T10:00:00Z", on: "The card <b>" };
  await orchard.open(PULL);
  await expect(held(page)).toContainText(`, by ${orchard.mock.artifacts.owner}.`);
  await expect(held(page)).toContainText("Also on “The card <b>”, the same change.");
  await expect(held(page)).toContainText("Taking it away ends the hold there too.");
  await audit(page);
  // It can hold this one by itself as well.
  await menu(page).click();
  await page.getByRole("menuitem", { name: "Hold the merge" }).click();
  await expect(held(page)).toContainText(`, by ${orchard.mock.artifacts.owner}.`);
  await held(page).getByRole("button", { name: "Take the hold away" }).click();
  await expect(held(page)).toHaveCount(0);
});

test("a hold in a project that is deleted now still counts, and ends here", async ({ page, orchard }) => {
  const pull = orchard.mock.artifacts.all.get("art-pull")!;
  pull.held = { number: 5, by: orchard.mock.artifacts.owner, at: "2026-12-28T10:00:00Z", on: "" };
  await orchard.open(PULL);
  await expect(held(page)).toContainText(`, by ${orchard.mock.artifacts.owner}.`);
  await expect(held(page)).toContainText("This is the same change in a project that is deleted now.");
  await expect(held(page)).not.toContainText("it merges by itself");
  await expect(held(page)).toContainText("Without the hold you merge it with a tap.");
  await audit(page);
  // The one that the owner sets here is another hold, and the button is for that one at once.
  await menu(page).click();
  await page.getByRole("menuitem", { name: "Hold the merge" }).click();
  await expect(held(page)).not.toContainText("deleted now");
  await held(page).getByRole("button", { name: "Take the hold away" }).click();
  await expect(held(page)).toHaveCount(0);
});

test("a page from before a new hold does not end that one", async ({ page, orchard }) => {
  const pull = orchard.mock.artifacts.all.get("art-pull")!;
  pull.held = { number: 3, by: orchard.mock.artifacts.owner, at: "2026-12-28T10:00:00Z" };
  await orchard.open(PULL);
  const end = held(page).getByRole("button", { name: "Take the hold away" });
  await expect(end).toBeVisible();
  // The owner took it away and set another one elsewhere, and the tap is on its way before this page hears of it.
  await page.route("**/hold/end", async (route) => {
    pull.held = { ...pull.held!, number: 4 };
    await route.continue();
  });
  await end.click();
  await expect(page.getByText("This has changed since the page showed it.")).toBeVisible();
  expect(pull.held.number).toBe(4);
});

test("holding a queued pull request still points to the place to stop it", async ({ page, orchard }) => {
  reads(orchard, { in_queue: true });
  await orchard.open(PULL);
  await menu(page).click();
  await page.getByRole("menuitem", { name: "Hold the merge" }).click();
  await expect(overview(page).getByRole("status")).toContainText("In merge queue");
  await expect(held(page)).toContainText("It can still be merged outside Orchard.");
  const link = held(page).getByRole("link", { name: "Open the pull request" });
  const url = orchard.mock.artifacts.all.get("art-pull")!.link!;
  await expect(link).toHaveAttribute("href", url);
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  await page.context().route(url, (route) => route.fulfill({ contentType: "text/plain", body: "Pull request" }));
  const opened = page.waitForEvent("popup");
  await link.click();
  const outside = await opened;
  await expect(outside).toHaveURL(url);
  await expect(outside.locator("body")).toHaveText("Pull request");
  await outside.close();
});

test("a repeated tap reports the hold as it is now", async ({ page, orchard }) => {
  await orchard.open(PULL);
  // A repeat returns today's state and does not announce a new hold on the live stream.
  const { artifacts } = orchard.mock;
  const change = artifacts.change.bind(artifacts);
  artifacts.change = (path, body, project) => path.join("/") === "artifacts/art-pull/hold"
    ? artifacts.shown("art-pull")
    : change(path, body, project);
  await menu(page).click();
  await page.getByRole("menuitem", { name: "Hold the merge" }).click();
  await expect(page.getByText("The hold was taken away since.")).toBeAttached();
  await expect(held(page)).toHaveCount(0);
  await expect(page.getByText("On hold. Nothing merges it now.")).toHaveCount(0);
});

test("the owner sees what a rule may do before releasing a hold", async ({ page, orchard }) => {
  const { artifacts } = orchard.mock;
  const shown = artifacts.shown.bind(artifacts);
  artifacts.shown = (key) => {
    const one = shown(key);
    if (one.hold) {
      one.hold.byItself = true;
      one.hold.afterHold = "Without the hold it merges by itself once checks and reviews are good.";
    }
    return one;
  };
  await orchard.open(PULL);
  await menu(page).click();
  await page.getByRole("menuitem", { name: "Hold the merge" }).click();
  await expect(held(page)).toContainText("Without the hold it merges by itself once checks and reviews are good.");
  await held(page).getByRole("button", { name: "Take the hold away" }).click();
  await expect(held(page)).toHaveCount(0);
  expect(orchard.sent().filter(({ path }) => path.endsWith("/act"))).toHaveLength(0);
});

test("a new automatic rule stops a release from the old page", async ({ page, orchard }) => {
  const { artifacts } = orchard.mock;
  const pull = artifacts.all.get("art-pull")!;
  pull.held = { number: 3, by: artifacts.owner, at: "2026-12-28T10:00:00Z" };
  await orchard.open(PULL);
  await expect(held(page)).toContainText("Without the hold you merge it with a tap.");
  const words = "Without the hold it merges by itself once checks and reviews are good and “Stacked” is “no”.";
  await page.route("**/hold/end", async (route) => {
    const shown = artifacts.shown.bind(artifacts);
    artifacts.shown = (key) => {
      const one = shown(key);
      if (one.hold) one.hold.afterHold = words;
      return one;
    };
    await route.continue();
  });
  await held(page).getByRole("button", { name: "Take the hold away" }).click();
  await expect(page.getByText("What happens without the hold has changed.")).toBeVisible();
  expect(pull.held?.number).toBe(3);
  await expect(held(page)).toContainText(words);
  await expect(page.getByRole("button", { name: "I read what changed" })).toBeVisible();
  await page.reload();
  await expect(held(page)).toContainText(words);
});

test("the owner sees which work they took back and can still merge it", async ({ page, orchard }) => {
  const { artifacts } = orchard.mock;
  const shown = artifacts.shown.bind(artifacts);
  artifacts.shown = (key) => {
    const one = shown(key);
    if (one.hold) one.hold.takenBack = "You took this work back. Orchard will not start a merge by itself.";
    return one;
  };
  await orchard.open(PULL);
  await expect(page.getByText("You took this work back. Orchard will not start a merge by itself.")).toBeVisible();
  await expect(held(page)).toHaveCount(0);
  reads(orchard, { in_queue: true });
  await expect(page.getByRole("region", { name: "Merge under way" })).toContainText("It can still be merged outside Orchard. Stop it there.");
  reads(orchard, { in_queue: false });
  await page.getByText(/^All actions and permissions/).click();
  await expect(merges(page)).toBeEnabled();
  await menu(page).click();
  await page.getByRole("menuitem", { name: "Hold the merge" }).click();
  await expect(held(page)).toContainText("You took this work back.");
  await expect(merges(page)).toHaveCount(0);
});

test("three interrupted starts leave one way to try the merge again", async ({ page, orchard }) => {
  const pull = orchard.mock.artifacts.all.get("art-pull")!;
  const draft = pull.actions[0]!;
  pull.actions = [1, 2, 3].map((number) => ({
    ...draft, id: `attempt-${number}`, state: "refused", by: "rule", action: "merge", title: "Merge", input: [],
    says: "The program ended before permission.", ...(number === 3 && { mergeStopped: true }),
  }));
  await orchard.open(PULL);
  const notice = page.getByRole("region", { name: "Merge not sent" });
  await expect(notice).toHaveCount(1);
  await expect(notice).toContainText("The program ended before permission.");
  await notice.getByRole("button", { name: "Try again…" }).click();
  await expect(page.getByRole("dialog").getByRole("heading", { name: /merge/i }).first()).toBeVisible();
  await audit(page);
});

test("parallel reviews lead to their decisions before a merge is offered", async ({ page, orchard }) => {
  const pull = orchard.mock.artifacts.all.get("art-pull")!;
  pull.mergeOffer = { taskId: "t-pays", number: 42, reviews: [{ id: "p-code", name: "Code" }, { id: "p-tests", name: "Tests" }] };
  await orchard.open(PULL);
  const waiting = page.getByRole("region", { name: "Reviews before merging" });
  await expect(waiting).toContainText("before merging #42");
  await expect(waiting.getByRole("link", { name: "Code" })).toHaveAttribute("href", "#/tasks/t-pays?phase=p-code");
  await expect(waiting.getByRole("link", { name: "Tests" })).toHaveAttribute("href", "#/tasks/t-pays?phase=p-tests");
  await expect(page.getByRole("button", { name: "Review #42 for merge" })).toHaveCount(0);
  await audit(page);
});

test("the owner confirms only the comparison opened on this change and can withdraw it", async ({ page, orchard }) => {
  const { artifacts } = orchard.mock;
  const pull = artifacts.all.get("art-pull")!;
  const head = "1".repeat(40);
  pull.version = head;
  pull.mergeOffer = { taskId: "t-pays", number: 42, notice: "This change left the queue without merging." };
  artifacts.mergeReviews.set(pull.id, {
    taskId: "t-pays", number: 42, resultId: "result", design: 3, summary: "Keep the <b> on the receipt.",
    repository: "tide/timer", account: "kim", method: "squash", head, base: "main", tip: "2".repeat(40),
    changes: { from: "3".repeat(40), to: head, of: head, files: [], more: [] },
    gaps: ["Not tried offline."], evidence: [{ claim: "It keeps the receipt.", method: "Print it.", observed: "One receipt.", commit: head, current: true }],
    accepted: false, withoutChecks: false, acceptance: "This accepts only this work.", checks: "The project checks passed.", reviews: "The review was clear.",
    conditions: "Your rules stay as they are.", hold: "The merge waits for the hold to end.", shown: "first comparison",
  });
  await orchard.open(PULL);
  const confirm = page.getByRole("button", { name: "Accept and merge #42" });
  await expect(confirm).toHaveCount(0);
  await expect(page.getByText("This change left the queue without merging.")).toBeVisible();
  await page.getByRole("button", { name: "Review #42 for merge" }).click();
  const review = page.getByRole("region", { name: "Review and merge" });
  await expect(review).toContainText(head);
  await expect(review).toContainText("One receipt.");
  await expect(review).toContainText("Not tried offline.");
  await expect(review).toContainText("The merge waits for the hold to end.");
  await expect(review).toContainText("Keep the <b> on the receipt.");
  await audit(page);
  await confirm.click();
  await expect(confirm).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Confirmed merge" })).toContainText("Waiting for checks.");
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/artifacts/art-pull/confirm-merge", body: { shown: "first comparison" } });
  await page.getByRole("button", { name: "Withdraw confirmation" }).click();
  await expect(page.getByRole("region", { name: "Confirmed merge" })).toHaveCount(0);
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/artifacts/art-pull/withdraw-merge", body: { taskId: "t-pays" } });
  expect(orchard.sent().filter(({ path }) => path.endsWith("/after-draft") || path.endsWith("/act"))).toEqual([]);
});

// Guards tap: what the page says and sends before one yes merges
import type { Page } from "@playwright/test";
import type { ArtifactField } from "../../src/api/types.ts";
import { audit, expect, test, type Orchard } from "./orchard.ts";

const PULL = "tasks/t-pays?panel=artifact.t-pays.art-pull";
const overview = (page: Page) => page.getByRole("region", { name: "Artifact overview" });
const begins = (page: Page) => overview(page).getByRole("button", { name: "Merge as soon as it can…", exact: true });
const question = (page: Page) => page.getByRole("dialog", { name: "Merge as soon as it can" });
const given = (page: Page) => page.getByRole("region", { name: "Your yes to the merge" });
const paths = (orchard: Orchard) => orchard.sent().map(({ path }) => path).filter((path) => !path.endsWith("/seen"));

/** What a new reading says about it. */
function reads({ mock }: Orchard, values: Record<string, string | number | boolean | undefined>, version?: string) {
  const pull = mock.artifacts.all.get("art-pull")!;
  if (version !== undefined) pull.version = version;
  pull.fields = pull.fields.map(({ value, ...field }): ArtifactField => {
    const now = field.name in values ? values[field.name] : value;
    return { ...field, ...(now !== undefined && { value: now }) };
  });
  mock.artifacts.changed(pull);
}

/** The Host found that it does not count any more. */
function ends({ mock }: Orchard, ended: string) {
  const pull = mock.artifacts.all.get("art-pull")!;
  const { waits: _, ...once } = pull.once!;
  pull.once = { ...once, ended };
  mock.artifacts.changed(pull);
}

test.beforeEach(({ orchard }) => { orchard.mock.artifacts.fill(); });

test("the page says before the tap all that one yes to a draft does, and sends what was on screen", async ({ page, orchard }) => {
  reads(orchard, { draft: true, was_draft: true, merge: "draft" });
  await orchard.open(PULL);
  await begins(page).click();
  const asks = question(page);
  await expect(asks).toContainText("One yes to exactly 9f31c2e");
  await expect(asks.getByRole("listitem").filter({ hasText: /^Now: / })).toContainText("Make ready for review.");
  await expect(asks.getByRole("listitem").filter({ hasText: /^Orchard waits/ })).toContainText("“All checks ended, and none failed” is “yes” (not yet)");
  await expect(asks.getByRole("listitem").filter({ hasText: /^Then it merges/ })).toContainText("Its changes are in main (as one commit)");
  await expect(asks).toContainText("The merge cannot be undone.");
  await expect(asks).toContainText("nothing is merged and you are asked again");
  // To merge although a check failed is only for a merge at once.
  await expect(asks.getByText("Merge although these checks did not pass")).toHaveCount(0);
  await asks.getByText("What ends this yes").click();
  await expect(asks).toContainText("This is not so any more: “Target branch” is “main”.");
  await expect(asks).toContainText("“Open conversations” is at most 2");
  await expect(asks).toContainText("“Automatic checks” is “one failed”.");
  await audit(page);
  expect(paths(orchard)).toEqual([]);

  await asks.getByRole("button", { name: "Make ready, then merge" }).click();
  await expect(given(page)).toContainText("Orchard merges this as soon as it can. It waits for its checks.");
  await expect(given(page)).toContainText("drew said yes to 9f31c2e");
  await expect(given(page)).toContainText("Its changes are in main (as one commit)");
  await expect(begins(page)).toHaveCount(0);
  await audit(page);
  expect(paths(orchard)).toEqual(["/api/artifacts/art-pull/merge-once"]);
  expect(orchard.sent().find(({ path }) => path.endsWith("/merge-once"))!.body).toMatchObject({
    version: "9f31c2e7ab04d6c1f7e0b2a95d3c8841aa6f0e27", action: "merge", input: [{ name: "method", value: "squash" }, { name: "base", value: "main" }], ready: { action: "make_ready" },
    seen: expect.arrayContaining([{ name: "base", value: "main" }, { name: "open_conversations", value: 2 }, { name: "approvals", value: 1 }]),
  });
});

test("the owner takes a yes back while it waits", async ({ page, orchard }) => {
  await orchard.open(PULL);
  await begins(page).click();
  // It is no draft, so there is nothing to do before the wait.
  await expect(question(page).getByRole("listitem").filter({ hasText: /^Now: / })).toHaveCount(0);
  await question(page).getByRole("button", { name: "Merge as soon as it can" }).click();
  await expect(given(page)).toBeVisible();
  const { number } = orchard.mock.artifacts.all.get("art-pull")!.once!;
  await given(page).getByRole("button", { name: "Take it back" }).click();
  await expect(given(page)).toHaveCount(0);
  await expect(begins(page)).toBeVisible();
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/artifacts/art-pull/merge-once/end", body: { number } });
});

test("a commit that comes while the question is open is read before the yes", async ({ page, orchard }) => {
  await orchard.open(PULL);
  await begins(page).click();
  const yes = question(page).getByRole("button", { name: "Merge as soon as it can" });
  await expect(yes).toBeEnabled();
  reads(orchard, {}, "1111111111111111111111111111111111111111");
  await expect(question(page)).toContainText("there is a newer version, 1111111");
  await expect(yes).toBeDisabled();
  reads(orchard, { checks: "failed" });
  await expect(question(page)).toContainText("This cannot be said any more");
  expect(paths(orchard)).toEqual([]);
});

test("nothing offers a yes that could not count", async ({ page, orchard }) => {
  await orchard.open(PULL);
  await expect(begins(page)).toBeVisible();
  for (const worse of [{ checks: "failed" }, { changes_requested: 1 }, { conflicts: true }, { merge: "needs_update" }, { on_hold: true }, { on_hold: undefined }]) {
    const was = orchard.mock.artifacts.all.get("art-pull")!.fields;
    reads(orchard, worse);
    await expect(begins(page), JSON.stringify(worse)).toHaveCount(0);
    orchard.mock.artifacts.all.get("art-pull")!.fields = was;
    reads(orchard, {});
    await expect(begins(page)).toBeVisible();
  }
  // Nothing is left to wait for, so the tap that merges at once is the yes.
  reads(orchard, { checks: "passed", checks_ended_well: true, merge: "ready", reviews_awaited: 0, asked_without_approval: 0, open_conversations: 0 });
  await expect(begins(page)).toHaveCount(0);
  await expect(overview(page).getByRole("button", { name: "Merge…", exact: true })).toBeVisible();
});

test("a yes that ended asks for another one, and Home only leads to it", async ({ page, orchard }) => {
  const pull = orchard.mock.artifacts.all.get("art-pull")!;
  pull.actions = [];
  pull.once = { number: 7, by: "drew", at: "2026-12-28T10:00:00Z", version: "0000000000", title: "Merge", changes: "Its changes are in main (as one commit)." };
  ends(orchard, "There is something newer than what you said yes to.");
  await orchard.open("");
  const row = page.getByRole("row").filter({ hasText: "It was not merged" });
  await expect(row).not.toContainText("To send");
  await expect(row).toBeVisible();
  await expect(row.getByRole("button", { name: /merge|yes/i })).toHaveCount(0);
  await row.getByRole("link").first().click();
  await expect(page).toHaveURL(/panel=artifact\.t-pays\.art-pull/);
  await expect(given(page)).toContainText("Nothing was merged, and your yes does not count any more. There is something newer");
  expect(paths(orchard)).toEqual([]);
  await audit(page);
  await given(page).getByRole("button", { name: "Say yes again…" }).click();
  await expect(question(page)).toContainText("One yes to exactly 9f31c2e");
  await page.keyboard.press("Escape");
  await given(page).getByRole("button", { name: "Leave it" }).click();
  await expect(given(page)).toHaveCount(0);
  expect(orchard.sent().at(-1)).toMatchObject({ path: "/api/artifacts/art-pull/merge-once/end", body: { number: 7 } });
});

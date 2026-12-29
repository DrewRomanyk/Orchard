// Guards tap, leaves, rights: typing calls no outside service, guided choice uses only read project artifacts, and linking states what it allows before the tap
import type { Page } from "@playwright/test";
import { audit, doing, expect, more, test } from "./orchard.ts";

// Linking an artifact: instant local kind recognition with chip logos/short names, helpful no-match guidance,
// guided choice from what Orchard already read for this project, truthful meaning before the tap, and one shared part.

const panel = (page: Page) => doing(page);

test("typing an address shows the kind logo and short name at once without asking outside", async ({ page, orchard }) => {
  const { artifacts } = orchard.mock;
  artifacts.withKind("deployment");
  artifacts.withKind("jira-ticket");
  const findCalls: string[] = [];
  page.on("request", (req) => {
    if (new URL(req.url()).pathname === "/api/artifacts/find") findCalls.push(req.url());
  });

  await orchard.open("tasks/t-late");
  await more(page, "Add an artifact…");
  const box = panel(page);
  const field = box.getByLabel("Paste a link or a path");

  for (const [address, id, short] of [
    ["https://github.com/cafe/shop/pull/42", "orchard/pull-request", "Pull request"],
    ["https://github.com/cafe/shop/deployments/production", "orchard/deployment", "Deployment"],
    ["/home/kim/flags.json#menu", "orchard/flag-file", "Flag"],
    ["https://acme.atlassian.net/browse/SHOP-12", "orchard/jira-ticket", "Ticket"],
  ] as const) {
    await field.fill(address);
    const badge = box.locator(`[data-detected="${id}"]`);
    await expect(badge).toBeVisible();
    await expect(badge).toHaveText(short);
    await expect(badge.locator("svg")).toHaveCount(1);
    await expect(box.getByRole("status").first()).toContainText(`Recognized as ${short}`);
  }
  await audit(page);
  expect(findCalls, "typing never calls /api/artifacts/find").toEqual([]);

  // Removing a kind from this Orchard stops matching its addresses.
  artifacts.kinds = artifacts.kinds.filter((one) => one.id !== "orchard/deployment");
  await page.reload();
  await expect(field).toBeVisible();
  await field.fill("https://github.com/cafe/shop/deployments/production");
  await expect(box.locator('[data-detected="none"]')).toContainText("No match");
  await expect(box.getByText("This address fits no artifact type here.")).toBeVisible();
  expect(findCalls).toEqual([]);
});

test("an address that fits no kind says so in one sentence and shows the kinds and example addresses", async ({ page, orchard }) => {
  const findCalls: string[] = [];
  page.on("request", (req) => {
    if (new URL(req.url()).pathname === "/api/artifacts/find") findCalls.push(req.url());
  });

  await orchard.open("tasks/t-late");
  await more(page, "Add an artifact…");
  const box = panel(page);
  const field = box.getByLabel("Paste a link or a path");
  await field.fill("https://notes.example/unknown-page");

  await expect(box.locator('[data-detected="none"]')).toBeVisible();
  await expect(box.getByText("This address fits no artifact type here.")).toBeVisible();
  const list = box.getByRole("list", { name: "Supported artifact types" });
  await expect(list).toContainText("Pull request");
  await expect(list).toContainText("https://github.com/cafe/shop/pull/12");
  await expect(list).toContainText("Flag");
  await expect(list).toContainText("/home/kim/flags.json#menu");
  await expect(list).toContainText("Ticket");
  await expect(list).toContainText("Not enabled");
  await expect(list).toContainText("https://tracker.example.com/T-1204");
  await audit(page);
  expect(findCalls).toEqual([]);
});

test("guided choice picks kind, then what Orchard already read for this project, else the address field", async ({ page, orchard }) => {
  const { artifacts } = orchard.mock;
  artifacts.fill();
  artifacts.withKind("deployment");
  const basePull = artifacts.get("art-pull");
  // Unread, gone, and other-project artifacts must never appear as known choices for this project.
  artifacts.all.set("art-unread", {
    ...structuredClone(basePull), id: "art-unread", theirs: "orchard/orchard#900", title: "Never read PR",
    link: "https://github.example/orchard/orchard/pull/900", state: "new", reading: 0,
    links: [{ id: "link-unread", taskId: "t-pays", role: "PR", wants: [], by: "owner", confirmed: true, number: 1 }],
  });
  artifacts.all.set("art-gone", {
    ...structuredClone(basePull), id: "art-gone", theirs: "orchard/orchard#901", title: "Deleted PR",
    link: "https://github.example/orchard/orchard/pull/901", state: "gone", reading: 2,
    links: [{ id: "link-gone", taskId: "t-pays", role: "PR", wants: [], by: "owner", confirmed: true, number: 1 }],
  });
  artifacts.all.set("art-other-proj", {
    ...structuredClone(basePull), id: "art-other-proj", theirs: "pack/other#12", title: "Other project PR",
    link: "https://github.example/pack/other/pull/12", place: "github.example/pack/other", state: "known", reading: 3,
    links: [{ id: "link-other-proj", taskId: "t-council", role: "PR", wants: [], by: "owner", confirmed: true, number: 1 }],
  });

  const findCalls: string[] = [];
  page.on("request", (req) => {
    if (new URL(req.url()).pathname === "/api/artifacts/find") findCalls.push(req.url());
  });

  await orchard.open("tasks/t-late");
  await more(page, "Add an artifact…");
  const box = panel(page);

  // Step 1 -> kind with nothing read for this project yet -> falls through to the address field with examples.
  const choices = box.getByRole("region", { name: "Choose by type" });
  await expect(choices.getByRole("button", { name: /Pull request.*1 known in this project/ })).toBeVisible();
  await expect(choices.getByRole("button", { name: /Flag.*1 known in this project/ })).toBeVisible();
  await audit(page);

  await choices.getByRole("button", { name: /^Deployment/ }).click();
  await expect(box.getByText("Orchard has not read any deployment for this project yet. Paste its address below.")).toBeVisible();
  await expect(box.getByText("https://github.com/cafe/shop/deployments/production")).toBeVisible();
  await expect(box.getByLabel("Paste a link or a path")).toBeFocused();
  await audit(page);

  // Back to Step 1 -> pick Pull request -> sees only what Orchard read before for this project, with state before title.
  await box.getByRole("button", { name: "All types" }).click();
  await choices.getByRole("button", { name: /^Pull request/ }).click();
  const knownPrs = box.getByRole("list", { name: "Known Pull request in this project" });
  await expect(knownPrs.getByRole("button")).toHaveCount(1);
  const prRow = knownPrs.getByRole("button", { name: /#482.*Open.*Show who pays before every start/ });
  await expect(prRow).toBeVisible();
  await expect(prRow.locator("[data-state]")).toHaveText("Open");
  await expect(knownPrs).not.toContainText("Never read PR");
  await expect(knownPrs).not.toContainText("Deleted PR");
  await expect(knownPrs).not.toContainText("Other project PR");
  await audit(page);

  // Pick Flag (no URL link, only `theirs`) and link it directly without any outside lookup.
  await box.getByRole("button", { name: "All types" }).click();
  await choices.getByRole("button", { name: /^Flag/ }).click();
  const knownFlags = box.getByRole("list", { name: "Known Flag in this project" });
  await knownFlags.getByRole("button", { name: /On.*who-pays/ }).click();
  expect(findCalls, "picking an already-read artifact never calls /api/artifacts/find").toEqual([]);

  await expect(box.getByLabel("What linking allows")).toContainText("Orchard may read it and show updates here. Nothing more is allowed by linking — any change outside waits for your tap.");
  await expect(box.getByRole("checkbox")).toHaveCount(0);
  await audit(page);

  await box.getByRole("button", { name: "Add it to this task" }).click();
  await expect(page.getByRole("region", { name: "Artifact overview" }).getByRole("heading", { name: "who-pays" })).toBeVisible();
  expect(orchard.sent().findLast(({ path }) => path === "/api/artifacts")).toMatchObject({
    body: { kindId: "orchard/flag-file", theirs: "/Users/you/shop/flags.json#who-pays", taskId: "t-late", wants: [] },
  });
});

test("what linking allows reflects read-only types and existing project rules honestly, with no rights toggles", async ({ page, orchard }) => {
  const { artifacts } = orchard.mock;
  artifacts.withKind("deployment");
  await orchard.open("tasks/t-late");
  await more(page, "Add an artifact…");
  const box = panel(page);
  const field = box.getByLabel("Paste a link or a path");

  // Read-only kind (Deployment has no actions).
  await field.fill("https://github.com/cafe/shop/deployments/production");
  await field.press("Enter");
  await expect(box.getByLabel("What linking allows")).toContainText("Orchard may read it and show updates here. Nothing more is allowed: this type changes nothing outside.");
  await expect(box.getByRole("checkbox")).toHaveCount(0);
  await audit(page);

  // Writable kind with an existing project rule allowing a worker to comment.
  artifacts.rules = () => ({
    rules: [{
      kindId: "orchard/pull-request", action: "comment", title: "Write a comment", who: "worker",
      conditions: [], input: [], says: "The worker may write a comment.", by: "owner", at: new Date().toISOString(), number: 1,
    }],
    everywhere: [],
  });
  await field.fill("https://github.com/cafe/shop/pull/55");
  await field.press("Enter");
  const meaning = box.getByLabel("What linking allows");
  await expect(meaning).toContainText("Orchard may read it and show updates here. Linking adds no new rights.");
  await expect(meaning).toContainText("Your existing rule already allows an agent to trigger Write a comment.");
  await expect(box.getByRole("checkbox")).toHaveCount(0);
  await audit(page);
});

test("both places that link an artifact open the same part", async ({ page, orchard }) => {
  const { artifacts } = orchard.mock;
  artifacts.fill();
  const flag = artifacts.get("art-flag");
  artifacts.all.set("art-ticket", { ...structuredClone(flag), id: "art-ticket", icon: "ticket", title: "ORC-12", links: flag.links.map((link) => ({ ...link, id: "link-ticket" })) });
  await orchard.open("tasks/t-pays");

  // Entry point 1: Add button on the "Linked to this task" list.
  await page.getByRole("region", { name: "Linked to this task" }).getByRole("button", { name: "Add" }).click();
  const box = panel(page);
  await box.getByLabel("Paste a link or a path").fill("https://github.com/cafe/shop/pull/99");
  await expect(box.locator('[data-detected="orchard/pull-request"]')).toHaveText("Pull request");
  await page.keyboard.press("Escape");

  // Entry point 2: "Add an artifact…" in the task's More menu opens the exact same panel and draft.
  await more(page, "Add an artifact…");
  await expect(box.getByLabel("Paste a link or a path")).toHaveValue("https://github.com/cafe/shop/pull/99");
  await expect(box.locator('[data-detected="orchard/pull-request"]')).toHaveText("Pull request");
});

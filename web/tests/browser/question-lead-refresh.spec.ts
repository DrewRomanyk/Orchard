// Guards tap, data: asking the Lead about a question is one tap and one request, and what was written stays
import { audit, expect, test, type Orchard, SEND } from "./orchard.ts";

function pending({ mock }: Orchard) {
  const account = mock.world.accounts.find((a) => a.id === "acc-claude")!;
  Object.assign(account, { available: false, asking: true, why: "Still checking." });
  return mock.project("prj-pack").lead!;
}

const question = /Is a change to a public contract/;
const retry = { name: "Ask Claude Code again" };

for (const state of ["pending", "working", "missing", "restart", "settled"]) {
  test(`Lead account retry on a worker question when ${state}`, async ({ page, orchard }) => {
    const lead = pending(orchard);
    const account = orchard.mock.world.accounts.find((a) => a.id === lead.accountId)!;
    if (state === "working") lead.status = "working";
    if (state === "missing") lead.accountId = "missing";
    if (state === "restart") account.needsRestart = true;
    if (state === "settled") delete account.asking;
    await orchard.open("tasks/t-council");
    const card = page.getByRole("article", { name: question });
    await card.getByText("Ask the Lead instead").click();
    await expect(card.getByRole("button", { name: "Ask the Lead", exact: true })).toBeVisible();
    const again = card.getByRole("button", { name: /^Ask .* again$/ });
    if (state === "pending") await expect(again).toHaveAccessibleName(retry.name);
    else await expect(again).toHaveCount(0);
  });
}

test("an unanswered retry leaves the question and draft alone", async ({ page, orchard }) => {
  pending(orchard);
  orchard.mock.toolsHang = true;
  await orchard.open("tasks/t-council");
  const card = page.getByRole("article", { name: question });
  await card.getByRole("radio", { name: /Something else/ }).check();
  const draft = card.getByRole("textbox", { name: "Your answer in your own words" });
  await draft.fill("Keep this draft");
  const pendingChange = orchard.mock.holdChange();
  await card.getByText("Ask the Lead instead").click();
  await card.getByRole("button", retry).click();
  await pendingChange.asked;
  await expect(card.getByText("Asking Claude Code. This can take half a minute.")).toBeVisible();
  pendingChange.release();
  await expect(card.getByText(/^Asked at .*: Claude Code has not answered yet\./)).toBeVisible();
  await expect(card.getByRole("button", retry)).toBeVisible();
  await expect(draft).toHaveValue("Keep this draft");
  expect(orchard.sent().map((post) => post.path)).toEqual(["/api/accounts/acc-claude/ask"]);
});

test("readiness keeps the receipt and still requires a separate Lead request", async ({ page, orchard }) => {
  const lead = pending(orchard);
  const at = "2026-12-21T09:00:00Z";
  Object.assign(lead, {
    status: "stopped",
    run: { generation: 3, accountId: lead.accountId, ownLogins: true, startedAt: at, endedAt: at, ending: "stopped", detail: "You stopped it.", publication: 1, revision: 1 },
  });
  orchard.mock.toolSays = { available: true, asking: undefined, why: undefined } as object;
  await orchard.open("tasks/t-council");
  const card = page.getByRole("article", { name: question });
  await card.getByText("Ask the Lead instead").click();
  const again = card.getByRole("button", retry);
  await again.click();
  await expect(again).toHaveCount(0);
  await expect(card.getByText(/^Asked at .*: Claude Code is ready\.$/)).toBeVisible();
  const ask = card.getByRole("button", { name: "Ask the Lead", exact: true });
  expect(orchard.sent().map((post) => post.path)).toEqual(["/api/accounts/acc-claude/ask"]);
  await ask.click();
  await expect(card).toContainText("The Lead is looking at it.");
  expect(orchard.sent()[1]).toMatchObject({
    path: "/api/requests/req-cost/ask-lead",
    body: { accountId: "acc-claude", signedIn: "somebody-1", generation: 3 },
  });
});

test("a Lead is not asked while Orchard still cleans up after its last run", async ({ page, orchard }) => {
  const lead = orchard.mock.project("prj-pack").lead!;
  const at = "2026-12-21T09:00:00Z";
  Object.assign(lead, {
    status: "stopped", isEnding: true,
    run: { generation: 3, accountId: lead.accountId, ownLogins: true, startedAt: at, endedAt: at, ending: "stopped", detail: "You stopped it.", publication: 1, revision: 1 },
  });
  await orchard.open("tasks/t-council");
  await page.getByText("Ask the Lead instead").click();
  const ask = page.getByRole("article", { name: question }).getByRole("button", { name: "Ask the Lead", exact: true });
  await expect(ask).toHaveAttribute("aria-disabled", "true");
  await expect(ask).toHaveAccessibleDescription(/^Orchard still cleans up after the last run\./);
  lead.isEnding = false;
  orchard.mock.changed([], ["prj-pack"]);
  await expect(ask).toHaveAttribute("aria-disabled", "false");
});

test("the owner can ask the tool again where they write to the Lead, and goes on with what they wrote", async ({ page, orchard }) => {
  const { mock } = orchard;
  pending(orchard);
  await orchard.open("projects/prj-pack?panel=lead.prj-pack");
  const field = page.getByRole("textbox", { name: "Write to the Lead" });
  const send = page.getByRole("button", { name: SEND });
  await field.fill("Look at the guide too.");
  // The plan stands in sight beside it also while nobody knows yet whether the tool is ready.
  await expect(send).toHaveAccessibleDescription("Claude plan Still checking.");
  await audit(page);
  const pendingChange = mock.holdChange();
  mock.toolSays = { available: true, asking: undefined, why: undefined } as object;
  await page.getByRole("button", { name: /^Who answers: Claude Code/ }).click();
  // What stands there about each tool, and not once more about the one that is chosen.
  const who = page.getByRole("dialog").getByRole("region", { name: "Claude Code", exact: true });
  await who.getByRole("button", retry).click();
  await pendingChange.asked;
  await expect(who.getByText("Asking Claude Code. This can take half a minute.")).toBeVisible();
  pendingChange.release();
  await expect(who.getByText(/^Asked at .*: Claude Code is ready\.$/)).toBeFocused();
  await expect(who.getByRole("button", retry)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(field).toHaveValue("Look at the guide too.");
  // The owner waited for this answer, so it is no change to read first.
  await expect(page.getByRole("group", { name: "What changed" })).toHaveCount(0);
  expect(orchard.sent().map((post) => post.path)).toEqual(["/api/accounts/acc-claude/ask"]);
  await send.click();
  await expect(field).toHaveValue("");
  expect(orchard.sent()[1]).toMatchObject({ path: "/api/projects/prj-pack/lead/messages", body: { text: "Look at the guide too.", accountId: "acc-claude" } });
});

// Guards tap: asking the Lead again is one tap and one request
import { test, expect, picker, takes, type Orchard } from "./orchard.ts";

const kept = { at: "2026-12-23T10:17:00Z", why: "The tool took too long." };

async function settings(orchard: Orchard, page: import("@playwright/test").Page) {
  await orchard.open("projects/prj-pack/settings/lead");
  await page.getByRole("button", { name: "Change the Lead" }).click();
  return page.locator(".panel").filter({ hasText: "Who sees questions first?" });
}

test("Lead choices show older answers and offer only useful retries", async ({ orchard, page }) => {
  const accounts = orchard.mock.world.accounts;
  const codex = accounts[0]!;
  codex.kept = kept;
  accounts.push(
    { ...codex, id: "restart", name: "Restart", needsRestart: true },
    { ...codex, id: "limited", name: "Limited", available: false, limit: { until: kept.at, guessed: false } },
  );
  delete accounts.at(-1)!.kept;
  const panel = await settings(orchard, page);
  const open = await picker(panel);
  await expect(open.getByRole("button", { name: /^Ask .* again$/ })).toHaveText(["Ask Codex again", "Ask Antigravity again"]);
  await page.keyboard.press("Escape");
  await takes(panel, /^Codex/);
  await expect(panel).toContainText(/Ready at .+\. Since then: The tool took too long\./);
  await expect(panel.getByRole("button", { name: "Ask Codex again" })).toBeVisible();
  delete codex.kept;
  orchard.mock.changed();
  await expect(panel.getByRole("button", { name: "Ask Codex again" })).toHaveCount(0);
  await expect(panel).not.toContainText("Changed while you were here");
});

for (const slow of [true, false]) {
  test(`retry a disabled Lead choice once and retain the ${slow ? "late" : "ready"} answer`, async ({ orchard, page }) => {
    const { mock } = orchard;
    const saved = structuredClone(mock.project("prj-pack").lead);
    Object.assign(mock.world.accounts[0]!, { available: false, why: "Still waiting.", budget: "not_set" });
    const panel = await settings(orchard, page);
    const open = await picker(panel);
    const choice = open.getByRole("button", { name: "Codex chooses the model", exact: true });
    const selected = open.getByRole("button", { name: "Claude Code chooses the model", exact: true });
    await expect(choice).toHaveAttribute("aria-disabled", "true");
    await expect(selected).toHaveAttribute("aria-current", "true");
    const pendingChange = mock.holdChange();
    mock.toolsHang = slow;
    mock.toolSays = { available: true, why: undefined } as object;
    const retry = open.getByRole("button", { name: "Ask Codex again" });
    await expect(retry).toBeVisible();
    await retry.click();
    await pendingChange.asked;
    await expect(open.getByText("Asking Codex. This can take half a minute.")).toBeVisible();
    pendingChange.release();
    await expect(open.getByText(slow ? /^Asked at .*: Codex has not answered yet\./ : /^Asked at .*: Codex is ready\./)).toBeVisible();
    await expect(selected).toHaveAttribute("aria-current", "true");
    expect(mock.project("prj-pack").lead).toEqual(saved);
    expect(orchard.sent().map(({ path }) => path)).toEqual(["/api/accounts/acc-codex/ask"]);
    if (slow) {
      await expect(choice).toHaveAttribute("aria-disabled", "true");
      await expect(retry).toBeVisible();
    } else {
      await expect(retry).toHaveCount(0);
      await expect(choice).not.toHaveAttribute("aria-disabled", "true");
      await expect(panel.getByRole("checkbox")).toHaveCount(0);
      await choice.click();
      await panel.getByRole("checkbox").check();
      await expect(panel).toContainText("This account has no budget choice yet");
    }
  });
}

for (const [when, signInNotice] of [
  ["when the sign-in changed", "The sign-in changed."],
  ["after an upgrade", "Orchard doesn't know who was signed in when you allowed this."],
] as const) {
  test(`the Lead setting asks again ${when}`, async ({ orchard, page }) => {
    const project = orchard.mock.world.projects.find(({ id }) => id === "prj-pack")!;
    project.lead = { accountId: "acc-codex", startsItself: false, signInNotice, status: "idle", isEnding: false, had: 0, waiting: [] };
    await orchard.open("projects/prj-pack/settings/lead");
    await expect(page.getByText(`${signInNotice} Check who is signed in`)).toBeVisible();
    await page.getByRole("button", { name: "Allow automatic starts again" }).click();
    const start = page.getByRole("checkbox", { name: "A worker’s question may start the Lead" });
    await expect(start).not.toBeChecked();
    await start.check();
    await page.getByRole("button", { name: "Save and let questions start it" }).click();
    await expect.poll(() => orchard.sent().at(-1)?.body).toMatchObject({
      accountId: "acc-codex", startsItself: true, was: { accountId: "acc-codex", startsItself: false },
    });
  });
}

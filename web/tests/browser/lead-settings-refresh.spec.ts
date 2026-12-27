import { test, expect, type Orchard } from "./orchard.ts";

const kept = { at: "2026-12-23T10:17:00Z", why: "The tool took too long." };

async function settings(orchard: Orchard, page: import("@playwright/test").Page) {
  await orchard.open("projects/prj-pack/settings");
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
  const row = panel.getByRole("listitem").filter({ has: page.getByRole("radio", { name: /Codex/ }) });
  await expect(row).toContainText(/Ready at .+\. Since then: The tool took too long\./);
  await expect(panel.getByRole("button", { name: /^Ask .* again$/ })).toHaveText(["Ask Codex again", "Ask Antigravity again"]);
  delete codex.kept;
  orchard.mock.changed();
  await expect(row.getByRole("button")).toHaveCount(0);
  await expect(panel).not.toContainText("Changed while you were here");
});

for (const slow of [true, false]) {
  test(`retry a disabled Lead choice once and retain the ${slow ? "late" : "ready"} answer`, async ({ orchard, page }) => {
    const { mock } = orchard;
    const saved = structuredClone(mock.project("prj-pack").lead);
    Object.assign(mock.world.accounts[0]!, { available: false, why: "Still waiting.", budget: "not_set" });
    const panel = await settings(orchard, page);
    const choice = panel.getByRole("radio", { name: /Codex/ });
    const selected = panel.getByRole("radio", { name: /^Claude Code/ });
    await expect(choice).toBeDisabled();
    await expect(selected).toBeChecked();
    mock.slow = 500;
    mock.toolsHang = slow;
    mock.toolSays = { available: true, why: undefined } as object;
    const retry = panel.getByRole("button", { name: "Ask Codex again" });
    await expect(retry).toBeVisible();
    await retry.click();
    await expect(panel.getByText("Asking Codex. This can take half a minute.")).toBeVisible();
    await expect(panel.getByText(slow ? /^Asked at .*: Codex has not answered yet\./ : /^Asked at .*: Codex is ready\./)).toBeVisible();
    await expect(selected).toBeChecked();
    expect(mock.project("prj-pack").lead).toEqual(saved);
    expect(orchard.sent().map(({ path }) => path)).toEqual(["/api/accounts/acc-codex/ask"]);
    if (slow) {
      await expect(choice).toBeDisabled();
      await expect(retry).toBeVisible();
    } else {
      await expect(retry).toHaveCount(0);
      await expect(choice).toBeEnabled();
      await expect(panel.getByRole("checkbox")).toHaveCount(0);
      await choice.check();
      await panel.getByRole("checkbox").check();
      await expect(panel).toContainText("This account has no budget choice yet");
    }
  });
}

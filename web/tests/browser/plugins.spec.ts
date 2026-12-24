import { attached } from "../../mock/story.ts";
import { audit, expect, readWorkerLog, test, type Orchard } from "./orchard.ts";

const attach = ({ mock }: Orchard) => {
  const plugin = attached();
  mock.world.plugins.attached.push(plugin);
  return plugin;
};

test("the owner agrees to a plugin, takes its account and accepts how a run on it ends", async ({ page, orchard }) => {
  attach(orchard);
  await orchard.open("accounts");
  const plugin = page.getByRole("article", { name: "t3-code" });
  await expect(plugin).toContainText("It can read and change everything that you can.");
  await expect(plugin).toContainText("/Users/drew/orchard/runners/t3-code/runner.mjs");
  await audit(page);
  await plugin.getByRole("button", { name: "Let Orchard run t3-code" }).click();
  await expect(plugin.getByText("You agreed to it at")).toBeVisible();
  await expect(plugin).toContainText("ORCHARD_PLUGIN_DATA=/Users/drew/.orchard/private/plugins/t3-code node");

  const full = "The agent can read and change everything that you can, not only its project.";
  const offered = plugin.getByRole("region", { name: "Codex through t3-code" });
  await expect(offered).toContainText(full);
  await expect(offered).toContainText("Each run on it needs your own tap.");
  await audit(page);
  await offered.getByRole("button", { name: "Use Codex through t3-code" }).click();
  await expect(offered).toContainText("You confirmed it at");

  const account = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Codex through t3-code", level: 2 }) });
  await expect(account).toContainText(full);
  await expect(account).toContainText("Only when you tap, each time.");
  await expect(account).toContainText("can't prove that every program it started has ended.");
  await account.getByRole("button", { name: "Accept that for Codex through t3-code" }).click();
  await expect(account).toContainText("You accepted that at");
  await audit(page);
  await account.getByRole("button", { name: "Take that back for Codex through t3-code" }).click();
  await expect(account.getByRole("button", { name: "Accept that for Codex through t3-code" })).toBeVisible();

  const [agree, confirm, accept, back] = orchard.sent();
  expect(agree).toMatchObject({ path: "/api/plugins/t3-code/agree", body: { needs: "n1" } });
  expect(confirm).toMatchObject({ path: "/api/plugins/t3-code/accounts", body: { theirs: "codex-abc", shown: "f1" } });
  expect(accept).toMatchObject({ path: "/api/accounts/plugin-t3-code/risk", body: { accept: true } });
  expect(accept!.body).not.toHaveProperty("acceptedAt");
  expect(back!.body).toMatchObject({ accept: false, acceptedAt: expect.any(String) });

  // The same sentence stands at the start, and what the owner has not accepted.
  await page.goto(`${orchard.url}#/tasks/t-logs`);
  const card = page.getByRole("region", { name: "Start Build" });
  await card.getByRole("radio", { name: /Codex through t3-code/ }).check();
  await expect(card).toContainText(full);
  await expect(card).toContainText("The next worker waits until you accept that on Accounts.");
  await card.getByRole("button", { name: "Start with Codex through t3-code" }).click();
  await expect.poll(() => orchard.sent().at(-1)).toMatchObject({ path: "/api/phases/t-logs-build/start", body: { accountId: "plugin-t3-code" } });
});

test("a plugin that changed while the owner reads is not agreed to", async ({ page, orchard }) => {
  const plugin = attach(orchard);
  await orchard.open("accounts");
  await expect(page.getByRole("button", { name: "Let Orchard run t3-code" })).toBeVisible();
  Object.assign(plugin, { needs: "n2", changed: ["Its files are others."] });
  orchard.mock.changed();
  await expect(page.getByRole("status").filter({ hasText: "Changed while you were here:" })).toContainText("what is in its folder");
  await expect(page.getByRole("button", { name: "Let Orchard run t3-code" })).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("button", { name: "I read what changed" }).click();
  await page.getByRole("button", { name: "Let Orchard run t3-code" }).click();
  await expect.poll(() => orchard.sent()[0]?.body).toMatchObject({ needs: "n2" });
});

test("a plugin that holds an agent needs the owner, and says where", async ({ page, orchard }) => {
  const plugin = attach(orchard);
  Object.assign(plugin, { holdsAgent: true, changed: ["Its files are others."] });
  await orchard.open("needs-you");
  const waits = page.getByRole("region", { name: "Plugins that wait for you" });
  await expect(waits).toContainText("The plugin t3-code waits for your agreement.");
  await expect(page.locator("h1")).toHaveText("9 things need you");
  await audit(page);
  await waits.getByRole("link", { name: "Accounts" }).click();
  const card = page.getByRole("article", { name: "t3-code" });
  await expect(card).toContainText("An agent that it started may still be working.");
  await card.getByRole("button", { name: "Let Orchard run t3-code" }).click();
  await expect(card.getByText("You agreed to it at")).toBeVisible();
  await page.goto(`${orchard.url}#/needs-you`);
  await expect(page.locator("h1")).toHaveText("8 things need you");
});

test("the log of a run that is still being closed does not count as read", async ({ page, orchard }) => {
  const [phase] = orchard.mock.phase("t-drafts-build");
  Object.assign(phase, { needsReview: true });
  phase.run!.closing = true;
  await orchard.open("tasks/t-drafts");
  await page.getByRole("button", { name: "Open its log" }).click();
  await page.getByRole("button", { name: "Go to the end" }).click();
  await expect(page.getByText("It ended, and its last lines can still come.")).toBeInViewport();
  delete phase.run!.closing;
  await page.goto(`${orchard.url}#/tasks/t-drafts?show=overview`);
  orchard.mock.changed(["t-drafts"]);
  await expect(page.getByRole("checkbox", { name: "I looked at what the last worker did" })).toBeDisabled();
  await readWorkerLog(page);
  await expect(page.getByRole("checkbox", { name: "I looked at what the last worker did" })).toBeEnabled();
});

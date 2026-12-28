import type { Page } from "@playwright/test";
import { audit, expect, test } from "./orchard.ts";

const row = (page: Page, name: string) => page.getByRole("listitem").filter({ has: page.getByRole("heading", { name, exact: true, level: 2 }) });
const part = (page: Page, name: string) => row(page, name).getByRole("region", { name: "Keep some for yourself" });

test("the owner keeps some of a limit, sees what that holds back, and takes it away again", async ({ page, orchard }) => {
  await orchard.open("accounts");
  const codex = part(page, "Codex");
  const sent = () => orchard.mock.posts.filter(({ path }) => path.endsWith("/keeps")).map(({ body }) => body);
  await expect(codex).toContainText("Off. Nothing is held back before the limit is reached.");
  await codex.getByRole("button", { name: "Change how much you keep of the limit of Codex" }).click();
  await expect(codex.getByRole("radio", { name: "Only once the limit is reached" })).toBeChecked();
  await expect(codex).toContainText("This holds now.");
  await expect(codex).toContainText("Whatever runs goes on, and your own taps still work.");
  await codex.getByRole("radio", { name: "Once less than 20% is left" }).check();
  await audit(page);
  await codex.getByRole("button", { name: "Keep 20%" }).click();
  await expect(codex).toContainText("Nothing new starts by itself once less than 20% is left.");
  expect(sent()).toMatchObject([{ percent: 20 }]);
  expect(sent()[0]).not.toHaveProperty("was");

  await codex.getByRole("radio", { name: "Only once the limit is reached" }).check();
  await codex.getByRole("button", { name: "Keep nothing" }).click();
  await expect(codex).toContainText("Off. Nothing is held back before the limit is reached.");
  expect(sent()[1]).toMatchObject({ was: 20 });
  expect(sent()[1]).not.toHaveProperty("percent");
});

test("a number that another program chose stands among the others", async ({ page, orchard }) => {
  orchard.mock.limits.kept.set("acc-codex", 25);
  await orchard.open("accounts");
  const codex = part(page, "Codex");
  await expect(codex).toContainText("once less than 25% is left");
  await codex.getByRole("button", { name: /^Change how much/ }).click();
  await expect(codex.getByRole("radio", { name: "Once less than 25% is left" })).toBeChecked();
  await expect(codex.getByRole("radio")).toHaveCount(6);
});

test("somebody else changed it first, so the tap changes nothing", async ({ page, orchard }) => {
  await orchard.open("accounts");
  const codex = part(page, "Codex");
  await codex.getByRole("button", { name: /^Change how much/ }).click();
  await codex.getByRole("radio", { name: "Once less than 20% is left" }).check();
  orchard.mock.limits.kept.set("acc-codex", 50);
  await codex.getByRole("button", { name: "Keep 20%" }).click();
  await expect(codex).toContainText("once less than 50% is left");
  expect(orchard.mock.limits.kept.get("acc-codex")).toBe(50);
});

test("where nobody can say what is left, there is nothing to tap and the reason stands there", async ({ page, orchard }) => {
  await orchard.open("accounts");
  const claude = part(page, "Claude Code");
  await expect(claude).toContainText("Not possible here. Its tool does not tell Orchard what is left. On a Claude plan only what you approved beforehand starts by itself.");
  await expect(claude.getByRole("button")).toHaveCount(0);
});

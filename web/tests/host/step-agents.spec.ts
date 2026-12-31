// Guards tap, rights: one approval shows and keeps a different agent for review
import { dock, newTask, sidebar, tapRow } from "../browser/orchard.ts";
import { expect, QUIET_PLAN, test } from "./orchard.ts";

test.use({ demo: true });
test.describe.configure({ timeout: 180_000 });

test("one approval names the agent for Review", async ({ page, orchard }) => {
  await orchard.open("needs-you");
  const link = (await sidebar(page)).getByRole("link", { name: "ridgeline-web", exact: true });
  const project = /projects\/([^/?]+)/.exec((await link.getAttribute("href"))!)![1]!;
  // Keep the approved list on screen across reload, before the demo can start Build.
  await link.click();
  await page.getByRole("button", { name: "More", exact: true }).click();
  await tapRow(page.getByRole("menuitem", { name: "Pause" }));
  const paused = page.getByRole("heading", { name: "Paused" });
  const confirm = page.getByRole("button", { name: /^Pause/ });
  await expect(paused.or(confirm)).toBeVisible();
  if (await confirm.isVisible()) await confirm.click();
  await expect(paused).toBeVisible();
  await newTask(page, project, { title: "Quiet hours", outcome: "At night nothing rings.", workflow: "Small change", design: QUIET_PLAN });
  const approve = page.getByRole("region", { name: "Approve r1" });
  const change = approve.getByRole("button", { name: "Another agent for a step" });
  const review = approve.getByRole("button", { name: /^Agent for Review:/ });
  await expect(review).toHaveCount(0);
  await expect(approve).toContainText("Nothing starts before the project goes on.");
  await change.click();
  await page.getByRole("option", { name: "Review" }).click();
  await review.click();
  const picker = page.getByRole("dialog", { name: "Agent for Review" });
  await picker.getByRole("searchbox").fill("sonnet");
  const predicted = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === "/api/step-plan" && url.searchParams.get("stepName") === "Review"
      && url.searchParams.get("accountId") === "claude" && /sonnet/i.test(url.searchParams.get("model") ?? "");
  });
  await picker.getByRole("button", { name: /Sonnet/i }).first().click();
  const decision = await (await predicted).json();
  expect(decision.blocked).toBeUndefined();
  expect(decision.asks.model).toMatch(/sonnet/i);
  await expect(picker).toHaveCount(0);
  await expect(review).toContainText(/Sonnet/i);
  const submit = dock(page).getByRole("button", { name: "Approve and start", exact: true });
  await expect(submit).toBeEnabled();
  const answer = page.waitForResponse((response) => response.url().endsWith("/approve") && response.request().method() === "POST");
  await submit.click();
  const response = await answer;
  expect(response.ok(), await response.text()).toBe(true);
  const task = await response.json();
  const step = task.phaseDetails.find((one: { name: string }) => one.name === "Review");
  expect(decision.accountId).toBe("claude");
  expect(decision.phaseId).toBe(step.id);
  expect(task.startsItself.agents).toEqual([expect.objectContaining({ phaseId: step.id, accountId: decision.accountId, asks: decision.asks })]);
  await page.reload();
  const plan = page.getByRole("list", { name: "The way of this task" });
  await expect(plan).toContainText(/Review.*Sonnet.*on your Claude plan/i);
  await expect(page.getByRole("region", { name: "Starts by itself" })).not.toContainText("Sonnet");
});

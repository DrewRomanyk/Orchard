import type { Page } from "@playwright/test";
import { audit, expect, test, type Orchard } from "./orchard.ts";

// After a decision the page says what comes next, and leads there.

const passing = (o: Orchard) => o.mock.phase("t-late-build")[0].checks.forEach((c) => (c.state = "pass"));
const accept = (page: Page) => page.getByRole("button", { name: /^Accept commit/ });
const result = (page: Page) => page.getByRole("article", { name: "Result of Build" });

for (const where of ["show", "beside"]) {
  test(`an approved design leads to the start of its first phase, read in ${where === "show" ? "its tab" : "the place beside the task"}`, async ({ page, orchard }) => {
    await orchard.open(`tasks/t-guide?${where}=design`);
    await page.getByRole("button", { name: "Approve r1" }).click();
    const next = page.locator("#approved");
    await expect(next).toHaveText("Approved. Build is ready to start.Go to Build");
    await expect(next).toBeFocused();
    await expect(next).toBeInViewport();
    await expect(page.getByRole("button", { name: /^Approve r/ })).toHaveCount(0);
    await audit(page);

    await next.getByRole("button", { name: "Go to Build" }).click();
    await expect(page.getByRole("heading", { name: "Start Build" })).toBeFocused();
    await expect(page.getByRole("heading", { name: "Start Build" })).toBeInViewport();
    expect(orchard.sent().map((sent) => sent.path)).toEqual(["/api/tasks/t-guide/approve"]);
  });
}

test("an approved design whose phases start by themselves says that instead", async ({ page, orchard }) => {
  const { mock } = orchard;
  const task = mock.task("t-guide");
  await orchard.open("tasks/t-guide?show=design");
  await page.getByRole("checkbox", { name: "Then let phases start by themselves" }).check();
  await page.getByRole("region", { name: /^Approve r/ }).getByRole("radio", { name: /Codex/ }).check();
  await page.getByRole("button", { name: "Approve r1 and let agents start" }).click();
  const next = page.locator("#approved");
  await expect(next).toContainText("Approved. Build starts by itself with Codex.");
  await expect(next).toBeFocused();
  await expect(next).not.toContainText("ready to start");
  mock.world.accounts[0]!.limit = { until: new Date(Date.now() + 3_600_000).toISOString(), guessed: false };
  mock.startApproved(task);
  await expect(next).toContainText("Approved. Build could not start by itself yet: Codex has reached its limit for now.");
  await audit(page);

  delete mock.world.accounts[0]!.limit;
  mock.startApproved(task);
  await expect(next).toContainText("Approved. Build is being worked on.");
  await next.getByRole("button", { name: "Go to Build" }).click();
  await expect(page.getByRole("button", { name: "Build Working" })).toBeFocused();
});

test("an approved design and its next step fit on a small phone with text twice as large", async ({ page, orchard }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await (await page.context().newCDPSession(page)).send("Page.setFontSizes", { fontSizes: { standard: 32, fixed: 26 } });
  orchard.mock.task("t-guide").phaseDetails[0]!.name = "Untersuchungsausschuss";
  await orchard.open("tasks/t-guide?show=design");
  await page.getByRole("button", { name: "Approve r1" }).click();
  await expect(page.locator("#approved")).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

test("an approved design whose task waits for another one says what it waits for", async ({ page, orchard }) => {
  const { mock } = orchard;
  const [first] = mock.task("t-logs").phaseDetails;
  Object.assign(first!, { status: "blocked", blockedBy: "Build waits until “Another task” is accepted." });
  await orchard.open("tasks/t-logs?show=design");
  await expect(page.locator("#approved")).toHaveText("Approved. Build waits until “Another task” is accepted.Go to Build");
});

test("an accepted result leads to the next phase", async ({ page, orchard }) => {
  passing(orchard);
  // The address of the phase stays, so without a way on the owner would look at what is done.
  await orchard.open("tasks/t-late?phase=t-late-build");
  await accept(page).click();
  const next = page.locator("#next-t-late-build");
  await expect(next).toHaveText("Review is ready to start.Go to Review");
  await expect(next).toBeFocused();
  await audit(page);
  await next.getByRole("button").click();
  await expect(page.getByRole("heading", { name: "Start Review" })).toBeFocused();
  await expect(result(page)).toHaveCount(0);
  expect(orchard.sent()).toHaveLength(1);
});

test("a result that is sent back leads to the card that goes on with it", async ({ page, orchard }) => {
  await orchard.open("tasks/t-late");
  await page.getByRole("button", { name: "Send back…" }).click();
  await page.getByLabel("What should change?").fill("Use the new wording.");
  await page.getByRole("button", { name: "Send back", exact: true }).click();
  const next = page.locator("#next-t-late-build");
  await expect(next).toHaveText("Build is ready to continue.Go to Build");
  await expect(next).toBeFocused();
  await next.getByRole("button").click();
  await expect(page.getByRole("heading", { name: "Continue Build" })).toBeFocused();
  await expect(page.getByRole("heading", { name: "Continue Build" })).toBeInViewport();
});

test("the last accepted result leads to its pull request", async ({ page, orchard }) => {
  passing(orchard);
  const { mock } = orchard;
  mock.project("prj-orchard").upstream = { host: "github.com", repository: "tide/timer", branch: "next", readAt: "2026-12-21T09:00:00Z" };
  const task = mock.task("t-late");
  task.phaseDetails.splice(1);
  await orchard.open("tasks/t-late?phase=t-late-build");
  await accept(page).click();
  await expect(page.getByRole("heading", { name: "Pull request" })).toBeFocused();
  await expect(page.locator("#next-t-late-build")).toHaveCount(0);
});

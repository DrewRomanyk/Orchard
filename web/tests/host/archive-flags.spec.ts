// Guards tap, rights, data: opening the rollout changes nothing, and stopping it never archives the project
import { part, pick, sidebar } from "../browser/orchard.ts";
import { expect, test } from "./orchard.ts";

test.use({ demo: true });

test("Archive leads to the watched rollout and waits for another tap after Turn off", async ({ page, start, wrong }) => {
  test.setTimeout(180_000);
  const { link } = await start();
  await page.goto(await link());
  await expect(page.locator("#main")).toBeVisible();
  await (await sidebar(page)).getByRole("link", { name: "ridgeline-web", exact: true }).click();
  await expect(page.locator("h1")).toHaveText("ridgeline-web");
  const project = page.url();
  await page.getByRole("main").getByRole("link", { name: /^Keep a place for ten minutes/ }).click();
  const rollout = part(page, "Rollout").getByRole("region", { name: "held-places" });
  await expect(rollout).toContainText("10% have it", { timeout: 60_000 });
  await page.goto(project);
  await pick(page, "Archive");
  const card = page.getByRole("region", { name: "Archive ridgeline-web?" });
  await expect(card.getByRole("link", { name: /^Keep a place for ten minutes/ })).toBeVisible();
  await card.getByRole("link", { name: "held-places" }).click();
  const heading = rollout.getByRole("heading", { name: "held-places" });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await expect(rollout).toContainText("10% have it");
  await page.goto(project);
  await pick(page, "Archive");
  const archive = card.getByRole("button", { name: "Archive", exact: true });
  await expect(archive).toHaveCount(0);
  await card.getByRole("button", { name: "Turn off for everyone" }).click();
  await expect(archive).toBeEnabled({ timeout: 30_000 });
  await expect(page).toHaveURL(project);
  // Reads in flight can reach the Host after the archive. Only this project's archive refusal is expected.
  const projectId = /projects\/([^/?]+)/.exec(project)![1]!;
  const late: Promise<{ url: string; archivedProject?: string }>[] = [];
  page.on("response", (response) => {
    if (response.status() === 422 && response.request().method() === "GET") {
      late.push(response.json().then(({ archivedProject }) => ({ url: response.url(), archivedProject })));
    }
  });
  await archive.click();
  const archived = page.getByRole("region", { name: "Just archived" });
  await expect(archived).toContainText("ridgeline-web is archived.");
  await archived.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator("h1")).toHaveText("ridgeline-web");
  await expect(page.getByRole("heading", { name: "Paused" })).toBeVisible();
  for (const read of await Promise.all(late)) {
    expect(read.archivedProject).toBe(projectId);
    const at = wrong.indexOf(`422 ${read.url}`);
    if (at >= 0) wrong.splice(at, 1);
  }
});

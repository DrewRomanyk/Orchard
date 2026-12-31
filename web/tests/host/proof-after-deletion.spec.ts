// Guards data: a new claim shows its own picture in every open tab
import { copyFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import type { Task } from "../../src/api/types.ts";
import { dock, newTask, pick, useRepository } from "../browser/orchard.ts";
import { acceptsEach, expect, QUIET_PLAN, test, toApprove } from "./orchard.ts";

const proof = (which: string) => `
call get_brief {}
write notes.md right
call save_progress {"note": "Places"}
bring ${which}.webp .orchard-proof/places.webp
call attach_evidence {"claim": "Places ${which}", "file": ".orchard-proof/places.webp"}
call finish_phase {"summary": "Places", "gaps": []}
finish
`;

async function pixels(tab: Page, which: string) {
  const card = tab.getByRole("region", { name: "What the worker shows" });
  await expect(card).toContainText(`Places ${which}`);
  return card.locator("img").evaluate(async (image: HTMLImageElement) => {
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    canvas.getContext("2d")!.drawImage(image, 0, 0);
    return canvas.toDataURL();
  });
}

test("after deleting a project both tabs show the new claim with its own picture", async ({ page, orchard, context, wrong }) => {
  for (const which of ["before", "now"]) {
    copyFileSync(new URL(`../../../crates/host/demo/agents/free-places-${which}.webp`, import.meta.url), join(orchard.dir, "scripts", `${which}.webp`));
  }
  const start = () => dock(page).getByRole("button", { name: "Approve and start with Stand-in" }).click();
  await toApprove(page, orchard, [proof("before")]);
  let reads = 0;
  page.on("request", (request) => { if (new URL(request.url()).pathname.startsWith("/api/evidence/")) reads++; });
  await acceptsEach(page);
  await start();
  const first = await pixels(page, "before");
  expect(reads).toBe(1);
  const [task] = await orchard.ask<{ id: string }[]>("/api/tasks");
  await expect.poll(async () => (await orchard.ask<Task>(`/api/tasks/${task!.id}`)).phaseDetails.flatMap(({ checks }) => checks.map(({ state }) => state))).toEqual(["pass"]);
  const taskUrl = page.url();
  await page.goto(`${orchard.url}#/projects`);
  await expect(page.getByRole("region", { name: "What the worker shows" })).toHaveCount(0);
  await page.goto(taskUrl);
  expect(await pixels(page, "before") === first).toBe(true);
  expect(reads).toBe(1);
  const other = await context.newPage();
  await other.goto(page.url());
  expect(await pixels(other, "before") === first).toBe(true);
  await other.goto(`${orchard.url}#/projects`);
  const [project] = await orchard.ask<{ id: string }[]>("/api/projects");
  await page.goto(`${orchard.url}#/projects/${project!.id}`);
  await pick(page, "Archive");
  await expect(page.getByRole("region", { name: "Just archived" })).toBeVisible();
  await page.goto(`${orchard.url}#/projects`);
  await page.getByRole("button", { name: "Delete…" }).click();
  const dialog = page.getByRole("dialog", { name: "Delete Bells?" });
  await dialog.getByRole("textbox").fill("Bells");
  // The archive can still be releasing the folders. Retry only the explicit refusal to delete.
  await expect.poll(async () => {
    const answer = page.waitForResponse((one) => one.url().endsWith(`/api/projects/${project!.id}/delete`));
    await dialog.getByRole("button", { name: "Delete", exact: true }).click();
    const response = await answer;
    if (response.status() !== 503) {
      expect(response.ok()).toBe(true);
      return true;
    }
    await expect(dialog.getByRole("alert")).toContainText("Something of this project is still stopping");
    const at = wrong.indexOf(`503 ${response.url()}`);
    expect(at).toBeGreaterThanOrEqual(0);
    wrong.splice(at, 1);
    await dialog.getByRole("button", { name: "Dismiss" }).click();
    return false;
  }).toBe(true);
  await expect(page.getByRole("region", { name: "Archived" })).toHaveCount(0);

  // A read of the first task or its project can finish just after the archive takes effect.
  const archived = new RegExp(`^422 .*/api/(projects/${project!.id}/(archive|pause|lead/messages)|tasks/${task!.id})$`);
  wrong.splice(0, wrong.length, ...wrong.filter((one) => !archived.test(one)));

  orchard.script("implement", proof("now"));
  await page.goto(`${orchard.url}#/projects/new`);
  await useRepository(page);
  await page.getByLabel("Repository folder").fill(orchard.repo);
  await page.getByLabel("Name", { exact: true }).fill("Places");
  await expect(page.getByLabel("Branch new work starts from")).toHaveValue("main");
  await page.getByRole("button", { name: "Add project" }).click();
  await expect(page.locator("h1")).toHaveText("Places");
  await newTask(page, page.url().split("/projects/")[1]!, { title: "Seats", outcome: "Show availability.", workflow: "Small change", design: QUIET_PLAN });
  await start();
  const second = await pixels(page, "now");
  await other.goto(page.url());
  const beside = await pixels(other, "now");
  await page.reload();
  const fresh = await pixels(page, "now");
  expect(fresh !== first).toBe(true);
  const picture = (seen: string) => seen === first ? "before" : seen === fresh ? "now" : "unknown";
  expect([picture(second), picture(beside)]).toEqual(["now", "now"]);
});

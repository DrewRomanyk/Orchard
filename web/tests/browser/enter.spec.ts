// Guards tap, rights: Enter sends nothing until the owner could read who gets it
import type { Page } from "@playwright/test";
import { expect, rested, test } from "./orchard.ts";

// Enter sends like a tap: only what the owner can have read, and to whom they can have read. Where a finger types it begins a new line.
test.beforeEach(() => test.skip(test.info().project.name === "phone", "A finger types a new line."));

const PACK = "/api/projects/prj-pack/lead/messages";
const wish = (page: Page) => page.locator("#wish");
const send = (page: Page) => page.getByRole("button", { name: "Send", exact: true });
const TOO_NEW = "The page had just changed here when you pressed Enter, so nothing was sent.";

test("Enter in the moment in which a project gets its first Lead sends nothing and says so, and the next one sends", async ({ page, orchard }) => {
  const { mock } = orchard;
  const lead = mock.project("prj-pack").lead!;
  mock.world.leadTalk.delete("prj-pack");
  delete mock.project("prj-pack").lead;
  await orchard.open("projects/prj-pack/new");
  await expect(page.getByText("has no Lead yet")).toBeVisible();
  await wish(page).fill("Ring by day");
  await rested(send(page));
  // Right after the new field is there, so that no key of a person can come sooner.
  await page.evaluate(() => {
    const was = document.getElementById("wish")!;
    const look = new MutationObserver(() => {
      if (was.isConnected || !document.getElementById("wish")) return;
      look.disconnect();
      queueMicrotask(() => {
        const button = [...document.querySelectorAll("button")].find((one) => one.textContent === "Send");
        document.body.dataset.pressed = `${document.activeElement?.id}, Send off: ${button?.getAttribute("aria-disabled")}`;
        document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      });
    });
    look.observe(document, { subtree: true, childList: true });
  });
  mock.project("prj-pack").lead = lead;
  mock.changed([], ["prj-pack"]);
  // It was not only off, as while something loads.
  await expect(page.locator("body")).toHaveAttribute("data-pressed", "wish, Send off: false");
  await expect(page.getByText(TOO_NEW)).toBeVisible();
  await expect(wish(page)).toHaveValue("Ring by day");
  // It does not go out later by itself either.
  await rested(send(page));
  await page.waitForTimeout(500);
  expect(orchard.sent()).toEqual([]);
  await wish(page).press("Enter");
  await expect(page).toHaveURL(/#\/projects\/prj-pack\?panel=/);
  expect(orchard.sent().map(({ path, body }) => [path, body.text])).toEqual([[PACK, "Ring by day"]]);
});

test("Enter after another account began to pay sends nothing until the owner has read that", async ({ page, orchard }) => {
  const { mock } = orchard;
  const lead = mock.project("prj-pack").lead!;
  await orchard.open("projects/prj-pack/new");
  await wish(page).fill("Ring by day");
  await rested(send(page));
  await expect(send(page)).toBeEnabled();
  lead.accountId = mock.world.accounts.find(({ id, available }) => available && id !== lead.accountId)!.id;
  mock.changed([], ["prj-pack"]);
  const read = page.getByRole("button", { name: "I read what changed" });
  await expect(read).toBeVisible();
  await wish(page).press("Enter");
  await expect(page.getByText("Send was off when you pressed Enter, so nothing was sent.")).toBeVisible();
  expect(orchard.sent()).toEqual([]);
  await read.click();
  await wish(page).press("Enter");
  await expect(page).toHaveURL(/#\/projects\/prj-pack\?panel=/);
  expect(orchard.sent().map(({ path, body }) => [path, body.text])).toEqual([[PACK, "Ring by day"]]);
});

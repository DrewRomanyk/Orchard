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

/** Writes and presses Enter in the very moment in which the page names another agent, faster than anybody can read that. */
const sendAtOnce = (page: Page, name: string, words?: string) => page.evaluate(([name, words]) => {
  const field = document.querySelector<HTMLTextAreaElement>("[data-slot=words] textarea")!, box = field.closest("[data-slot=words]")!;
  const look = new MutationObserver(() => {
    if (!box.textContent!.includes(name!)) return;
    look.disconnect();
    if (words !== undefined) {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, words);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }
    setTimeout(() => {
      const button = [...box.querySelectorAll("button")].find((one) => one.textContent === "Send");
      document.body.dataset.pressed = `Send off: ${button?.getAttribute("aria-disabled")}`;
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    }, 30);
  });
  look.observe(box, { subtree: true, childList: true, characterData: true });
}, [name, words] as const);

test("Enter right after another account began to pay, while nothing was written yet, sends nothing", async ({ page, orchard }) => {
  const { mock } = orchard;
  const lead = mock.project("prj-pack").lead!;
  await orchard.open("projects/prj-pack/new");
  await expect(wish(page)).toBeFocused();
  await rested(send(page));
  const other = mock.world.accounts.find(({ id, available }) => available && id !== lead.accountId)!;
  await sendAtOnce(page, other.name, "Ring by day");
  lead.accountId = other.id;
  mock.changed([], ["prj-pack"]);
  await expect(page.locator("body")).toHaveAttribute("data-pressed", "Send off: false");
  await expect(page.getByText(TOO_NEW)).toBeVisible();
  await expect(wish(page)).toHaveValue("Ring by day");
  await rested(send(page));
  expect(orchard.sent()).toEqual([]);
  await wish(page).press("Enter");
  await expect(page).toHaveURL(/#\/projects\/prj-pack\?panel=/);
  expect(orchard.sent()).toHaveLength(1);
});

for (const [where, address] of [["a project", "projects/prj-pack/new"], ["a thread", "threads/h1"], ["a new thread", "threads/new"], ["a task", "tasks/t-pays?panel=talk.t-pays.t-pays-review"]] as const)
  test(`Enter in ${where} right after the page could first say who answers sends nothing`, async ({ page, orchard }) => {
    const { mock } = orchard, { handle } = mock;
    let come = () => {};
    const held = new Promise<void>((done) => (come = done));
    mock.handle = async (req, res) => {
      if (req.method === "GET" && req.url === "/api/accounts") await held;
      return handle.call(mock, req, res);
    };
    await orchard.open(address);
    const field = page.locator("[data-slot=words] textarea");
    await field.fill("Ring by day");
    await expect(send(page)).toBeDisabled();
    await rested(send(page));
    const id = where === "a project" ? mock.project("prj-pack").lead!.accountId : where === "a thread" ? mock.thread("h1").run.accountId : where === "a task" ? mock.phase("t-pays-review")[0].run!.accountId : mock.threads.list()[0]!.run.accountId;
    await sendAtOnce(page, mock.world.accounts.find((one) => one.id === id)!.name);
    come();
    await expect(page.locator("body")).toHaveAttribute("data-pressed", "Send off: false");
    await expect(page.getByText(TOO_NEW)).toBeVisible();
    await expect(field).toHaveValue("Ring by day");
    expect(orchard.sent()).toEqual([]);
  });

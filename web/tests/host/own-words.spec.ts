import type { Page } from "@playwright/test";
import { dock } from "../browser/orchard.ts";
import { expect, test, toApprove } from "./orchard.ts";

const mine = (page: Page, text: string) => page.getByRole("group", { name: "You", exact: true }).filter({ hasText: text });
const send = async (page: Page, text: string) => {
  await page.getByRole("textbox", { name: "Write back" }).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(mine(page, text)).toContainText("Waits in line");
};

test("what waits can have other words or be taken back, a stop starts nothing, and the next agent gets only what is left", async ({ page, orchard }) => {
  orchard.script("thread", "hang\n");
  await orchard.open("threads/new");
  await page.getByLabel("What do you want to think over?").fill("Look at the export");
  await page.getByRole("button", { name: "Choose who answers" }).click();
  await page.getByRole("radio", { name: /Stand-in/ }).check();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  await expect(stop).toBeVisible();
  await expect(page.getByText("It gets this when it has finished what it does now.")).toBeVisible();

  // A thread begins with its first message, so that one stays.
  await expect(mine(page, "Look at the export").getByRole("button")).toHaveText(["Change"]);
  await send(page, "Never mind the tests");
  await mine(page, "Look at the export").getByRole("button", { name: "Change", exact: true }).click();
  await page.getByRole("textbox", { name: "Your message" }).fill("Look at the import");
  await page.getByRole("button", { name: "Change it" }).click();
  await expect(mine(page, "Look at the import")).toContainText("Waits in line");
  await mine(page, "Never mind the tests").getByRole("button", { name: "Take back" }).click();
  await expect(page.getByText("Never mind the tests")).toHaveCount(0);
  await expect(page.getByText(/^You took a message back/)).toBeVisible();

  orchard.script("thread", 'call take_messages {}\ncall reply_to_owner {"answers": "$last:n", "text": "You wrote: {wish}"}\ncall finish {"note": "Said it"}\nfinish\n');
  await stop.click();
  await expect(mine(page, "Look at the import")).toContainText("Not read. The agent was stopped");
  await expect(stop).toHaveCount(0);
  await page.getByRole("button", { name: "Send it now" }).click();
  const talk = page.getByRole("log", { name: "What you and the agent wrote" });
  await expect(talk.getByText("You wrote: Look at the import")).toBeVisible();
  await expect(mine(page, "Look at the import")).toContainText(/ · Read \d\d:\d\d/);
  await expect(mine(page, "Look at the import").getByRole("button")).toHaveCount(0);
  await expect(talk).not.toContainText("Never mind");
});

test("a note is not on its way any more once the worker has it, also while that works on for long", async ({ page, orchard }) => {
  test.setTimeout(180_000);
  // It looks for messages until there is a note, answers it, and then nothing it does ever ends.
  await toApprove(page, orchard, ["call get_brief {}\nfrom-here\nwait 1\ncall take_messages {}\nunless note again messages\nsay The first command was pwd.\nhang\n"]);
  await dock(page).getByRole("button", { name: "Approve and start with Stand-in" }).click();
  await page.getByRole("link", { name: /Conversation/ }).first().click();
  const main = page.getByRole("main");
  await page.getByRole("textbox", { name: "Tell the worker something" }).fill("Which command was the first?");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(mine(page, "Which command")).toContainText(/The agent got it at/);
  await expect(page.getByText("The first command was pwd.")).toBeVisible();
  await expect(main.getByText("On its way to the worker")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Stop", exact: true }), "it still works").toBeVisible();
});

// Guards tap, data: what waits can be taken back before anybody has it
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import type { Task } from "../../src/api/types.ts";
import { dock, takes, SEND, sendAs } from "../browser/orchard.ts";
import { acceptsEach, expect, HELD, letGo, loses, test, toApprove } from "./orchard.ts";

const mine = (page: Page, text: string) => page.getByRole("group", { name: "You", exact: true }).filter({ hasText: text });
const send = async (page: Page, text: string) => {
  await page.getByRole("textbox", { name: "Write back" }).fill(text);
  // Only once its agent has begun does the page know that it takes no words while it works. Before that a tap is refused.
  await expect(page.getByRole("button", { name: SEND })).toHaveText("Queue");
  await page.getByRole("button", { name: SEND }).click();
  await expect(mine(page, text)).toContainText("Waits in line");
};

test("what waits can have other words or be taken back, a stop starts nothing, and the next agent gets only what is left", async ({ page, orchard }) => {
  orchard.script("thread", "hang\n");
  await orchard.open("threads/new");
  await page.getByLabel("What do you want to think over?").fill("Look at the export");
  await takes(page, /^Stand-in/);
  await page.getByRole("button", { name: SEND }).click();
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  await expect(stop).toBeVisible();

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
  // It looks for messages only once the note is there, answers it, and then nothing it does ever ends.
  orchard.script("until", 'while [ ! -e "$1" ]; do sleep 0.2; done\n');
  const at = (name: string) => join(orchard.dir, "scripts", `${name}.txt`);
  await toApprove(page, orchard, [`call get_brief {}\nrun sh ${at("until")} ${at("written")}\ncall take_messages {}\nif note say The first command was pwd.\nhang\n`]);
  await dock(page).getByRole("button", { name: "Approve and start with Stand-in" }).click();
  await page.getByRole("link", { name: /Thread$/ }).first().click();
  const main = page.getByRole("main");
  await page.getByRole("textbox", { name: "Tell the worker something" }).fill("Which command was the first?");
  await expect(page.getByRole("button", { name: SEND })).toHaveText("Queue");
  await page.getByRole("button", { name: SEND }).click();
  await expect(mine(page, "Which command")).toContainText("Waits in line");
  orchard.script("written", "");
  await expect(mine(page, "Which command")).toContainText(/The agent got it at/);
  await expect(page.getByText("The first command was pwd.")).toBeVisible();
  await expect(main.getByText("On its way to the worker")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Stop", exact: true }), "it still works").toBeVisible();
});

const TALKS = `
call get_brief {}
call take_messages {}
remember the bells
say I am in the middle of it.
hang

== run 2
recall
call take_messages {}
among conversation import call reply_to_owner {"answers": "$n", "text": "The import, then."}
call finish {"note": "Said it"}
finish

== run 3
say Nobody asked for a third one.
hang
`;

for (const lost of [false, true]) test(`an agent that is interrupted goes on once in the same conversation, and nobody taps for it${lost ? ", also if the answer to the tap was lost" : ""}`, async ({ page, orchard }) => {
  orchard.script("thread", TALKS);
  writeFileSync(join(orchard.dir, "scripts", "signed-in"), "kim");
  await orchard.open("threads/new");
  await page.getByLabel("What do you want to think over?").fill("Look at the export");
  await takes(page, /^Stand-in/);
  await page.getByRole("button", { name: SEND }).click();
  const talk = page.getByRole("log", { name: "What you and the agent wrote" });
  await expect(talk.getByText("I am in the middle of it.")).toBeVisible();

  const box = page.getByRole("textbox", { name: "Write back" });
  await box.fill("Look at the import first");
  orchard.loseAnswers = lost;
  await sendAs(page, "Interrupt");
  if (lost) await expect.poll(() => orchard.sent().filter(({ body }) => (body as { interrupt?: boolean }).interrupt).length).toBeGreaterThan(0);
  orchard.loseAnswers = false;

  // It answers only if it got these words, and it knows what it kept before them.
  await expect(talk.getByText("The import, then.")).toBeVisible();
  // What it did folds under "Worked" only when it has ended. Until then the last "Worked" is that of the run before.
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
  await expect(talk.getByText(/^Worked/)).toHaveCount(2);
  await talk.getByText(/^Worked/).last().click();
  await expect(talk).toContainText(/I remember: .*the bells/);
  await expect(mine(page, "Look at the import first")).toHaveCount(1);
  await expect(mine(page, "Look at the import first")).toContainText(/ · Read \d\d:\d\d/);
  await expect(box).toHaveValue("");
  await expect(talk).not.toContainText("Nobody asked");
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
});

test("words that wait interrupt with one tap in the tray, and the agent gets them once", async ({ page, orchard }) => {
  orchard.script("thread", TALKS);
  writeFileSync(join(orchard.dir, "scripts", "signed-in"), "kim");
  await orchard.open("threads/new");
  await page.getByLabel("What do you want to think over?").fill("Look at the export");
  await takes(page, /^Stand-in/);
  await page.getByRole("button", { name: SEND }).click();
  const talk = page.getByRole("log", { name: "What you and the agent wrote" });
  await expect(talk.getByText("I am in the middle of it.")).toBeVisible();
  const tray = page.getByRole("region", { name: "Not read yet" });
  await send(page, "Look at the import first");
  await expect(tray).toContainText("Look at the import first");
  // Nothing can steer this tool. The menu says so, and what one writes stays where it is.
  const box = page.getByRole("textbox", { name: "Write back" });
  await box.fill("And then the export");
  await page.getByRole("button", { name: "Other ways to send" }).click();
  const steer = page.getByRole("menuitem", { name: /^Steer/ });
  await expect(steer).toContainText("Not possible now.");
  await expect(steer).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: SEND })).toHaveText("Queue");
  await expect(box).toHaveValue("And then the export");
  await tray.getByRole("button", { name: "Interrupt now" }).click();
  await expect(talk.getByText("The import, then.")).toBeVisible();
  await expect(tray).toHaveCount(0);
  await expect(mine(page, "Look at the import first")).toHaveCount(1);
  await expect(mine(page, "Look at the import first")).toContainText(/ · Read \d\d:\d\d/);
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
  await expect(talk).not.toContainText("Nobody asked");
  expect(orchard.sent().filter(({ path }) => path.endsWith("/interrupt"))).toHaveLength(1);
});

test("a note that waits stands right above the field, below what the worker said before", async ({ page, orchard }) => {
  test.setTimeout(180_000);
  await toApprove(page, orchard, ["call get_brief {}\nsay I look around first.\nhang\n"]);
  await dock(page).getByRole("button", { name: "Approve and start with Stand-in" }).click();
  await page.getByRole("link", { name: /Thread$/ }).first().click();
  const said = page.getByText("I look around first.");
  await expect(said).toBeVisible();
  const field = page.getByRole("textbox", { name: "Tell the worker something" });
  await field.fill("Leave the tests alone");
  await expect(page.getByRole("button", { name: SEND })).toHaveText("Queue");
  await page.getByRole("button", { name: SEND }).click();
  const note = mine(page, "Leave the tests alone");
  await expect(note).toContainText("Waits in line");
  const top = async (one: Locator) => (await one.boundingBox())!.y;
  for (const again of [false, true]) {
    if (again) await page.reload();
    await expect(note).toBeVisible();
    await expect(said).toBeVisible();
    expect(await top(note), "below what was said before").toBeGreaterThan(await top(said));
    expect(await top(note)).toBeLessThan(await top(field));
  }
});

for (const passes of [false, true]) test(`a worker that has its result right after an interrupt leaves the owner their words, which send the result back once${passes ? ", also if its check passed while the tap was on its way" : ""}`, async ({ page, orchard, wrong }) => {
  test.setTimeout(180_000);
  const last = 'call take_messages {}\nwrite quiet.txt At night nothing rings.\ncall finish_phase {"summary": "It is quiet", "gaps": [], "handled": "$ids"}\nfinish\n';
  // Only a stand-in whose account is known goes on in its conversation.
  writeFileSync(join(orchard.dir, "scripts", "signed-in"), "kim");
  await toApprove(page, orchard, ["call get_brief {}\nsay I look around first.\nhang\n", last, "call take_messages {}\nsay I read it.\nhang\n"], HELD);
  const task = new URL(page.url()).hash.split("/")[2]!.split("?")[0]!;
  await acceptsEach(page);
  await dock(page).getByRole("button", { name: "Approve and start with Stand-in" }).click();
  await page.getByRole("link", { name: /Thread$/ }).first().click();
  await expect(page.getByText("I look around first.")).toBeVisible();
  const field = page.getByRole("textbox", { name: "Tell the worker something" });
  await field.fill("Look at the night first");
  await sendAs(page, "Interrupt");
  await expect(mine(page, "Look at the night first")).toBeVisible();
  await field.fill("And say which bells ring");
  const asks = page.getByRole("button", { name: "Ask for changes…" });
  await expect(asks).toBeVisible({ timeout: 60_000 });
  await expect(field).toHaveValue("And say which bells ring");
  await asks.click();
  await expect(page.getByRole("textbox", { name: "What should change?" })).toHaveValue("And say which bells ring");
  const back = dock(page).getByRole("button", { name: "Ask for changes", exact: true });
  // It is refused as well if the check only begins while the tap is on its way.
  await expect(page.getByRole("link", { name: "Checks Unit tests still running" })).toBeVisible();
  if (passes) {
    // The Host sends nothing back whose checks are not the ones that the owner saw. The words stay for the next tap.
    await page.route("**/api/phases/*/result", async (route) => {
      await letGo(orchard);
      await expect.poll(async () => (await orchard.ask<Task>(`/api/tasks/${task}`)).phaseDetails.flatMap(({ checks }) => checks.map(({ state }) => state))).toEqual(["pass"]);
      await route.continue();
    }, { times: 1 });
    await back.click();
    await page.getByRole("link", { name: /Thread$/ }).first().click();
    await expect(page.getByText("This has changed since the page showed it. Look at it again.")).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("textbox", { name: "What should change?" })).toHaveValue("And say which bells ring");
    wrong.splice(0, wrong.length, ...wrong.filter((what) => !/^409 .*\/result$/.test(what)));
  }
  await back.click();
  await page.getByRole("link", { name: /Thread$/ }).first().click();
  await expect(page.getByText("I read it.")).toBeVisible({ timeout: 60_000 });
  expect(orchard.sent().filter(({ path }) => path.endsWith("/notes"))).toHaveLength(1);
  expect(orchard.sent().filter(({ path }) => path.endsWith("/result"))).toHaveLength(passes ? 2 : 1);
  await expect(mine(page, "And say which bells ring")).toHaveCount(1);
});

test("a lost answer settles only its own message before the same words go out again", async ({ page, orchard }) => {
  orchard.script("thread", "hang\n");
  await orchard.open("threads/new");
  await page.getByLabel("What do you want to think over?").fill("Plan the export");
  await takes(page, /^Stand-in/);
  const button = page.getByRole("button", { name: SEND });
  await button.click();
  const field = page.getByRole("textbox", { name: "Write back" });
  await field.fill("Count the rows");
  await expect(button).toHaveText("Queue");
  const path = `/api${new URL(page.url()).hash.slice(1).split("?")[0]}/messages`;
  await loses(page, orchard, path, () => button.click());
  await expect(field).toHaveValue("");
  await expect(mine(page, "Count the rows")).toHaveCount(1);
  await field.fill("Count the rows");
  await button.click();
  await expect(mine(page, "Count the rows")).toHaveCount(2);
  const ids = orchard.sent().filter((one) => one.path === path).map(({ body }) => body.requestId);
  expect(new Set(ids).size).toBe(2);
  const messages = await orchard.ask<{ receipt?: string; text: string }[]>(path);
  expect(messages.filter((one) => one.text === "Count the rows").map((one) => one.receipt)).toEqual([...new Set(ids)]);
});

// Guards tap, rights: Enter sends nothing until the owner could read who gets it
import type { Page } from "@playwright/test";
import type { Mock } from "../../mock/server.ts";
import { addProject, expect, NOTHING_SENT, pickInitiative, picker, reads, rested, SEND, sendAs, takeRow, takes, test, turning, usually } from "./orchard.ts";

// Enter sends like a tap: only what the owner can have read, and to whom they can have read. Where a finger types it begins a new line.
test.beforeEach(() => test.skip(test.info().project.name === "phone", "A finger types a new line."));

const PACK = "/api/projects/prj-pack/lead/messages";
const wish = (page: Page) => page.locator("#wish");
const send = (page: Page) => page.getByRole("button", { name: SEND });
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

/**
 * Presses Enter in the words, or taps or presses a key on the button, in the very moment in which the page first says `says`, faster than anybody can read that. With
 * `words` it writes them first.
 */
const sendAtOnce = (page: Page, says: string, { words, button: by }: { words?: string; button?: "tap" | "Enter" | " " | "held" | "before" | "longer" | "menu" } = {}) => page.evaluate(({ says, words, by }) => {
  const press = (kind: string, on: HTMLElement, key: string) => on.dispatchEvent(new KeyboardEvent(kind, { key, bubbles: true, cancelable: true }));
  if (by === "before") {
    const button = [...document.querySelectorAll<HTMLElement>("[data-slot=words] button")].find((one) => one.textContent === "Send")!;
    button.focus();
    press("keydown", button, " ");
  }
  const look = new MutationObserver(() => {
    const fields = [...document.querySelectorAll<HTMLTextAreaElement>("[data-slot=words] textarea")];
    const field = fields.find((one) => one === document.activeElement) ?? fields[0];
    // The panel stands beside the page, and what it is about stands in the page.
    if (!field || ![document.querySelector("main"), field.closest("aside")].some((one) => one?.textContent!.includes(says))) return;
    look.disconnect();
    // Only once the news was drawn, or the button would already say something else when the page looks at it.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (words !== undefined) {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, words);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      }
      setTimeout(() => {
        const button = [...field.closest("[data-slot=words]")!.querySelectorAll("button")].find((one) => /^(Send|Queue|Steer|Interrupt|Create and send|Try anyway)$/.test(one.textContent!))!;
        document.body.dataset.pressed = `Send off: ${button.getAttribute("aria-disabled")}`;
        if (by === "longer") {
          const mac = /^(Mac|iP)/.test(navigator.platform);
          field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: mac, ctrlKey: !mac, bubbles: true, cancelable: true }));
        } else if (by === "menu") {
          [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((one) => one.textContent!.startsWith("Queue"))!.click();
        } else if (by === "tap") {
          // All that belongs to one tap, or the page holds it back because a finger seems to be down still.
          for (const kind of ["pointerdown", "pointerup", "click"]) button.dispatchEvent(new PointerEvent(kind, { bubbles: true, cancelable: true, pointerId: 1, detail: kind === "click" ? 1 : 0 }));
        } else if (by) {
          // What the browser makes of a key on a button.
          button.focus();
          const key = by === "Enter" ? by : " ";
          if (by !== "before") press("keydown", button, key);
          // The space bar clicks as it goes up, and by then the button can take a key again.
          setTimeout(() => {
            press("keyup", button, key);
            button.click();
          }, by === "held" ? 700 : 0);
        } else press("keydown", field, "Enter");
      }, 30);
    }));
  });
  look.observe(document.body, { subtree: true, childList: true, characterData: true });
}, { says, words, by });

/** That it was no other rule that held it back, and that the words stay. */
const heldBack = async (page: Page, sent: () => unknown[], why = TOO_NEW) => {
  await expect(page.locator("body")).toHaveAttribute("data-pressed", "Send off: false");
  await expect(page.getByText(why)).toBeVisible();
  await expect(page.locator("[data-slot=words]").filter({ hasText: why }).locator("textarea")).toHaveValue("Ring by day");
  expect(sent()).toEqual([]);
};

/** Holds back what the Host answers there, until the test lets it come. */
const holds = (mock: Mock, path: string) => {
  const { handle } = mock;
  let come = () => {};
  const held = new Promise<void>((done) => (come = done));
  mock.handle = async (req, res) => {
    if (req.method === "GET" && req.url!.startsWith(path)) await held;
    return handle.call(mock, req, res);
  };
  return come;
};

test("Enter right after another account began to pay, while nothing was written yet, sends nothing", async ({ page, orchard }) => {
  const { mock } = orchard;
  const lead = mock.project("prj-pack").lead!;
  await orchard.open("projects/prj-pack/new");
  await expect(wish(page)).toBeFocused();
  await rested(send(page));
  const other = mock.world.accounts.find(({ id, available }) => available && id !== lead.accountId)!;
  await sendAtOnce(page, other.name, { words: "Ring by day" });
  lead.accountId = other.id;
  mock.changed([], ["prj-pack"]);
  await heldBack(page, orchard.sent);
  await rested(send(page));
  await wish(page).press("Enter");
  await expect(page).toHaveURL(/#\/projects\/prj-pack\?panel=/);
  expect(orchard.sent()).toHaveLength(1);
});

for (const [where, address] of [["a project", "projects/prj-pack/new"], ["a thread", "threads/h1"], ["a new thread", "threads/new"], ["a task", "tasks/t-pays?panel=talk.t-pays.t-pays-review"]] as const)
  test(`Enter in ${where} right after the page could first say who answers sends nothing`, async ({ page, orchard }) => {
    const { mock } = orchard, come = holds(mock, "/api/accounts");
    await orchard.open(address);
    const field = page.locator("[data-slot=words] textarea");
    await field.fill("Ring by day");
    await expect(send(page)).toBeDisabled();
    await rested(send(page));
    const id = where === "a project" ? mock.project("prj-pack").lead!.accountId : where === "a thread" ? mock.thread("h1").run.accountId : where === "a task" ? mock.phase("t-pays-review")[0].run!.accountId : mock.threads.list()[0]!.run.accountId;
    await sendAtOnce(page, mock.world.accounts.find((one) => one.id === id)!.name);
    come();
    await heldBack(page, orchard.sent);
  });

/** A project whose first message also starts its Lead. */
const withoutLead = (mock: Mock, id = "prj-pack") => {
  mock.world.leadTalk.delete(id);
  delete mock.project(id).lead;
};

test("Enter right after the page could first say who becomes the Lead sends nothing", async ({ page, orchard }) => {
  const { mock } = orchard;
  withoutLead(mock);
  await orchard.open("projects/prj-pack/new");
  await wish(page).fill("Ring by day");
  await takes(page, /^Codex/);
  await expect(send(page)).toBeEnabled();
  // The words and the choice are kept, and the accounts come late.
  const come = holds(mock, "/api/accounts");
  await page.reload();
  await expect(wish(page)).toHaveValue("Ring by day");
  await expect(send(page)).toBeDisabled();
  await rested(send(page));
  await sendAtOnce(page, "ChatGPT plan");
  come();
  await heldBack(page, orchard.sent);
});

for (const [where, address] of [["the first Lead", "projects/prj-pack/new"], ["the Lead", "projects/prj-pack?panel=lead.prj-pack"], ["a new thread", "threads/new"]] as const)
  test(`another bill for ${where} has to be read before Enter sends, also if it came while nothing was written yet`, async ({ page, orchard }) => {
    const { mock } = orchard;
    const codex = mock.world.accounts.find(({ id }) => id === "acc-codex")!;
    Object.assign(codex, { byUse: { mark: "m", number: 1 }, billed: "by_use", pays: "Your company, by use." });
    if (where === "the first Lead") withoutLead(mock);
    else mock.project("prj-pack").lead!.accountId = codex.id;
    await orchard.open(address);
    if (where !== "the Lead") await takes(page, /^Codex/);
    const field = page.locator("[data-slot=words] textarea"), read = page.getByRole("button", { name: "I read what changed" });
    // Beside the field stands one word for both, and the whole bill behind it.
    await expect(page.getByText("Paid by use", { exact: true }).first()).toBeVisible();
    await expect(read).toHaveCount(0);
    codex.pays = "Costs ten times as much now.";
    mock.changed();
    await expect(read).toBeVisible();
    await expect(await picker(page)).toContainText(codex.pays);
    await page.keyboard.press("Escape");
    await field.fill("Ring by day");
    await rested(send(page));
    await field.press("Enter");
    await expect(page.getByText("Send was off when you pressed Enter, so nothing was sent.")).toBeVisible();
    await expect(field).toHaveValue("Ring by day");
    expect(orchard.sent()).toEqual([]);
    await read.click();
    await expect(read).toHaveCount(0);
    // With words there, a new bill is still one change and stands there once.
    codex.pays = "Costs less again.";
    mock.changed();
    await expect(page.getByRole("status").filter({ hasText: "Changed while you were here" })).toHaveText("Changed while you were here: what Codex costs or may do. Nothing was sent.");
    await read.click();
    await rested(send(page));
    await field.press("Enter");
    await expect.poll(() => orchard.sent().length).toBe(1);
  });

for (const who of ["the Lead", "a thread"]) test(`another bill that came while ${who} was at work holds back no message to that run, and has to be read before the next one starts`, async ({ page, orchard }) => {
  const { mock } = orchard, isLead = who === "the Lead";
  const codex = mock.world.accounts.find(({ id }) => id === "acc-codex")!;
  Object.assign(codex, { byUse: { mark: "m", number: 1 }, billed: "by_use", pays: "Your company, by use." });
  const { id } = isLead ? { id: "" } : mock.threads.start({ text: "One", accountId: codex.id });
  await orchard.open(isLead ? "projects/prj-orchard?panel=lead.prj-orchard" : `threads/${id}`);
  const field = page.locator("[data-slot=words] textarea"), read = page.getByRole("button", { name: "I read what changed" });
  await field.fill("One more thing");
  await rested(send(page));
  await reads(page, "/api/accounts", () => {
    codex.pays = "Costs ten times as much now.";
    mock.changed();
  });
  await rested(send(page));
  await field.press("Enter");
  await expect.poll(() => orchard.sent().length).toBe(1);
  await expect(read).toHaveCount(0);
  if (isLead) mock.leadReplies("prj-orchard", "Done.");
  else mock.agentReplies(id, "Done.");
  await expect(page.getByRole("log").getByText("Done.")).toBeVisible();
  await expect(read).toBeVisible();
  await field.fill("And another");
  await field.press("Enter");
  await expect(page.getByText("Send was off when you pressed Enter, so nothing was sent.")).toBeVisible();
  expect(orchard.sent()).toHaveLength(1);
  await read.click();
  await rested(send(page));
  await field.press("Enter");
  await expect.poll(() => orchard.sent().length).toBe(2);
});

test("Enter right after the page could first say where a new project comes sends nothing", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("projects/prj-orchard/new");
  await addProject(page);
  await takes(page, /^Codex/);
  const come = holds(mock, "/api/new-folder");
  await wish(page).fill("Ring by day");
  const create = page.getByRole("button", { name: "Create and send" });
  await expect(create).toHaveAccessibleDescription(/Off until a free folder is found\./);
  await rested(create);
  await sendAtOnce(page, "/ring-by-day");
  come();
  await heldBack(page, orchard.sent);
});

test("Enter right after the page could first say what a new thread reads sends nothing", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("threads/new");
  await page.locator("#new-thread").fill("Ring by day");
  const come = holds(mock, "/api/repository");
  await page.getByRole("button", { name: "Give it a folder to read" }).click();
  await page.locator("#folder").fill("/Users/drew/bells");
  await expect(send(page)).toHaveAccessibleDescription(/Orchard looks at the folder first\./);
  await rested(send(page));
  await sendAtOnce(page, "The agent gets");
  come();
  await heldBack(page, orchard.sent);
});

test("Enter right after the account was used up, while nothing was written yet, sends nothing", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("projects/prj-pack/new");
  await expect(wish(page)).toBeFocused();
  await rested(send(page));
  await sendAtOnce(page, "Used up", { words: "Ring by day" });
  const account = mock.world.accounts.find(({ id }) => id === mock.project("prj-pack").lead!.accountId)!;
  Object.assign(account, { available: false, why: "Usage limit reached.", limit: { until: new Date(Date.now() + 3_600_000).toISOString(), guessed: false } });
  mock.changed();
  await heldBack(page, orchard.sent);
});

for (const [when, before] of [["while nothing was written yet", ""], ["with words already there", "Ring by day"]] as const)
  test(`Enter right after the Lead got another model, ${when}, sends nothing`, async ({ page, orchard }) => {
    const { mock } = orchard;
    const lead = mock.project("prj-pack").lead!;
    lead.accountId = "acc-claude";
    await orchard.open("projects/prj-pack/new");
    await wish(page).fill(before);
    await rested(send(page));
    await sendAtOnce(page, "Opus 9", before ? {} : { words: "Ring by day" });
    lead.asks = { model: "claude-opus-9", effort: "max" };
    mock.changed([], ["prj-pack"]);
    await heldBack(page, orchard.sent);
    await rested(send(page));
    await wish(page).press("Enter");
    await expect.poll(() => orchard.sent().length).toBe(1);
  });

for (const [what, button] of [["a tap", "tap"], ["Enter on the button", "Enter"], ["the space bar on the button", " "], ["the space bar on the button, held for a while,", "held"], ["the space bar that went down on the button before, and up", "before"]] as const)
  test(`${what} right after the Lead got another model sends nothing, and the page does not say that the button moved`, async ({ page, orchard }) => {
    const { mock } = orchard;
    const lead = mock.project("prj-pack").lead!;
    lead.accountId = "acc-claude";
    await orchard.open("projects/prj-pack/new");
    await wish(page).fill("Ring by day");
    await rested(send(page));
    await sendAtOnce(page, "Opus 9", { button });
    lead.asks = { model: "claude-opus-9", effort: "max" };
    mock.changed([], ["prj-pack"]);
    await heldBack(page, orchard.sent, NOTHING_SENT);
  });

test("the same tap sends once the owner could read what changed", async ({ page, orchard }) => {
  const { mock } = orchard;
  await orchard.open("projects/prj-pack/new");
  await wish(page).fill("Ring by day");
  await rested(send(page));
  // Something that the owner does not have to read first.
  await sendAtOnce(page, "", { button: "tap" });
  mock.changed([], ["prj-pack"]);
  await page.evaluate(() => document.body.append(document.createElement("i")));
  await expect.poll(() => orchard.sent().map(({ path, body }) => [path, body.text])).toEqual([[PACK, "Ring by day"]]);
});

for (const [what, button, why] of [["the longer key", "longer", TOO_NEW], ["a way out of the menu", "menu", NOTHING_SENT]] as const)
  test(`${what} right after another model began to answer for a worker sends nothing`, async ({ page, orchard }) => {
    const { mock } = orchard;
    answers(mock, "claude-opus-8");
    await orchard.open("tasks/t-pays?panel=talk.t-pays.t-pays-review");
    const field = page.locator("[data-slot=words]");
    await expect(field).toContainText("Opus 8");
    await field.locator("textarea").fill("Ring by day");
    if (button === "menu") {
      await field.getByRole("button", { name: "Other ways to send" }).click();
      await expect(page.getByRole("menuitem", { name: /^Queue/ })).toBeVisible();
    }
    await rested(field.locator(".act button").first());
    await sendAtOnce(page, "Haiku 9", { button });
    answers(mock, "claude-haiku-9");
    mock.changed(["t-pays"]);
    await heldBack(page, orchard.sent, why);
  });

/** Presses Enter in the words as soon as the page has drawn what this brings, faster than anybody can read what the button does now. */
const enterAfter = (page: Page, brings: { sends: string } | { tap: string } | { types: string }, longer = false) => page.evaluate(({ brings, longer }) => {
  const field = document.querySelector<HTMLTextAreaElement>("[data-slot=words] textarea")!, mac = /^(Mac|iP)/.test(navigator.platform);
  if ("sends" in brings) {
    localStorage.setItem("orchard.settings", JSON.stringify(brings));
    dispatchEvent(new StorageEvent("storage", { key: "orchard.settings" }));
  } else if ("tap" in brings) [...document.querySelectorAll("button")].find((one) => one.textContent === brings.tap)!.click();
  else {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, brings.types);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const button = [...document.querySelectorAll("[data-slot=words] button")].find((one) => /^(Send|Queue|Steer|Interrupt)$/.test(one.textContent!));
    document.body.dataset.pressed = `Send off: ${button?.getAttribute("aria-disabled")}`;
    document.body.dataset.does = button?.textContent ?? "";
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: longer && mac, ctrlKey: longer && !mac, bubbles: true, cancelable: true }));
  }));
}, { brings, longer });

/** Where an agent is at work. None of them can be steered until `hears` says so. */
const AT_WORK = { "a thread": "threads/h3", "the Lead": "projects/prj-orchard/lead", "a worker": "tasks/t-pays?panel=talk.t-pays.t-pays-review" };
/** Its tool takes words while it works, and `whyNot` says why this run does not. */
const hears = (mock: Mock, who: string, whyNot?: string) => {
  for (const one of mock.world.accounts) one.cannot = {};
  const run = who === "a thread" ? mock.thread("h3").run : who === "the Lead" ? mock.project("prj-orchard").lead!.run! : mock.phase("t-pays-review")[0].run!;
  run.hears = whyNot === undefined ? {} : { whyNot };
  mock.changed(["t-pays"], ["prj-orchard"], ["h3"]);
};
for (const [who, at] of Object.entries(AT_WORK)) {
  // With the first one the button looks the same, and the key would interrupt now.
  for (const [key, sends, says, longer, steers] of [["the longer key", "steer", "Queue", true, false], ["Enter", "interrupt", "Interrupt", false, false], ["Enter", "steer", "Steer", false, true]] as const)
    test(`${key} to ${who} right after another window changed what it does${steers ? " to Steer" : ""} sends nothing`, async ({ page, orchard }) => {
      orchard.mock.threads.start({ text: "Think long about this", accountId: "acc-codex" });
      if (steers) hears(orchard.mock, who);
      await usually(page, "queue");
      await orchard.open(at);
      await page.locator("[data-slot=words] textarea").fill("Ring by day");
      await expect(send(page)).toHaveText("Queue");
      await rested(send(page));
      await enterAfter(page, { sends }, longer);
      await expect(page.locator("body")).toHaveAttribute("data-does", says);
      await heldBack(page, orchard.sent);
    });

  for (const now of ["Steer", "Queue"] as const)
    test(`Enter to ${who} right after its agent ${now === "Steer" ? "began" : "stopped"} taking words while it works sends nothing, and the next one sends as the button says`, async ({ page, orchard }) => {
      const { mock } = orchard, whyNot = "It takes none right now.";
      mock.threads.start({ text: "Think long about this", accountId: "acc-codex" });
      hears(mock, who, now === "Steer" ? whyNot : undefined);
      await orchard.open(at);
      const field = page.locator("[data-slot=words] textarea");
      await field.fill("Ring by day");
      await expect(send(page)).toHaveText(now === "Steer" ? "Queue" : "Steer");
      await rested(send(page));
      await sendAtOnce(page, now);
      hears(mock, who, now === "Steer" ? undefined : whyNot);
      await heldBack(page, orchard.sent);
      await rested(send(page));
      await field.press("Enter");
      await expect.poll(() => orchard.sent().map(({ body }) => [body.text, body.steer])).toEqual([["Ring by day", now === "Steer" ? true : undefined]]);
    });

  for (const usual of ["Interrupt", "Steer"] as const) test(`Enter to ${who} right after words that got lost can be sent in another way${usual === "Steer" ? ", which steers," : ""} sends nothing`, async ({ page, orchard }) => {
    orchard.mock.threads.start({ text: "Think long about this", accountId: "acc-codex" });
    if (usual === "Steer") hears(orchard.mock, who);
    await usually(page, usual === "Steer" ? "steer" : "interrupt");
    await orchard.open(at);
    const field = page.locator("[data-slot=words] textarea"), posts = /\/(messages|notes)$/;
    await field.fill(who === "a worker" ? "Ring by da" : "Ring by day");
    await page.route(posts, (route) => (route.request().method() === "POST" ? route.abort() : route.fallback()));
    await sendAs(page, "Queue");
    await expect(page.getByText(/not known whether/).first()).toBeVisible();
    await expect(send(page)).toHaveText("Queue");
    await page.unroute(posts);
    const tried = orchard.sent().length;
    await rested(send(page));
    // A worker's field stays open, and one more letter makes it another note.
    await enterAfter(page, who === "a worker" ? { types: "Ring by day" } : { tap: "Change it" });
    await expect(page.locator("body")).toHaveAttribute("data-does", usual);
    await heldBack(page, () => orchard.sent().slice(tried));
  });
}

const INITIATIVE = "Nothing is lost when a worker stops";
const renamed = (mock: Mock) => { mock.world.initiatives.find(({ name }) => name === INITIATIVE)!.name = "Ring twice"; mock.changed([], ["prj-orchard"]); };
const newOpus = (mock: Mock) => { mock.offers.set("acc-claude", [{ name: "opus", title: "Opus", standsFor: "claude-opus-10" }]); mock.changed(); };

/** What the tool takes if nobody asks it for a model. */
const usual = (mock: Mock, standsFor: string) => { mock.offers.set("acc-claude", [{ name: "opus", title: "Opus", standsFor, isDefault: true }]); mock.changed(); };
const twoNames = (mock: Mock, standsFor: string) => { mock.offers.set("acc-claude", ["opus", "opus-fast"].map((name) => ({ name, standsFor }))); mock.changed(); };
const answers = (mock: Mock, name: string) => { (mock.phase("t-pays-review")[0].run!.models ??= []).push({ name, answered: true }); };

/** Everything else that decides who gets the words, what they read or what that costs, and what the page says about it. */
const NEWS: Record<string, { at: string; before?: (mock: Mock) => void; ready?: (page: Page) => Promise<void>; says: string; comes: (mock: Mock) => void; already?: true }> = {
  "the project was paused": { at: "projects/prj-pack/new", says: "The project is paused.", comes: (mock) => { mock.pause("prj-pack"); mock.changed([], ["prj-pack"]); } },
  "the project without a Lead was paused": {
    at: "projects/prj-pack/new", before: withoutLead, ready: (page) => takes(page, /^Codex/),
    says: "The project is paused.", comes: (mock) => { mock.pause("prj-pack"); mock.changed([], ["prj-pack"]); },
  },
  // The project keeps the same short name, and the tool means another model by it.
  "the model of the Lead became another one": {
    at: "projects/prj-pack/new", before: (mock) => Object.assign(mock.project("prj-pack").lead!, { accountId: "acc-claude", asks: { model: "opus" } }),
    ready: (page) => expect(page.locator("[data-slot=words]")).toContainText("Opus 9"), says: "Opus 10", comes: newOpus,
  },
  "the model that the tool of the Lead takes by itself became another one": {
    at: "projects/prj-pack/new", before: (mock) => { const lead = mock.project("prj-pack").lead!; lead.accountId = "acc-claude"; delete lead.asks; usual(mock, "claude-opus-9"); },
    ready: (page) => expect(page.locator("[data-slot=words]")).toContainText("now Opus 9"), says: "now Opus 10", comes: (mock) => usual(mock, "claude-opus-10"),
  },
  "the model of a first Lead became another one": {
    at: "projects/prj-pack/new", before: (mock) => { withoutLead(mock); mock.offers.set("acc-claude", [{ name: "opus", title: "Opus" }]); },
    ready: async (page) => {
      const open = await picker(page);
      await takeRow(open.locator("[data-row]").filter({ hasText: "Opus" }).last());
      await expect(page.locator("[data-slot=words]")).toContainText("Opus");
    }, says: "Opus 10", comes: newOpus,
  },
  "another model began to answer for a worker": {
    at: "tasks/t-pays?panel=talk.t-pays.t-pays-review", before: (mock) => answers(mock, "claude-opus-8"),
    ready: (page) => expect(page.locator("[data-slot=words]")).toContainText("Opus 8"), says: "Haiku 9", comes: (mock) => { answers(mock, "claude-haiku-9"); mock.changed(["t-pays"]); },
  },
  "the owner started fresh elsewhere": {
    at: "projects/prj-orchard?panel=lead.prj-orchard", before: (mock) => { const lead = mock.project("prj-orchard").lead!; lead.status = "idle"; Object.assign(lead.run!, { ending: "finished", endedAt: new Date().toISOString() }); },
    says: "The new Lead does not remember what stands above.", comes: (mock) => {
      (mock.world.leadTalk.get("prj-orchard")!.at(-1)!.marks ??= []).push({ n: 1000, what: "refreshed", at: new Date().toISOString() });
      mock.changed([], ["prj-orchard"]);
    },
  },
  // Until then the words only waited for it. Now they start one.
  "the agent of a thread ended": {
    at: "threads/h2", before: (mock) => { mock.thread("h2").status = "working"; delete mock.thread("h2").run.endedAt; delete mock.thread("h2").run.ending; },
    says: "Twice a day.", comes: (mock) => mock.agentReplies("h2", "Twice a day."),
  },
  // With an empty field the button's own words change as well.
  "an interrupted agent did not go on": {
    at: "threads/h2", before: (mock) => mock.threads.interrupts(mock.thread("h2")), already: true,
    says: "It did not go on.", comes: (mock) => mock.goesNotOnIn("h2", "It is not confirmed that it ended."),
  },
  "the model of a thread became another one": {
    at: "threads/h2", before: (mock) => { mock.thread("h2").run.asks = { model: "opus" }; },
    ready: (page) => expect(page.locator("[data-slot=words]")).toContainText("Opus 9"), says: "Opus 10", comes: newOpus,
  },
  "the model of a new thread became another one": {
    at: "threads/new", before: (mock) => { Object.assign(mock.threads.list()[0]!.run, { accountId: "acc-claude", asks: { model: "opus" } }); },
    ready: (page) => expect(page.locator("[data-slot=words]")).toContainText("Opus 9"), says: "Opus 10", comes: newOpus,
  },
  // A tap sends only the short name then, because the long one would be both.
  "one of two names in a thread stood for another model": {
    at: "threads/h2", before: (mock) => { mock.thread("h2").run.asks = { model: "opus" }; twoNames(mock, "claude-opus-9"); },
    ready: (page) => expect(page.locator("[data-slot=words]")).toContainText("Opus 9 (opus)"), says: "Opus 10 (opus)", comes: (mock) => twoNames(mock, "claude-opus-10"),
  },
  "one of two names in a new thread stood for another model": {
    at: "threads/new", before: (mock) => { Object.assign(mock.threads.list()[0]!.run, { accountId: "acc-claude", asks: { model: "opus" } }); twoNames(mock, "claude-opus-9"); },
    ready: (page) => expect(page.locator("[data-slot=words]")).toContainText("Opus 9 (opus)"), says: "Opus 10 (opus)", comes: (mock) => twoNames(mock, "claude-opus-10"),
  },
  "the thread for a Lead got an answer": { at: "threads/h2/task?project=prj-pack", says: "Twice a day.", comes: (mock) => mock.agentReplies("h2", "Twice a day.") },
  "the thread for a first Lead got an answer": {
    at: "threads/h2/task?project=prj-pack", before: withoutLead, ready: (page) => takes(turning(page), /^Codex/),
    says: "Twice a day.", comes: (mock) => mock.agentReplies("h2", "Twice a day."),
  },
  "the initiative for a Lead got another name": {
    at: "threads/h2/task?project=prj-orchard", ready: (page) => pickInitiative(page, INITIATIVE), says: "Ring twice", comes: renamed,
  },
  "the initiative for a first Lead got another name": {
    at: "threads/h2/task?project=prj-orchard", before: (mock) => withoutLead(mock, "prj-orchard"),
    ready: async (page) => { await takes(turning(page), /^Codex/); await pickInitiative(page, INITIATIVE); }, says: "Ring twice", comes: renamed,
  },
};

for (const [what, { at, before, ready, says, comes, already }] of Object.entries(NEWS))
  test(`Enter right after ${what}, ${already ? "with words already there" : "while nothing was written yet"}, sends nothing`, async ({ page, orchard }) => {
    const { mock } = orchard;
    before?.(mock);
    await orchard.open(at);
    const field = (at.includes("/task") ? turning(page) : page).locator("[data-slot=words] textarea");
    await expect(field).toBeVisible();
    await ready?.(page);
    if (already) await field.fill("Ring by day");
    await field.focus();
    await expect(page.locator("[data-moved]")).toHaveCount(0);
    await sendAtOnce(page, says, already ? {} : { words: "Ring by day" });
    comes(mock);
    await heldBack(page, orchard.sent);
  });

test("Enter right after the page could first say what the words are about sends nothing", async ({ page, orchard }) => {
  const { mock } = orchard, come = holds(mock, "/api/tasks/t-late");
  await orchard.open("projects/prj-orchard?panel=lead.prj-orchard.task.t-late");
  const field = page.locator("#to-lead");
  await field.fill("Ring by day");
  await expect(send(page)).toHaveAccessibleDescription(/Off until what it is about has loaded\./);
  await rested(send(page));
  await sendAtOnce(page, "Task: ");
  come();
  await heldBack(page, orchard.sent);
});

test("Enter right after Back brought another project without a Lead sends nothing", async ({ page, orchard }) => {
  const { mock } = orchard;
  for (const id of ["prj-pack", "prj-orchard"]) withoutLead(mock, id);
  await orchard.open("projects/prj-orchard/new");
  await wish(page).fill("Ring by day");
  await takes(page, /^Codex/);
  await page.evaluate(() => { location.hash = "#/projects/prj-pack/new"; });
  await expect(page.getByText("Engineering pack has no Lead yet")).toBeVisible();
  await expect(wish(page)).toHaveValue("Ring by day");
  await rested(send(page));
  await sendAtOnce(page, "Orchard has no Lead yet");
  await page.evaluate(() => history.back());
  await heldBack(page, orchard.sent);
});

for (const [what, now] of [["words", "Ring\n\nby day"], ["words and the first Lead", "Ring\n\nby day"], ["another goal", "by day"]] as const) test(`Enter right after “Change it” brought ${what} of another window sends nothing, and typing makes nobody wait`, async ({ page, orchard }) => {
  // For a new task only the words go out. The goal of an initiative is the same words once more.
  const goal = what === "another goal", { mock } = orchard, lead = mock.project("prj-pack").lead!;
  const at = `projects/prj-pack/${goal ? "new-initiative" : "new"}`, posts = /\/lead\/messages$|\/beginnings$/;
  if (!goal) withoutLead(mock);
  await orchard.open(at);
  const field = page.locator("[data-slot=words] textarea");
  await field.fill("by day");
  if (!goal) await takes(page, /^Codex/);
  const other = await page.context().newPage();
  await other.goto(`${orchard.url}#/${at}`);
  const theirs = other.locator("[data-slot=words] textarea");
  await expect(theirs).toBeEnabled();
  await page.route(posts, (route) => (route.request().method() === "POST" ? route.abort() : route.fallback()));
  await send(page).click();
  const change = page.getByRole("button", { name: "Change it" });
  await expect(change).toBeVisible();
  if (!goal) await theirs.fill("Ring");
  else {
    await other.getByText("More, if you like").click();
    await other.getByLabel("Reached when").fill("Nobody hears a bell.");
  }
  await other.close();
  const tried = orchard.sent().length;
  await page.unroute(posts);
  if (what === "words and the first Lead") {
    const news = page.waitForResponse(/\/api\/projects$/);
    mock.project("prj-pack").lead = lead;
    mock.changed([], ["prj-pack"]);
    await (await news).finished();
  }
  await rested(send(page));
  // The owner's own key brings them, and the next one follows at once.
  await page.evaluate(() => {
    [...document.querySelectorAll("button")].find((one) => one.textContent === "Change it")!.click();
    const press = () => {
      // Another one can have come in its place.
      const field = document.querySelector<HTMLTextAreaElement>("[data-slot=words] textarea")!;
      if (field.disabled) return void requestAnimationFrame(press);
      document.body.dataset.pressed = `Send off: ${[...document.querySelectorAll("button")].find((one) => one.textContent === "Send")!.getAttribute("aria-disabled")}`;
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    };
    press();
  });
  await expect(page.locator("body")).toHaveAttribute("data-pressed", "Send off: false");
  await expect(page.getByText(TOO_NEW)).toBeVisible();
  await expect(field).toHaveValue(now);
  expect(orchard.sent()).toHaveLength(tried);
  await rested(send(page));
  await field.press("End");
  await field.pressSequentially("light");
  // Looks once, because the mark would go by itself.
  expect(await send(page).evaluate((button) => "new" in button.dataset)).toBe(false);
});

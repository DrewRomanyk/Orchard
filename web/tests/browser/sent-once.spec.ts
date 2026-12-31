// Guards rights, tap, data: a lost tap of a creation form stays the very same after an ended session, nobody else finds it, and a first tap on an ended session did not happen
import type { Locator, Page } from "@playwright/test";
import { addInitiative, audit, doing, expect, initiativeChoice, projectChoice, test, turning, type Orchard } from "./orchard.ts";

// While the service worker takes the page over, a request can go past `page.route`, and then nothing holds it back.
test.use({ serviceWorkers: "block" });

interface Form {
  path: string;
  unknown: string;
  open: (page: Page, orchard: Orchard) => Promise<void>;
  reopen: (page: Page, orchard: Orchard) => Promise<void>;
  fill: (page: Page) => Promise<void>;
  field: (page: Page) => Locator;
  filled: string;
  fresh: (page: Page) => Promise<void>;
  button: (page: Page) => Locator;
  done: (page: Page) => Promise<void>;
  made: (orchard: Orchard) => number;
}

const FORMS: Record<string, Form> = {
  "a new initiative": {
    path: "/api/projects/prj-pack/initiatives",
    unknown: "It is not known whether this initiative was created.",
    open: async (page, orchard) => {
      await orchard.open("threads/h2/task?project=prj-pack");
      await addInitiative(page);
    },
    reopen: async (page, orchard) => {
      await page.goto(`${orchard.url}#/threads/h2/task?project=prj-pack`);
      await expect(projectChoice(page)).toHaveAccessibleName("Project: Engineering pack");
      await expect(initiativeChoice(page)).toHaveAccessibleName("Initiative: No initiative");
      await addInitiative(page);
    },
    fill: async (page) => {
      await turning(page).getByRole("textbox", { name: "Name" }).fill("A calm first run");
      await turning(page).getByRole("textbox", { name: "What is it about?" }).fill("Nobody leaves it.");
    },
    field: (page) => turning(page).getByRole("textbox", { name: "Name" }),
    filled: "A calm first run",
    fresh: async (page) => {
      await expect(turning(page).getByRole("textbox", { name: "What is it about?" })).toHaveValue("");
    },
    button: (page) => turning(page).getByRole("button", { name: "Create initiative" }),
    done: (page) => expect(initiativeChoice(page)).toHaveAccessibleName("Initiative: A calm first run"),
    made: ({ mock }) => mock.initiatives.filter(({ name }) => name === "A calm first run").length,
  },
  "a new thread": {
    path: "/api/threads",
    unknown: "It is not known whether this thread was created.",
    open: (_, orchard) => orchard.open("threads/new"),
    reopen: async (page, orchard) => { await page.goto(`${orchard.url}#/threads/new`); },
    fill: (page) => page.getByLabel("What do you want to think over?").fill("Why is it slow?"),
    field: (page) => page.getByLabel("What do you want to think over?"),
    filled: "Why is it slow?",
    fresh: (page) => expect(page.getByLabel("What do you want to think over?")).toHaveValue(""),
    button: (page) => page.getByRole("button", { name: "Send", exact: true }),
    done: (page) => expect(page.locator("h1")).toHaveText("Why is it slow?"),
    made: ({ mock }) => mock.threads.all.filter((one) => one.talk[0]?.text === "Why is it slow?").length,
  },
  "a connected tool": {
    path: "/api/readers",
    unknown: "It is not known whether this connection was created.",
    open: (_, orchard) => orchard.open("connected-tools"),
    reopen: async (page, orchard) => { await page.goto(`${orchard.url}#/connected-tools`); },
    fill: async (page) => {
      await page.getByRole("radiogroup", { name: "Tool" }).getByRole("radio", { name: "Other" }).check();
      await page.getByLabel("Name").fill("My laptop");
    },
    field: (page) => page.getByLabel("Name"),
    filled: "My laptop",
    fresh: (page) => expect(page.getByLabel("Name")).toHaveValue("Claude Code"),
    button: (page) => page.getByRole("button", { name: "Allow reading" }),
    done: async (page) => {
      // The first card can already be there after a lost answer. Only a successful send resets the name.
      await expect(page.getByLabel("Name")).toHaveValue("Claude Code");
      await expect(page.getByLabel("Name")).toBeEnabled();
      await expect(page.getByRole("article", { name: "My laptop" }).first()).toBeVisible();
    },
    made: ({ mock }) => mock.world.readers.filter(({ name }) => name === "My laptop").length,
  },
};

const postsTo = (orchard: Orchard, path: string) => orchard.sent().filter((one) => one.path === path).map(({ body }) => body);

async function signIn(page: Page, { mock }: Orchard): Promise<void> {
  await expect(page.getByLabel("One-time code")).toBeVisible();
  await page.getByLabel("One-time code").fill(mock.code);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator("#main")).toBeVisible();
}

/** The session ends right before the next tap, and the page only hears it from the answer to that. */
async function meetsEndedSession(page: Page, orchard: Orchard, form: Form) {
  const answer = page.waitForResponse((response) => response.request().method() === "POST" && response.url().endsWith(form.path));
  let ended = false;
  await page.route("**/api/session", async (route) => { if (ended) await answer; await route.fallback(); });
  await page.route(`**${form.path}`, (route) => {
    if (route.request().method() === "POST") {
      ended = true;
      orchard.mock.endSessions();
    }
    return route.continue();
  });
  await form.button(page).click();
  expect((await answer).status()).toBe(401);
  await expect(page.getByLabel("One-time code")).toBeVisible();
  await page.unrouteAll();
  await signIn(page, orchard);
}

async function lose(page: Page, orchard: Orchard, form: Form) {
  await form.open(page, orchard);
  await form.fill(page);
  orchard.mock.loseAnswers = orchard.mock.loseNews = true;
  await form.button(page).click();
  await expect(page.getByText(form.unknown)).toBeVisible();
  await expect(form.field(page)).toBeDisabled();
  orchard.mock.loseAnswers = orchard.mock.loseNews = false;
}

for (const [what, form] of Object.entries(FORMS)) {
  test(`${what}: after a lost answer and an ended session, tapping again sends the very same tap and makes one`, async ({ page, orchard }) => {
    await lose(page, orchard, form);
    const before = postsTo(orchard, form.path);

    orchard.mock.endSessions();
    await signIn(page, orchard);
    await expect(page.getByText(form.unknown)).toBeVisible();
    await expect(form.field(page)).toBeDisabled();
    await expect(form.field(page)).toHaveValue(form.filled);
    await audit(page);

    expect(postsTo(orchard, form.path)).toEqual(before);
    await form.button(page).click();
    await form.done(page);
    const all = postsTo(orchard, form.path);
    expect(all.length).toBeGreaterThan(before.length);
    expect(new Set(all.map((body) => JSON.stringify(body))).size).toBe(1);
    expect(form.made(orchard)).toBe(1);
    if (what === "a new thread") {
      expect(orchard.mock.threads.all.find((one) => one.talk[0]?.text === "Why is it slow?")!.run.generation).toBe(1);
    }
  });

  test(`${what}: a lost tap stays the very same if the session has ended when it goes out again`, async ({ page, orchard }) => {
    await lose(page, orchard, form);

    await meetsEndedSession(page, orchard, form);
    await expect(page.getByText(form.unknown)).toBeVisible();
    await expect(form.field(page)).toBeDisabled();
    await expect(form.field(page)).toHaveValue(form.filled);
    await audit(page);

    await form.button(page).click();
    await form.done(page);
    expect(new Set(postsTo(orchard, form.path).map((body) => JSON.stringify(body))).size).toBe(1);
    expect(form.made(orchard)).toBe(1);
  });

  test(`${what}: a first tap that meets an ended session did not happen, so its form is free again`, async ({ page, orchard }) => {
    await form.open(page, orchard);
    await form.fill(page);
    await meetsEndedSession(page, orchard, form);
    await expect(form.field(page)).toBeEnabled();
    await expect(form.field(page)).toHaveValue(form.filled);
    await expect(page.getByText(form.unknown)).toHaveCount(0);
    expect(postsTo(orchard, form.path)).toEqual([]);
    expect(form.made(orchard)).toBe(0);

    await form.button(page).click();
    await form.done(page);
    expect(form.made(orchard)).toBe(1);
  });

  for (const how of ["another owner signs in", "the owner signs out on purpose"] as const) {
    test(`${what}: nobody finds a lost tap when ${how}`, async ({ page, orchard }) => {
      await lose(page, orchard, form);

      if (how === "another owner signs in") {
        orchard.mock.endSessions();
        orchard.mock.world.owner = "Sam";
      } else {
        await page.goto(`${orchard.url}#/settings`);
        await page.getByRole("button", { name: "Sign out", exact: true }).click();
      }
      await signIn(page, orchard);
      await form.reopen(page, orchard);
      await expect(form.field(page)).toBeEnabled();
      await form.fresh(page);
      await expect(page.getByText(form.unknown)).toHaveCount(0);
      if (what === "a connected tool") {
        await form.fill(page);
        await form.button(page).click();
        await form.done(page);
        const taps = postsTo(orchard, form.path);
        expect(taps.at(-1)!.requestId).not.toBe(taps[0]!.requestId);
        expect(form.made(orchard)).toBe(2);
      }
    });
  }

  test(`${what}: letting go after an ended session frees the form for another tap`, async ({ page, orchard }) => {
    await lose(page, orchard, form);

    orchard.mock.endSessions();
    await signIn(page, orchard);
    await expect(page.getByText(form.unknown)).toBeVisible();
    const firstId = postsTo(orchard, form.path)[0]!["requestId"];
    await page.getByRole("button", { name: "Change it and add another one" }).click();
    await expect(page.getByText(form.unknown)).toHaveCount(0);
    await expect(form.field(page)).toBeEnabled();

    await form.button(page).click();
    await form.done(page);
    expect(postsTo(orchard, form.path).at(-1)!["requestId"]).not.toBe(firstId);
    if (what === "a connected tool") await expect(page.getByRole("article", { name: form.filled })).toHaveCount(2);
    expect(form.made(orchard)).toBe(2);
  });
}

test("a connected tool with its default name still remembers a lost tap across an ended session", async ({ page, orchard }) => {
  await orchard.open("connected-tools");
  orchard.mock.loseAnswers = orchard.mock.loseNews = true;
  await page.getByRole("button", { name: "Allow reading" }).click();
  await expect(page.getByText("It is not known whether this connection was created.")).toBeVisible();
  orchard.mock.loseAnswers = orchard.mock.loseNews = false;

  orchard.mock.endSessions();
  await signIn(page, orchard);
  await expect(page.getByText("It is not known whether this connection was created.")).toBeVisible();
  await expect(page.getByLabel("Name")).toBeDisabled();
  await page.getByRole("button", { name: "Allow reading" }).click();
  await expect(page.getByLabel("Name")).toBeEnabled();
  await expect(page.getByRole("article", { name: "Claude Code" })).toBeVisible();
  expect(orchard.mock.world.readers).toHaveLength(1);
});

test("a new initiative beside a task with its guessed name remembers a lost tap across an ended session", async ({ page, orchard }) => {
  await orchard.open("tasks/t-logs?panel=do.t-logs.initiative");
  const form = doing(page);
  const guessed = await form.getByLabel("Name").inputValue();
  orchard.mock.loseAnswers = orchard.mock.loseNews = true;
  await form.getByRole("button", { name: "Create initiative" }).click();
  await expect(form.getByText("It is not known whether this initiative was created.")).toBeVisible();
  orchard.mock.loseAnswers = orchard.mock.loseNews = false;

  orchard.mock.endSessions();
  await signIn(page, orchard);
  await expect(form.getByText("It is not known whether this initiative was created.")).toBeVisible();
  await expect(form.getByLabel("Name")).toBeDisabled();
  await form.getByRole("button", { name: "Create initiative" }).click();
  await expect(form).toHaveCount(0);
  expect(orchard.mock.initiatives.filter(({ name }) => name === guessed)).toHaveLength(1);
  expect(orchard.mock.task("t-logs").initiativeId).toBe(orchard.mock.initiatives.find(({ name }) => name === guessed)!.id);
});

test("a new thread with a folder keeps its commit across an ended session", async ({ page, orchard }) => {
  await orchard.open("threads/new");
  await page.getByLabel("What do you want to think over?").fill("What is this?");
  await page.getByRole("button", { name: "Give it a folder to read" }).click();
  await page.getByLabel("A folder to read").fill("/work/bells");
  const send = page.getByRole("button", { name: "Send", exact: true });
  await expect(send).toBeEnabled();
  orchard.mock.loseAnswers = orchard.mock.loseNews = true;
  await send.click();
  await expect(page.getByText("It is not known whether this thread was created.")).toBeVisible();
  orchard.mock.loseAnswers = orchard.mock.loseNews = false;
  orchard.mock.commits.set("/work/bells", "bbbbbbbbbbbb");

  orchard.mock.endSessions();
  await signIn(page, orchard);
  await expect(page.getByText("It is not known whether this thread was created.")).toBeVisible();
  await expect(page.locator("#folder-says")).toContainText("The same goes out again: the agent gets commit a41f09c of /work/bells.");
  await expect(page.locator("#folder-says")).toContainText("The folder has commit bbbbbbb on main by now. That is not sent with this tap.");
  await send.click();
  await expect(page.locator("h1")).toHaveText("What is this?");
  expect(new Set(postsTo(orchard, "/api/threads").map((body) => JSON.stringify(body))).size).toBe(1);
  expect(orchard.mock.threads.all).toHaveLength(3);
});

test("the session ends while the first answer is still on its way", async ({ page, orchard }) => {
  await orchard.open("threads/new");
  await page.getByLabel("What do you want to think over?").fill("One list?");
  const send = page.getByRole("button", { name: "Send", exact: true });
  const held = Promise.withResolvers<void>();
  orchard.mock.holdAnswers = held.promise;
  await send.click();
  await expect.poll(() => orchard.mock.threads.all.length).toBe(3);
  orchard.mock.threads.start({ text: "Elsewhere", accountId: "acc-codex" });
  orchard.mock.endSessions();
  await expect(page.getByLabel("One-time code")).toBeVisible();
  held.resolve();
  await signIn(page, orchard);
  await expect(page.getByText("It is not known whether this thread was created.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Who answers: Claude Code/ })).toBeVisible();
  await send.click();
  await expect(page.locator("h1")).toHaveText("One list?");
  const taps = orchard.sent().filter(({ path }) => path === "/api/threads");
  expect(taps).toEqual([taps[0], taps[0]]);
});

test("the same thread can be asked for when its account is not ready any more", async ({ page, orchard }) => {
  const form = FORMS["a new thread"]!;
  await lose(page, orchard, form);
  const before = postsTo(orchard, form.path);
  Object.assign(orchard.mock.world.accounts.find(({ id }) => id === before[0]!.accountId)!, { available: false, why: "Sign in to it first." });
  orchard.mock.endSessions();
  await signIn(page, orchard);
  await expect(page.getByText(form.unknown)).toBeVisible();
  await expect(form.button(page)).toHaveAttribute("aria-disabled", "false");
  await form.button(page).click();
  await form.done(page);
  expect(postsTo(orchard, form.path)).toEqual([...before, before[0]]);
  expect(form.made(orchard)).toBe(1);
});

test("coming back during a tap shows what is on its way until the answer comes", async ({ page, orchard }) => {
  const form = FORMS["a connected tool"]!;
  await form.open(page, orchard);
  await form.fill(page);
  const held = Promise.withResolvers<void>();
  orchard.mock.holdAnswers = held.promise;
  await form.button(page).click();
  await expect.poll(() => form.made(orchard)).toBe(1);
  await page.goto(`${orchard.url}#/accounts`);
  await expect(form.field(page)).toHaveCount(0);
  await form.reopen(page, orchard);
  await expect(form.field(page)).toHaveValue(form.filled);
  await expect(form.field(page)).toBeDisabled();
  await expect(page.getByText(form.unknown)).toHaveCount(0);
  await expect(form.button(page)).toHaveAttribute("aria-disabled", "true");
  held.resolve();
  await form.fresh(page);
  await expect(form.field(page)).toBeEnabled();
  await form.done(page);
  expect(postsTo(orchard, form.path)).toHaveLength(1);
});

test("a new initiative can be written while the first goes out and survives its lost answer", async ({ page, orchard }) => {
  const form = FORMS["a new initiative"]!;
  await form.open(page, orchard);
  await form.fill(page);
  const held = Promise.withResolvers<void>();
  orchard.mock.holdAnswers = held.promise;
  orchard.mock.loseAnswers = orchard.mock.loseNews = true;
  await form.button(page).click();
  await expect.poll(() => form.made(orchard)).toBe(1);
  await expect(form.field(page)).toBeDisabled();
  await turning(page).getByRole("button", { name: "Cancel" }).click();
  await addInitiative(page);
  await expect(form.field(page)).toBeEnabled();
  await form.field(page).fill("Another one");
  await expect(form.field(page)).toHaveValue("Another one");
  await expect(form.button(page)).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByText(form.unknown)).toHaveCount(0);

  held.resolve();
  await expect(page.getByText(form.unknown)).toBeVisible();
  orchard.mock.loseAnswers = orchard.mock.loseNews = false;
  orchard.mock.endSessions();
  await signIn(page, orchard);
  await expect(page.getByText(form.unknown)).toBeVisible();
  await expect(form.field(page)).toBeDisabled();
  await expect(form.field(page)).toHaveValue(form.filled);
  const before = postsTo(orchard, form.path);
  await form.button(page).click();
  await form.done(page);
  expect(postsTo(orchard, form.path)).toEqual([...before, before[0]]);
  expect(form.made(orchard)).toBe(1);

  await addInitiative(page);
  await expect(form.field(page)).toBeEnabled();
  await expect(form.field(page)).toHaveValue("Another one");
  await form.button(page).click();
  await expect(initiativeChoice(page)).toHaveAccessibleName("Initiative: Another one");
  expect(postsTo(orchard, form.path).at(-1)!.requestId).not.toBe(before[0]!.requestId);
});

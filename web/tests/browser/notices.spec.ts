import type { Page } from "@playwright/test";
import { audit, expect, test, type Orchard } from "./orchard.ts";

// Else Chrome hands them to the system, where they show up for whoever works on this computer, and where
// every other Chrome that starts or ends takes them away. Playwright's own list of features goes with it, so
// only these tests do this.
test.use({ launchOptions: { args: ["--disable-features=SystemNotifications"] } });

const choices = (page: Page) => page.getByRole("radiogroup", { name: "Notifications" });
/** What the system shows of Orchard now, without the test. */
const shown = (page: Page) => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications())
  .filter(({ tag }) => tag !== "test").map(({ title, body }) => `${title}: ${body}`));

/** A test's pages always say that they have the focus. This one says what the owner does. */
async function lookAway(page: Page): Promise<void> {
  const [worker] = page.context().serviceWorkers();
  await worker!.evaluate(() => {
    const { clients } = globalThis as unknown as { clients: { matchAll: (options: object) => Promise<object[]> } };
    const all = clients.matchAll.bind(clients);
    clients.matchAll = async (options) => (await all(options)).map((one) => new Proxy(one, {
      get: (target, name) => name === "focused" ? false : typeof target[name as never] === "function" ? (target[name as never] as () => void).bind(target) : target[name as never],
    }));
  });
}

/** The Lead hands a question to the owner, who then has one more thing to do. */
function ask(orchard: Orchard): string {
  const { mock } = orchard;
  const id = mock.inbox().find((item) => item.kind === "question" && item.section === "waiting")!.requestId!;
  mock.leadPassesUp(id, { leadNote: "This is yours." });
  return mock.request(id)[0].ask;
}

async function turnOn(page: Page, orchard: Orchard, how = "With what it is", looks = false): Promise<void> {
  await page.context().grantPermissions(["notifications"], { origin: orchard.url });
  await orchard.open("settings");
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await expect(choices(page).getByRole("radio", { name: "Off" })).toBeChecked();
  await choices(page).getByRole("radio", { name: how }).click();
  await expect(choices(page).getByRole("radio", { name: how })).toBeChecked();
  if (!looks) await lookAway(page);
}

test("a new question comes as a notification that leads to it, and goes once it is answered", async ({ page, orchard }) => {
  await turnOn(page, orchard);
  await audit(page);
  expect(await shown(page)).toEqual([]);
  const question = ask(orchard);
  await expect.poll(() => shown(page)).toHaveLength(1);
  expect((await shown(page))[0]).toMatch(/^Question · \S.*: .+\nAsked: “.+”$/s);
  expect((await shown(page))[0]).toContain(question);

  // Neither loading the page again nor a second window tells it again.
  const other = await page.context().newPage();
  await other.goto(`${orchard.url}#/work`);
  await page.reload();
  await expect(page).toHaveTitle(/^\(9\)/);
  expect(await shown(page)).toHaveLength(1);

  // What the browser does when the owner taps it. Only a real tap may also bring the window to the front.
  await page.context().serviceWorkers()[0]!.evaluate(async () => {
    const worker = globalThis as unknown as { registration: ServiceWorkerRegistration };
    const [notification] = (await worker.registration.getNotifications()).filter(({ tag }) => tag !== "test");
    dispatchEvent(new (globalThis as unknown as { NotificationEvent: new (type: string, init: object) => Event }).NotificationEvent("notificationclick", { notification }));
  });
  const opened = () => [page, other].filter((one) => /tasks\/.*question=/.test(one.url()));
  await expect.poll(() => opened().length).toBe(1);
  await expect(opened()[0]!.getByRole("heading", { name: question })).toBeVisible();
  expect(page.context().pages()).toHaveLength(2);
  expect(await shown(page)).toEqual([]);
});

test("a notification goes when its question is settled elsewhere, and all of them after signing out", async ({ page, orchard }) => {
  await turnOn(page, orchard, "Only that something waits");
  const question = ask(orchard);
  await expect.poll(() => shown(page)).toEqual(["Orchard: Something needs you"]);
  const [request, task] = orchard.mock.request(orchard.mock.inbox().find((item) => item.title === question)!.requestId!);
  request.with = "lead";
  orchard.mock.changed([task.id], [task.projectId]);
  await expect.poll(() => shown(page)).toEqual([]);
  request.with = "owner";
  orchard.mock.changed([task.id], [task.projectId]);
  await expect.poll(() => shown(page)).toHaveLength(1);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect.poll(() => shown(page)).toEqual([]);
});

test("a test comes at once and as often as the owner wants, with what to do if it does not", async ({ page, orchard }) => {
  await turnOn(page, orchard);
  const tests = () => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications({ tag: "test" })).map(({ title, body, timestamp }: Notification & { timestamp?: number }) => ({ title, body, timestamp })));
  await expect(page.getByText("A test is sent. Nothing appears? Allow your browser in the system’s notification settings.")).toBeVisible();
  const [first] = await tests();
  expect(first).toMatchObject({ title: "Orchard", body: "This is a test. Like this, once something needs you" });
  await page.getByRole("button", { name: "Send a test" }).click();
  await expect.poll(async () => (await tests())[0]!.timestamp).toBeGreaterThan(first!.timestamp!);
  expect(await tests()).toHaveLength(1);
  await page.reload();
  await expect(page.getByText("Nothing appears? Allow your browser")).toBeVisible();
  await choices(page).getByRole("radio", { name: "Off" }).click();
  await expect(page.getByRole("button", { name: "Send a test" })).toHaveCount(0);
});

test("nothing comes while the owner looks at Orchard", async ({ page, orchard }) => {
  await turnOn(page, orchard, "With what it is", true);
  ask(orchard);
  await expect(page).toHaveTitle(/^\(9\)/);
  // Something else has to come after it, or this would only show that it is not there yet.
  await lookAway(page);
  await choices(page).getByRole("radio", { name: "Only that something waits" }).click();
  const [request, task] = orchard.mock.request(orchard.mock.inbox().find((item) => item.kind === "question" && item.section === "needs_you")!.requestId!);
  for (const who of ["lead", "owner"] as const) {
    request.with = who;
    orchard.mock.changed([task.id], [task.projectId]);
    await expect(page).toHaveTitle(who === "lead" ? /^\(8\)/ : /^\(9\)/);
  }
  await expect.poll(() => shown(page)).toEqual(["Orchard: Something needs you"]);
});

test("without a choice nothing comes, and a browser that refuses is explained", async ({ page, orchard }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Notification, "permission", { get: () => "denied" });
    Notification.requestPermission = async () => "denied";
  });
  await orchard.open("settings");
  await expect(page.getByText("This browser refuses them.")).toBeVisible();
  await choices(page).getByRole("radio", { name: "With what it is" }).click();
  await expect(choices(page).getByRole("radio", { name: "Off" })).toBeChecked();
  await audit(page);
  ask(orchard);
  await expect(page).toHaveTitle(/^\(9\)/);
  expect(await shown(page)).toEqual([]);
});

// Guards leaves, data: what a notification shows, to whom, and once
import type { Page } from "@playwright/test";
import { audit, expect, test, type Orchard } from "./orchard.ts";

// Else Chrome hands them to the system, where they show up for whoever works on this computer, and where
// every other Chrome that starts or ends takes them away. Playwright's own list of features goes with it, so
// only these tests do this.
test.use({
  launchOptions: { args: ["--disable-features=SystemNotifications"] },
  // Without Chrome, the smaller Chromium that the other tests get refuses every notification.
  channel: ({ channel }, use) => use(channel ?? "chromium"),
  // What the system shows is nothing that Playwright takes back between two tests.
  reuseContext: false,
});
// One after the other: with several of these browsers at once, notifications sometimes vanish.
test.describe.configure({ mode: "default" });

// Chrome forgets a notification if somebody asks for the list while it is being shown. The page does one after the
// other, and a test looks whenever it likes. So here both take turns, over all windows.
test.beforeEach(({ context }) => context.addInitScript(() => {
  if (!navigator.serviceWorker) return; // Such as an empty page.
  const { prototype } = ServiceWorkerRegistration;
  const { getNotifications, showNotification } = prototype;
  const inTurn = <T,>(call: () => Promise<T>) => navigator.locks.request("test.notifications", call) as Promise<T>;
  prototype.getNotifications = function (...asked) { return inTurn(() => getNotifications.apply(this, asked)); };
  prototype.showNotification = function (...what) { return inTurn(() => showNotification.apply(this, what)); };
}));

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

/** The page then keeps the last answer of the service worker to whether the owner looks. Before it opens. */
const keepAnswer = (page: Page) => page.addInitScript(() => {
  const { prototype } = ServiceWorker;
  const post = prototype.postMessage as (message: unknown, ports: MessagePort[]) => void;
  prototype.postMessage = function (this: ServiceWorker, message: unknown, [port]: MessagePort[]) {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = ({ data }) => {
      document.documentElement.dataset.seen = `${data}`;
      port!.postMessage(data);
    };
    post.call(this, message, [port2]);
  } as typeof prototype.postMessage;
});

/** The Lead hands a question to the owner, who then has one more thing to do. */
function ask(orchard: Orchard): string {
  const { mock } = orchard;
  const id = mock.inbox().find((item) => item.kind === "question" && item.section === "waiting")!.requestId!;
  mock.leadPassesUp(id, { leadNote: "This is yours." });
  return mock.request(id)[0].ask;
}

/** All tasks of an initiative are done, and only the owner can say that it is complete. */
function asksWhetherComplete({ mock }: Orchard): void {
  mock.initiatives.push({ id: "i-1", version: 1, projectId: "prj-orchard", name: "Quiet nights", goal: "Nobody is woken.", reachedWhen: "A quiet week.", state: "asks", tasks: [], running: [], priority: { level: "normal", from: "nobody" } });
  mock.changed([], ["prj-orchard"]);
}

/** What the browser does when the owner taps the notification. Only a real tap may also bring the window to the front. */
const tap = (page: Page) => page.context().serviceWorkers()[0]!.evaluate(async () => {
  const worker = globalThis as unknown as { registration: ServiceWorkerRegistration };
  const [notification] = (await worker.registration.getNotifications()).filter(({ tag }) => tag !== "test");
  dispatchEvent(new (globalThis as unknown as { NotificationEvent: new (type: string, init: object) => Event }).NotificationEvent("notificationclick", { notification }));
});

async function turnOn(page: Page, orchard: Orchard, how = "Show details", looks = false): Promise<void> {
  await page.context().grantPermissions(["notifications"], { origin: orchard.url });
  await orchard.open("settings/notifications");
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await expect(choices(page).getByRole("radio", { name: "Off" })).toBeChecked();
  // It is there before its words, or a screen reader would not say them.
  await expect(page.locator("#main p[role=status]")).toHaveCount(1);
  await choices(page).getByRole("radio", { name: how }).click();
  await expect(choices(page).getByRole("radio", { name: how })).toBeChecked();
  if (!looks) await lookAway(page);
}

test("a new question comes as a notification that leads to it, and goes once it is answered", async ({ page, orchard }) => {
  await turnOn(page, orchard);
  await expect(choices(page)).toContainText("Hides project and task names.");
  await expect(choices(page)).toContainText("Review: refunds go back to the card");
  await expect(choices(page)).not.toContainText("Shows what needs you.");
  await audit(page);
  await page.setViewportSize({ width: 360, height: 740 });
  await audit(page);
  await page.setViewportSize({ width: 1280, height: 800 });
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

  // An open search does not stay over the place that the tap leads to.
  for (const one of [page, other]) {
    await one.keyboard.press("ControlOrMeta+k");
    await expect(one.getByRole("dialog")).toBeVisible();
  }
  await tap(page);
  const opened = () => [page, other].filter((one) => /tasks\/.*question=/.test(one.url()));
  await expect.poll(() => opened().length).toBe(1);
  await expect(opened()[0]!.getByRole("dialog")).toHaveCount(0);
  await expect(opened()[0]!.getByRole("heading", { name: question })).toBeVisible();
  expect(page.context().pages()).toHaveLength(2);
  expect(await shown(page)).toEqual([]);
});

test("a notification goes when its question is settled elsewhere, and all of them after signing out", async ({ page, orchard }) => {
  await turnOn(page, orchard, "Private");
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

test("previews compare Private and Show details, and a test comes on enable with help if it fails", async ({ page, orchard }) => {
  await turnOn(page, orchard);
  await expect(page.getByText("Requires an open, connected Orchard tab.")).toBeVisible();
  await expect(choices(page)).toContainText("Something needs you");
  await expect(choices(page).getByRole("radio", { name: "Private Hides project and task names." })).toBeVisible();
  await expect(choices(page)).toContainText("Review: refunds go back to the card");
  const tests = () => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications({ tag: "test" })).map(({ title, body, timestamp }: Notification & { timestamp?: number }) => ({ title, body, timestamp })));
  await expect(page.getByText("Test notification sent. Nothing appeared? Allow this browser in your system’s notification settings and check Do Not Disturb.")).toBeVisible();
  const [first] = await tests();
  expect(first).toMatchObject({ title: "Orchard", body: "This is a test. Like this, once something needs you" });
  await page.getByRole("button", { name: "Send a test" }).click();
  await expect.poll(async () => (await tests())[0]!.timestamp).toBeGreaterThan(first!.timestamp!);
  expect(await tests()).toHaveLength(1);
  // If sending a test fails, explain what to try.
  await page.evaluate(() => {
    ServiceWorkerRegistration.prototype.showNotification = () => Promise.reject(new Error("blocked"));
  });
  await page.getByRole("button", { name: "Send a test" }).click();
  await expect(page.getByText(/Could not send a test notification\./)).toBeVisible();
  await page.reload();
  await expect(page.getByText("Nothing appears? Allow this browser")).toBeVisible();
  await choices(page).getByRole("radio", { name: "Off" }).click();
  await expect(page.getByRole("button", { name: "Send a test" })).toHaveCount(0);
});

test("nothing comes while the owner looks at Orchard", async ({ page, orchard }) => {
  await keepAnswer(page);
  await turnOn(page, orchard, "Show details", true);
  ask(orchard);
  await expect(page).toHaveTitle(/^\(9\)/);
  // The title changes before the page asks. Looking away earlier would change the answer.
  await expect(page.locator("html")).toHaveAttribute("data-seen", "true");
  // Something else has to come after it, or this would only show that it is not there yet.
  await lookAway(page);
  asksWhetherComplete(orchard);
  await expect.poll(() => shown(page)).toEqual(["Initiative · Orchard: Is it complete? Quiet nights"]);
  await expect(page).toHaveTitle(/^\(10\)/);
});

test("of two windows only one tells", async ({ page, orchard }) => {
  await page.context().addInitScript(() => {
    const { prototype } = ServiceWorkerRegistration;
    const show = prototype.showNotification;
    prototype.showNotification = function (...said) {
      document.documentElement.dataset.told = `${Number(document.documentElement.dataset.told ?? 0) + 1}`;
      return show.apply(this, said);
    };
  });
  await turnOn(page, orchard); // Shows a test.
  const other = await page.context().newPage();
  await other.goto(`${orchard.url}#/work`);
  await expect(other).toHaveTitle(/^\(8\)/);
  const told = async () => (await Promise.all([page, other].map((one) => one.evaluate(() => Number(document.documentElement.dataset.told ?? 0))))).reduce((a, b) => a + b);
  expect(await told()).toBe(1);
  ask(orchard);
  await expect.poll(() => shown(page)).toHaveLength(1);
  for (const one of [page, other]) await expect(one).toHaveTitle(/^\(9\)/);
  // If the other window told the question too, that is counted by now.
  asksWhetherComplete(orchard);
  await expect.poll(() => shown(page)).toHaveLength(2);
  for (const one of [page, other]) await expect(one).toHaveTitle(/^\(10\)/);
  expect(await told()).toBe(3);
});

test("a session that ends by itself says so, and that goes after the next sign-in", async ({ page, orchard }) => {
  await turnOn(page, orchard);
  ask(orchard);
  await expect.poll(() => shown(page)).toHaveLength(1);
  orchard.mock.endSessions();
  await expect.poll(() => shown(page)).toEqual(["Orchard: Sign in again to hear what needs you"]);
  await page.getByLabel("One-time code").fill(orchard.mock.code);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveTitle(/^\(9\)/);
  await expect.poll(() => shown(page)).toEqual([]);
});

test("what an old session left on show goes, even if no page was there when it ended", async ({ page, orchard }) => {
  await turnOn(page, orchard);
  ask(orchard);
  await expect.poll(() => shown(page)).toHaveLength(1);
  await page.goto("about:blank");
  orchard.mock.endSessions();
  await page.goto(orchard.url);
  await expect(page).toHaveTitle("Sign in · Orchard");
  await expect.poll(() => shown(page)).toEqual([]);
});

test("a tap while Orchard is away opens its place once Orchard is back", async ({ page, orchard }) => {
  await turnOn(page, orchard);
  const question = ask(orchard);
  await expect.poll(() => shown(page)).toHaveLength(1);
  orchard.mock.up = false;
  orchard.mock.dropStreams();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Orchard is not answering" })).toBeVisible();
  await tap(page);
  await expect(page).toHaveURL(/tasks\/.*question=/);
  orchard.mock.up = true;
  await expect(page.getByRole("heading", { name: question })).toBeVisible({ timeout: 10_000 });
});

test("without a choice nothing comes, and a browser that refuses is explained", async ({ page, orchard }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Notification, "permission", { get: () => "denied" });
    Notification.requestPermission = async () => "denied";
  });
  await orchard.open("settings/notifications");
  await expect(page.getByText("This browser refuses them.")).toBeVisible();
  await choices(page).getByRole("radio", { name: "Show details" }).click();
  await expect(choices(page).getByRole("radio", { name: "Off" })).toBeChecked();
  await audit(page);
  ask(orchard);
  await expect(page).toHaveTitle(/^\(9\)/);
  expect(await shown(page)).toEqual([]);
});

test("an Orchard that is away for minutes is told once, and that goes when it answers again", async ({ page, orchard }) => {
  const away = "Orchard: Orchard is not answering, so you hear nothing new from it";
  const { mock } = orchard;
  await page.clock.install();
  await turnOn(page, orchard);
  const cut = () => {
    mock.up = false;
    mock.dropStreams();
  };
  const back = async () => {
    mock.up = true;
    await expect(async () => {
      await page.clock.runFor(5000);
      await expect(page.getByText("Orchard is not answering")).toHaveCount(0, { timeout: 200 });
    }).toPass();
  };
  /**
   * The page is awake for so long. Only its clock is made up: a try to reach Orchard takes real time to fail, and counts from
   * then on. So no step begins before the tries of the last one have ended.
   */
  const awake = async (seconds: number) => {
    for (let left = seconds; left > 0; left -= 15) {
      await page.clock.runFor(15_000);
      await expect.poll(() => page.evaluate(() => document.documentElement.dataset.asking), { intervals: [20] }).toBe("0");
    }
  };
  // Also those that went again before anybody could look.
  await page.evaluate(() => {
    const { prototype } = ServiceWorkerRegistration;
    const { showNotification } = prototype;
    const { dataset } = document.documentElement;
    prototype.showNotification = function (title, options) {
      dataset.told = `${dataset.told ?? ""}${title}: ${options?.body}\n`;
      return showNotification.call(this, title, options);
    };
  });
  await page.evaluate(() => {
    const { fetch } = window;
    const { dataset } = document.documentElement;
    let asking = 0;
    const count = (by: number) => { dataset.asking = String(asking += by); };
    count(0);
    window.fetch = (...asks) => {
      count(1);
      return fetch(...asks).finally(() => count(-1));
    };
  });
  const times = async () => (await page.evaluate(() => document.documentElement.dataset.told ?? "")).split(away).length - 1;
  cut();
  await expect(page.getByText("Orchard is not answering")).toBeVisible();
  await awake(150);
  // The computer sleeps for two minutes. Nobody tried to reach Orchard in them.
  await page.clock.fastForward(120_000);
  await awake(150);
  expect(await times()).toBe(0);
  await awake(60);
  await expect.poll(() => shown(page)).toEqual([away]);
  await awake(600);
  expect(await shown(page)).toEqual([away]);
  expect(await times()).toBe(1);

  // What came up meanwhile is told as usual.
  const question = ask(orchard);
  await back();
  await expect.poll(() => shown(page)).toEqual([expect.stringContaining(question)]);

  // A restart is no news.
  cut();
  await expect(page.getByText("Orchard is not answering")).toBeVisible();
  await awake(120);
  await back();
  await awake(120);
  expect(await times()).toBe(1);

  // The connection comes back during a nap that is too short to tell from a busy computer.
  cut();
  await expect(page.getByText("Orchard is not answering")).toBeVisible();
  await awake(120);
  mock.up = true;
  await page.clock.fastForward(80_000);
  await back();
  expect(await times()).toBe(1);
});

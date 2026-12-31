import { errorMonitor, type EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test as base, expect, type Locator, type Page, type Request, type Route, type TestInfo } from "@playwright/test";
import { Mock } from "../../mock/server.ts";
import { serve } from "../../mock/serve.ts";

export { expect };

export interface Orchard {
  mock: Mock;
  url: string;
  /** Use before opening the page. Chrome retries a lost answer on a reused connection by itself. */
  oneRequestPerConnection: () => void;
  watchNavigation: () => void;
  /** Signs in and opens an address such as `tasks/t-late`. */
  open: (address?: string) => Promise<void>;
  /**
   * What the owner asked the Host to change, without the sign-in. That something was seen, the page reports by itself after a
   * moment, so it can come between any two of these. Those are in `mock.posts`.
   */
  sent: () => { path: string; body: Record<string, unknown> }[];
}

/** Every test gets its own mock, served with the production build and the strict policy. */
export const test = base.extend<{ orchard: Orchard }>({
  orchard: async ({ page, reuseContext }, use) => {
    const mock = new Mock();
    await strictly(page, reuseContext, mock, undefined, (url, server) => use({
      watchNavigation: () => watchNavigation(page, server),
      oneRequestPerConnection: () => { server.maxRequestsPerSocket = 1; },
      mock, url, sent: () => mock.posts.filter(({ path }) => !path.endsWith("/seen")),
      open: async (address = "") => {
        await page.goto(`${url}#code=${mock.code}`);
        await expect(page.locator("#main")).toBeVisible();
        if (address) await page.goto(`${url}#/${address}`);
      },
    }));
  },
});

/** For #541. Keep only times, local ports and errors, never the sign-in address. */
function watchNavigation(page: Page, server: import("node:http").Server): void {
  const events: string[] = [];
  const record = (what: string) => events.push(`${Date.now()} ${what}`);
  const listening = () => record(`listening ${(server.address() as import("node:net").AddressInfo).port}`);
  listening();
  server.on("listening", listening);
  server.on("close", () => record("server closed"));
  const monitor = (source: EventEmitter, name: string) => {
    source.on(errorMonitor, (error: NodeJS.ErrnoException) => record(`${name} error ${error.code}`));
  };
  monitor(server, "server");
  server.on("connection", (socket) => {
    const port = socket.remotePort;
    record(`connected ${port}`);
    monitor(socket, `socket ${port}`);
    socket.on("close", (failed) => record(`closed ${port} error=${failed}`));
  });
  server.on("request", (req) => { if (req.url === "/") record(`document ${req.socket.remotePort}`); });
  page.on("request", (request) => { if (request.isNavigationRequest()) record("navigation"); });
  page.on("requestfailed", (request) => {
    if (!request.isNavigationRequest()) return;
    record(`failed ${request.failure()?.errorText}`);
    console.log("Mock navigation (ms)", events.join(", "));
  });
}

/** Holds a request at the mock until the test releases it. WebKit can go past a Playwright route. */
export function holdRequest(mock: Mock, method: "GET" | "POST", path: string) {
  const arrived = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<void>();
  const handle = mock.handle.bind(mock);
  mock.handle = async (req, res) => {
    if (req.method === method && req.url === path) {
      arrived.resolve();
      await answer.promise;
    }
    return handle(req, res);
  };
  return { asked: arrived.promise, release: answer.resolve };
}

/** The page with every component, under the same policy. Opens it before the test. */
export const testComponents = base.extend<{ url: string }>({
  url: [async ({ page, reuseContext }, use) => {
    const dist = fileURLToPath(new URL("../../.components", import.meta.url));
    if (!existsSync(join(dist, "index.html"))) throw new Error("The page with every component is not built, so run `mise exec -- pnpm exec vite build --mode components` in `web` first.");
    await strictly(page, reuseContext, new Mock(), dist, async (url) => {
      await page.goto(url);
      await use(url);
    });
  }, { auto: true }],
});

/** The button beside the owner's words. While an agent works, it is named after what it does with them. */
export const SEND = /^(Send|Queue|Steer|Interrupt)$/;
/** Sends what is written in another way than the usual one, out of the menu. */
export async function sendAs(part: Page | Locator, way: "Queue" | "Steer" | "Interrupt"): Promise<void> {
  // The menu closes with a tap that came too soon, so nobody could try the same one again.
  await rested(part.getByRole("button", { name: SEND }));
  await part.getByRole("button", { name: "Other ways to send" }).click();
  const page = "mouse" in part ? part : part.page();
  await page.getByRole("menuitem", { name: new RegExp(`^${way}`) }).click();
}

/** What the owner chose in the settings, before the page is opened. */
export const usually = (page: Page, sends: "interrupt" | "queue" | "steer"): Promise<unknown> =>
  page.addInitScript((sends) => localStorage.setItem("orchard.settings", JSON.stringify({ sends })), sends);

/** What the owner wrote and no agent has read, above the field. */
export const tray = (page: Page) => page.getByRole("region", { name: "Not read yet" });

/** What it says if the page changed nothing, and nobody can tell what the owner meant. */
export const UNCLEAR = "It was not clear what you meant, so nothing was sent.";
/** What a button says that took no tap because the page had just moved or changed it, or because the tap began on something else. */
export const NOTHING_SENT = "The page had just changed here, so nothing was sent.";
// Only the refusal for movement calls for another click, never a disabled button or a double tap.
const movedRetry = (page: Page) => page.getByText("The page had just changed here. The second tap sent nothing.", { exact: true });

/**
 * Waits until the page lets a button take a tap again, and no longer than for anything else here. Playwright by itself looks
 * after 270 ms and then not before 770, and the page takes 500.
 */
export const rested = (button: Locator): Promise<void> => button.evaluate((el, most) => new Promise<void>((done, fail) => {
  const from = performance.now();
  const look = () => {
    if (!el.isConnected || !("moved" in (el as HTMLElement).dataset)) done();
    else if (performance.now() - from > most) fail(new Error(`The page has let this button take no tap for ${most} ms.`));
    else requestAnimationFrame(look);
  };
  look();
}), 4000);

/** Puts a finger down there, on a desktop the mouse, and returns what lifts it again. A tap of Playwright leaves no time between the two. */
export async function presses(page: Page, { x, y }: { x: number; y: number }): Promise<() => Promise<void>> {
  if (test.info().project.name !== "phone") {
    await page.mouse.move(x, y);
    await page.mouse.down();
    return () => page.mouse.up();
  }
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  return async () => void await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

/**
 * A tap that goes down there, and that the browser gives to this one beside it. Safari says so only with the click, and tells the page that
 * the finger went down on the box around both. Chrome gives this one the whole tap, so here the page is told what Safari tells it.
 */
export async function tapsBeside(page: Page, at: { x: number; y: number }, one: Locator, meanwhile: () => unknown = () => {}): Promise<void> {
  const tells = (el: Element, kind: string, { x, y }: { x: number; y: number }) =>
    el.dispatchEvent(new PointerEvent(kind, { bubbles: true, cancelable: true, pointerId: 77, pointerType: "touch", clientX: x, clientY: y, detail: kind === "click" ? 1 : 0 }));
  await page.evaluate(`window.tells = ${tells}`);
  const says = (kind: string) => page.evaluate(({ kind, x, y }) => {
    (window as unknown as { tells: typeof tells }).tells(document.elementFromPoint(x, y)!, kind, { x, y });
  }, { kind, ...at });
  await says("pointerdown");
  await meanwhile();
  await says("pointerup");
  await one.evaluate((el, at) => { (window as unknown as { tells: typeof tells }).tells(el, "click", at); }, at);
}

/**
 * A processor so slow that the page is still busy with the owner's key when news comes. There a timer without a delay comes late.
 * Every other one takes ten times as long, or the half second in which a button takes no tap could be over before a test taps.
 */
export async function slowly(page: Page): Promise<void> {
  await (await page.context().newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.evaluate(() => {
    const real = window.setTimeout.bind(window);
    window.setTimeout = ((then: () => void, ms?: number) => real(then, ms === undefined ? 1000 : ms * 10)) as typeof window.setTimeout;
  });
}

const sample = () => new Promise<void>((done) => setTimeout(done, 500));

/** Ask Chrome separately, because even counting elements stopped answering in #358. */
async function chromeTime(page: Page): Promise<string> {
  const session = await page.context().browser()!.newBrowserCDPSession();
  try {
    const read = async () => (await session.send("SystemInfo.getProcessInfo")).processInfo;
    const before = await read(), start = performance.now();
    await sample();
    const after = await read();
    const used = after.flatMap(({ id, type, cpuTime }) => {
      const was = before.find((p) => p.id === id);
      return was ? [`${type} ${Math.round(1000 * (cpuTime - was.cpuTime))}`] : [];
    });
    return `CPU ms over ${Math.round(performance.now() - start)} ms: ${used.join(", ")}`;
  } finally {
    await session.detach();
  }
}

/** Only positions in the built page. The profile can also hold addresses and words from outside. */
async function busyScript(page: Page): Promise<string> {
  const session = await page.context().newCDPSession(page);
  try {
    await session.send("Profiler.enable");
    await session.send("Profiler.start");
    await sample();
    const { profile: { nodes, samples } } = await session.send("Profiler.stop");
    const hot = nodes.filter(({ hitCount, callFrame }) => hitCount && /\/assets\/index-[\w-]+\.js$/.test(callFrame.url))
      .sort((a, b) => b.hitCount! - a.hitCount!).slice(0, 3);
    const places = hot.map(({ hitCount, callFrame: { lineNumber, columnNumber } }) => `${hitCount} at ${lineNumber + 1}:${columnNumber + 1}`);
    return `${samples?.length} samples, busiest in the build: ${places.join(", ") || "none"}`;
  } finally {
    await session.detach();
  }
}

/** The test can end in cleanup, so write what we know even if none of these calls ever returns. */
function slowInput(page: Page, at: string, { file, line, project, repeatEachIndex }: TestInfo): void {
  const where = `${basename(file)}:${line} [${project.name}] repeat ${repeatEachIndex}`;
  console.warn(`${where} still waiting after 5 s at ${at}`);
  const late = new Promise<string>((done) => setTimeout(() => done("no reply"), 1500));
  const ask = (answer: Promise<string>) => Promise.race([answer.catch(() => "failed"), late]);
  void Promise.all([
    ask(page.evaluate(() => {
      const el = document.activeElement;
      const focus = el instanceof HTMLIFrameElement ? "frame" : el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement ? "field" : "elsewhere";
      return `${document.visibilityState}, focus: ${focus}, frames: ${document.querySelectorAll("iframe").length}`;
    })),
    ask(page.evaluate(() => new Promise<string>((done) => requestAnimationFrame(() => done("drawn"))))),
    ask(chromeTime(page)),
    ask(busyScript(page)),
  ]).then(([state, frame, chrome, script]) => console.warn(`${where} page: ${state}, frame: ${frame}, Chrome: ${chrome}, JS: ${script}`));
}

/** The log is public. Name only the operation, never the key or the text. */
function watchKey<Owner, Args extends unknown[]>(name: string, send: (this: Owner, ...args: Args) => Promise<void>, page: (owner: Owner) => Page) {
  return async function (this: Owner, ...args: Args) {
    const info = test.info();
    const watch = setTimeout(() => slowInput(page(this), name, info), 5000);
    try {
      await send.apply(this, args);
    } finally {
      clearTimeout(watch);
    }
  };
}

const watched = new WeakSet<Page>();
function watchKeyboard(page: Page) {
  if (watched.has(page)) return;
  watched.add(page);
  const { keyboard } = page;
  const { press } = keyboard;
  // The watch goes around it, because counting what the page says can hang as well.
  keyboard.press = (key, options) => pressed(page, key, () => press.call(keyboard, key, options));
  for (const kind of ["type", "press", "down", "up", "insertText"] as const)
    keyboard[kind] = watchKey("keyboard." + kind, keyboard[kind], () => page);
}

/**
 * Playwright taps while a page still settles, faster than anybody can. Whoever reads that nothing
 * was sent taps again once the button stands still, and so does a click here. `page.mouse` does not. Enter in the owner's
 * words and a key on a button send by the same rule, so whoever reads that it came too soon presses it again as well.
 */
export function tapsLikeAPerson(page: Page): void {
  watchKeyboard(page);
  page.context().on("page", watchKeyboard);
  const its = Object.getPrototypeOf(page.locator("html")) as Locator & { again?: true };
  if (its.again) return;
  its.again = true;
  const { press } = its;
  its.press = function (this: Locator, key, options) { return pressed(this.page(), key, () => press.call(this, key, options)); };
  for (const kind of ["press", "pressSequentially"] as const)
    its[kind] = watchKey("locator." + kind, its[kind], (locator: Locator) => locator.page());
  for (const kind of ["click", "dblclick"] as const) {
    const tap = its[kind];
    its[kind] = async function (this: Locator, options) {
      const told = () => this.page().getByText(/ had just (moved|changed).*, so nothing was sent\.$/).or(movedRetry(this.page())).count();
      let at = "count before " + kind;
      const info = test.info();
      const watch = setTimeout(() => slowInput(this.page(), at, info), 5000);
      try {
        const before = await told();
        at = kind;
        await tap.call(this, options);
        at = "count after " + kind;
        while (await told() > before) {
          at = "waiting for the button to stand still";
          await rested(this);
          at = "another " + kind;
          await tap.call(this.and(this.page().locator(":not([data-moved])")), options);
          at = "count after " + kind;
        }
      } finally {
        clearTimeout(watch);
      }
    };
  }
}

async function pressed(page: Page, key: string, press: () => Promise<void>): Promise<void> {
  // Another key can close the page or take it elsewhere, so nothing is asked after it.
  if (!/(Enter|Space| )$/.test(key)) return press();
  const told = page.getByText(/^The page had just changed here( when you pressed Enter)?, so nothing was sent\.$/).or(movedRetry(page));
  const before = await told.count();
  await press();
  while (await told.count() > before) {
    await expect(page.locator("[data-slot=words], .act").filter({ has: told }).locator("[data-moved]")).toHaveCount(0);
    await press();
  }
}

/**
 * With `reuseContext` the next test gets this page again, because a new one takes as long as many a test. Playwright takes
 * back cookies, storage, workers, routes, scripts, the clock, other tabs, media and the size. It leaves permissions, what a
 * session of the developer tools set, keys that are still down, the place where its mouse presses or turns the wheel next, and
 * the history, which ends at 50 steps, so that a test which counts them would see none. The returned function takes back the
 * last two, and throws the page away after any of the others, or if the history does not go.
 *
 * It also throws it away after a second tab, open or closed. To clear the storage, Playwright goes to the address of the test
 * before, where public/sw.js answers that Orchard is gone, with a page that loads again after 5 s. After one tab Chrome clears
 * in 30 ms, but after two it can take seconds. Then that page breaks it off, and the next test fails before it begins.
 */
function staysAsItWas(page: Page): () => Promise<void> {
  const context = page.context(), { keyboard, mouse } = page, down = new Set<string>();
  let isMarked = false;
  const marks = <Its extends object, Name extends keyof Its>(its: Its, name: Name, mark: (what: string) => void) => {
    const does = its[name] as (...all: unknown[]) => unknown;
    its[name] = ((...all: unknown[]) => { mark(String(all[0])); return does.apply(its, all); }) as Its[Name];
  };
  const reset = context.newCDPSession.bind(context);
  for (const name of ["grantPermissions", "newCDPSession"] as const) marks(context, name, () => { isMarked = true; });
  context.on("page", () => { isMarked = true; });
  marks(keyboard, "down", (key) => down.add(key));
  marks(keyboard, "up", (key) => down.delete(key));
  marks(mouse, "down", () => down.add("mouse"));
  marks(mouse, "up", () => down.delete("mouse"));
  const throwAway = () => {
    played.length = 0;
    return context.close();
  };
  return async () => {
    if (isMarked || down.size > 0 || page.isClosed() || played.length >= MOST) return throwAway();
    await mouse.move(0, 0);
    const session = await reset(page);
    try {
      await session.send("Page.resetNavigationHistory");
    } catch (error) {
      // How Chrome refuses it while the page is on its way to another one. Which of the two it says depends on how far that is.
      if (!/History cannot be pruned|Not attached to an active page/.test(String(error))) throw error;
      await throwAway();
    }
  };
}

/**
 * After so many tests a worker gets a new page. Chrome keeps the pages of earlier tests in memory until it cleans up, which can
 * take long and then counts against the test that is there: after 80 tests it was 1.2 GB, and with ten it stays below 0.5.
 */
export const MOST = 10;

/** The tests that the page of this worker has played. One that fails names them, because the cause can be what one of them left. */
const played: string[] = [];

/** Serves a build, and fails if the page had an error, was refused something or asked elsewhere. */
async function strictly(page: Page, again: boolean, mock: Mock, dist: string | undefined, use: (url: string, server: import("node:http").Server) => Promise<void>): Promise<void> {
  const info = test.info(), before = again ? [...played] : [];
  played.push(info.titlePath.join(" › "));
  const { url, server } = await serve(mock, dist);
  const leave = again ? staysAsItWas(page) : undefined;
  tapsLikeAPerson(page);
  const wrong: string[] = [];
  page.on("pageerror", (error) => wrong.push(error.message));
  page.on("console", (message) => {
    if (/Content Security Policy|React|Base UI|Warning/i.test(message.text())) wrong.push(message.text());
  });
  page.on("request", (request) => {
    // A picture that the page has fetched already.
    if (!request.url().replace(/^blob:/, "").startsWith(url)) wrong.push(`Asked for ${request.url()}`);
  });
  await use(url, server);
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
  await leave?.();
  if (before.length > 0 && (wrong.length > 0 || info.status !== info.expectedStatus))
    await info.attach("This page had played before", { body: before.join("\n"), contentType: "text/plain" });
  expect(wrong, "errors, blocked content or requests to elsewhere").toEqual([]);
}

/** Adds rules of a test to the page. The page's policy refuses a style tag. They stay until it loads again. */
export const styled = (page: Page, rules: string): Promise<void> => page.evaluate((text) => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(text);
  document.adoptedStyleSheets = [sheet];
}, rules);

/** Home says that so many things need the owner. */
export async function needsYou(page: Page, many: number): Promise<void> {
  await expect(page.locator("#needs")).toHaveText(many ? "Needs you" : "Nothing needs you");
  if (many) await expect(page.locator("main [data-slot=many]")).toHaveText(String(many));
}

/** The sidebar. On a phone it is in a drawer, which this opens. */
export async function sidebar(page: Page): Promise<Locator> {
  const nav = page.getByRole("navigation", { name: "Orchard" });
  // One that is still closing is of no use.
  await expect(page.locator("[role=dialog][data-closed]")).toHaveCount(0);
  if (test.info().project.name === "phone" && !await nav.isVisible()) await page.getByRole("button", { name: /^Open the sidebar/ }).click();
  await expect(nav).toBeVisible();
  return nav;
}

/** The menu "New", which this opens. On a phone it stands above the page, or in the drawer if the page needs that room. Until the projects are here, it cannot name a task. */
export async function newThings(page: Page): Promise<Locator> {
  await expect(page.locator("[role=dialog][data-closed]")).toHaveCount(0);
  const button = page.getByRole("button", { name: "New", exact: true });
  if (!await button.isVisible()) await sidebar(page);
  await button.click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  return menu;
}

/**
 * Answers a read as it was when the page first asked, until the returned function is called. Holding back only what the page
 * asks for from now on is not enough: a read that is on its way already would bring the news early. Call it before opening,
 * and wait for `asked` before anything changes.
 */
export async function asBefore(page: Page, path: string): Promise<{ asked: Promise<unknown>; hear: () => Promise<void> }> {
  let first: ReturnType<Route["fetch"]> | undefined;
  let has = () => {};
  const asked = new Promise<void>((done) => (has = done));
  await page.route(path, async (route) => {
    const response = await (first ??= route.fetch());
    has();
    await route.fulfill({ response });
  });
  return { asked, hear: () => page.unroute(path) };
}

/**
 * Lets something change, and waits until the page read this again and drew what it read. For news that must change nothing on
 * the page: without this, a look at the page right after it proves nothing.
 */
export async function reads(page: Page, path: string, change: () => void): Promise<void> {
  const answered = page.waitForResponse((one) => new URL(one.url()).pathname === path);
  change();
  await (await answered).finished();
  await page.evaluate(async () => { for (let i = 0; i < 3; i++) await new Promise((done) => requestAnimationFrame(() => setTimeout(done))); });
}

/**
 * Opens this address, where `there` shows, and from then on the accounts wait for `late`. Home asks for them too, and a page is connected only once
 * all that it asked for is here. So this lets them through until then, and makes the page forget them somewhere else.
 *
 * The route is there before the page is. While Chrome begins to hold requests back, it seems that one can still go past, and
 * Playwright then never tells of its answer: `reads` would wait for ever.
 */
export async function withoutAccounts(page: Page, orchard: Orchard, address: string, there: Locator, late: Promise<void>): Promise<void> {
  let holds = false;
  const onTheWay = new Set<Request>();
  page.on("request", (one) => { if (one.url().endsWith("/api/accounts")) onTheWay.add(one); });
  for (const end of ["requestfinished", "requestfailed"] as const) page.on(end as "requestfinished", (one) => { onTheWay.delete(one); });
  await page.route("**/api/accounts", async (route) => { if (holds) await late; await route.continue(); });
  await orchard.open(address);
  await expect(there).toBeVisible();
  await expect(page.getByText("Off until Orchard answers again.")).toHaveCount(0);
  await page.goto(`${orchard.url}#/settings/appearance`);
  await expect(page.getByRole("radio", { name: "Dark" })).toBeVisible();
  // After this that has really left the page, so nothing asks for the accounts any more.
  await reads(page, "/api/tasks", () => orchard.mock.changed());
  // Those that it asked for before still arrive. With the next news the page forgets them, but not while they are on their way.
  await expect.poll(() => onTheWay.size).toBe(0);
  holds = true;
  await reads(page, "/api/tasks", () => orchard.mock.changed());
  const asked = page.waitForRequest("**/api/accounts");
  await page.goto(`${orchard.url}#/${address}`);
  await asked;
}

/**
 * Taps a row of an open menu. `click()` of Playwright can scroll the page before it taps, and then the menu moves away
 * between the press and the release, so that the tap is lost. The mouse alone scrolls nothing.
 */
export async function tapRow(row: Locator): Promise<void> {
  let at: { x: number; y: number } | undefined;
  await expect.poll(async () => {
    at = await row.evaluate(async (el) => {
      const before = el.getBoundingClientRect();
      for (let i = 0; i < 2; i++) await new Promise((done) => requestAnimationFrame(done));
      const { x, y, width, height } = el.getBoundingClientRect();
      const [middle, line] = [x + width / 2, y + height / 2];
      const takes = before.x === x && before.y === y && el.ariaDisabled !== "true" && el.contains(document.elementFromPoint(middle, line));
      return takes ? { x: middle, y: line } : undefined;
    });
    return at !== undefined;
  }, "the row stands still, and nothing covers it").toBe(true);
  await row.page().mouse.click(at!.x, at!.y);
}

/** Which project a form is for, and the menu with which one picks another. */
export const projectChoice = (page: Page): Locator => page.getByRole("button", { name: /^Project: / });
export async function pickProject(page: Page, name: string): Promise<void> {
  await projectChoice(page).click();
  await tapRow(page.getByRole("menuitemradio", { name, exact: true }));
  await expect(projectChoice(page)).toHaveAccessibleName(`Project: ${name}`);
}

/** Open the local checkout picker on the new project form. */
export async function useRepository(page: Page): Promise<void> {
  await page.getByText("More details", { exact: true }).click();
  await page.getByRole("button", { name: "Use a local Git repository" }).click();
}

/** The last row of that menu. The project is made only by the tap that sends the words for it. */
export async function addProject(page: Page): Promise<void> {
  await projectChoice(page).click();
  await tapRow(page.getByRole("menuitem", { name: "New project…", exact: true }));
}

/**
 * Makes a task and opens it. No page has a form for that, because a Lead proposes the tasks. So this asks the Host with what the
 * page keeps of its sign-in, for tests that are about what comes afterwards. Without a `design` it is the template with the outcome in it.
 */
export async function newTask(page: Page, project: string, task: { title: string; outcome: string; workflow: string; design?: string; thread?: string }): Promise<void> {
  const id = await page.evaluate(async ({ project, task: { workflow, ...task } }) => {
    const headers = { accept: "application/json", "content-type": "application/json", "x-orchard-page-key": localStorage.getItem("orchard.page-key") ?? "" };
    const asked = async (path: string, more?: RequestInit) => {
      const answer = await fetch(path, { headers, ...more });
      if (!answer.ok) throw new Error(`${path}: ${await answer.text()}`);
      return answer.json();
    };
    const packs = await asked("/api/packs") as { workflows: { id: string; name: string; fingerprint: string; designTemplate: string; briefTemplate?: string }[] }[];
    const flow = packs.flatMap(({ workflows }) => workflows).find(({ name }) => name === workflow);
    if (!flow) throw new Error(`There is no workflow ${workflow}`);
    const design = (flow.briefTemplate ?? flow.designTemplate).replace(/(^## Outcome[ \t]*\n)[\s\S]*?(?=^#{1,2}[ \t]|(?![\s\S]))/m, (_, heading) => `${heading}\n${task.outcome}\n\n`);
    const { id } = await asked(`/api/projects/${project}/tasks`, { method: "POST", body: JSON.stringify({ requestId: crypto.randomUUID(), workflow: flow.id, fingerprint: flow.fingerprint, design, ...task }) }) as { id: string };
    return id;
  }, { project, task });
  await page.evaluate((id) => { location.hash = `#/tasks/${id}`; }, id);
  await expect(page.locator("h1").filter({ visible: true })).toHaveText(task.title);
}

/** The menu that chooses an initiative of the project. */
export const initiativeChoice = (page: Page): Locator => page.getByRole("button", { name: /^Initiative: / });
export async function pickInitiative(page: Page, name: string): Promise<void> {
  await initiativeChoice(page).click();
  await tapRow(page.getByRole("menuitemradio", { name, exact: true }));
  await expect(initiativeChoice(page)).toHaveAccessibleName(`Initiative: ${name}`);
}

/** The last row of that menu. */
export async function addInitiative(page: Page): Promise<void> {
  await initiativeChoice(page).click();
  await tapRow(page.getByRole("menuitem", { name: "New initiative…", exact: true }));
}

/** One of the things that one can do with a page, in its "…". */
export async function pick(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: "More", exact: true }).click();
  await tapRow(page.getByRole("menuitem", { name, exact: true }));
}

/** Opens the panel that turns the thread on the page into a task. */
export async function turnIntoTask(page: Page): Promise<void> {
  await page.getByRole("link", { name: "Turn into a task" }).click();
  await expect(page.getByRole("heading", { name: "Turn into a task" })).toBeVisible();
}

/** That panel. On a phone it takes the place of the page. */
export const turning = (page: Page): Locator => page.getByRole("complementary", { name: "Turn into a task" }).or(page.locator("#main").filter({ has: page.getByRole("heading", { level: 1, name: "Turn into a task" }) }));

/** Opens the settings from the page of a project, the same way. */
export async function toSettings(page: Page): Promise<void> {
  if (page.viewportSize()!.width >= 640) await page.getByRole("link", { name: "Settings of this project" }).click();
  else await pick(page, "Settings");
}

/** The bar at the bottom, with what the owner decides now. */
export const dock = (page: Page): Locator => page.locator("#dock");

/** A step in the timeline of a task, with how it stands. It is no link, because all that it made stands on the same page. */
export const step = (page: Page, name: string): Locator => page.getByRole("list", { name: "The way of this task" }).getByRole("list", { name: /^Steps of / }).getByRole("listitem").filter({ hasText: new RegExp(`^${name}`) });

/** A part of a task on its page. */
export const part = (page: Page, name: "Brief" | "Design" | "Changes" | "Review" | "Rollout"): Locator => page.getByRole("region", { name, exact: true });

/** Opens what a step made, if it is folded, and gives it. */
export async function made(page: Page, name: string): Promise<Locator> {
  const one = page.getByRole("region", { name: /^(Changes|Review)$/ }).getByRole("listitem").filter({ has: page.locator("[id^=made-]").getByText(name, { exact: true }) }).first();
  await expect(one).toBeVisible();
  // What waits for the owner cannot be folded.
  if (!await one.getByRole("region", { name: `Result of ${name}` }).isVisible()) await one.locator("summary").first().click();
  return one;
}

/** The same after a tap on this, once the decision is there. Until then the result is still open, and folds a moment later. */
export async function madeAfter(tap: Locator, name: string): Promise<Locator> {
  await tap.click();
  await expect(tap).toHaveCount(0);
  return made(tap.page(), name);
}

/** What stands beside the task, and on a phone in its place. */
export const beside = (page: Page, name: "Thread" | "Changes" | "Checks" | "This task" | "Artifact" | "Brief"): Locator =>
  page.getByRole("complementary", { name }).or(page.locator("#main").filter({ has: page.getByRole("heading", { level: 1, name: new RegExp(`^${name}`) }) }));

/** What a task is at. */
export const standing = (page: Page): Locator => page.locator("#main header [data-slot=standing]");

/** What one does to a task beside it, and on a phone in its place. */
export const doing = (page: Page): Locator => page.locator("[data-slot=doing]");

/** Takes this from the menu of a task. */
async function fromMenu(page: Page, name: string | RegExp): Promise<void> {
  await page.getByRole("button", { name: "More about this task" }).click();
  await tapRow(page.getByRole("menuitem", { name }));
}

/** Opens the menu of a task, takes this from it, and gives what opens beside the task. */
export async function more(page: Page, name: string | RegExp): Promise<Locator> {
  await fromMenu(page, name);
  await expect(doing(page)).toBeVisible();
  return doing(page);
}

/** The same for a choice from a list, which opens on the button of the menu. */
export async function choices(page: Page, name: string | RegExp): Promise<Locator> {
  await fromMenu(page, name);
  const menu = page.getByRole("dialog");
  await expect(menu).toBeVisible();
  return menu;
}

const PICKER = "(Agent and model|Who answers|Reviewer|Who starts “.*”|Agent for the Lead|Model for the Lead|Agent for new tasks)";

/** The button of the one place to choose a model. Its name says what is chosen. */
export const chosen = (part: Page | Locator): Locator => part.getByRole("button", { name: new RegExp(`^${PICKER}: `) });

/** Opens that place, with the whole list, and gives it. */
export async function picker(part: Page | Locator): Promise<Locator> {
  const button = chosen(part);
  if (await button.getAttribute("aria-expanded") !== "true") await button.click();
  const open = ("keyboard" in part ? part : part.page()).getByRole("dialog", { name: new RegExp(`^${PICKER}$`) });
  const all = open.getByRole("button", { name: /^All models/ });
  await expect(all).toBeVisible();
  if (await all.getAttribute("aria-expanded") === "false") await takeRow(all);
  return open;
}

/** A line of a long list. It is in sight before the tap, so that nothing scrolls between the press and the release. */
export async function takeRow(row: Locator): Promise<void> {
  await row.scrollIntoViewIfNeeded();
  await tapRow(row);
}

/** Takes an agent and leaves the model to its tool, or takes one of the other answers. */
export async function takes(part: Page | Locator, name: string | RegExp): Promise<void> {
  const open = await picker(part);
  await takeRow(open.locator("[data-row]").filter({ hasText: /chooses the model$|^Stand-in$|^Ask me|^Nobody/ }).filter({ hasText: name }).last());
  await expect(open).toHaveCount(0);
}

/** Takes a model by its name, and then an effort. */
export async function asksFor(part: Page | Locator, model: string, effort?: string): Promise<void> {
  const open = await picker(part);
  await takeRow(open.getByRole("button", { name: new RegExp(`, ${model.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( ·|$)`) }).and(open.locator("[data-row]")).last());
  await expect(open).toHaveCount(0);
  if (effort !== undefined) await effortOf(part, effort);
}

export async function effortOf(part: Page | Locator, effort: string): Promise<void> {
  const open = await picker(part);
  const one = open.getByRole("radiogroup", { name: "Effort" }).getByRole("radio", { name: effort, exact: true });
  await tapRow(one);
  await expect(one).toBeChecked();
  await open.press("Escape");
  await expect(open).toHaveCount(0);
}

/** Opens what one looks up now and then about a task, and gives it. */
export async function about(page: Page): Promise<Locator> {
  await page.getByRole("link", { name: "About this task" }).click();
  // On a phone it takes the place of the page.
  const panel = beside(page, "This task");
  await expect(panel).toBeVisible();
  return panel;
}

/** The filled button of a design approves it and starts nothing, once the owner chose that way. */
export async function startLater(page: Page): Promise<Locator> {
  await dock(page).getByRole("button", { name: "Other ways" }).click();
  await tapRow(page.getByRole("menuitemradio", { name: "Approve, start later" }));
  return dock(page).getByRole("button", { name: "Approve, start later" });
}

/** Finds what automated checks can find: names, headings, contrast, touch size and sideways scroll. */
export async function audit(page: Page): Promise<void> {
  // A page that still loads has no heading yet, while the sidebar beside it is already there.
  await expect(page.locator("h1:not([inert] *)").first(), "a page needs an h1").toBeVisible();
  // One that is still closing has lost its words already.
  await expect(page.locator("[role=dialog][data-closed]")).toHaveCount(0);
  const found = await page.evaluate(async () => {
    // A question that is still opening is a little smaller, and so is everything in it. What turns for ever is no opening.
    const opening = document.getAnimations().filter((one) => one instanceof CSSTransition);
    await Promise.all(opening.map((one) => one.finished.catch(() => {})));
    const problems: string[] = [];
    const say = (what: string, el: Element) => problems.push(`${what}: ${el.outerHTML.slice(0, 140)}`);
    const visible = (el: Element) =>
      el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !el.closest("[inert]") && !el.closest(".unseen, .skip");

    if (document.documentElement.scrollWidth > innerWidth) problems.push(`scrolls sideways by ${document.documentElement.scrollWidth - innerWidth}`);
    for (const el of document.querySelectorAll(".page")) if (el.scrollWidth > el.clientWidth + 1) say("scrolls sideways", el);

    const ids = [...document.querySelectorAll("[id]")].map((el) => el.id);
    for (const id of new Set(ids.filter((id, i) => ids.indexOf(id) !== i))) problems.push(`the ID ${id} is used twice`);
    for (const attribute of ["aria-labelledby", "aria-describedby", "for"]) {
      for (const el of document.querySelectorAll(`[${attribute}]`)) {
        for (const id of el.getAttribute(attribute)!.split(" ")) if (!document.getElementById(id)) say(`${attribute} points nowhere`, el);
      }
    }

    const headings = [...document.querySelectorAll("h1, h2, h3, h4, h5, h6")].filter((h) => !h.closest("[inert]") && h.checkVisibility());
    if (headings.filter((h) => h.tagName === "H1").length !== 1) problems.push("needs one h1");
    headings.forEach((h, i) => {
      const before = headings[i - 1];
      if (before && Number(h.tagName[1]) > Number(before.tagName[1]) + 1) say(`a heading level is skipped after ${before.tagName}`, h);
      if (!h.textContent?.trim()) say("empty heading", h);
    });

    const phone = innerWidth < 500;
    const places = [...document.querySelectorAll("*")].filter((el) => el.scrollTop || el.scrollHeight > el.clientHeight).map((el) => [el, el.scrollTop] as const);
    for (const el of document.querySelectorAll<HTMLElement>("button, a[href], input, select, textarea, summary")) {
      if (!visible(el)) continue;
      const labels = "labels" in el ? [...((el as HTMLInputElement).labels ?? [])] : [];
      const name = el.getAttribute("aria-label") ?? [el, ...labels].map((x) => x.textContent).join("").trim();
      if (!name) say("no name", el);
      if (el.tagName === "A" && el.parentElement?.closest("p, li, dd") && getComputedStyle(el).display === "inline" && !el.classList.contains("cover")) continue; // Inside a sentence.
      if (!phone) continue;
      el.scrollIntoView({ block: "center" });
      const area = labels[0] ?? el;
      const box = area.getBoundingClientRect();
      const x = Math.min(innerWidth - 1, box.left + Math.min(box.width / 2, 20));
      const middle = box.top + box.height / 2;
      const hits = [-20, 20].every((d) => {
        const at = document.elementFromPoint(x, middle + d);
        return at !== null && (area.contains(at) || at === area);
      });
      if (Math.max(box.height, el.getBoundingClientRect().height) < 43.5 && !hits) say(`only ${Math.round(box.height)} px high`, el);
    }
    // What came in sight only for this counts as seen by nobody.
    for (const [el, top] of places) if (el.scrollTop !== top) el.scrollTop = top;

    const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const parse = (color: string): number[] => {
      canvas.clearRect(0, 0, 1, 1);
      canvas.fillStyle = color;
      canvas.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
      return [r!, g!, b!, a! / 255];
    };
    const over = (top: number[], under: number[]) => top.slice(0, 3).map((c, i) => c * top[3]! + under[i]! * (1 - top[3]!)).concat(1);
    const light = (c: number[]) => {
      const [r, g, b] = c.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const contrast = (el: Element, color: string) => {
      const layers: number[][] = [];
      for (let up: Element | null = el; up; up = up.parentElement) layers.push(parse(getComputedStyle(up).backgroundColor));
      const back = layers.reverse().reduce((under, top) => over(top, under), [255, 255, 255, 1]);
      const [a, b] = [light(over(parse(color), back)), light(back)].sort((x, y) => y - x);
      return (a! + 0.05) / (b! + 0.05);
    };
    for (const el of document.querySelectorAll<HTMLInputElement>("input[placeholder], textarea[placeholder]")) {
      const ratio = contrast(el, getComputedStyle(el, "::placeholder").color);
      if (visible(el) && !el.disabled && ratio < 4.5) say(`contrast ${ratio.toFixed(2)} of what a field suggests`, el);
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const seen = new Set<Element>();
    for (let node; (node = walker.nextNode()); ) {
      const el = node.parentElement!;
      if (!node.textContent?.trim() || seen.has(el) || !visible(el) || el.closest("option, :disabled")) continue;
      seen.add(el);
      const style = getComputedStyle(el);
      const ratio = contrast(el, style.color);
      const large = parseFloat(style.fontSize) >= 24 || (parseFloat(style.fontSize) >= 18.66 && Number(style.fontWeight) >= 700);
      if (ratio < (large ? 3 : 4.5)) say(`contrast ${ratio.toFixed(2)}`, el);
    }
    return problems;
  });
  expect(found).toEqual([]);
}

/** Presses Escape in the page itself, because over the wire nobody can hit one frame. */
export const ESCAPE = `(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))`;

/** Closes the open menu, and does this as soon as it begins to fade out. */
export const asItFades = (page: Page, act: string) => page.evaluate(`new Promise((done) => {
  const fades = () => document.querySelector("[role=menu][data-closed]");
  const now = () => { look.disconnect(); ${act}; done(); };
  const look = new MutationObserver(() => { if (fades()) now(); });
  look.observe(document, { subtree: true, childList: true, attributes: true });
  ${ESCAPE};
  if (fades()) now();
})`);

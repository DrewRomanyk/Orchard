import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test as base, expect, type Locator, type Page, type Route } from "@playwright/test";
import { Mock } from "../../mock/server.ts";
import { serve } from "../../mock/serve.ts";

export { expect };

export interface Orchard {
  mock: Mock;
  url: string;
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
  orchard: async ({ page }, use) => {
    const mock = new Mock();
    await strictly(page, mock, undefined, (url) => use({
      mock, url, sent: () => mock.posts.filter(({ path }) => !path.endsWith("/seen")),
      open: async (address = "") => {
        await page.goto(`${url}#code=${mock.code}`);
        await expect(page.locator("#main")).toBeVisible();
        if (address) await page.goto(`${url}#/${address}`);
      },
    }));
  },
});

/** The page with every component, under the same policy. Opens it before the test. */
export const testComponents = base.extend<{ url: string }>({
  url: [async ({ page }, use) => {
    const dist = fileURLToPath(new URL("../../.components", import.meta.url));
    if (!existsSync(join(dist, "index.html"))) throw new Error("The page with every component is not built, so run `mise exec -- pnpm exec vite build --mode components` in `web` first.");
    await strictly(page, new Mock(), dist, async (url) => {
      await page.goto(url);
      await use(url);
    });
  }, { auto: true }],
});

/** What a button says that took no tap because the page had just moved it. */
export const NOTHING_SENT = "The page had just moved this button, so nothing was sent.";

/**
 * Playwright taps while a page still settles, faster than anybody can. Whoever reads that nothing
 * was sent taps again once the button stands still, and so does a click here. `page.mouse` does not.
 */
export function tapsLikeAPerson(page: Page): void {
  const its = Object.getPrototypeOf(page.locator("html")) as Locator & { again?: true };
  if (its.again) return;
  its.again = true;
  for (const kind of ["click", "dblclick"] as const) {
    const tap = its[kind];
    its[kind] = async function (this: Locator, options) {
      const told = () => this.page().getByText(NOTHING_SENT).count();
      const before = await told();
      await tap.call(this, options);
      while (await told() > before) await tap.call(this.and(this.page().locator(":not([data-moved])")), options);
    };
  }
}

/** Serves a build, and fails if the page had an error, was refused something or asked elsewhere. */
async function strictly(page: Page, mock: Mock, dist: string | undefined, use: (url: string) => Promise<void>): Promise<void> {
  const { url, server } = await serve(mock, dist);
  tapsLikeAPerson(page);
  const wrong: string[] = [];
  page.on("pageerror", (error) => wrong.push(error.message));
  page.on("console", (message) => {
    if (/Content Security Policy|React|Base UI|Warning/i.test(message.text())) wrong.push(message.text());
  });
  page.on("request", (request) => {
    if (!request.url().startsWith(url)) wrong.push(`Asked for ${request.url()}`);
  });
  await use(url);
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
  expect(wrong, "errors, blocked content or requests to elsewhere").toEqual([]);
}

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

/** The menu "New", which this opens. On a phone it stands above the page. Until the projects are here, it cannot name a task. */
export async function newThings(page: Page): Promise<Locator> {
  await expect(page.locator("[role=dialog][data-closed]")).toHaveCount(0);
  await page.getByRole("button", { name: "New", exact: true }).click();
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

/** One of the things that one can do with a page, in its "…". */
export async function pick(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

/** What a link in the overview of a task opens: it stands beside the task, or on a phone in its place. */
export const opened = (page: Page): Locator => page.getByRole(test.info().project.name === "phone" ? "tabpanel" : "complementary");

/** Goes back to the overview of a task, if another tab took its place. */
export async function overview(page: Page): Promise<void> {
  const tab = page.getByRole("tab", { name: "Overview" });
  if (await tab.getAttribute("aria-selected") !== "true") await tab.click();
  await expect(page.getByRole("tabpanel", { name: "Overview" })).toBeVisible();
}

/** Goes to the end of an open log, like whoever wants to have it in front of them. */
export async function toEnd(page: Page): Promise<void> {
  const log = opened(page).getByRole("log");
  await expect(log).toBeVisible();
  const down = opened(page).getByRole("button", { name: "Latest" });
  // A short one has its end on screen already.
  await page.waitForTimeout(100);
  if (await down.count()) await down.click();
  await expect(down).toHaveCount(0);
}

/** Opens the last worker's log and goes to its end, as the owner has to before they say they looked. */
export async function readWorkerLog(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Open its log" }).click();
  await toEnd(page);
  await overview(page);
}

/** Finds what automated checks can find: names, headings, contrast, touch size and sideways scroll. */
export async function audit(page: Page): Promise<void> {
  // A page that still loads has no heading yet, while the sidebar beside it is already there.
  await expect(page.locator("h1:not([inert] *)").first(), "a page needs an h1").toBeVisible();
  const found = await page.evaluate(async () => {
    // A question that is still opening is a little smaller, and so is everything in it. What turns for ever is no opening.
    const opening = document.getAnimations().filter((one) => one instanceof CSSTransition);
    await Promise.all(opening.map((one) => one.finished.catch(() => {})));
    const problems: string[] = [];
    const say = (what: string, el: Element) => problems.push(`${what}: ${el.outerHTML.slice(0, 140)}`);
    const visible = (el: Element) =>
      el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !el.closest("[inert]") && !el.closest(".unseen, .skip");

    if (document.documentElement.scrollWidth > innerWidth) problems.push(`scrolls sideways by ${document.documentElement.scrollWidth - innerWidth}`);
    for (const el of document.querySelectorAll("[role=tabpanel], .page")) if (el.scrollWidth > el.clientWidth + 1) say("scrolls sideways", el);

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

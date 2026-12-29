// Guards nothing: a trial for the lost tap on the heading of a section
import { test } from "./orchard.ts";
import type { Page } from "@playwright/test";

const FLAG = "tasks/t-pays?panel=artifact.t-pays.art-flag";
test.beforeEach(({ orchard }) => { orchard.mock.artifacts.fill(); });

/** `hold` keeps the panel's word about its height until the press, and hands it over before the page has noted the press. */
const watch = (page: Page, hold: boolean, busy = 0) => page.addInitScript(([hold, busy]) => {
  if (window !== top) return;
  const lines: string[] = [];
  let held: MessageEvent | undefined, over = false;
  Object.assign(window, { lines, held: () => Boolean(held) });
  const box = (el: Element | null | undefined) => { const r = el?.getBoundingClientRect(); return r ? `${Math.round(r.top)}..${Math.round(r.bottom)}` : "none"; };
  const name = (el: EventTarget | null) => (el instanceof Element ? `${el.tagName}.${String(el.className).slice(0, 25)}` : String(el));
  const heading = () => [...document.querySelectorAll("summary")].find((one) => one.textContent?.startsWith("All actions and permissions"));
  const say = (what: string) => {
    const h = heading(); let up = h?.parentElement;
    while (up && !/auto|scroll/.test(getComputedStyle(up).overflowY)) up = up.parentElement;
    lines.push(`${Math.round(performance.now())} ${what} | heading ${box(h)} of ${innerHeight}, open ${(h?.parentElement as HTMLDetailsElement | undefined)?.open}, frame ${box(document.querySelector("iframe"))}, scrolled ${up?.scrollTop} of ${up && up.scrollHeight - up.clientHeight}`);
  };
  if (hold) {
    addEventListener("message", (event) => {
      if (over || !/size/.test(String((event.data as { method?: string } | null)?.method))) return;
      event.stopImmediatePropagation(); held = event;
    }, true);
    addEventListener("pointerdown", () => {
      if (over) return;
      over = true;
      if (held) { say("the height is handed over"); dispatchEvent(new MessageEvent("message", { data: held.data, origin: held.origin, source: held.source })); }
    }, true);
  }
  for (const kind of ["pointerdown", "mousedown", "pointerup", "pointercancel", "click"]) for (const capture of [true, false]) addEventListener(kind, (event) => {
    const { target, clientX: x, clientY: y, isTrusted } = event as PointerEvent;
    say(`${kind} ${capture ? "first" : "last"} ${isTrusted ? "" : "BY THE PAGE "}at ${Math.round(x)},${Math.round(y)} on ${name(target)}, there now ${name(document.elementFromPoint(x, y))}`);
  }, capture);
  addEventListener("focusin", (event) => say(`focus on ${name(event.target)}`), true);
  addEventListener("toggle", (event) => say(`toggle of ${(event.target as Element).textContent?.slice(0, 20)}`), true);
  if (busy) setInterval(() => { const end = performance.now() + busy; while (performance.now() < end); }, busy + 15);
}, [hold, busy] as const);

const tells = async (page: Page, what: string, always: boolean) => {
  await page.waitForTimeout(800);
  const { open, lines, active } = await page.evaluate(() => {
    const heading = [...document.querySelectorAll("summary")].find((one) => one.textContent?.startsWith("All actions and permissions"));
    return { open: (heading?.parentElement as HTMLDetailsElement).open, lines: (window as unknown as { lines: string[] }).lines, active: document.activeElement === heading };
  });
  const engine = test.info().project.name === "webkit page" ? "SAFARI" : "CHROME";
  const at = (which: string) => /heading (-?\d+)/.exec(lines.find((line) => line.includes(which)) ?? "")?.[1];
  console.log(`SECTION ${engine} ${what}: ${open ? "open" : "LOST"}, the heading has the focus: ${active}, at the press ${at("pointerdown first")}, at the click ${at("click first")}`);
  if (!always && open) return;
  for (const line of lines) console.log(`  LINE ${engine} ${what} ${line}`);
  const shot = (await page.locator("body").ariaSnapshot({ mode: "ai" })).split("\n");
  const from = shot.findIndex((line) => line.includes("All actions and permissions"));
  for (const line of shot.slice(from - 1, from + 14)) console.log(`  SHOT ${engine} ${what} ${line}`);
};

for (const delay of [0, 80]) test(`forced ${delay}`, async ({ page, orchard }) => {
  await watch(page, true);
  await orchard.open(FLAG);
  await page.waitForFunction(() => (window as unknown as { held?: () => boolean }).held?.());
  await page.getByText(/^All actions and permissions/).click({ delay });
  await tells(page, `forced, ${delay} ms`, test.info().repeatEachIndex < 2);
});

for (const busy of [0, 8, 30]) test(`by itself ${busy}`, async ({ page, orchard }) => {
  await watch(page, false, busy);
  await orchard.open(FLAG);
  await page.getByText(/^All actions and permissions/).click();
  await tells(page, `by itself, slowed ${busy}`, false);
});

test("open and empty", async ({ page, orchard }) => {
  await watch(page, false);
  await page.addInitScript(() => addEventListener("toggle", (event) => event.stopImmediatePropagation(), true));
  await orchard.open(FLAG);
  await page.locator('iframe[title="Panel by orchard/flag-file"][data-shown]').waitFor();
  await page.getByText(/^All actions and permissions/).click();
  await tells(page, "open and empty", test.info().repeatEachIndex < 1);
});

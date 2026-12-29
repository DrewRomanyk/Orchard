// Guards nothing: a trial for the lost tap on the heading of a section
import { test } from "./orchard.ts";

const FLAG = "tasks/t-pays?panel=artifact.t-pays.art-flag";
test.beforeEach(({ orchard }) => { orchard.mock.artifacts.fill(); });

for (const [how, busy, delay] of [["at rest", 0, 0], ["slowed", 40, 0], ["slowed more", 120, 0], ["a longer press", 0, 120], ["a longer press, slowed", 40, 120]] as const) {
  for (const height of [800, 1800]) test(`section ${how} ${height}`, async ({ page, orchard }) => {
    await page.setViewportSize({ width: 1280, height });
    await page.addInitScript((busy) => {
      const lines: string[] = [];
      Object.assign(window, { lines });
      const box = (el: Element | null | undefined) => { const r = el?.getBoundingClientRect(); return r ? `${Math.round(r.top)}..${Math.round(r.bottom)}` : "none"; };
      const name = (el: EventTarget | null) => (el instanceof Element ? `${el.tagName}.${String(el.className).slice(0, 25)}` : String(el));
      const heading = () => [...document.querySelectorAll("summary")].find((one) => one.textContent?.startsWith("All actions and permissions"));
      const say = (what: string) => {
        const h = heading(), f = [...document.querySelectorAll("iframe")].map(box).join();
        lines.push(`${Math.round(performance.now())} ${what} | heading ${box(h)} of ${innerHeight}, connected ${h?.isConnected}, open ${(h?.parentElement as HTMLDetailsElement | undefined)?.open}, frames ${f}, scrolled ${scrollY}`);
      };
      for (const kind of ["pointerdown", "pointerup", "pointercancel", "click"]) for (const capture of [true, false]) addEventListener(kind, (event) => {
        const { target, clientX: x, clientY: y, isTrusted } = event as PointerEvent;
        say(`${kind} ${capture ? "first" : "last"} ${isTrusted ? "" : "BY THE PAGE "}at ${Math.round(x)},${Math.round(y)} on ${name(target)}, there now ${name(document.elementFromPoint(x, y))}`);
      }, capture);
      addEventListener("toggle", (event) => say(`toggle of ${(event.target as Element).textContent?.slice(0, 20)}`), true);
      const set = Element.prototype.setAttribute, remove = Element.prototype.removeAttribute;
      Element.prototype.setAttribute = function (key, value) { if (key === "open") say(`REACT SETS open`); set.call(this, key, value); };
      Element.prototype.removeAttribute = function (key) { if (key === "open") say(`REACT REMOVES open`); remove.call(this, key); };
      new MutationObserver((all) => { for (const { target } of all) say(`open is written at ${target.textContent?.slice(0, 20)}`); }).observe(document, { subtree: true, attributes: true, attributeFilter: ["open"] });
      if (busy) setInterval(() => { const end = performance.now() + busy; while (performance.now() < end); }, busy + 15);
    }, busy);
    await orchard.open(FLAG);
    await page.getByText(/^All actions and permissions/).click({ delay });
    await page.waitForTimeout(700);
    const [open, lines] = await page.evaluate(() => {
      const heading = [...document.querySelectorAll("summary")].find((one) => one.textContent?.startsWith("All actions and permissions"));
      return [(heading?.parentElement as HTMLDetailsElement).open, (window as unknown as { lines: string[] }).lines] as const;
    });
    console.log(`SECTION ${how} ${height}: ${open ? "open" : "LOST"}`);
    if (!open) for (const line of lines) console.log(`  LOST ${how} ${height} ${line}`);
  });
}

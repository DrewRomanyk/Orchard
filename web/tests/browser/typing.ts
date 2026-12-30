import { expect, type Page } from "@playwright/test";

// In Safari an answer that has just arrived is drawn in the middle of the next letter. Here it waits for exactly that, in every browser.
/** From `comes` on, the answers of the Host wait. They go on as soon as the first listener that the page ever added for letters has heard of the next one. */
export async function amid(page: Page) {
  await page.addInitScript(() => {
    const json = Response.prototype.json;
    const its = { holds: false, goes: false, waits: new Map<string, () => void>() };
    Object.assign(window, { its });
    const add = window.addEventListener.bind(window);
    let isFirst = true;
    window.addEventListener = (kind: string, hears: EventListenerOrEventListenerObject, how?: boolean | AddEventListenerOptions) => {
      if (kind !== "input" || !isFirst) return add(kind, hears, how);
      isFirst = false;
      add(kind, (event) => {
        (hears as EventListener)(event);
        if (!its.goes) return;
        its.goes = its.holds = false;
        its.waits.forEach((go) => go());
      }, how);
    };
    Response.prototype.json = async function () {
      const value: unknown = await json.call(this);
      if (its.holds) await new Promise<void>((go) => its.waits.set(new URL(this.url).pathname, go));
      return value;
    };
  });
  type Its = { its: { holds: boolean; goes: boolean; waits: Map<string, () => void> } };
  return {
    comes: async (news: string, change: () => void) => {
      await page.evaluate(() => { (window as unknown as Its).its.holds = true; });
      change();
      await expect.poll(() => page.evaluate(() => [...(window as unknown as Its).its.waits.keys()])).toContain(news);
      await page.evaluate(() => { (window as unknown as Its).its.goes = true; });
    },
    /** As from dictation, which presses no key. */
    types: async (text: string) => {
      await page.keyboard.insertText(text);
      expect(await page.evaluate(() => (window as unknown as Its).its.holds), "the news went on with the letter").toBe(false);
      await page.evaluate(async () => { for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame); });
    },
  };
}

import type { Page } from "@playwright/test";
import type { Mock } from "../../mock/server.ts";

/**
 * Presses Enter in the words, or taps or presses a key on the button, in the very moment in which the page first says `says`, faster than anybody can read that. With
 * no `says` it waits for the button to come on. With `words` it writes them first. A button outside the field is found by its exact `name`.
 */
export const sendAtOnce = (page: Page, says: string | { gone: string } | undefined, { words, button: by, name }: { name?: string; words?: string; button?: "tap" | "Enter" | " " | "held" | "before" | "longer" | "menu" } = {}) => page.evaluate(({ says, words, by, name }) => {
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
    const named = () => [...document.querySelectorAll("button")].find((one) => one.textContent === name);
    const target = name ? named() : field;
    if (!target) return;
    const where = name ? [target.closest("tr") ?? document.body] : [document.querySelector("main"), target.closest("aside")];
    const seen = (text: string) => where.some((one) => one?.textContent!.includes(text));
    if (says === undefined ? target.getAttribute("aria-disabled") !== "false" : typeof says === "string" ? !seen(says) : seen(says.gone)) return;
    look.disconnect();
    // Only once the news was drawn, or the button would already say something else when the page looks at it.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (words !== undefined) {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, words);
        field!.dispatchEvent(new Event("input", { bubbles: true }));
      }
      setTimeout(() => {
        const button = name ? named()!
          : [...field!.closest("[data-slot=words]")!.querySelectorAll("button")].find((one) => /^(Send|Queue|Steer|Interrupt|Create and send|Try anyway)$/.test(one.textContent!))!;
        document.body.dataset.pressed = `${name ?? "Send"} off: ${button.getAttribute("aria-disabled")}`;
        if (by === "longer") {
          const mac = /^(Mac|iP)/.test(navigator.platform);
          field!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: mac, ctrlKey: !mac, bubbles: true, cancelable: true }));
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
        } else press("keydown", field!, "Enter");
      }, 30);
    }));
  });
  look.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: says === undefined });
}, { says, words, by, name });

/** Holds back what the Host answers there, until the test lets it come. */
export const holds = (mock: Mock, path: string) => {
  const { handle } = mock;
  let come = () => {};
  const held = new Promise<void>((done) => (come = done));
  mock.handle = async (req, res) => {
    if (req.method === "GET" && req.url!.startsWith(path)) await held;
    return handle.call(mock, req, res);
  };
  return come;
};

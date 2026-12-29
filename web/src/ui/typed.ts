const NOTED = new WeakMap<Element, { value: string; from: number | null; to: number | null; direction: "forward" | "backward" | "none" | null }>();
type Field = HTMLInputElement | HTMLTextAreaElement;

/** Writes past React, which would otherwise take it for its own text and hear of nothing new. */
const write = (field: Field, value: string): void =>
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value);

function comesBack({ currentTarget }: Event): void {
  const field = currentTarget as Field;
  const was = NOTED.get(field);
  NOTED.delete(field);
  if (!was || field.value === was.value) return;
  write(field, was.value);
  // An address and a number have no caret that a page may move.
  if (was.from !== null) field.setSelectionRange(was.from, was.to, was.direction ?? undefined);
}

/**
 * What the owner has just typed stays, whatever the page draws meanwhile.
 *
 * After each listener the browser runs what waits for its turn, also in the middle of an event. In Safari an answer of the Host
 * can wait there. React then draws the field with the text from before, and when it hears of the event at last, it sees
 * nothing new: the letters are gone. So the text is noted first, and comes back at the field itself, right before React hears of it.
 * This can go once React does that itself: https://github.com/facebook/react/issues/13424
 */
export function keepTyped(): void {
  addEventListener("input", ({ target }) => {
    if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return;
    const { value, selectionStart: from, selectionEnd: to, selectionDirection: direction } = target;
    NOTED.set(target, { value, from, to, direction });
    // The same one again counts once.
    target.addEventListener("input", comesBack, { once: true });
  }, true);
}

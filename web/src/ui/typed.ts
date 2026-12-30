/**
 * The page hears of what the owner types as one piece, before any news.
 *
 * After each listener the browser runs what waits for its turn, also in the middle of an event. In Safari an answer of the Host
 * can wait there. React then draws the field with the text from before, and when it hears of the event at last, it sees nothing
 * new: the letters are gone. Or the news is another question, and the letters would count for that one. Between the listeners of
 * an event that the page sends itself, nothing runs. So the first listener sends it once more, and ends the browser's own.
 * This can go once React does that itself: https://github.com/facebook/react/issues/13424
 */
export function hearTyped(): void {
  addEventListener("input", (event) => {
    if (!event.isTrusted) return;
    event.stopImmediatePropagation();
    // It takes over what was typed and how, such as whether a word is still being composed.
    event.target!.dispatchEvent(new InputEvent("input", event));
  }, true);
}

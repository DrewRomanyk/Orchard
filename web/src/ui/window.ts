import { plain } from "../text/inert.ts";
import { go } from "./route.ts";

// What the browser shows of Orchard outside the page: the title, the icon of the installed app with a
// number on it, and what stands there while the Host is away.

let name: string | undefined;
let count = 0;

function write(): void {
  document.title = `${count ? `(${count}) ` : ""}${name === undefined ? "" : `${plain(name)} · `}Orchard`;
}

/** The page's name in the title, until the returned function is called. */
export function nameWindow(next: string): () => void {
  name = next;
  write();
  return () => {
    name = undefined;
    write();
  };
}

/** How many things need the owner, or undefined if nobody may know that now. */
export function countOnWindow(next: number | undefined): void {
  count = next ?? 0;
  write();
  // Only an installed app has an icon to write on. Elsewhere nothing happens, or the browser has no such thing.
  void navigator.setAppBadge?.(count).catch(() => undefined);
}

/**
 * Lets public/sw.js stand in for the Host while it is away. Without it the browser says so in its own words.
 * It also sends the place of a notification that the owner tapped.
 */
export function openWindow(): void {
  const { serviceWorker } = navigator;
  if (!serviceWorker) return;
  void serviceWorker.register("/sw.js").catch(() => undefined);
  serviceWorker.addEventListener("message", ({ data }) => {
    if (typeof data === "string" && data.startsWith("#/") && data !== location.hash) go(data);
  });
}

import { createBrowserHistory, type AnyRouter, type RouterHistory } from "@tanstack/react-router";

// Addresses live after the "#", so the Host only has to serve one page. The router reads them and
// draws the page for them (routes.tsx). Here is what it does not know about: the one-time code, addresses
// typed by hand, and the link by which the owner left a page.

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** The address before this one. */
    from?: string;
    /** A step that Back should undo, such as opening the inspector on a phone. */
    opened?: boolean;
  }
}

export type Params = Record<string, string | number | undefined>;

export const readQuery = (query: string): Record<string, string> => Object.fromEntries(new URLSearchParams(query));

export function writeQuery(params: Params): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined) query.set(key, String(value));
  const text = query.toString();
  return text && "?" + text;
}

export function href(path: string[], params: Params = {}): string {
  return "#/" + path.map(encodeURIComponent).join("/") + writeQuery(params);
}

export const NEEDS_YOU = href(["needs-you"]);

/** The page of what needs the owner is also at the addresses it had before. */
const same = (address: string) => (["", "#", "#/", "#/inbox"].includes(address) ? NEEDS_YOU : address);

/** An address as the router can read it. It refuses one with a "%" that stands for nothing. */
export function mend(hash: string): string {
  if (hash === "" || hash === "#") return "";
  const [path = "", ...query] = hash.slice(1).replaceAll("#", "%23").split("?");
  const parts = path.split("/").filter(Boolean).map((part) => {
    try {
      decodeURIComponent(part);
      return part;
    } catch {
      return part.replaceAll("%", "%25");
    }
  });
  return "#/" + parts.join("/") + (query.length ? "?" + query.join("?") : "");
}

/** Where the owner was on a page, and which link they left it by. */
interface Spot {
  y: number;
  link?: string;
  top?: number;
}

const spots = new Map<string, Spot>();
let steps: RouterHistory;
let router: AnyRouter;
/** The step that Forward ends at. */
let last = 0;
/** After loading the page again only the browser knows whether there is one, if it is new enough to say so. */
const browser = () => (window as { navigation?: { canGoForward: boolean } }).navigation;
let link: HTMLAnchorElement | undefined;
let goal: Spot | undefined;
let stop = () => {};

const current = () => "#" + steps.location.href;

function leave(): void {
  stop();
  goal = undefined;
  const to = link?.isConnected ? link.getAttribute("href") : null;
  spots.set(steps.location.state.__TSR_key!, { y: scrollY, ...(to ? { link: to, top: link!.getBoundingClientRect().top } : {}) });
  link = undefined;
}

/** Changes the entry the browser is at without a word to the router, which listens to `history.replaceState`. */
const rewrite = (state: unknown, hash: string) =>
  History.prototype.replaceState.call(history, state, "", location.pathname + location.search + hash);

/** Puts the address in order before anything else can see it. A one-time code is taken out and handed over. */
function arrive(state: unknown): string | undefined {
  const code = /^#code=(.+)$/.exec(location.hash)?.[1];
  rewrite(state, code === undefined ? mend(location.hash) : "");
  if (code === undefined) return undefined;
  try {
    return decodeURIComponent(code);
  } catch {
    return code;
  }
}

/** Reads the first address. `later` gets a code that is opened while the page is already there. */
export function openHistory(later: (code: string) => void): { code: string | undefined; history: RouterHistory } {
  history.scrollRestoration = "manual";
  const code = arrive(history.state?.__TSR_key ? history.state : null);
  addEventListener("click", (event) => {
    link = (event.target as Element | null)?.closest<HTMLAnchorElement>("a[href]") ?? undefined;
  }, true);
  // This comes before the router, which starts to listen below.
  addEventListener("popstate", () => {
    leave();
    const known: string | undefined = history.state?.__TSR_key;
    const key = known ?? crypto.randomUUID();
    // A plain link or an address typed by hand makes an entry without the router's marks.
    const late = arrive(known ? history.state : { key, __TSR_key: key, __TSR_index: steps.location.state.__TSR_index + 1, from: current() });
    if (known) goal = spots.get(known);
    if (!known) last = steps.location.state.__TSR_index + 1;
    else if (browser()?.canGoForward === false) last = history.state.__TSR_index;
    if (late) later(late);
  }, true);
  // The router's own hash history adds a query that stands before the "#" to the address behind it.
  steps = createBrowserHistory({
    parseLocation: () => {
      const href = location.hash.slice(1) || "/";
      const [pathname = "", ...query] = href.split("?");
      return { href, pathname, search: query.length ? "?" + query.join("?") : "", hash: "", state: history.state };
    },
    createHref: (to) => location.pathname + location.search + "#" + to,
  });
  const { push, replace } = steps;
  last = browser()?.canGoForward ? Infinity : steps.location.state.__TSR_index;
  steps.push = (path, state, options) => {
    leave();
    last = steps.location.state.__TSR_index + 1;
    push(path, { ...state, from: current() }, options);
  };
  steps.replace = (path, state, options) => {
    const { from } = steps.location.state;
    replace(path, { ...state, ...(from === undefined ? {} : { from }) }, options);
  };
  return { code, history: steps };
}

/** Tells when the owner has gone somewhere. */
export const onStep = (listener: () => void): (() => void) => steps.subscribe(listener);

/** Back and Forward inside Orchard. They never leave it. */
export const step = {
  canBack: () => steps.location.state.__TSR_index > 0,
  canForward: () => steps.location.state.__TSR_index < last,
  back: () => steps.back(),
  forward: () => steps.forward(),
};

/**
 * Follows the router of one session. Gives the owner their place back whenever Back or Forward has drawn a
 * page. The router starts every other page at its top.
 */
export function follow(theRouter: AnyRouter): void {
  router = theRouter;
  router.subscribe("onRendered", returnToSpot);
}

/** Waits until the page has loaded, and does nothing if the owner is already doing something. */
function returnToSpot(): void {
  const spot = goal;
  goal = undefined;
  if (!spot) return;
  const until = Date.now() + 3000;
  let frame = 0;
  const signs = ["wheel", "pointerdown", "keydown"];
  stop = () => {
    cancelAnimationFrame(frame);
    for (const sign of signs) removeEventListener(sign, stop, true);
  };
  const look = () => {
    if (document.querySelector("#main [aria-busy=true]") && Date.now() < until) {
      frame = requestAnimationFrame(look);
      return;
    }
    stop();
    const row = spot.link && [...document.querySelectorAll<HTMLAnchorElement>("#main a[href]")].find((a) => a.getAttribute("href") === spot.link);
    scrollTo(0, spot.y);
    if (!row) return;
    scrollBy(0, row.getBoundingClientRect().top - spot.top!);
    row.focus({ preventScroll: true });
  };
  for (const sign of signs) addEventListener(sign, stop, true);
  look();
}

/** `opened` marks a step that Back should undo. */
export function go(to: string, how: { replace?: boolean; opened?: boolean } = {}): void {
  const opened = how.opened === undefined ? {} : { opened: how.opened };
  void router.navigate({
    href: to.slice(1), replace: how.replace ?? false, resetScroll: !how.replace && !how.opened,
    state: (was) => (how.replace ? { ...was, ...opened } : opened),
  });
}

/** Undoes an opening step, or goes to `otherwise` if this page was reached by a link. */
export function back(otherwise: string): void {
  if (steps.location.state.opened) steps.back();
  else go(otherwise, { replace: true });
}

/** Goes back if the owner came from there, so that their place is kept. */
export function returnTo(to: string): void {
  if (steps.location.state.from !== undefined && same(steps.location.state.from) === same(to)) steps.back();
  else go(to);
}

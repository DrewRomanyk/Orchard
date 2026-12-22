import { useSyncExternalStore } from "react";

// Addresses live after the "#", so the Host only has to serve one page.

export interface Route {
  path: string[];
  params: URLSearchParams;
}

export type Params = Record<string, string | number | undefined>;

export function href(path: string[], params: Params = {}): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined) query.set(key, String(value));
  const tail = query.toString();
  return "#/" + path.map(encodeURIComponent).join("/") + (tail ? "?" + tail : "");
}

export function parse(hash: string): Route {
  const [path = "", query = ""] = hash.replace(/^#\/?/, "").split("?", 2);
  const parts = path.split("/").filter(Boolean).map((part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return part;
    }
  });
  return { path: parts, params: new URLSearchParams(query) };
}

const listeners = new Set<() => void>();
let current = { hash: "", route: parse("") };

function snapshot(): Route {
  if (current.hash !== location.hash) current = { hash: location.hash, route: parse(location.hash) };
  return current.route;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  addEventListener("popstate", listener);
  addEventListener("hashchange", listener);
  return () => {
    listeners.delete(listener);
    removeEventListener("popstate", listener);
    removeEventListener("hashchange", listener);
  };
}

export const useRoute = () => useSyncExternalStore(subscribe, snapshot);

/** What one step in the browser's history remembers. */
interface Step {
  key: string;
  /** The address before this one. */
  from: string;
  /** A step that Back should undo, such as opening the inspector on a phone. */
  opened?: boolean;
}

/** Where the owner was on a page, and which link they left it by. */
interface Spot {
  y: number;
  link?: string;
  top?: number;
}

const spots = new Map<string, Spot>();
let step: Step | undefined;
let link: HTMLAnchorElement | undefined;
let goal: Spot | undefined;

const clean = (hash: string) => (hash === "" ? "#/" : hash);
const newStep = (more: Partial<Step> = {}): Step => ({ key: crypto.randomUUID(), from: clean(current.hash), ...more });

function leave(): void {
  if (!step) return;
  const href = link?.isConnected ? link.getAttribute("href") : null;
  spots.set(step.key, { y: scrollY, ...(href ? { link: href, top: link!.getBoundingClientRect().top } : {}) });
  link = undefined;
}

/** Remembers places in lists. Call it once, before the page is drawn. */
export function follow(): void {
  history.scrollRestoration = "manual";
  snapshot();
  step = (history.state as Step | null) ?? newStep();
  history.replaceState(step, "");
  addEventListener("click", (event) => {
    link = (event.target as Element | null)?.closest<HTMLAnchorElement>("a[href]") ?? undefined;
  }, true);
  addEventListener("popstate", () => {
    leave();
    const known = history.state as Step | null;
    if (known?.key) {
      step = known;
      goal = spots.get(known.key);
    } else {
      step = newStep();
      history.replaceState(step, "");
      goal = undefined;
      scrollTo(0, 0);
    }
  });
}

/** After Back, puts the page where it was once it has loaded, unless the owner is already doing something. */
export function returnToSpot(): (() => void) | undefined {
  const spot = goal;
  goal = undefined;
  if (!spot) return undefined;
  const until = Date.now() + 3000;
  let frame = 0;
  const stop = () => {
    cancelAnimationFrame(frame);
    for (const what of ["wheel", "pointerdown", "keydown"]) removeEventListener(what, stop, true);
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
  for (const what of ["wheel", "pointerdown", "keydown"]) addEventListener(what, stop, true);
  frame = requestAnimationFrame(look);
  return stop;
}

/** `opened` marks a step that Back should undo. */
export function go(to: string, how: { replace?: boolean; opened?: boolean } = {}): void {
  if (how.replace) {
    step = { ...(step ?? newStep()), ...(how.opened === undefined ? {} : { opened: how.opened }) };
    history.replaceState(step, "", to);
  } else {
    leave();
    step = newStep(how.opened ? { opened: true } : {});
    history.pushState(step, "", to);
    if (!how.opened) scrollTo(0, 0);
  }
  for (const listener of listeners) listener();
}

/** Undoes an opening step, or goes to `otherwise` if this page was reached by a link. */
export function back(otherwise: string): void {
  if (step?.opened) history.back();
  else go(otherwise, { replace: true });
}

/** Goes back if the owner came from there, so that their place is kept. */
export function returnTo(to: string): void {
  if (step?.from === clean(to)) history.back();
  else go(to);
}

/** A one-time code in the address is taken out before anything else can see it. */
export function takeCode(): string | undefined {
  const code = /^#code=(.+)$/.exec(location.hash)?.[1];
  if (code === undefined) return undefined;
  history.replaceState(null, "", location.pathname + location.search);
  try {
    return decodeURIComponent(code);
  } catch {
    return code;
  }
}

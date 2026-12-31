import { useSyncExternalStore } from "react";
import { arrive as focusUnlessBelow } from "./focus.ts";
import { tabOf } from "./tabs.ts";

// Addresses live after the "#", so the Host only has to serve one page. routes.tsx says what each one opens.

export interface Place {
  /** As it stands in the address bar. */
  hash: string;
  path: string[];
  query: URLSearchParams;
}

export type Params = Record<string, string | number | undefined>;

export function href(path: string[], params: Params = {}): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined) query.set(key, String(value));
  const tail = query.toString();
  return "#/" + path.map(encodeURIComponent).join("/") + (tail && "?" + tail);
}

/** What stands for a project that is not there yet, where one could choose another. */
export const NEW = "new";

/** Where the owner says what they want to reach in a project, or in a new one. */
export const initiativeAt = (project: string): string => href(project === NEW ? ["new-initiative"] : ["projects", project, "new-initiative"]);
/** Where the owner says what a project needs, or what a new one should be. `draft` is the number of what a connected tool wrote. */
export const promptAt = (project: string, draft?: number): string => href(project === NEW ? [NEW] : ["projects", project, "new"], { draft });

/** Home, where all that needs the owner stands. */
export const NEEDS_YOU = href(["home"]);

/** What stands at the right beside a page, such as "lead.prj-1". routes.tsx says what each one is. */
const PANEL = "panel";

/** Says that the panel has the place of the page too. */
const FULL = "full";
export const isFull = ({ query }: Place): boolean => query.has(FULL);

/** An address with this in the panel at the right, or with none. */
export function withPanel(hash: string, panel?: string, full = false): string {
  const { path, query } = parse(hash);
  return href(path, { ...Object.fromEntries(query), [PANEL]: panel, [FULL]: full ? 1 : undefined });
}

/** Home is also at the addresses it had before. */
const same = (hash: string) => (["", "#/", "#/inbox", "#/needs-you"].includes(hash) ? NEEDS_YOU : hash);

/** Also reads an address typed by hand, in which a "%" may stand for nothing. */
export function parse(hash: string): Place {
  const [path = "", ...query] = hash.slice(1).split("?");
  const parts = path.split("/").filter(Boolean).map((part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return part;
    }
  });
  return { hash, path: parts, query: new URLSearchParams(query.join("?")) };
}

/** What one entry of the browser's history remembers. It also survives loading the page again. */
interface Entry {
  key: string;
  /** How many steps inside Orchard led to it. */
  at: number;
  /** The address before this one. */
  from?: string;
  /** A step that Back should undo, such as opening a tab of a task. */
  opened?: boolean;
  under?: Under;
  /** Where the owner was when they opened what Back takes away again. */
  spot?: Spot;
}

/**
 * The step from which the first panel beside this page was opened. Closing the panel goes back there, over all of its tabs. If the
 * page showed something itself then, that step has one of its own, where the page stood without it.
 */
interface Under { at: number; hash: string; under?: Under | undefined }

/** Where the owner was on a page, and which link they left it by. */
interface Spot {
  y: number;
  link?: string;
  /** Which of the links to that place it was. */
  nth?: number;
  top?: number;
}

const spots = new Map<string, Spot>();
const listeners = new Set<() => void>();
let place = parse("");
let entry: Entry = { key: "", at: 0 };
let returned = false;
/** Whether the owner came to this address by Back or Forward. The page is put where it was then. */
export const cameBack = (): boolean => returned;
/** The step that Forward ends at. */
let last = 0;
/** After loading the page again only the browser knows whether there is one, if it is new enough to say so. */
const browser = () => (window as { navigation?: { canGoForward: boolean; currentEntry: { index: number } | null } }).navigation;
let link: HTMLAnchorElement | undefined;
let goal: Spot | undefined;
/** Whether the tab of this address was closed since. `leaving` goes with this step. */
type WasClosed = (place: Place, leaving: string[]) => boolean;
let wasClosed: WasClosed = () => false;
/** The browser keeps the steps to a tab that is closed. Whoever knows which are open says it here, and then Back and Forward pass them by. */
export function passBy(closed: WasClosed): () => void {
  wasClosed = closed;
  return () => { wasClosed = () => false; };
}
/** Whether the page of this address shows itself what its panel names, because there is no room for one. */
let unfolded: (place: Place) => boolean = () => false;
export function showsItself(which: (place: Place) => boolean): () => void {
  unfolded = which;
  return () => { unfolded = () => false; };
}
/** Between two steps, because the one that came is passed by. */
let passing = false;
/** The step that comes next gets this address in place of its own. */
let becomes: string | undefined;

/** How a step ended that the page takes back by itself. */
interface Stepped {
  /** What had the focus right before the page changed. What the page gives the focus as it changes is no step of the owner. */
  had: Element | null;
  /** It led to another page, because somebody went there before the browser took it. */
  away: boolean;
}
/** The browser takes a step back only later, and on a busy computer after more than one frame. Until then the page is where it was. */
let coming: { arrived: Promise<Stepped>; end: (how: Stepped) => void } | undefined;
function goBack(by = -1): void {
  if (!coming) {
    let end: (how: Stepped) => void = () => {};
    coming = { arrived: new Promise((done) => { end = done; }), end };
  }
  history.go(by);
}
/** Until the page is where such a step leads, as when a panel is done. Undefined if none is on its way. */
export const stepping = (): Promise<Stepped> | undefined => coming?.arrived;
/** Chrome keeps 50 steps, and does nothing at all if one asks for an older one. */
const isKept = (by = -1): boolean => -by <= (browser()?.currentEntry?.index ?? history.length - 1);

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Where the owner is now. After any step, also one that leads to the same address, it is another object. */
export const here = (): Place => place;

/** Where the owner is. It changes with every step, so each step draws the page that belongs to it. */
export const usePlace = (): Place => useSyncExternalStore(subscribe, here, here);

/** `went` is a step to somewhere new, as by a link, and not one back or forward. */
function arrive(went = false): void {
  const [had, was] = [document.activeElement, place.path.join("/")];
  place = parse(location.hash);
  for (const listener of listeners) listener();
  coming?.end({ had, away: went && place.path.join("/") !== was });
  coming = undefined;
}

/** Several links of a page can lead to the same place. */
const linksTo = (to: string) => [...document.querySelectorAll<HTMLAnchorElement>("#main a[href]")].filter((a) => a.getAttribute("href") === to);

/** A commit and a Changes row can share an address. Back after reload keeps the one that opened the panel. */
export function panelOpener(to: string): HTMLAnchorElement | undefined {
  const spot = spots.get(entry.key) ?? entry.spot;
  if (spot?.link === to) return linksTo(to)[spot.nth ?? 0];
  return [...document.querySelectorAll<HTMLAnchorElement>("a[href]")].find((one) => one.getAttribute("href") === to);
}

function leave(): void {
  const to = link?.isConnected ? link.getAttribute("href") : null;
  spots.set(entry.key, { y: scrollY, ...(to ? { link: to, nth: linksTo(to).indexOf(link!), top: link!.getBoundingClientRect().top } : {}) });
  link = undefined;
}

/** A one-time code in the address is taken out before anything else can see it. */
function takeCode(): string | undefined {
  const code = /^#code=(.+)$/.exec(location.hash)?.[1];
  if (code === undefined) return undefined;
  history.replaceState(entry, "", location.pathname);
  try {
    return decodeURIComponent(code);
  } catch {
    return code;
  }
}

/** Reads the first address and answers with the code in it. `later` gets one that is opened while the page is there. */
export function openAddress(later: (code: string) => void): string | undefined {
  history.scrollRestoration = "manual";
  const known = () => typeof (history.state as Entry | null)?.at === "number" ? history.state as Entry : undefined;
  entry = known() ?? { key: crypto.randomUUID(), at: 0 };
  last = browser()?.canGoForward ? Infinity : entry.at;
  // Orchard has no use for a query before the "#", so nothing can take it for part of the address.
  history.replaceState(entry, "", location.pathname + location.hash);
  const first = takeCode();
  arrive();
  addEventListener("click", (event) => {
    // One of the frame can lead to where a link of the page leads too, and is not there to come back to.
    link = (event.target as Element | null)?.closest<HTMLAnchorElement>("#main a[href]") ?? undefined;
  }, true);
  addEventListener("popstate", () => {
    if (!passing) leave();
    passing = false;
    const old = known();
    const way = old && old.at < entry.at ? -1 : 1;
    entry = old ?? { key: crypto.randomUUID(), at: entry.at + 1, from: place.hash };
    if (!old || browser()?.canGoForward === false) last = entry.at;
    if (!old) history.replaceState(entry, "");
    if (old && becomes === undefined && wasClosed(parse(location.hash), leaving)) {
      // The step before one that `opened` a tab is on the same page. One that a link led to stays a step, without the panel.
      if (entry.opened && (way < 0 ? isKept() : Number.isFinite(last) && entry.at < last)) {
        passing = true;
        history.go(way);
        return;
      }
      becomes = withPanel(location.hash);
    }
    if (becomes !== undefined) history.replaceState(entry, "", becomes);
    becomes = undefined;
    returned = old !== undefined;
    goal = old && (spots.get(old.key) ?? old.spot);
    const code = takeCode();
    const { path } = place;
    // Back to a page that was left before it was loaded again also starts at the top.
    if (!goal && (!old || parse(location.hash).path.join("/") !== path.join("/"))) scrollTo(0, 0);
    arrive(!old);
    if (code) later(code);
  });
  return first;
}

/** After Back, puts the page where it was once it has loaded, unless the owner is already doing something, or it `stayed` while only the panel beside it went. */
export function returnToSpot(stayed: boolean): (() => void) | undefined {
  const spot = goal;
  goal = undefined;
  if (!spot || stayed) return undefined;
  const until = Date.now() + 3000;
  let frame = 0;
  const signs = ["wheel", "pointerdown", "keydown"];
  const stop = () => {
    cancelAnimationFrame(frame);
    for (const sign of signs) removeEventListener(sign, stop, true);
  };
  let placed = false;
  const look = () => {
    const goesOn = Date.now() < until;
    if (document.querySelector("#main [aria-busy=true]") && goesOn) {
      frame = requestAnimationFrame(look);
      return;
    }
    // Something on it can still come, and only then there is room to go that far down.
    if (document.documentElement.scrollHeight - innerHeight < spot.y - 1 && goesOn) frame = requestAnimationFrame(look);
    else stop();
    // Once it is gone, another link to the same place says nothing about where the owner was.
    const row = spot.link && linksTo(spot.link)[spot.nth ?? 0];
    scrollTo(0, spot.y);
    if (!row) return;
    scrollBy(0, row.getBoundingClientRect().top - spot.top!);
    if (!placed) focusUnlessBelow(row);
    placed = true;
  };
  for (const sign of signs) addEventListener(sign, stop, true);
  look();
  return stop;
}

/** `opened` marks a step that Back should undo. While the page stays the same, so does the panel beside it, unless it is what `closes`. */
export function go(to: string, { replace = false, opened, closes = false }: { replace?: boolean; opened?: boolean; closes?: boolean } = {}): void {
  const [beside, next] = [place.query.get(PANEL), parse(to)];
  returned = false;
  if (beside !== null && !closes && !next.query.has(PANEL) && next.path.join("/") === place.path.join("/")) to = withPanel(to, beside);
  if (replace) {
    entry = { ...entry, ...(opened === undefined ? {} : { opened }) };
    history.replaceState(entry, "", to);
  } else {
    leave();
    if (opened) history.replaceState({ ...entry, spot: spots.get(entry.key) }, "");
    // Closing leads back to the page, and also to what it shows itself.
    const under = !opened || !next.query.has(PANEL) ? undefined : beside !== null && !unfolded(place) && entry.under || { at: entry.at, hash: place.hash, under: unfolded(place) ? entry.under : undefined };
    entry = { key: crypto.randomUUID(), at: entry.at + 1, from: place.hash, ...(opened ? { opened } : {}), ...(under && { under }) };
    last = entry.at;
    history.pushState(entry, "", to);
    if (!opened) scrollTo(0, 0);
  }
  arrive(true);
}

/** Back and Forward inside Orchard. They never leave it. Whoever shows them also uses `usePlace`. */
export const step = {
  canBack: () => entry.at > 0,
  canForward: () => entry.at < last,
  back: () => history.back(),
  forward: () => history.forward(),
};

/** Goes to an address by undoing the step that opened this one, if it came from there. */
export function back(to: string, closes = false): void {
  if (entry.opened && entry.from !== undefined && same(entry.from) === same(to) && isKept()) goBack();
  else go(to, { replace: true, opened: false, closes });
}

/** Whether this tap on a link is for another tab or window. That is the browser's to open, and this page stays as it is. */
export const opensElsewhere = (event: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }): boolean => event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;

/** Opens something in the panel at the right. Another tab is a step of its own, so that Back leads to the one before. The same tab only shows something else. */
export function openPanel(panel: string, full = false): void {
  const beside = place.query.get(PANEL);
  from = { panel, tapped: document.activeElement };
  go(withPanel(place.hash, panel, full), beside !== null && tabOf(beside) === tabOf(panel) ? { replace: true } : { opened: true });
}
let from: { panel: string; tapped: Element | null } | undefined;
/** What had the focus when a tap opened this panel. What the panel draws at once can have taken it by the time that the page hears of it. */
export const openerOf = (panel: string | undefined): Element | null => (from && from.panel === panel ? from.tapped : document.activeElement);
/** Goes to a tab that is open. One that has the place of the page too gives it to the next one. */
export const toTab = (panel: string): void => openPanel(panel, isFull(place));

let leaving: string[] = [];
/** What stands at these addresses is closed with the next step, and not before, or the row would jump in between. */
export const leavesWithStep = (links: string[]): void => { leaving = links.map(tabOf); };
/** What was closed, as `tabOf` names it. Asked once after each step. */
export function hasLeft(): string[] {
  const tabs = leaving;
  leaving = [];
  return tabs;
}
/** The same panel goes by another address, as after a tap in it, or it is done and another one takes its place. Nothing happens once it is another one, or gone. */
export function swapPanel(from: string, to: string): void {
  if (from === to || place.query.get(PANEL) !== from) return;
  if (tabOf(from) !== tabOf(to)) leavesWithStep([from]);
  go(withPanel(place.hash, to, isFull(place)), { replace: true });
}
/** Gives the panel the place of the page, or takes it back. It is the same step, so Back closes the panel either way. */
export const fillWithPanel = (full: boolean): void => go(withPanel(place.hash, place.query.get(PANEL) ?? undefined, full), { replace: true });
/** Its tabs are kept. The steps from one to another are undone together, so that Back does not open them again. */
export function closePanel(): void {
  const to = withPanel(place.hash);
  // A step with a panel that the page does not show itself, or not any more.
  const opens = ({ hash }: Under) => { const there = parse(hash); return there.query.has(PANEL) && (!unfolded(there) || wasClosed(there, leaving)); };
  let { under } = entry;
  while (under?.under && opens(under)) under = under.under;
  if (under && under.at < entry.at && same(withPanel(under.hash)) === same(to) && isKept(under.at - entry.at)) {
    // A link led to that step with its panel, so there is none before it.
    if (opens(under)) becomes = to;
    goBack(under.at - entry.at);
  } else back(to, true);
}
/** After the tab that was seen is closed, this one is. If the owner came from there, that step is undone. */
export const closeInto = (panel: string): void => back(withPanel(place.hash, panel, isFull(place)));
/**
 * For a panel that is done, also some time later. Nothing happens if another one is open by then. Its tab goes, and the owner is
 * back where they opened it, which can be another tab. With `all` they go on with the page, so the whole panel closes.
 */
export function closeThis(panel: string, all = false): void {
  if (place.query.get(PANEL) !== panel) return;
  leavesWithStep([panel]);
  if (!all && entry.opened && entry.from !== undefined && parse(entry.from).path.join("/") === place.path.join("/") && isKept()) goBack();
  else closePanel();
}

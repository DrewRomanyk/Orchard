import { useSyncExternalStore } from "react";
import { KEY, kept, knownLook, parse, wear, type Look } from "./look.ts";
import type { Way } from "../talk/way.ts";
import type { Notify } from "./notices.ts";
import { clock } from "./words.ts";

// What the owner chose for how the page looks and what it tells them. The Host has no place for it yet, so it stays in this
// browser, also after signing out. Only this module and look.ts, which reads it, know where. Once the
// Host keeps settings, only `read` and `choose` change.

/** As the system, Orchard's own theme and this browser's way to write the time, unless one is chosen. */
export interface Settings extends Look {
  hours?: 12 | 24;
  /** Without it Orchard shows no notifications. */
  notify?: Notify;
  /** What Send does while an agent works. Without it the words steer. */
  sends?: Exclude<Way, "steer">;
  /** How wide the panel at the right is, in pixels, once the owner dragged it. */
  panel?: number;
  /** The projects that the owner folded in the sidebar. */
  folded?: string[];
  hiddenLimits?: string[];
  /** How work is shown at a place, where that is not a list. */
  views?: Record<string, OtherView>;
  /** The cards that the owner opened or folded, by what each is about. Any other opens by itself if it needs somebody. The one that changed last is at the end. */
  cards?: Record<string, CardIs>;
  /** Where the findings of a review stand, if not beside the code. */
  review?: "inside";
  /** What is open at the right of a task, a project or another page, as the addresses say it. The place that changed last is at the end. */
  tabs?: Record<string, string[]>;
}

export type CardIs = "open" | "folded";

/** Tabs of so many places are kept, and so many cards. */
const PLACES = 100;

export type View = "list" | OtherView;
type OtherView = "graph" | "board";

/** Only values known here count. */
export function known(text: string | null): Settings {
  const all = parse(text);
  const views = Object.entries(all.views ?? {}).filter((one): one is [string, OtherView] => one[1] === "graph" || one[1] === "board");
  const tabs = Object.entries(all.tabs ?? {}).filter((one): one is [string, string[]] => Array.isArray(one[1]) && one[1].length > 0 && one[1].every((at) => typeof at === "string")).slice(-PLACES);
  const cards = Object.entries(all.cards ?? {}).filter((one): one is [string, CardIs] => one[1] === "open" || one[1] === "folded").slice(-PLACES);
  return {
    ...knownLook(all),
    ...(all.hours === 12 || all.hours === 24 ? { hours: all.hours } : {}),
    ...(all.notify === "all" || all.notify === "bare" ? { notify: all.notify } : {}),
    ...(all.sends === "interrupt" || all.sends === "queue" ? { sends: all.sends } : {}),
    // theme.css keeps it within the window.
    ...(typeof all.panel === "number" && all.panel > 0 ? { panel: all.panel } : {}),
    ...(Array.isArray(all.folded) && all.folded.length && all.folded.every((one) => typeof one === "string") ? { folded: all.folded } : {}),
    ...(Array.isArray(all.hiddenLimits) && all.hiddenLimits.length && all.hiddenLimits.every((key) => typeof key === "string") ? { hiddenLimits: all.hiddenLimits } : {}),
    ...(all.review === "inside" ? { review: all.review } : {}),
    ...(views.length ? { views: Object.fromEntries(views) } : {}),
    ...(cards.length ? { cards: Object.fromEntries(cards) } : {}),
    ...(tabs.length ? { tabs: Object.fromEntries(tabs) } : {}),
  };
}

const read = () => known(kept());

let settings: Settings = {};
const listeners = new Set<() => void>();

function use(next: Settings): void {
  settings = next;
  wear(next);
  for (const listener of listeners) listener();
}

/** Before the page is drawn. Other tabs follow what is chosen in one. */
export function openSettings(): void {
  use(read());
  addEventListener("storage", (event) => {
    if (event.key === KEY || event.key === null) use(read());
  });
}

export function choose(change: { [K in keyof Settings]: Settings[K] | undefined }): void {
  const next = known(JSON.stringify({ ...settings, ...change }));
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch { /* The choice holds until the page is closed. */ }
  use(next);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const useSettings = (): Settings => useSyncExternalStore(subscribe, () => settings, () => settings);

/** Writes a time the way the owner chose. Every time on the page comes from here. */
export function useClock(): (at: string | Date) => string {
  const { hours } = useSettings();
  return (at) => clock(at, hours);
}

/** The same outside of a component, for a time within a sentence. */
export const timeNow = (at: string): string => clock(at, settings.hours);

/** How the owner wants to see the work at this place. */
export function useView(place: string): [View, (view: View) => void] {
  const { views = {} } = useSettings();
  const { [place]: now, ...others } = views;
  return [now ?? "list", (view) => choose({ views: view === "list" ? others : { ...others, [place]: view } })];
}

/** Whether this card is open: as the owner left it, or else as `begins` says it now. */
export function useCard(card: string, begins: boolean): [boolean, (open: boolean) => void] {
  const { cards = {} } = useSettings();
  const { [card]: now, ...others } = cards;
  return [now === undefined ? begins : now === "open", (open) => choose({ cards: { ...others, [card]: open ? "open" : "folded" } })];
}

/** What is open at the right of this place, and how to keep something else. */
export function useTabs(place: string): [string[], (tabs: string[]) => void] {
  useSettings();
  return [tabsAt(place), (now) => {
    const was = tabsAt(place);
    const { [place]: _, ...others } = settings.tabs ?? {};
    if (was.length !== now.length || was.some((one, i) => one !== now[i])) choose({ tabs: { ...others, [place]: now } });
  }];
}
const NONE: string[] = [];

/** The same outside of a component. The name of a place comes from the address, which can say "constructor". */
export const tabsAt = (place: string): string[] => (settings.tabs && Object.hasOwn(settings.tabs, place) ? settings.tabs[place]! : NONE);

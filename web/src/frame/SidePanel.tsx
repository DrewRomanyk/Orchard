import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode, type RefObject } from "react";
import { Button } from "../components/button.tsx";
import { Close, Narrow, Widen } from "../components/icons.tsx";
import { Tabs, TabsContent } from "../components/tabs.tsx";
import { arrive, closed, drawn, fades, instead, isField, onTab, onTop, title } from "../ui/focus.ts";
import { Title } from "../ui/parts.tsx";
import { cameBack, closePanel, fillWithPanel, openerOf, openPanel, opensElsewhere, usePlace, withPanel } from "../ui/route.ts";
import { choose, useSettings } from "../ui/settings.ts";
import { useWide } from "../ui/use.ts";
import { PanelBody, PanelPlace, type PanelBox } from "./PanelBody.tsx";
import { TabStrip, type OpenTabs } from "./Tabs.tsx";

// What stands at the right beside any page, each in a tab of its own. The address has the one that is seen as `panel=lead.prj-1`,
// so it can be kept, and Back leads to the one before or closes it.
// To add one: a line in `PANELS` of routes.tsx, its tab in OpenTabs.tsx, a `PanelTitle` in what it draws, and a `PanelLink` that opens it.

export interface Panel {
  /** For the address: another one is another panel. */
  at: string;
  /** As the address has it, which can say more. */
  link: string;
  /** What it is called, also while its title still loads. Without one it is called as its tab is. */
  name?: string;
  body: ReactNode;
  /** Where `body` is. It goes with the panel when the room beside the page comes or goes. */
  box: PanelBox;
  /** Whether it has the place of the page too. Absent if it never can. */
  full?: boolean;
  /** The page beside it needs the room, so the sidebar folds where the window is no wider than usual. */
  spreads?: true;
  tabs: OpenTabs;
}

/** Whether there is room for the panel beside the page. Without it, the panel is there in place of the page. */
export const useRoomForPanel = (): boolean => useWide("(min-width: 60rem)");

const Whole = createContext(false);
/** Whether this stands in a panel that has the place of the page, because there is no room beside it. */
export const useInPlace = (): boolean => useContext(Whole);
/** Whether the panel has the place of the page too. */
const Full = createContext(false);

/** Says in full what the tab above it says in a word, and stays there. In place of a page it is that page's title. `end` stands at its right. */
export function PanelTitle({ name, end, children, inTab }: { name: string; inTab?: boolean; end?: ReactNode; children: ReactNode }) {
  // The page has one title, and its own cannot be seen then.
  const Heading = useContext(Full) ? "h1" : "h2";
  const stays = useRef(false);
  useEffect(() => { stays.current = true; }, []);
  const hidden = inTab && !end;
  const looks = hidden ? "sr-only" : "min-w-0 font-sans text-base font-semibold tracking-normal";
  return (
    <div data-slot="panel-title" className={`sticky top-(--panel-top) z-1 ${hidden ? "h-0" : "flex min-h-11 items-center justify-between gap-2 border-b border-border bg-background px-4 py-1.5"}`}>
      {useContext(Whole) ? <OwnTitle stays={stays} name={name} className={looks}>{children}</OwnTitle> : <Heading className={looks}>{children}</Heading>}
      {end}
    </div>
  );
}

/** It takes the focus as it comes, but not from a tab. If the panel was there already and only the room beside the page went, what it shows keeps the focus. A tab cannot, because the strip is a new one then. */
function OwnTitle({ stays, ...props }: Omit<ComponentProps<typeof Title>, "focus"> & { stays: RefObject<boolean> }) {
  const [takes] = useState(() => stays.current ? !document.activeElement?.closest("[data-slot=tabs-content]") : !onTab());
  return <Title focus={takes} {...props} />;
}

/** Opens a panel beside the page that one is on, and leaves the page as it is. `open` is whether it is there, if its address alone does not say so. */
export function PanelLink({ panel, open, onClick, ...props }: Omit<ComponentProps<"a">, "href"> & { panel: string; open?: boolean }) {
  const { hash, query } = usePlace();
  return (
    <a {...props} href={withPanel(hash, panel)} aria-current={(open ?? query.get("panel") === panel) || undefined} onClick={(event) => {
      onClick?.(event);
      if (opensElsewhere(event)) return;
      event.preventDefault();
      openPanel(panel);
    }} />
  );
}

/** From a menu. On a phone the panel hides the page, and a menu of a hidden page never finishes closing. So the panel comes after it, and the focus can go back to the button. */
export function afterMenu(panel: string): void {
  const at = location.hash;
  void closed().then(() => {
    if (location.hash !== at) return;
    openPanel(panel);
  });
}

/** Whether the Lead of this project is open beside the page, whatever it is asked about. Its field is the only one then. */
export function useLeadOpen(project: string): boolean {
  const at = usePlace().query.get("panel") ?? "";
  return at === `lead.${project}` || at.startsWith(`lead.${project}.`);
}

/** The tabs, and beside them what counts for the whole panel. `walk` leads on to the next decision, for whoever came here from Home. */
const Head = ({ tabs, walk, full, className }: { tabs: OpenTabs; walk: ReactNode; full?: boolean | undefined; className: string }) => (
  <div className={`flex shrink-0 items-center gap-1.5 border-b border-border bg-background pr-2 pl-2 [&_button]:-scroll-mt-20 ${className}`}>
    <TabStrip tabs={tabs} className="flex-1" />
    {walk}{full !== undefined && <FillIt full={full} />}<CloseIt />
  </div>
);

const CloseIt = () => <Button variant="ghost" size="icon" aria-label="Close the panel" title="Close the panel, its tabs stay (Esc)" onClick={closePanel}><Close /></Button>;

function FillIt({ full }: { full: boolean }) {
  const says = full ? "Back beside the page" : "Use the whole width";
  return <Button variant="ghost" size="icon" aria-label={says} title={full ? `${says} (Esc)` : says} onClick={() => fillWithPanel(!full)}>{full ? <Narrow /> : <Widen />}</Button>;
}

/** What the panel shows, wherever it stands. The Shell draws it once. Another tab begins anew, also one of the same kind, so that its title takes the focus. */
export const Body = ({ panel: { at, body, box, full }, room }: { panel: Panel; room: boolean }) => (
  <PanelBody key={at} of={box}><Whole value={!room}><Full value={room && full === true}>{body}</Full></Whole></PanelBody>
);

/** All tabs scroll with the window there, so each begins at its top. It stands before what it is for, because a thread then goes to its end. */
function FromTop() {
  useLayoutEffect(() => { if (!cameBack()) scrollTo(0, 0); }, []);
  return null;
}

/** In place of the page, where there is no room beside it. */
export function PanelPage({ panel: { at, box, tabs }, walk }: { panel: Panel; walk?: ReactNode }) {
  useEscape();
  return (
    <Tabs value={tabs.at} onValueChange={tabs.show} className="flex grow flex-col font-sans text-base [--panel-top:calc(var(--bar)+3rem)]">
      <FromTop key={at} />
      <Head tabs={tabs} walk={walk} className="sticky top-(--bar) z-2 h-12" />
      <TabsContent key={at} value={tabs.at} className="flex grow flex-col"><PanelPlace of={box} /></TabsContent>
    </Tabs>
  );
}

/** `above` is what a page says on top, for one that has the page's place. */
export function SidePanel({ panel: { at, name, box: stands, full, tabs }, walk, above }: { panel: Panel; walk?: ReactNode; above?: ReactNode }) {
  const box = useRef<HTMLElement>(null);
  useEscape(box, full);
  // The title of the page would take the focus of an address that begins like this, and it cannot be seen.
  useEffect(() => { if (full && document.activeElement === document.body) box.current?.focus({ preventScroll: true }); }, [full, at]);
  return (
    <aside ref={box} aria-label={name ?? tabs.all.find(({ key }) => key === tabs.at)?.name} tabIndex={-1} data-panel="" className={`fixed inset-y-0 right-0 flex flex-col bg-background font-sans text-base outline-none [--panel-top:0px] ${full ? "left-(--side)" : "w-(--panel) border-l border-border"}`}>
      {!full && <Edge of={box} />}
      {above}
      <Tabs value={tabs.at} onValueChange={tabs.show} className="flex min-h-0 flex-1 flex-col">
        <Head tabs={tabs} walk={walk} full={full} className="h-(--bar)" />
        <TabsContent key={at} value={tabs.at} className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain"><PanelPlace of={stands} /></TabsContent>
      </Tabs>
    </aside>
  );
}

/** Whoever writes on the page beside it means that field, and what lies above everything closes first. One that is `full` gets smaller first. */
function useEscape(box?: RefObject<HTMLElement | null>, full = false): void {
  useEffect(() => {
    let [waits, opened] = [false, false];
    const look = new MutationObserver(() => { opened ||= onTop() !== undefined; });
    const press = async (event: KeyboardEvent) => {
      const at = document.activeElement;
      if (waits || event.key !== "Escape" || event.isComposing || event.repeat || onTop() || fades() || isField(at) && box && !box.current?.contains(at)) return;
      waits = true;
      // A tap opens a menu only in the next frame, and then the key was meant for that. On a busy computer it can be closed again before this goes on.
      opened = false;
      look.observe(document, { subtree: true, childList: true, attributeFilter: ["data-open"] });
      await drawn();
      look.disconnect();
      waits = false;
      if (opened) return;
      if (full) fillWithPanel(false);
      else closePanel();
    };
    // Before a dialog hears it and is gone.
    addEventListener("keydown", press, true);
    return () => {
      removeEventListener("keydown", press, true);
      look.disconnect();
    };
  }, [box, full]);
}

let elsewhere = false;
/** Right before a panel closes: what it did says itself where the focus goes, and that is not its button. */
export const goesElsewhere = (): void => { elsewhere = true; };

const focusPanel = () => document.querySelector<HTMLElement>("[data-panel]")?.focus({ preventScroll: true });

/** The focus goes into a panel that the owner opens on a page, and back to where it was. A page that brings one along keeps it. */
export function usePanelFocus(open: Panel | undefined, page: string, room: boolean): void {
  const { at: panel, link: address } = open ?? {};
  const last = useRef({ panel, address, page, room });
  const opener = useRef<{ was: Element | null; at: string }>(undefined);
  const { hash } = usePlace();
  useLayoutEffect(() => {
    const was = last.current;
    last.current = { panel, address, page, room };
    if (was.panel === panel || was.page !== page) return;
    const leads = elsewhere;
    elsewhere = false;
    if (!was.room || !room) {
      // The page was away meanwhile, and its title takes the focus as it comes back. What has a name of its own gets it again after that.
      if (panel !== undefined && was.panel === undefined) {
        opener.current = { was: openerOf(address), at: hash };
        // The page showed this itself, and what had the focus in there is gone. A focus beside it stays.
        if (room && document.activeElement === document.body) focusPanel();
      } else if (panel === undefined && !room && !leads && opener.current?.was?.id) {
        // A page that comes back can take it for its own field, and on a phone that brings the keyboard.
        const { id } = opener.current.was;
        void closed().then(() => arrive(document.getElementById(id), {}));
      }
      return;
    }
    if (panel !== undefined) {
      if (was.panel === undefined) opener.current = { was: openerOf(address), at: hash };
      if (onTab()) return;
      focusPanel();
      return;
    }
    const from = opener.current;
    // Whoever went on elsewhere on the page stays there. After it loaded again the title had the focus, and nobody put it there.
    const now = document.activeElement;
    if (now !== document.body && (from || now !== title())) return;
    // Safari gives a link that one taps no focus.
    // After the page loaded again nobody knows what opened it, but what leads to it is there.
    const at = from?.at ?? withPanel(hash, was.address);
    const link = [...document.querySelectorAll<HTMLElement>("a[href]")].find((one) => one.getAttribute("href") === at);
    // What stands beside a task made room for the panel, and is drawn anew.
    const again = from?.was?.id ? document.getElementById(from.was.id) : null;
    const back = from?.was !== document.body && from?.was?.isConnected ? from.was as HTMLElement : again ?? link ?? instead();
    back?.focus({ preventScroll: true });
  }, [panel, address, page, room, hash]);
}

/** So much wider with each press of an arrow key. */
const STEP = 24;

/** The edge between the page and the panel, which one drags. theme.css keeps the width within the window. */
function Edge({ of }: { of: RefObject<HTMLElement | null> }) {
  const chosen = useSettings().panel;
  const [now, measure] = useState(0);
  const wide = (px: number | undefined) => {
    const { style } = document.documentElement;
    if (px === undefined) style.removeProperty("--panel-chosen");
    else style.setProperty("--panel-chosen", `${px}px`);
  };
  useLayoutEffect(() => wide(chosen), [chosen]);
  useEffect(() => {
    const look = new ResizeObserver(() => measure(Math.round(of.current!.getBoundingClientRect().width)));
    look.observe(of.current!);
    return () => look.disconnect();
  }, [of]);
  // What is kept is what was there to see, so that the next step begins from it.
  const keep = () => choose({ panel: Math.round(of.current!.getBoundingClientRect().width) });
  return (
    <div role="separator" aria-orientation="vertical" aria-label="Width of the panel" aria-valuenow={now} aria-valuetext={`${now} pixels`} tabIndex={0}
      className="absolute inset-y-0 -left-1.5 z-3 w-3 cursor-col-resize touch-none after:absolute after:inset-y-0 after:left-1 after:w-0.75 hover:after:bg-input focus-visible:outline-none focus-visible:after:bg-ring active:after:bg-ring"
      onPointerDown={(event) => { if (event.button === 0) event.currentTarget.setPointerCapture(event.pointerId); }}
      onPointerMove={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) wide(innerWidth - event.clientX); }}
      onLostPointerCapture={keep}
      onKeyDown={(event) => {
        const by = { ArrowLeft: STEP, ArrowRight: -STEP }[event.key];
        if (by === undefined) return;
        event.preventDefault();
        wide(now + by);
        keep();
      }}
    />
  );
}

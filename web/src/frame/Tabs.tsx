import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { TabsList, TabsTab } from "../components/tabs.tsx";
import { MenuArea } from "../screens/ThingMenu.tsx";
import { plain } from "../text/inert.ts";
import { Inert } from "../text/Text.tsx";
import { neighbour } from "../ui/tabs.ts";

/** One thing that is open at the right. */
export interface OpenTab {
  /** Two addresses with the same key are the same tab. */
  key: string;
  link: string;
  /** One or two words. */
  name: string;
  /** What tells it from another tab with that name, which then stands beside it. */
  more?: string | undefined;
  /** All of its name, for the title and a screen reader. */
  whole: string;
  /** What it is, or whose agent it is with. */
  icon: ReactNode;
  /** How it stands, as a shape and a color, and the same in words. */
  sign?: ReactNode;
  says?: string | undefined;
}

/** All that is open at the right, and which of them is seen. */
export interface OpenTabs {
  all: OpenTab[];
  at: string;
  show: (key: string) => void;
  close: (key: string, others?: boolean) => void;
}

/** One tab for each thing that is open, as in a browser. */
export function TabStrip({ tabs: { all, at, close }, className = "" }: { tabs: OpenTabs; className?: string }) {
  const list = useRef<HTMLDivElement>(null);
  const inSight = (key: string) => {
    const row = list.current!;
    const own = [...row.children].find((one) => one instanceof HTMLElement && one.dataset["tab"] === key);
    if (!own) return;
    const [box, tab] = [row.getBoundingClientRect(), own.getBoundingClientRect()];
    // Its beginning counts, if there is no room for all of it.
    if (tab.right > box.right) row.scrollLeft += tab.right - box.right;
    const { left } = own.getBoundingClientRect();
    if (left < box.left) row.scrollLeft -= box.left - left;
  };
  // Names and signs come later than the tab, and the panel can get narrower. Whoever scrolls the row themselves is left alone.
  useEffect(() => {
    const look = new ResizeObserver(() => inSight(at));
    look.observe(list.current!);
    for (const one of list.current!.children) look.observe(one);
    return () => look.disconnect();
  }, [at, all.length]);

  // The keyboard goes on at the tab beside the one that is gone.
  const closing = useRef<{ count: number; next: string | undefined }>(undefined);
  useLayoutEffect(() => {
    const now = closing.current;
    if (!now || all.length >= now.count) return;
    closing.current = undefined;
    const next = [...list.current!.querySelectorAll<HTMLElement>("[role=tab]")][all.findIndex(({ key }) => key === now.next)];
    next?.focus({ preventScroll: true });
    if (now.next !== undefined) inSight(now.next);
  });
  const dismiss = (key: string, others = false) => {
    closing.current = { count: all.length, next: others ? key : neighbour(all.map((one) => one.key), key) };
    close(key, others);
  };
  const names = Map.groupBy(all, ({ name }) => name);
  const twin = ({ name, more }: OpenTab) => (names.get(name)!.length > 1 ? more : undefined);
  return (
    <MenuArea tabs={{ all, close: dismiss }}>
      <TabsList ref={list} aria-label="Open beside the page" className={className}>
        {all.map((tab) => { const { key, name, whole, icon, sign, says } = tab, more = twin(tab); return (
          <TabsTab key={key} value={key} menu={{ about: `tab.${tab.link}`, name: more ? `${name} tab, ${more}` : `${name} tab` }} label={plain(says ? `${whole}, ${says}` : whole)} closes={plain(["Close", name, more].filter(Boolean).join(" "))} onClose={() => dismiss(key)}>
            <span className="flex shrink-0 items-center gap-1" aria-hidden="true">{icon}{sign && <span data-sign="" className="[&_svg]:size-3.5">{sign}</span>}</span>
            <span className="truncate [&_.inert]:whitespace-nowrap"><Inert text={name} />{more && <span className="font-normal"> <Inert text={more} /></span>}</span>
          </TabsTab>
        ); })}
      </TabsList>
    </MenuArea>
  );
}

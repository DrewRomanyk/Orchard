import { useEffect } from "react";
import { Button } from "../components/button.tsx";
import { ChevronRight } from "../components/icons.tsx";
import { isField, onTop } from "../ui/focus.ts";
import { go, NEEDS_YOU, parse, usePlace } from "../ui/route.ts";
import { scopeOf } from "../ui/tabs.ts";
import { beginWalk, nextOf, useLines, useWalk, type Walking } from "./lines.ts";
import { Glyph } from "./Glyph.tsx";
import { useWork } from "./Sidebar.tsx";

// Whoever opens a decision from Home can go on to the next one with one key, and sees how many there still are.

/** What the way to the next decision says. `more` is how many need the owner besides this one. */
export const nextWords = (more: number) => `Next: ${more} more need${more === 1 ? "s" : ""} you`;

/** The same in the button. Where the bar on top has little room, also because a panel is open, or it is `brief`, one word has to do. */
export const NextWords = ({ more, brief = false }: { more: number; brief?: boolean }) => (
  <><span className="@max-sm/bar:hidden"><Glyph state="start" /></span>{!brief && <span className="@max-[46rem]/bar:hidden">{nextWords(more)}</span>}<span className={brief ? "" : "@min-[46rem]/bar:hidden"}>Next</span>{!brief && <ChevronRight className="@max-[46rem]/bar:hidden" />}</>
);

/** `brief` in a panel, where the title needs the room. */
export function Walk({ brief = false }: { brief?: boolean }) {
  const now = useWalk();
  return now && <Steps walk={now} brief={brief} />;
}

function Steps({ walk: { all: began, at }, brief }: { walk: Walking; brief: boolean }) {
  const lines = useLines(useWork());
  const waiting = lines?.map(({ key }) => key) ?? [];
  const all = [...began, ...waiting.filter((key) => !began.includes(key))];
  const next = nextOf(all, at, waiting);
  const to = lines?.find(({ key }) => key === next)?.to;
  const taken = lines !== undefined && !waiting.includes(at);
  const { hash } = usePlace();
  const on = () => {
    if (next === undefined || to === undefined) return go(NEEDS_YOU);
    beginWalk(all, next, to);
    // From one panel to the next is no step of its own, so that closing it leads back to the list.
    const [there, now] = [parse(to), parse(hash)];
    go(to, { replace: there.query.has("panel") && now.query.has("panel") && scopeOf(there.path) === scopeOf(now.path) });
  };
  const ends = next === undefined;
  useEffect(() => {
    if (ends && !taken) return undefined;
    const press = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "j" || event.metaKey || event.ctrlKey || event.altKey || event.repeat || isField(document.activeElement) || onTop()) return;
      event.preventDefault();
      on();
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  });
  if (ends && !taken) return null;
  const what = ends ? "That was the last one. Back to Home" : nextWords(waiting.filter((key) => key !== at).length);
  return (
    <Button variant={taken ? "default" : "outline"} size="sm" className={`touch:min-h-touch ${brief ? "gap-1 px-1.75" : "gap-1.5"}`} title={`${what} (J)`} aria-keyshortcuts="J" aria-label={what} onClick={on}>
      {ends ? <>Home<ChevronRight /></> : <NextWords more={waiting.filter((key) => key !== at).length} brief={brief} />}
    </Button>
  );
}

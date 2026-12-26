import { useEffect } from "react";
import { Button } from "../components/button.tsx";
import { ChevronRight } from "../components/icons.tsx";
import { isField, onTop } from "../ui/focus.ts";
import { go, NEEDS_YOU, parse, usePlace } from "../ui/route.ts";
import { beginWalk, nextOf, useLines, useWalk, type Walking } from "./lines.ts";
import { useWork } from "./Sidebar.tsx";

// Whoever opens a decision from Home can go on to the next one with one key, and sees how many there are.

export function Walk() {
  const now = useWalk();
  return now && <Steps walk={now} />;
}

function Steps({ walk: { all: began, at } }: { walk: Walking }) {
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
    go(to, { replace: parse(to).query.has("panel") && parse(hash).query.has("panel") });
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
  const what = ends ? "That was the last one. Back to Home" : "Next decision";
  return (
    <Button variant={taken ? "default" : "outline"} size="sm" className="gap-1 pr-1.5 touch:min-h-touch" title={`${what} (J)`} aria-keyshortcuts="J" aria-label={`${what}. This is ${all.indexOf(at) + 1} of ${all.length}`} onClick={on}>
      {ends ? "Home" : `${all.indexOf(at) + 1} / ${all.length}`}<ChevronRight />
    </Button>
  );
}

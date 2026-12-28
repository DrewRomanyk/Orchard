import { useEffect, useLayoutEffect, useRef } from "react";
import { CommandDialog, type Found } from "../components/command.tsx";
import { Plus } from "../components/icons.tsx";
import { came, instead, landed } from "../ui/focus.ts";
import { ProjectLine, ProjectMark, TaskName } from "../ui/project.tsx";
import { go } from "../ui/route.ts";
import { find } from "./find.ts";
import { Glyph } from "./Glyph.tsx";
import type { Work } from "./Sidebar.tsx";
import { stateWord } from "../ui/words.ts";

const mac = /^(Mac|iP)/.test(navigator.platform);
export const SEARCH_KEYS = mac ? "⌘K" : "Ctrl K";
export const NEW_TASK_KEYS = mac ? "⌥N" : "Alt N";
export const SIDEBAR_KEYS = mac ? "⌘B" : "Ctrl B";

/** Command and a letter, or Control and that letter. Also while the owner is typing: on a Mac, Control and a letter belongs to the text there. */
export function useCommandKey(letter: string, toggle: () => void, on = true): void {
  useEffect(() => {
    if (!on) return undefined;
    const press = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== letter || event.shiftKey || event.altKey || event.repeat || !(mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) return;
      event.preventDefault();
      toggle();
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  }, [letter, toggle, on]);
}

/** The search over projects, tasks and settings. */
export function Search({ open, setOpen, work, target }: {
  open: boolean;
  setOpen: (open: boolean) => void;
  work: Work;
  target: string | undefined;
}) {
  const picked = useRef(false);
  useEffect(() => { if (open) picked.current = false; }, [open]);
  // Opened from the drawer, which is gone by the end, it goes back to the button of the drawer.
  const drawer = useRef<HTMLElement>(null);
  useLayoutEffect(() => { if (open) drawer.current = document.querySelector<HTMLElement>("header[data-frame] [aria-expanded=true]"); }, [open]);
  const groups = (query: string) => find(query, work, target).map(({ label, hits }) => ({
    label,
    items: hits.map(({ to, name, of, beside, short, state, starts }): Found => ({
      id: `${name} ${to}`, label: name, to,
      ...(short && { before: <TaskName of={{ shortName: short }} /> }),
      ...(beside && { detail: <ProjectLine of={beside} /> }),
      ...(state ? { icon: <><Glyph state={state} /><span className="sr-only">{stateWord[state]}: </span></> } : of ? { icon: <ProjectMark of={of.identity} /> } : starts ? { icon: <Plus /> } : {}),
    })),
  }));
  return (
    <CommandDialog
      open={open} onOpenChange={setOpen} title="Search" placeholder="Search tasks, projects and settings"
      description="Type, move with the arrow keys and open with Enter." empty="Nothing fits. Try fewer words." groups={groups}
      finalFocus={(from) => {
        if (picked.current) return landed();
        // Nothing had the focus, as while a page loads.
        if (from === document.body) return instead();
        return from ?? came() ?? drawer.current ?? instead();
      }}
      onPick={({ to }) => {
        picked.current = true;
        go(to!);
      }}
    />
  );
}

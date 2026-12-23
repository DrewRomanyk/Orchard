import { useEffect, useRef } from "react";
import { CommandDialog, type Found } from "../components/command.tsx";
import { Plus } from "../components/icons.tsx";
import { go } from "../ui/route.ts";
import { find } from "./find.ts";
import { Glyph } from "./Glyph.tsx";
import type { useWork } from "./Sidebar.tsx";
import { stateWord } from "../ui/words.ts";

const mac = /^(Mac|iP)/.test(navigator.platform);
export const SEARCH_KEYS = mac ? "⌘K" : "Ctrl K";
export const NEW_TASK_KEYS = mac ? "⌥N" : "Alt N";

/** Command and K, or Control and K. Also while the owner is typing: on a Mac, Control and K belongs to the text there. */
export function useSearchKey(toggle: () => void): void {
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || event.shiftKey || event.altKey || event.repeat || !(mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) return;
      event.preventDefault();
      toggle();
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  }, [toggle]);
}

/** The search over projects, tasks and settings. */
export function Search({ open, setOpen, work, target }: {
  open: boolean;
  setOpen: (open: boolean) => void;
  work: ReturnType<typeof useWork>;
  target: string | undefined;
}) {
  const picked = useRef(false);
  useEffect(() => { if (open) picked.current = false; }, [open]);
  const groups = (query: string) => find(query, work, target).map(({ label, hits }) => ({
    label,
    items: hits.map(({ to, name, beside, state, starts }): Found => ({
      id: `${name} ${to}`, label: name, to,
      ...(beside === undefined ? {} : { detail: beside }),
      ...(state ? { icon: <><Glyph state={state} /><span className="sr-only">{stateWord[state]}: </span></> } : starts ? { icon: <Plus /> } : {}),
    })),
  }));
  return (
    <CommandDialog
      open={open} onOpenChange={setOpen} title="Search" placeholder="Search tasks, projects and settings"
      description="Type, move with the arrow keys and open with Enter." empty="Nothing fits. Try fewer words." groups={groups}
      // Opened from the drawer, which is gone by now, it goes to the button of the drawer.
      finalFocus={(from) => (picked.current ? document.querySelector<HTMLElement>("#main h1") : from ?? document.querySelector<HTMLElement>("[data-frame] button"))}
      onPick={({ to }) => {
        picked.current = true;
        go(to!);
      }}
    />
  );
}

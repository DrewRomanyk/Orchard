import { useEffect, useState, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { Priority, Ranked, SetPriority } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "../components/dropdown-menu.tsx";
import { Dots } from "../components/icons.tsx";
import { isField, onTop } from "../ui/focus.ts";
import { Place } from "../ui/parts.tsx";
import { useChange, type Change } from "../ui/use.ts";
import { priorityWord } from "../ui/words.ts";

/** The highest first, as the menu has them. */
const LEVELS = ["urgent", "high", "normal", "low"] as const satisfies Priority[];

/** As many bars as the level is high. Whoever uses it also writes the word. */
export function Bars({ level }: { level: Priority }) {
  const many = LEVELS.length - LEVELS.indexOf(level);
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className="size-4 shrink-0">
      {[0, 1, 2, 3].map((i) => <rect key={i} x={1.5 + i * 3.5} y={10.5 - i * 2.6} width="2.3" height={3 + i * 2.6} rx=".8" className={i < many ? "fill-current" : "fill-border"} />)}
    </svg>
  );
}

/** A priority beside a title. */
export const Level = ({ level }: { level: Priority }) => <span className="inline-flex items-center gap-1.5 text-sm font-normal whitespace-nowrap text-muted-foreground"><Bars level={level} />{priorityWord[level]}<span className="sr-only"> priority</span></span>;

const PATHS = { project: paths.project, initiative: paths.initiative, task: paths.task };

interface Of { of: keyof typeof PATHS; id: string; priority: Ranked; above?: "initiative" | "project" }

/** P opens the menu that has the priority. */
export function usePriorityKey(open: () => void): void {
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "p" || event.metaKey || event.ctrlKey || event.altKey || event.repeat || isField(document.activeElement) || onTop()) return;
      event.preventDefault();
      open();
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  });
}

/** For a menu. `change` belongs to whatever stays when the menu closes. */
export const PriorityChoices = (props: Of & { change: Change }) => <DropdownMenuGroup><DropdownMenuLabel>Priority</DropdownMenuLabel><Levels {...props} /></DropdownMenuGroup>;

function Levels({ of, id, priority: { level, from }, above, change }: Of & { change: Change }) {
  const own = from === "own" ? level : undefined;
  // Nothing stands above a project, so its normal one is the same as none.
  const levels = above ? LEVELS : LEVELS.filter((one) => one !== "normal" || own === "normal");
  const choose = (next: Priority | null) => {
    if ((next ?? undefined) === own) return;
    void change.send<unknown, SetPriority>(`${PATHS[of](id)}/priority`, { ...(own && { was: own }), ...(next && { priority: next }) }, { say: next ? `Priority: ${priorityWord[next]}` : above ? `Priority as its ${above}` : "Normal priority" });
  };
  return (
    <DropdownMenuRadioGroup value={own ?? null} disabled={change.busy} onValueChange={choose}>
      <DropdownMenuRadioItem value={null}>{above ? <>As its {above}{!own && <span className="ml-auto flex items-center gap-1.5 pl-4 text-muted-foreground"><Bars level={level} />{priorityWord[level]}</span>}</> : <><Bars level="normal" />Normal</>}</DropdownMenuRadioItem>
      {levels.map((one) => <DropdownMenuRadioItem key={one} value={one}><Bars level={one} />{priorityWord[one]}</DropdownMenuRadioItem>)}
    </DropdownMenuRadioGroup>
  );
}

/**
 * "…" beside the name of a project or an initiative, which P opens too. Only here, and in the menu of a task, stands
 * where a priority comes from. `above` is what it takes one from, unless it has its own. With other things to do in it,
 * the priorities are one step further: `children` come before them and `last` after them.
 */
export function PriorityMenu({ children, last, ...of }: Of & { children: ReactNode; last?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [further, go] = useState(false);
  const change = useChange();
  usePriorityKey(() => { setOpen(true); go(true); });
  return (
    <div className="relative font-sans">
      <DropdownMenu open={open} onOpenChange={(next) => { setOpen(next); if (!next) go(false); }}>
        <DropdownMenuTrigger id="more" render={<Button variant="ghost" size="icon" aria-label="More" title="More (P sets the priority)" aria-keyshortcuts="P" />}><Dots /></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {children}
          {children ? (
            <DropdownMenuSub open={further} onOpenChange={go}>
              <DropdownMenuSubTrigger><Bars level={of.priority.level} />Priority</DropdownMenuSubTrigger>
              <DropdownMenuSubContent><Levels {...of} change={change} /></DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : <PriorityChoices {...of} change={change} />}
          {last && <><DropdownMenuSeparator />{last}</>}
        </DropdownMenuContent>
      </DropdownMenu>
      <div className="absolute top-full right-0 z-7 mt-2 w-max max-w-[min(24rem,80vw)] empty:hidden"><Place id={change.place} /></div>
    </div>
  );
}

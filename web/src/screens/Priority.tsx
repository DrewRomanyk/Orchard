import { useEffect, useState } from "react";
import * as paths from "../api/paths.ts";
import type { Priority, Ranked, SetPriority } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "../components/dropdown-menu.tsx";
import { Dots } from "../components/icons.tsx";
import { isField, onTop } from "../ui/focus.ts";
import { Place } from "../ui/parts.tsx";
import { useChange } from "../ui/use.ts";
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

/**
 * "…" beside the name of a project, an initiative or a task, which P opens too. Only here stands where a priority comes
 * from. `above` is what it takes one from, unless it has its own.
 */
export function PriorityMenu({ of, id, priority: { level, from }, above }: { of: keyof typeof PATHS; id: string; priority: Ranked; above?: "initiative" | "project" }) {
  const [open, setOpen] = useState(false);
  const change = useChange();
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "p" || event.metaKey || event.ctrlKey || event.altKey || event.repeat || isField(document.activeElement) || onTop()) return;
      event.preventDefault();
      setOpen(true);
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  }, []);
  const own = from === "own" ? level : undefined;
  // Nothing stands above a project, so its normal one is the same as none.
  const levels = above ? LEVELS : LEVELS.filter((one) => one !== "normal" || own === "normal");
  const choose = (next: Priority | null) => {
    if ((next ?? undefined) === own) return;
    void change.send<unknown, SetPriority>(`${PATHS[of](id)}/priority`, { ...(own && { was: own }), ...(next && { priority: next }) }, { say: next ? `Priority: ${priorityWord[next]}` : above ? `Priority as its ${above}` : "Normal priority" });
  };
  return (
    <div className="grid justify-items-end gap-2 font-sans">
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label="More" title="More (P sets the priority)" aria-keyshortcuts="P" />}><Dots /></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuGroup>
            <DropdownMenuLabel>Priority</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={own ?? null} disabled={change.busy} onValueChange={choose}>
              <DropdownMenuRadioItem value={null}>{above ? <>As its {above}{!own && <span className="ml-auto flex items-center gap-1.5 pl-4 text-muted-foreground"><Bars level={level} />{priorityWord[level]}</span>}</> : <><Bars level="normal" />Normal</>}</DropdownMenuRadioItem>
              {levels.map((one) => <DropdownMenuRadioItem key={one} value={one}><Bars level={one} />{priorityWord[one]}</DropdownMenuRadioItem>)}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <Place id={change.place} />
    </div>
  );
}

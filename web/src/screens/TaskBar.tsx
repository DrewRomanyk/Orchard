import { cn } from "cn";
import { useEffect, useRef, useState } from "react";
import type { Phase, Task } from "../api/types.ts";
import { Button, buttonVariants } from "../components/button.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLink, DropdownMenuSeparator, DropdownMenuTrigger } from "../components/dropdown-menu.tsx";
import { Dots, SidePanel } from "../components/icons.tsx";
import { BarEnd } from "../frame/Bar.tsx";
import { useLines, useWalk } from "../frame/lines.ts";
import { useWork } from "../frame/Sidebar.tsx";
import { leadIs } from "../frame/state.ts";
import { afterMenu, PanelLink } from "../frame/SidePanel.tsx";
import { nextWords, NextWords } from "../frame/Walk.tsx";
import { Inert } from "../text/Text.tsx";
import { closed, isField, onTop } from "../ui/focus.ts";
import { placeOf } from "../ui/notices.ts";
import { go, href, opensElsewhere, withPanel } from "../ui/route.ts";
import { useChange, useDraft } from "../ui/use.ts";
import { leadPanel } from "./about.ts";
import { LeadButton } from "./Ask.tsx";
import { MoveMenu } from "./Belongs.tsx";
import { WaitMenu } from "./ChangeWaits.tsx";
import { useMerge } from "./Merge.tsx";
import { doPanel, thingsFor, type Thing } from "./OnTask.tsx";
import { PriorityChoices, usePriorityKey } from "./Priority.tsx";
import type { TaskView } from "./Task.tsx";

/**
 * What stands for the task in the bar on top: the way to the next decision, what one looks up, and what one does seldom.
 * With large text on a small phone there is no room for the second, and it stands in the menu.
 */
export function TaskBar(of: { task: Task; view: TaskView; phase: Phase | undefined; edits: boolean; design: Reads }) {
  const { task, view } = of;
  const work = useWork();
  return (
    <BarEnd>
      <NextDecision id={task.id} />
      {view.project?.lead && <LeadButton project={task.projectId} is={leadIs(work, task.projectId)} about={{ kind: "task", taskId: task.id }} className="max-sm:hidden" />}
      <PanelLink panel={`task.${task.id}`} aria-label="About this task" title="About this task" className={cn(buttonVariants({ variant: "ghost", size: "icon" }), "text-foreground max-[17rem]:hidden")}><SidePanel /></PanelLink>
      <Menu {...of} />
    </BarEnd>
  );
}

/** The way to the next thing that needs the owner, as Home lists it. Whoever came from Home has that way already. */
function NextDecision({ id }: { id: string }) {
  const walks = useWalk() !== undefined;
  const lines = useLines(useWork()) ?? [];
  const at = walks ? -1 : lines.findIndex(({ item }) => item?.taskId === id);
  // What else this task asks for stands on this page.
  const others = [...lines.slice(at + 1), ...lines.slice(0, Math.max(at, 0))].filter(({ item }) => item?.taskId !== id);
  const [next] = others;
  // Something that needs nothing is no part of that list.
  const to = at < 0 || !next ? undefined : next.item ? placeOf(next.item) : next.to;
  useEffect(() => {
    if (to === undefined) return undefined;
    const press = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "j" || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.repeat || event.isComposing || onTop() || isField(document.activeElement)) return;
      event.preventDefault();
      go(to);
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  }, [to]);
  if (to === undefined) return null;
  return (
    <a href={to} aria-keyshortcuts="J" title={`${nextWords(others.length)} (J)`} aria-label={nextWords(others.length)}
      className={cn(buttonVariants({ variant: "outline", size: "sm" }), "gap-1.5 border-border text-foreground no-underline touch:min-h-touch")}>
      <NextWords more={others.length} />
    </a>
  );
}

/** How the design is read that is on the page, and the other way. */
interface Reads { word: "brief" | "design"; exact: boolean; turn: () => void }

/** Whatever one does to a task now and then. What is a choice opens on the button, and all else beside the task. */
function Menu({ task, view, phase, edits, design }: Parameters<typeof TaskBar>[0]) {
  const button = useRef<HTMLButtonElement>(null);
  const [chooses, choose] = useState<"wait" | "initiative">();
  // An answer that comes late closes only its own menu.
  const shut = (own: typeof chooses) => choose((now) => (now === own ? undefined : now));
  const [opened, setOpened] = useState(false);
  const change = useChange("task");
  usePriorityKey(() => setOpened(true));
  const merge = useMerge(task);
  const [listed] = useDraft(`waits ${task.id}`);
  const goes = task.stage === "open" || task.stage === "on_its_way";
  // Once there is a list, also one that is not saved, one more tap would not say what becomes of it.
  const waits = goes && !task.plan.waits.length && listed === undefined;
  const [now, about, ends] = thingsFor(view, { is: phase });
  // The menu goes first. Else the next one would take the focus from the button before it has it.
  const then = (open: () => void) => () => { const at = location.hash; void closed().then(() => { if (location.hash === at) open(); }); };
  const item = ({ key, name, bad }: Thing) => <DropdownMenuItem key={key} variant={bad ? "destructive" : "default"} onClick={() => afterMenu(doPanel(task.id, key))}><Inert text={name} /></DropdownMenuItem>;
  const groups = [
    [
      // Whoever edits it has the exact text in the field.
      !edits && <DropdownMenuItem key="exact" onClick={design.turn}>{design.exact ? "Read the text as usual" : `Show the exact text of the ${design.word}`}</DropdownMenuItem>,
      ...now!.map(item),
    ],
    [
      waits && <DropdownMenuItem key="wait" onClick={then(() => choose("wait"))}>Let it wait for another task…</DropdownMenuItem>,
      task.stage !== "dropped" && <DropdownMenuItem key="move" onClick={then(() => choose("initiative"))}>{task.initiativeId === undefined ? "Put it into an initiative…" : "Move it to another initiative…"}</DropdownMenuItem>,
      ...about!.filter(({ key }) => key !== "initiative" && !(key === "waits" && waits)).map(item),
    ],
    [
      // Once nothing stands in its way, it stands in the bar at the bottom.
      merge && !merge.ready && <DropdownMenuItem key="merge" onClick={merge.ask}>Merge…</DropdownMenuItem>,
      ...ends!.map(item),
    ],
  ].map((group) => group.filter(Boolean)).filter((group) => group.length);
  return (
    <>
      <DropdownMenu open={opened} onOpenChange={setOpened}>
        <DropdownMenuTrigger ref={button} render={<Button variant="ghost" size="icon" id="more" aria-label="More about this task" title="More about this task (P sets the priority)" aria-keyshortcuts="P" />}><Dots /></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <PriorityChoices of="task" id={task.id} priority={task.priority} above={task.initiativeId === undefined ? "project" : "initiative"} change={change} />
          {groups.map((group, i) => <div key={i} role="none"><DropdownMenuSeparator />{group}</div>)}
          <DropdownMenuSeparator />
          {/* A phone has no room for the button. */}
          {view.project?.lead && <PanelItem className="hidden max-sm:flex" panel={leadPanel(task.projectId, { kind: "task", taskId: task.id })}>Ask the Lead</PanelItem>}
          <PanelItem className="hidden max-[17rem]:flex" panel={`task.${task.id}`}>About this task</PanelItem>
          <DropdownMenuLink href={href(["projects", task.projectId])}>{view.project?.paused ? "The project is paused" : "Pause its project"}</DropdownMenuLink>
        </DropdownMenuContent>
      </DropdownMenu>
      <WaitMenu task={task} open={chooses === "wait"} close={() => shut("wait")} button={button} form={() => { choose(undefined); afterMenu(doPanel(task.id, "waits")); }} />
      <MoveMenu task={task} open={chooses === "initiative"} close={() => shut("initiative")} button={button} add={() => { choose(undefined); afterMenu(doPanel(task.id, "initiative")); }} />
      {merge?.question}
    </>
  );
}

/** Leads from the menu to a panel. */
function PanelItem({ panel, className, children }: { panel: string; className: string; children: string }) {
  return (
    <DropdownMenuLink className={className} href={withPanel(location.hash, panel)} onClick={(event) => {
      if (opensElsewhere(event)) return;
      event.preventDefault();
      afterMenu(panel);
    }}>{children}</DropdownMenuLink>
  );
}

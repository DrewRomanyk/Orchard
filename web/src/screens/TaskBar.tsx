import { cn } from "cn";
import { useEffect, useState, type ReactNode } from "react";
import type { Phase, Task } from "../api/types.ts";
import { Button, buttonVariants } from "../components/button.tsx";
import { Dialog, DialogContent, DialogTitle } from "../components/dialog.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLink, DropdownMenuSeparator, DropdownMenuTrigger } from "../components/dropdown-menu.tsx";
import { Dots, SidePanel } from "../components/icons.tsx";
import { BarEnd } from "../frame/Bar.tsx";
import { useLines, useWalk } from "../frame/lines.ts";
import { useWork } from "../frame/Sidebar.tsx";
import { leadIs } from "../frame/state.ts";
import { PanelLink } from "../frame/SidePanel.tsx";
import { nextWords, NextWords } from "../frame/Walk.tsx";
import { Inert } from "../text/Text.tsx";
import { closed, isField, onTop } from "../ui/focus.ts";
import { placeOf } from "../ui/notices.ts";
import { go, href, openPanel, opensElsewhere, withPanel } from "../ui/route.ts";
import { DoneContext, useChange, useDraft } from "../ui/use.ts";
import { isSent } from "../ui/way.ts";
import { isRunning } from "../ui/words.ts";
import { leadPanel } from "./about.ts";
import { Add } from "./Artifacts.tsx";
import { LeadButton } from "./Ask.tsx";
import { Move, useBelongs } from "./Belongs.tsx";
import { StopNow } from "./Begin.tsx";
import { canStart, Arrange } from "./ByItself.tsx";
import { ChangeWaits } from "./ChangeWaits.tsx";
import { Drop } from "./Drop.tsx";
import { BringItBack, comesBack, GoOn, restOf } from "./LeftOut.tsx";
import { useMerge } from "./Merge.tsx";
import { Merged, saysMerged } from "./Merged.tsx";
import { Note, takesNotes } from "./Note.tsx";
import { PriorityChoices, usePriorityKey } from "./Priority.tsx";
import { Reopen } from "./Reopen.tsx";
import { Tested } from "./Result.tsx";
import type { TaskView } from "./Task.tsx";

/**
 * What stands for the task in the bar on top: the way to the next decision, what one looks up, and what one does seldom.
 * With large text on a small phone there is no room for the second, and it stands in the menu.
 */
export function TaskBar(of: { task: Task; view: TaskView; phase: Phase | undefined; design: Reads }) {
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

/** One without `draw` opens something of its own. */
interface Item { key: string; name: string; title: string; wide?: true; bad?: true; draw?: (close: () => void) => ReactNode; ask?: () => void }

/** How the design is read that is on the page, and the other way. */
interface Reads { exact: boolean; turn: () => void }

/** Whatever one does to a task now and then. Each opens in a window of its own above the page. */
function Menu({ task, view, phase, design }: Parameters<typeof TaskBar>[0]) {
  const initiatives = useBelongs(task);
  // Only which one. What stands in it is drawn from what the Host says now.
  const [chosen, choose] = useState<string>();
  const close = () => choose(undefined);
  const [opened, setOpened] = useState(false);
  const change = useChange("task");
  usePriorityKey(() => setOpened(true));
  const goes = task.stage === "open" || task.stage === "on_its_way";
  const running = goes ? task.phaseDetails.filter(isRunning) : [];
  const noted = task.phaseDetails.find((one) => takesNotes(one, task) && !["done", "left_out"].includes(one.status));
  const again = phase?.status === "done" && phase.result && task.stage !== "dropped" ? phase : task.phaseDetails.findLast((one) => one.status === "done" && one.result && task.stage !== "dropped");
  const without = task.stage === "dropped" ? undefined : restOf(task);
  const left = comesBack(task);
  const merge = useMerge(task);
  // Whoever edits it has the exact text in the field.
  const [edits] = useDraft(`design ${task.id}`);
  const { publication, edit } = task.design;
  const items: (Item | false | undefined)[][] = [
    [
      !edits && { key: "exact", name: design.exact ? "Read the design as usual" : "Show the exact text of the design", title: "", ask: design.turn },
      ...running.map((one): Item => ({ key: `stop ${one.id}`, name: `Stop ${one.name}…`, title: `Stop ${one.name}?`, draw: (close) => <StopNow phase={one} task={task} cancel={close} /> })),
      noted && { key: "note", name: "Leave a note for the worker…", title: `A note for ${noted.name}`, draw: () => <Note phase={noted} task={task} /> },
      phase?.status === "result" && phase.result && !phase.result.decision && { key: "tested", name: "Say what you tested yourself…", title: "What you tested yourself", draw: (close) => <Tested phase={phase} result={phase.result!} reads={!isSent(task)} close={close} /> },
      publication && !edit && canStart(task) && !(task.startsItself?.holds && task.startsItself.phaseIds.length) && { key: "itself", name: "Let phases start by themselves…", title: "Let phases start by themselves", draw: () => <Arrange view={view} /> },
    ],
    [
      goes && { key: "waits", name: task.plan.waits.length ? "Change what it waits for…" : "Let it wait for another task…", title: "What it waits for", wide: true, draw: () => <ChangeWaits task={task} /> },
      task.stage !== "dropped" && initiatives && { key: "belongs", name: task.initiativeId === undefined ? "Put it into an initiative…" : "Move it to another initiative…", title: "Where does this task belong?", draw: () => <Move task={task} all={initiatives} /> },
      task.stage !== "dropped" && { key: "artifact", name: "Add an artifact…", title: "Add an artifact", draw: (close) => <Add task={task} open={(id) => { close(); go(href(["tasks", task.id], { artifact: id })); }} /> },
    ],
    [
      // Once nothing stands in its way, it stands in the bar at the bottom.
      merge && !merge.ready && { key: "merge", name: "Merge…", title: "", ask: merge.ask },
      saysMerged(task) && { key: "merged", name: "Say whether it is merged…", title: task.plan.flag === undefined ? "Is it merged?" : "Is it merged and on?", wide: true, draw: () => <Merged task={task} bare /> },
      left !== undefined && { key: "bring back", name: `Bring ${left} back…`, title: `Bring ${left} back?`, draw: () => <BringItBack task={task} left={task.leftOut!} /> },
      without !== undefined && { key: "without", name: `Go on without ${without}…`, title: `Go on without ${without}?`, draw: () => <GoOn task={task} rest={task.rest!} /> },
      again && { key: "reopen", name: `Reopen ${again.name}…`, title: `Reopen ${again.name}?`, draw: () => <Reopen phase={again} task={task} resultId={again.result!.id} /> },
      goes && { key: "drop", name: "Drop this task…", title: "Drop this task?", bad: true, draw: () => <Drop task={task} /> },
    ],
  ];
  const open = items.flat().find((one): one is Item => Boolean(one) && (one as Item).key === chosen);
  const groups = items.map((group) => group.filter((one): one is Item => Boolean(one))).filter((group) => group.length);
  return (
    <>
      <DropdownMenu open={opened} onOpenChange={setOpened}>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label="More about this task" title="More about this task (P sets the priority)" aria-keyshortcuts="P" />}><Dots /></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <PriorityChoices of="task" id={task.id} priority={task.priority} above={task.initiativeId === undefined ? "project" : "initiative"} change={change} />
          {groups.map((group, i) => (
            <div key={i} role="none">
              <DropdownMenuSeparator />
              {group.map((one) => <DropdownMenuItem key={one.key} variant={one.bad ? "destructive" : "default"} onClick={one.ask ?? (() => choose(one.key))}><Inert text={one.name} /></DropdownMenuItem>)}
            </div>
          ))}
          <DropdownMenuSeparator />
          {/* A phone has no room for the button. */}
          {view.project?.lead && <PanelItem className="hidden max-sm:flex" panel={leadPanel(task.projectId, { kind: "task", taskId: task.id })}>Ask the Lead</PanelItem>}
          <PanelItem className="hidden max-[17rem]:flex" panel={`task.${task.id}`}>About this task</PanelItem>
          <DropdownMenuLink href={href(["projects", task.projectId])}>{view.project?.paused ? "The project is paused" : "Pause its project"}</DropdownMenuLink>
        </DropdownMenuContent>
      </DropdownMenu>
      <Window title={open?.title ?? ""} open={open !== undefined} close={close} wide={open?.wide === true}>{() => open?.draw?.(close)}</Window>
      {merge?.question}
    </>
  );
}

/** Leads from the menu to a panel. On a phone that hides the page, and a menu of a hidden page never finishes closing. So the panel comes after it. */
function PanelItem({ panel, className, children }: { panel: string; className: string; children: string }) {
  return (
    <DropdownMenuLink className={className} href={withPanel(location.hash, panel)} onClick={(event) => {
      if (opensElsewhere(event)) return;
      event.preventDefault();
      const at = location.hash;
      void closed().then(() => { if (location.hash === at) openPanel(panel); });
    }}>{children}</DropdownMenuLink>
  );
}

/** Something one does to a task, above its page. It closes once that is done. */
export function Window({ title, open, close, wide = false, children }: { title: string; open: boolean; close: () => void; wide?: boolean; children: () => ReactNode }) {
  return (
    <Dialog open={open} onOpenChange={(is) => { if (!is) close(); }}>
      <DialogContent className={wide ? "max-w-xl" : "max-w-lg"}>
        <DialogTitle className="pr-9"><Inert text={title} /></DialogTitle>
        <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-3"><DoneContext value={close}>{open && children()}</DoneContext></div>
      </DialogContent>
    </Dialog>
  );
}

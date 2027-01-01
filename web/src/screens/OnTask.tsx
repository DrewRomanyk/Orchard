import { useEffect, useState, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { Phase, Task } from "../api/types.ts";
import { goesElsewhere, PanelTitle } from "../frame/SidePanel.tsx";
import { Inert } from "../text/Text.tsx";
import { WaitPage } from "../ui/parts.tsx";
import { ofChange, wholeOf, type OneChange } from "../ui/changes.ts";
import { closeThis, swapPanel } from "../ui/route.ts";
import { artifactPanel } from "../ui/tabs.ts";
import { DoneContext, useRead } from "../ui/use.ts";
import { isSent } from "../ui/way.ts";
import { isRunning } from "../ui/words.ts";
import { LinkArtifact } from "./LinkArtifact.tsx";
import { StopNow } from "./Begin.tsx";
import { IntoNew } from "./Belongs.tsx";
import { Arrange, canStart } from "./ByItself.tsx";
import { ChangeWaits } from "./ChangeWaits.tsx";
import { Drop } from "./Drop.tsx";
import { BringItBack, comesBack, GoOn, restOf } from "./LeftOut.tsx";
import { useAccounts } from "./Limit.tsx";
import { Merged, saysMerged } from "./Merged.tsx";
import { Note, takesNotes } from "./Note.tsx";
import { Reopen } from "./Reopen.tsx";
import { Tested } from "./Result.tsx";
import type { TaskView } from "./Task.tsx";

// What one does to a task now and then and has to write or read something for. It stands at the right beside the task, so that
// what the owner writes about stays in sight.

export interface Thing {
  /** For the address, so it stays what it is: `reopen.p12`. */
  key: string;
  /** In the menu. */
  name: string;
  title: string;
  bad?: true;
  /** It goes on elsewhere once it is done, so it does not only close. */
  leads?: true;
  draw: (close: () => void) => ReactNode;
}

type View = Pick<TaskView, "task" | "project" | "projectUnread" | "accounts">;

export const doPanel = (task: string, key: string) => `do.${task}.${key}`;
export const reopenPanel = (task: Task, phase: Phase) => doPanel(task.id, `reopen.${phase.id}`);

/** The tab of each has one word, also once it cannot be done any more. */
export const DOES: Record<string, string> = {
  stop: "Stop", note: "Note", tested: "Tested", itself: "Starts", waits: "Waits", initiative: "Initiative", artifact: "Add", merged: "Merged",
  back: "Bring back", without: "Go on", reopen: "Reopen", drop: "Drop",
};

/** All that can be done now, in the groups of the menu. `phase` is the one that the page is about, or absent for every one. */
export function thingsFor(view: View, phase?: { is: Phase | undefined }): Thing[][] {
  const { project } = view;
  const task: OneChange = view.task;
  const whole = wholeOf(task);
  if (whole.followEnded) return [[], [], []];
  const all = { ...view, task: whole };
  const goes = whole.stage === "open" || whole.stage === "on_its_way";
  const stays = whole.stage !== "dropped";
  // With several changes each thing says which one it is about.
  const of = task.change;
  const its = (key: string) => (of ? `${key}.${of.id}` : key);
  const about = (thing: Thing): Thing => (of ? { ...thing, draw: (close) => <><p className="text-muted-foreground">This is about “<Inert text={of.title} />”.</p>{thing.draw(close)}</> } : thing);
  const noted = task.phaseDetails.find((one) => takesNotes(one, task) && !["done", "left_out"].includes(one.status));
  const without = stays ? restOf(task) : undefined;
  const left = comesBack(task);
  const { publication, edit } = task.design;
  const is = <T,>(there: T | false | undefined, draw: (there: T) => Thing): Thing[] => (there === undefined || there === false ? [] : [draw(there)]);
  return [
    [
      ...task.phaseDetails.filter((one) => goes && isRunning(one)).map((one): Thing => ({ key: `stop.${one.id}`, name: `Stop ${one.name}…`, title: `Stop ${one.name}?`, draw: (close) => <StopNow phase={one} task={task} cancel={close} /> })),
      ...is(noted, (one) => ({ key: its("note"), name: "Leave a note for the worker…", title: `A note for ${one.name}`, draw: () => <Note phase={one} task={task} /> })),
      ...task.phaseDetails.filter((one) => one.status === "result" && one.result && !one.result.decision && (!phase || one.id === phase.is?.id)).map((one): Thing => ({ key: `tested.${one.id}`, name: "Say what you tested yourself…", title: "What you tested yourself", draw: (close) => <Tested phase={one} result={one.result!} reads={!isSent(task)} close={close} /> })),
      ...is(publication && !edit && canStart(whole) && !(task.startsItself?.holds && task.startsItself.phaseIds.length), () => ({ key: "itself", name: "Let phases start by themselves…", title: "Let phases start by themselves", draw: () => <Arrange view={all} /> })),
    ],
    [
      ...is(goes, () => ({ key: "waits", name: "Change what it waits for…", title: "What it waits for", draw: () => <ChangeWaits task={whole} /> })),
      ...is(stays && project, (project) => ({ key: "initiative", name: "New initiative…", title: "New initiative", draw: () => <IntoNew task={whole} project={project} /> })),
      ...is(stays, () => ({ key: "artifact", name: "Add an artifact…", title: "Add an artifact", leads: true, draw: () => <LinkArtifact task={whole} open={(id) => swapPanel(doPanel(task.id, "artifact"), artifactPanel(task.id, id))} /> })),
    ],
    [
      ...[
      ...is(saysMerged(task), () => ({ key: its("merged"), name: "Say whether it is merged…", title: task.plan.flag === undefined ? "Is it merged?" : "Is it merged and on?", draw: () => <Merged task={task} bare /> })),
      ...is(left, (left) => ({ key: its("back"), name: `Bring ${left} back…`, title: `Bring ${left} back?`, draw: () => <BringItBack task={task} left={task.leftOut!} /> })),
      ...is(without, (without) => ({ key: its("without"), name: `Go on without ${without}…`, title: `Go on without ${without}?`, draw: () => <GoOn task={task} rest={task.rest!} /> })),
      ...task.phaseDetails.filter((one) => stays && one.status === "done" && one.result && !one.designs).map((one): Thing => ({ key: `reopen.${one.id}`, name: `Reopen ${one.name}…`, title: `Reopen ${one.name}?`, draw: () => <Reopen phase={one} task={task} resultId={one.result!.id} /> })),
      ].map(about),
      ...is(goes, () => ({ key: "drop", name: "Drop this task…", title: "Drop this task?", bad: true, draw: () => <Drop task={whole} /> })),
    ],
  ];
}

/** What the page says about the lost answer stays. */
function Closes({ close }: { close: () => void }): null {
  useEffect(close, []);
  return null;
}

/** `of` is `t12.reopen.p34`. */
export function DoPanel({ of }: { of: string }) {
  const [, id = "", key = ""] = /^([^.]+)\.(.+)$/.exec(of) ?? [];
  const loaded = useRead(paths.read.task(id));
  const { value: projects, refusal } = useRead(paths.read.projects);
  const accounts = useAccounts().value;
  const close = (all = false) => closeThis(doPanel(id, key), all);
  // Nobody knows whether the owner's own tap happened. If it cannot be done any more after that, it did, or somebody was faster.
  const [unknown, setUnknown] = useState(false);
  const told = (how: "done" | "goes_on" | "unknown") => {
    if (how === "unknown") return setUnknown(true);
    if (how === "goes_on") goesElsewhere();
    close(how === "goes_on");
  };
  return (
    <WaitPage of={loaded} name="task">
      {(task) => {
        const project = projects?.find((one) => one.id === task.projectId);
        const things = (of: Task) => thingsFor({ task: of, project, projectUnread: refusal !== undefined && !projects, accounts }).flat();
        const thing = (task.changes ?? []).flatMap((one) => things(ofChange(task, one.id))).concat(task.changes ? [] : things(task)).find((one) => one.key === key);
        const title = thing?.title ?? "This task";
        return (
          <div data-slot="doing">
            <PanelTitle name={title}><Inert text={title} /></PanelTitle>
            <div className="@container px-5 pt-4 pb-10">
              <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-3">
                {thing ? <DoneContext value={thing.leads ? undefined : told}>{thing.draw(() => close())}</DoneContext>
                  : key === "initiative" && !projects ? <p className="quiet" aria-busy="true">Loading the project…</p>
                  : unknown ? <Closes close={() => close()} />
                  : <p>That cannot be done now. The task went on since.</p>}
              </div>
            </div>
          </div>
        );
      }}
    </WaitPage>
  );
}

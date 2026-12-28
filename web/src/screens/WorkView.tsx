import { useId, useMemo, useRef, type ReactNode } from "react";
import type { Loaded } from "../api/host.ts";
import { read } from "../api/paths.ts";
import type { ArtifactSummary, InboxItem, InitiativeSummary, Project, TaskSummary } from "../api/types.ts";
import { ChevronDown, ChevronRight } from "../components/icons.tsx";
import { Segmented } from "../components/segmented.tsx";
import { Glyph } from "../frame/Glyph.tsx";
import { useLines, type Waiting } from "../frame/lines.ts";
import { PanelLink } from "../frame/SidePanel.tsx";
import { WORK, type Work } from "../frame/Sidebar.tsx";
import { beforeTry, groupColor, groupOf, GROUPS, inWords, live, mergedColor, needing, phaseDot, unseenIn, type Group, type State } from "../frame/state.ts";
import { Agent } from "../talk/Agent.tsx";
import { plain } from "../text/inert.ts";
import { Inert } from "../text/Text.tsx";
import { Wait } from "../ui/parts.tsx";
import { ProjectLine, TaskName } from "../ui/project.tsx";
import { go, href, parse, usePlace } from "../ui/route.ts";
import { useView, type View } from "../ui/settings.ts";
import { useDraft, useKeepPlace, useRead } from "../ui/use.ts";
import { count, isRunning, phaseWord, priorityWord, withoutOf } from "../ui/words.ts";
import { cn } from "cn";
import { Choice } from "./Choices.tsx";
import { DependsView } from "./Depends.tsx";
import { COVERS, Long, News, Now, OnItsWay, saysOf } from "./InShort.tsx";
import { AtNow } from "./OutOfSight.tsx";
import { Bars } from "./Priority.tsx";

// The one view of work. All work, a project and an initiative show it, each with its own tasks. See docs/proposals/calm-pages.md.

/** Around the page that shows it, and on its own ground. What stands last in it with `mt-auto` stays at the bottom of the window. */
export const Page = ({ children }: { children: ReactNode }) => (
  <div className="flex grow flex-col bg-background px-(--gutter) pt-4 font-sans text-base sm:pt-7"><div className="mx-auto flex w-full max-w-(--col-table) flex-1 flex-col gap-4 *:shrink-0">{children}</div></div>
);

const VIEWS: Record<View, string> = { list: "List", graph: "Dependencies", board: "Board" };

/** Stands in the address for the tasks that belong to no initiative. The Host's IDs are no words. */
const NONE = "none";

/** Whose work it is. All work names the project of each task. */
export type Of = { project?: string; initiative?: string };

/** A task as every view shows it. */
export interface Shown {
  task: TaskSummary;
  state: State;
  group: Group;
  about: InboxItem[];
  /** What it needs from the owner, as Home lists it. */
  needs?: Waiting | undefined;
}

/** Each of these tasks as every view shows it. `needs` says what of it Home lists. Undefined until all of it is here. */
export function eachShown({ tasks, states, inbox }: Pick<Work, "tasks" | "states" | "inbox">, needs: (task: string) => Waiting | undefined, which: (task: TaskSummary) => boolean): Shown[] | undefined {
  if (!tasks || !states || !inbox) return undefined;
  const about = Map.groupBy(inbox.items, (item) => item.taskId);
  return tasks.filter(which).map((task) => {
    const its = about.get(task.id) ?? [];
    const state = states.get(task.id)!;
    return { task, state, group: groupOf(state, its), about: its, needs: needs(task.id) };
  });
}

/** What Home lists about a task, by its ID. */
export const needOf = (lines: Waiting[]) => {
  const place = new Map(lines.map((one) => [one.item?.taskId, one] as const).toReversed());
  return (task: string) => place.get(task);
};

export function WorkView({ work, of }: { work: Work; of: Of }) {
  const [view, look] = useView(of.initiative ? `initiative:${of.initiative}` : of.project ? `project:${of.project}` : "work");
  const { path, query } = usePlace();
  const lines = useLines(work);
  const { tasks, states, inbox, projects, initiatives } = work;
  const its = useMemo(() => (initiatives.value ?? (initiatives.refusal && []))?.filter((one) => (of.project === undefined || one.projectId === of.project) && (of.initiative === undefined || one.id === of.initiative)),
    [initiatives, of.project, of.initiative]);
  const asked = query.get("initiative") ?? undefined;
  // Until it is known which there are, it counts as it is.
  const goal = of.initiative ?? (its === undefined || asked === NONE || its.some(({ id }) => id === asked) ? asked : undefined);
  const shown = useMemo(() => {
    if (!projects || !tasks || !states || !inbox || !lines || !its) return undefined;
    const place = new Map(lines.map((one, i) => [one.item?.taskId, i] as const).toReversed());
    const [all, hidden]: [Shown[], Shown[]] = [[], []];
    for (const one of eachShown({ tasks, states, inbox }, needOf(lines), (task) => of.project === undefined || task.projectId === of.project)!) {
      const inGoal = goal === undefined || (partOf(one.task, initiatives.value ?? [])?.id ?? NONE) === goal;
      (inGoal ? all : hidden).push(one);
    }
    const groups = Map.groupBy(all, ({ group }) => group);
    groups.get("needs")?.sort((a, b) => (place.get(a.task.id) ?? lines.length) - (place.get(b.task.id) ?? lines.length));
    for (const one of ["working", "waiting"] as const) groups.get(one)?.sort((a, b) => LEVELS[a.task.priority.level] - LEVELS[b.task.priority.level]);
    // The Host gives the last change first. What was dropped is no news.
    groups.get("done")?.sort((a, b) => Number(a.state === "dropped") - Number(b.state === "dropped"));
    return { groups, all: (Object.keys(GROUPS) as Group[]).flatMap((one) => groups.get(one) ?? []), hidden: hidden.filter(({ group }) => group === "needs").length };
  }, [projects, tasks, states, inbox, lines, its, initiatives, of.project, goal]);
  // What waits for the owner and belongs to no task, such as a list of new tasks.
  const beside = lines?.filter(({ item, project }) => !item && project !== undefined && (of.project === undefined || project.id === of.project)) ?? [];
  const others = beside.filter(({ line, initiative }) => goal === undefined || (line.of === "initiative" ? initiative?.id : NONE) === goal);
  const byProject = of.project === undefined && of.initiative === undefined && (projects?.length ?? 0) > 1;
  const names = byProject ? new Map(projects!.map((project) => [project.id, project])) : undefined;
  // By project, as they are listed. Two can have the same name, and one that is complete is still worth a look.
  const goals = of.initiative === undefined && projects ? projects.flatMap((project) => ordered(its?.filter((one) => one.projectId === project.id) ?? []).map(({ id, name, confirmedAt }) => {
    return { value: id, name, ...(byProject && { project }), ...(confirmedAt !== undefined && { detail: "Complete" }) };
  })) : [];
  const box = useRef<HTMLDivElement>(null);
  useStay(box);
  const artifacts = useRead(shown?.all.some(({ state }) => state === "on_its_way") ? read.artifacts : undefined).value;
  const waits: Loaded<NonNullable<typeof shown>> = shown ? { value: shown } : { ...(work.all.refusal && { refusal: work.all.refusal }) };
  return (
    <div ref={box} className="@container grid grid-cols-[minmax(0,1fr)] content-start gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented aria-label="View" options={VIEWS} value={view} onValueChange={look} />
        {goals.length > 0 && tasks?.length !== 0 && (
          <div className="ml-auto flex min-w-0 items-center">
            {goal !== undefined && goal !== NONE && its?.length ? <a href={href(["initiatives", goal])} className="shrink-0 px-2 text-sm text-primary touch:grid touch:min-h-touch touch:place-content-center">Its page</a> : null}
            <Choice label="Initiative" all="Every initiative" value={goal} options={[...goals, { value: NONE, name: "Without an initiative" }]} onChange={(next) => go(href(path, { initiative: next, panel: query.get("panel") ?? undefined }), { replace: true })} />
          </div>
        )}
        <p role="status" className="sr-only">{shown && count(shown.all.length, "task")}</p>
      </div>
      <Wait of={waits} what="the work">
        {({ groups, all, hidden }) => {
          const more = of.initiative === undefined ? hidden + beside.length - others.length : 0;
          return (
            <>
              {more > 0 && <p><a href={href(path)} className="text-primary touch:inline-flex touch:min-h-touch touch:items-center">{more} more need{more === 1 && "s"} you</a></p>}
              {view !== "list" && others.length > 0 && <Section group="needs" name="Also needs you" many={others.length}>{others.map((one) => <Other key={one.key} one={one} tasks={tasks!} project={names?.get(one.project!.id)} />)}</Section>}
              {all.length + others.length === 0 ? <Nothing filtered={goal !== undefined && of.initiative === undefined} />
                : view === "list" ? <List groups={groups} others={others} names={names} tasks={tasks!} artifacts={artifacts} place={path.join("/")} />
                : view === "board" ? <Board groups={groups} names={names} tasks={tasks!} artifacts={artifacts} />
                : <DependsView shown={all} tasks={tasks!} initiatives={ordered(its ?? [])} projects={(projects ?? []).filter(({ id }) => of.project === undefined || id === of.project)} many={byProject} one={of.initiative !== undefined} />}
            </>
          );
        }}
      </Wait>
    </div>
  );
}

function Nothing({ filtered }: { filtered: boolean }) {
  const { path } = usePlace();
  return filtered ? <p>No task here. <a href={href(path)} className="text-primary">Show every initiative</a></p> : <p className="text-muted-foreground">No tasks yet. A task is one outcome with a design you approve.</p>;
}

const LEVELS = { urgent: 0, high: 1, normal: 2, low: 3 };

const ordered = (all: InitiativeSummary[]) => [...live(all), ...all.filter((one) => one.confirmedAt !== undefined)];
export const partOf = (task: TaskSummary, all: InitiativeSummary[]) => all.find(({ id, projectId }) => id === task.initiativeId && projectId === task.projectId);

/** What the owner was at stays where it is while news come, also when its task went to another group. */
function useStay(box: { current: HTMLDivElement | null }): void {
  const rows = () => [...box.current?.querySelectorAll<HTMLElement>("a[data-task]") ?? []];
  useKeepPlace(
    box,
    (el) => {
      const task = el.getAttribute("data-task");
      return task ? { task, order: rows().map((row) => row.dataset.task!) } : undefined;
    },
    ({ task, order }) => {
      const now = new Map(rows().map((row) => [row.dataset.task!, row]));
      const at = order.indexOf(task);
      for (let far = 0; far < order.length; far++) {
        const row = now.get(order[at + far] ?? "") ?? now.get(order[at - far] ?? "");
        if (row) return row;
      }
      return document.querySelector<HTMLElement>("main h1");
    },
    WORK,
  );
}

const SIGN: Record<Group, State> = { needs: "question", working: "working", waiting: "waiting", done: "done" };

/** How much is over. What was dropped is not done. */
export function overWords(over: Shown[]): string {
  const dropped = over.filter(({ state }) => state === "dropped").length;
  return [...(over.length > dropped ? [`${over.length - dropped} done`] : []), ...(dropped ? [`${dropped} dropped`] : [])].join(", ");
}

/** What is over is one line, and only a tap away. */
function Over({ all, open, turn, children }: { all: Shown[]; open: boolean; turn: () => void; children: ReactNode }) {
  const id = useId();
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <section aria-labelledby={id} className="grid grid-cols-[minmax(0,1fr)]">
      <h2 id={id} className="text-base font-normal tracking-normal">
        <button type="button" aria-expanded={open} onClick={turn} className="flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-sm px-2 text-muted-foreground hover:bg-hover touch:min-h-touch"><Glyph state={SIGN.done} />{overWords(all)}<Chevron className="size-4 shrink-0" /></button>
      </h2>
      {open && <ul className="list-none divide-y divide-border border-y border-border">{children}</ul>}
    </section>
  );
}

function Section({ group, name = GROUPS[group], many, children }: { group: Group; name?: string; many: number; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="grid grid-cols-[minmax(0,1fr)]">
      <h2 id={id} className="flex min-h-8 items-center gap-2 rounded-sm bg-hover px-2 text-base font-semibold tracking-normal">
        <Glyph state={SIGN[group]} /><span className={groupColor[group]}>{name}</span> <span className="font-normal text-muted-foreground">{many}</span>
      </h2>
      <ul className="list-none divide-y divide-border border-b border-border">{children}</ul>
    </section>
  );
}

function List({ groups, others, names, tasks, artifacts, place }: { groups: Map<Group, Shown[]>; others: Waiting[]; names: Map<string, Project> | undefined; tasks: TaskSummary[]; artifacts: ArtifactSummary[] | undefined; place: string }) {
  // Whoever comes back from a task finds the list as they left it.
  const [open, unfold] = useDraft<boolean>(`all done ${place}`);
  return (Object.keys(GROUPS) as Group[]).map((group) => {
    const all = groups.get(group) ?? [];
    const more = group === "needs" ? others : [];
    if (all.length + more.length === 0) return null;
    const rows = () => all.map((one) => <Row key={one.task.id} one={one} tasks={tasks} artifacts={artifacts} project={names?.get(one.task.projectId)} />);
    if (group === "done") return <Over key={group} all={all} open={open === true} turn={() => unfold(open ? undefined : true)}>{open && rows()}</Over>;
    return (
      <Section key={group} group={group} many={all.length + more.length}>
        {more.map((one) => <Other key={one.key} one={one} tasks={tasks} project={names?.get(one.project!.id)} />)}
        {rows()}
      </Section>
    );
  });
}

const ROW = "oneline relative grid min-h-10.5 grid-cols-[1.25rem_minmax(0,1fr)_auto] items-start gap-x-2 px-1.5 py-2.25 hover:bg-hover @xl:grid-cols-[1.25rem_minmax(0,44fr)_minmax(0,56fr)_4rem] @xl:items-center @4xl:grid-cols-[1.25rem_minmax(0,34fr)_minmax(0,40fr)_5.5rem_9rem_4rem]";
const WHAT = "col-span-2 col-start-2 row-start-2 line-clamp-2 wrap-anywhere text-muted-foreground empty:hidden @xl:col-span-1 @xl:col-start-3 @xl:row-start-1 @xl:pr-3 @xl:empty:block";
const SINCE = "col-start-3 row-start-1 text-right text-sm whitespace-nowrap text-muted-foreground @xl:col-start-4 @4xl:col-start-6";

function Row({ one, tasks, artifacts, project }: { one: Shown; tasks: TaskSummary[]; artifacts: ArtifactSummary[] | undefined; project: Project | undefined }) {
  const { task, about, group, needs } = one;
  const { level } = task.priority;
  const since = needs?.line.since ?? about.find(({ section }) => section === "working" || section === "waiting")?.at ?? task.updatedAt;
  return (
    <li title={stepsOf(one).label} className={ROW}>
      <span className="flex h-5 items-center text-muted-foreground"><Bars level={level} /><span className="sr-only">{priorityWord[level]}</span></span>
      <div className="min-w-0">
        <TaskName of={task} /> <a href={href(["tasks", task.id])} data-task={task.id} className={cn(COVERS, group === "done" && "font-medium")}><Inert text={task.title} /></a>
        {project && <ProjectLine of={project} className="text-sm text-muted-foreground" />}
      </div>
      <p className={cn(WHAT, group === "needs" && "text-foreground")}><What one={one} tasks={tasks} artifacts={artifacts} /></p>
      <Dots one={one} className="hidden @4xl:col-start-4 @4xl:flex" />
      <Who one={one} />
      <p className={SINCE}><Long since={since} /></p>
    </li>
  );
}

/** What waits for the owner and is no task. */
function Other({ one, tasks, project }: { one: Waiting; tasks: TaskSummary[]; project: Project | undefined }) {
  const { kind, title, about } = saysOf(one, tasks);
  const { priority, since } = one.line;
  const panel = parse(one.to).query.get("panel");
  return (
    <li className={ROW}>
      <span className="flex h-5 items-center text-muted-foreground"><Bars level={priority} /><span className="sr-only">{priorityWord[priority]}</span></span>
      <div className="min-w-0">
        {panel === null ? <a href={one.to} className={COVERS}>{title}</a> : <PanelLink panel={panel} className={COVERS}>{title}</PanelLink>}
        {project && <ProjectLine of={project} className="text-sm text-muted-foreground" />}
      </div>
      <p className={cn(WHAT, "text-foreground")}>{about ? <>{kind}: {about}</> : kind}</p>
      <p className={SINCE}>{since !== undefined && <Long since={since} />}</p>
    </li>
  );
}

/** Which model it is only its run says. So that is read where one is at work, and elsewhere its sign is enough. */
function Who({ one: { task, state } }: { one: Shown }) {
  const account = useRead(read.accounts).value?.find((one) => one.id === task.agent);
  const run = useRead(account && state === "working" ? read.task(task.id) : undefined).value?.phaseDetails.find((phase) => isRunning(phase))?.run;
  return <p className="hidden min-w-0 truncate text-sm @4xl:col-start-5 @4xl:block">{account && <Agent account={account} of={run?.accountId === account.id ? run : undefined} bare />}</p>;
}

/** The word for each point that somebody waits for, after the name of the other task. */
const UNTIL: Partial<Record<TaskSummary["waits"][number]["until"], string>> = { merged: " is merged", flag_some: " is on for some", flag_everyone: " is on for everybody" };

/** What it is at, beside the name of the group. */
export function What({ one: { task, state, group, about, needs }, tasks, artifacts }: { one: Shown; tasks: TaskSummary[]; artifacts?: ArtifactSummary[] | undefined }): ReactNode {
  if (group === "needs") {
    if (!needs) return inWords(task, state, about);
    const { kind, about: says, standalone } = saysOf(needs, tasks);
    // The row names what comes first on Home. The rest has rows of its own there, so here it is counted.
    const more = about.filter(({ section }) => section === "needs_you").length - 1;
    if (needs.item?.kind === "news") return <News item={needs.item} kind={kind} others={more} />;
    return <>{says ? (standalone ? says : <>{kind}: {says}</>) : kind}{more > 0 && <span className="whitespace-nowrap"> and {count(more, "more thing")}</span>}</>;
  }
  if (state === "on_its_way") return <OnItsWay task={task} artifacts={artifacts} />;
  if (group === "working") {
    if (unseenIn(task, state, about).unseen.length) return <AtNow task={task} state={state} about={about} />;
    const now = about.filter(({ section }) => section === "working" || section === "waiting");
    return now.length > 1 ? <><Now item={now[0]!} /> <span className="whitespace-nowrap">and {count(now.length - 1, "more phase")}</span></> : now[0] && <Now item={now[0]} />;
  }
  if (group === "done") return state === "dropped" ? "Dropped" : <Inert text={withoutOf(task.phases).replace(/^, w/, "W")} />;
  if (about.some(({ section }) => section === "paused")) return "Its project is paused";
  const goesBack = beforeTry(task, about);
  if (goesBack !== undefined) return <Inert text={goesBack} />;
  const [first, ...more] = task.waits.filter((wait, i, all) => all.findIndex(({ on }) => on === wait.on) === i);
  if (!first) return task.phases.some(({ status }) => status === "waits") ? "For news" : null;
  const other = tasks.find(({ id }) => id === first.on)?.title;
  return <>{other === undefined ? "After another task" : <>After “<Inert text={other} />”{UNTIL[first.until]}</>}{more.length > 0 && ` and ${count(more.length, "more task")}`}</>;
}

const DOT = "size-1.75 shrink-0 rounded-full border";

/** What the dots of a task mean, one for each phase and one for the merge. Amber only if the Host says that it needs the owner. */
function stepsOf({ task, state, about }: Shown) {
  const needs = needing(about);
  // A design to approve is about no phase, but nothing begins before it.
  if (needs.has(undefined)) needs.add(task.phases.find(({ status }) => status !== "done")?.id);
  const steps = task.phases.map((phase) => ({
    key: phase.id,
    label: `${plain(phase.name)}: ${beforeTry({ phases: [phase] }, about) ?? phaseWord[phase.status].toLowerCase()}`,
    dot: phaseDot(phase, needs),
  }));
  const all = task.onlyReads ? steps : [...steps, { key: "merged", label: `Merged: ${state === "done" ? "done" : "not yet"}`, dot: mergedColor(state === "done") }];
  return { all, label: all.map((one) => one.label).join(", ") };
}

/** Its row has the same words as a tooltip, because the link that covers the row covers these too. */
export function Dots({ one, className }: { one: Shown; className?: string }) {
  const { all, label } = stepsOf(one);
  return (
    <span role="img" aria-label={label} className={cn("flex h-5 items-center gap-0.75 forced-color-adjust-none", className)}>
      {all.map(({ key, dot }) => <span key={key} className={cn(DOT, dot)} />)}
    </span>
  );
}

/** So much of one column is more than anybody looks through here. The list has all of it. */
const MOST: Record<Group, number> = { needs: 30, working: 30, waiting: 30, done: 10 };

/** Only to look at: what a task is at follows from the work, and nobody drags it. */
function Board({ groups, names, tasks, artifacts }: { groups: Map<Group, Shown[]>; names: Map<string, Project> | undefined; tasks: TaskSummary[]; artifacts: ArtifactSummary[] | undefined }) {
  const id = useId();
  return (
    <div className="relative grid snap-x snap-proximity grid-cols-[repeat(4,minmax(11.5rem,1fr))] items-start gap-3 overflow-x-auto pb-2">
      {(Object.keys(GROUPS) as Group[]).map((group) => {
        const all = groups.get(group) ?? [];
        return (
          <section key={group} aria-labelledby={id + group} className="grid min-h-96 snap-start grid-cols-[minmax(0,1fr)] content-start gap-2 rounded-lg bg-muted p-2">
            <h2 id={id + group} className="px-1.5 pt-1 text-base font-semibold tracking-normal">{GROUPS[group]} <span className="font-normal text-muted-foreground">{all.length}</span></h2>
            <ul className="grid list-none grid-cols-[minmax(0,1fr)] gap-2">
              {all.slice(0, MOST[group]).map((one) => {
                const { level } = one.task.priority;
                return (
                  <li key={one.task.id} title={stepsOf(one).label} className="relative grid gap-1 rounded-md border border-border bg-background px-2.75 py-2.5 text-sm hover:border-input">
                    <a href={href(["tasks", one.task.id])} data-task={one.task.id} className={COVERS}><Inert text={one.task.title} /></a>
                    {names?.has(one.task.projectId) ? <ProjectLine of={names.get(one.task.projectId)!} className="text-xs text-muted-foreground" />
                      : <p className="line-clamp-2 text-xs wrap-anywhere text-muted-foreground empty:hidden"><What one={one} tasks={tasks} artifacts={artifacts} /></p>}
                    <span className="flex items-center justify-between text-muted-foreground"><TaskName of={one.task} /><Dots one={one} className="ml-auto pr-2" /><Bars level={level} /><span className="sr-only">{priorityWord[level]}</span></span>
                  </li>
                );
              })}
            </ul>
            {all.length > MOST[group] && <p className="px-1.5 text-sm text-muted-foreground">{count(all.length - MOST[group], "more task")} in the list</p>}
          </section>
        );
      })}
    </div>
  );
}

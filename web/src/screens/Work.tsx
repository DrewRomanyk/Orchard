import { useId, useMemo, useRef, type ReactNode } from "react";
import { together } from "../api/host.ts";
import type { InboxItem, InitiativeSummary, TaskSummary } from "../api/types.ts";
import { Segmented } from "../components/segmented.tsx";
import { Glyph, Sign } from "../frame/Glyph.tsx";
import { useWork, WORK } from "../frame/Sidebar.tsx";
import { isQuiet, live, needing, phaseColor, type State } from "../frame/state.ts";
import { plain } from "../text/inert.ts";
import { Inert } from "../text/Text.tsx";
import { Title, Wait } from "../ui/parts.tsx";
import { go, href } from "../ui/route.ts";
import { useKeepPlace } from "../ui/use.ts";
import { count, initiativeWord, phaseWord, stateWord } from "../ui/words.ts";
import { Choice, known, projectIn } from "./Choices.tsx";
import { AtNow } from "./OutOfSight.tsx";

const STATES = { all: "All", needs: "Needs you", working: "Under way", waiting: stateWord.waiting, done: stateWord.done };
type Which = keyof typeof STATES;
const GROUPS = { project: "By project", state: "By state" };
type Group = keyof typeof GROUPS;

/**
 * Nothing is left to do for a dropped task either, so it stands with those that are done. What is accepted but not
 * merged is still under way. The own word of each says what it is at.
 */
const placed = (state: State): Exclude<Which, "all"> => (state === "dropped" ? "done" : state === "on_its_way" ? "working" : isQuiet(state) ? state : "needs");
const fits = (which: Which, state: State) => which === "all" || which === placed(state);

/** Stands in the address for the tasks that belong to no initiative. The Host's IDs are no words. */
const NONE = "none";

/** Every task, by project or by what it is at. What is chosen stands in the address, so that Back from a task finds it again. */
export function WorkPage({ params }: { params: URLSearchParams }) {
  const work = useWork();
  const { projects, states, inbox, initiatives } = work;
  const about = useMemo(() => Map.groupBy(inbox?.items ?? [], (item) => item.taskId), [inbox]);
  const which = known(STATES, params.get("state")) ?? "all";
  const group = known(GROUPS, params.get("group")) ?? "project";
  const only = projectIn(projects, params.get("project"));
  // Until it is known which there are, nothing is grouped, or tasks would jump. If they are refused, the projects still say enough.
  const its = useMemo(() => (initiatives.value ?? (initiatives.refusal && []))?.filter((one) => only === undefined || one.projectId === only), [initiatives, only]);
  const asked = params.get("initiative") ?? undefined;
  const goal = its === undefined || asked === NONE || its.some(({ id }) => id === asked) ? asked : undefined;
  const choose = (next: { which?: Which; group?: Group; only?: string | undefined; goal?: string | undefined }) => {
    // An initiative belongs to one project, so another project starts with all of its own.
    const now = { which, group, only, goal: "only" in next ? undefined : goal, ...next };
    go(href(["work"], {
      state: now.which === "all" ? undefined : now.which, group: now.group === "project" ? undefined : now.group, project: now.only, initiative: now.goal,
    }), { replace: true });
  };
  const groups = useMemo((): Tasks[] | undefined => {
    if (!states || !projects || !its) return undefined;
    const from = projects.filter((project) => only === undefined || project.id === only);
    const shown = (tasks: TaskSummary[]) => tasks.filter((task) => fits(which, states.get(task.id)!) && (goal === undefined || (partOf(task, its)?.id ?? NONE) === goal));
    if (group === "project") {
      return from.map((project) => {
        const all = work.of(project.id);
        const tasks = shown(all);
        const mine = its.filter((one) => one.projectId === project.id);
        const byGoal = Map.groupBy(tasks, (task) => partOf(task, mine)?.id);
        const parts = [...live(mine), undefined, ...complete(mine)].map((one) => ({ one, tasks: byGoal.get(one?.id) ?? [] }))
          // One without a task is worth a line only where everything is shown.
          .filter(({ one, tasks }) => tasks.length > 0 || one && which === "all" && one.tasks.length === 0 && (goal ?? one.id) === one.id);
        return {
          key: project.id, name: <Inert text={project.name} />, detail: doneOf(all, states), tasks,
          ...(mine.length > 0 && { parts }),
        };
      });
    }
    const all = shown(from.flatMap((project) => work.of(project.id)));
    return (["needs", "working", "waiting", "done"] as const).map((one) => {
      const tasks = all.filter((task) => fits(one, states.get(task.id)!));
      return { key: one, name: STATES[one], detail: count(tasks.length, "task"), tasks, projects: new Map(from.map((project) => [project.id, project.name])) };
    });
  }, [work, which, group, only, its, goal]);
  // By project, as below. Two can have the same name, and one that is complete is still worth a look.
  const goals = (projects ?? []).flatMap((project) => ordered(its?.filter((one) => one.projectId === project.id) ?? []).map(({ id, name, confirmedAt }) => {
    const where = only === undefined && projects!.length > 1 ? project.name : "";
    const detail = confirmedAt === undefined ? where : where ? `${where}, complete` : "Complete";
    return { value: id, name, ...(detail && { detail }) };
  }));
  const n = groups?.reduce((sum, { tasks }) => sum + tasks.length, 0);
  const box = useRef<HTMLDivElement>(null);
  useKeepPlace(
    box,
    (el) => {
      const task = el.getAttribute("data-task");
      if (!task || !box.current) return undefined;
      const order = [...box.current.querySelectorAll("a[data-task]")].map((row) => row.getAttribute("data-task")!);
      return { task, order };
    },
    ({ task, order }) => {
      const page = box.current;
      if (!page) return undefined;
      const rows = new Map([...page.querySelectorAll<HTMLElement>("a[data-task]")].map((row) => [row.dataset.task!, row]));
      const index = order.indexOf(task);
      for (let distance = 0; distance < order.length; distance++) {
        const next = order[index + distance];
        const previous = order[index - distance];
        const row = (next && rows.get(next)) || (previous && rows.get(previous));
        if (row) return row;
      }
      return page.querySelector<HTMLElement>("h1");
    },
    WORK,
  );
  return (
    <div ref={box} className="grid max-w-7xl grid-cols-[minmax(0,1fr)] content-start gap-3 px-4 pt-5 pb-16 font-sans text-base sm:px-6">
      <Title name="All work" className="font-sans text-xl font-bold tracking-normal">All work</Title>
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
        <Segmented aria-label="Groups" options={GROUPS} value={group} onValueChange={(next) => choose({ group: next })} />
        <Segmented aria-label="What it is at" options={STATES} value={which} onValueChange={(next) => choose({ which: next })} />
        {projects && projects.length > 1 && <Choice label="Project" all="Every project" options={projects.map(({ id, name }) => ({ value: id, name }))} value={only} onChange={(next) => choose({ only: next })} />}
        {goals.length > 0 && work.all.value?.tasks.length !== 0 && <Choice label="Initiative" all="Every initiative" value={goal} onChange={(next) => choose({ goal: next })}
          options={[...goals, { value: NONE, name: "No initiative" }]} />}
        <p role="status" className="text-sm text-muted-foreground">{n !== undefined && count(n, "task")}</p>
      </div>
      <Wait of={together({ all: work.all, its: its ? { value: its } : {} })} what="all work">
        {({ all: { tasks } }) => tasks.length === 0 ? <p>No tasks yet. A task is one outcome with a design you approve.</p>
          : n === 0 && !groups?.some((one) => one.parts?.length) ? <p>None. <a href={href(["work"])} className="text-primary">Show all work</a></p>
          : groups?.map((one) => (one.tasks.length > 0 || (one.parts?.length ?? 0) > 0) && <TaskGroup key={one.key} group={one} states={states!} about={about} asks={work.inbox?.asks ?? []} />)}
      </Wait>
    </div>
  );
}

const complete = (all: InitiativeSummary[]) => all.filter((one) => one.confirmedAt !== undefined);
const ordered = (all: InitiativeSummary[]) => [...live(all), ...complete(all)];
const partOf = (task: TaskSummary, all: InitiativeSummary[]) => all.find(({ id, projectId }) => id === task.initiativeId && projectId === task.projectId);

function doneOf(all: TaskSummary[], states: Map<string, State>): string {
  const many = (one: State) => all.filter((task) => states.get(task.id) === one).length;
  const dropped = many("dropped");
  return `${many("done")} of ${all.length - dropped} done${dropped ? `, ${dropped} dropped` : ""}`;
}

/** One group of tasks. */
interface Tasks {
  key: string;
  name: ReactNode;
  detail: string;
  tasks: TaskSummary[];
  /** The names of the projects, for a group that holds tasks of several. Each row then says its own. */
  projects?: Map<string, string>;
  /** Its initiatives and what belongs to none, if the project has any. */
  parts?: { one: InitiativeSummary | undefined; tasks: TaskSummary[] }[];
}

function TaskGroup({ group: { name, detail, tasks, projects, parts }, states, about, asks }: { group: Tasks; states: Map<string, State>; about: Map<string, InboxItem[]>; asks: string[] }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="pt-2">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h2 id={id} className="font-sans text-lg font-semibold">{name}</h2>
        <p className="text-sm text-muted-foreground">{detail}</p>
      </div>
      {parts ? parts.map(({ one, tasks }) => (
        <section key={one?.id ?? NONE} aria-labelledby={`${id}${one?.id ?? NONE} ${id}`} className="pt-2">
          <div className="flex flex-wrap items-baseline gap-x-3">
            <h3 id={`${id}${one?.id ?? NONE}`} className="font-sans text-base font-semibold">
              {one ? <a href={href(["initiatives", one.id])} className="inline-flex items-center text-foreground underline-offset-2 hover:underline touch:min-h-touch"><Inert text={one.name} /></a> : "No initiative"}
            </h3>
            {one && (asks.includes(one.id) ? <p className="text-sm"><Sign state="complete">{initiativeWord(one)}</Sign></p> : <p className="text-sm text-muted-foreground">{initiativeWord(one)}</p>)}
          </div>
          <Rows tasks={tasks} projects={projects} states={states} about={about} />
        </section>
      )) : <Rows tasks={tasks} projects={projects} states={states} about={about} />}
    </section>
  );
}

function Rows({ tasks, projects, states, about }: { tasks: TaskSummary[]; projects: Map<string, string> | undefined; states: Map<string, State>; about: Map<string, InboxItem[]> }) {
  return tasks.length > 0 && (
    <ul className="list-none divide-y divide-border">
      {tasks.map((task) => <WorkRow key={task.id} task={task} project={projects?.get(task.projectId)} state={states.get(task.id)!} about={about.get(task.id) ?? []} />)}
    </ul>
  );
}

export function WorkRow({ task, project, state, about }: { task: TaskSummary; project: string | undefined; state: State; about: InboxItem[] }) {
  return (
    <li className={`relative grid grid-cols-[1rem_minmax(0,1fr)_auto] items-start gap-x-2.5 px-1 py-2.25 hover:bg-hover lg:gap-x-4 ${project === undefined
      ? "lg:grid-cols-[1rem_minmax(0,1.4fr)_minmax(0,1fr)_auto]" : "lg:grid-cols-[1rem_minmax(0,.7fr)_minmax(0,1.4fr)_minmax(0,1fr)_auto]"}`}>
      <span className="flex h-5 items-center"><Glyph state={state} /></span>
      {project !== undefined && <p className="col-start-2 text-sm leading-5 text-muted-foreground lg:text-foreground"><span className="line-clamp-2"><Inert text={project} /></span></p>}
      <a href={href(["tasks", task.id])} data-task={task.id}
        className="col-start-2 lg:col-start-auto font-semibold text-foreground no-underline outline-none after:absolute after:inset-0 focus-visible:after:rounded-sm focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring focus-visible:after:outline-solid">
        <Inert text={task.title} />
      </a>
      <p className="col-start-2 text-sm text-muted-foreground lg:col-start-auto lg:leading-5"><AtNow task={task} state={state} about={about} /></p>
      <Phases task={task} about={about} />
    </li>
  );
}

/** One piece for each phase. Amber only if the Host says that it needs the owner. */
function Phases({ task, about }: { task: TaskSummary; about: InboxItem[] }) {
  const needs = needing(about);
  const words = task.phases.map((phase) => `${plain(phase.name)}: ${phaseWord[phase.status].toLowerCase()}`).join(", ");
  return (
    <span role="img" aria-label={words} className="col-start-3 row-start-1 flex h-5 w-[min(4.5rem,20vw)] items-center gap-0.5 lg:col-start-auto lg:row-start-auto forced-color-adjust-none">
      {task.phases.map((phase) => (
        <span key={phase.id} className={`h-1.25 flex-1 rounded-[1px] ${phaseColor(phase, needs)}`} />
      ))}
    </span>
  );
}

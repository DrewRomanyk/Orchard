import { useId, useMemo, type ReactNode } from "react";
import type { InboxItem, TaskSummary } from "../api/types.ts";
import { Segmented } from "../components/segmented.tsx";
import { Glyph } from "../frame/Glyph.tsx";
import { useWork } from "../frame/Sidebar.tsx";
import { isQuiet, type State } from "../frame/state.ts";
import { read } from "../api/paths.ts";
import { plain } from "../text/inert.ts";
import { Inert } from "../text/Text.tsx";
import { Title, Wait } from "../ui/parts.tsx";
import { go, href } from "../ui/route.ts";
import { useRead } from "../ui/use.ts";
import { count, list, phaseWord, stateWord } from "../ui/words.ts";
import { Choice, known } from "./Choices.tsx";

const STATES = { all: "All", needs: "Needs you", working: stateWord.working, waiting: stateWord.waiting, done: stateWord.done };
type Which = keyof typeof STATES;
const GROUPS = { project: "By project", state: "By state" };
type Group = keyof typeof GROUPS;

const fits = (which: Which, state: State) => which === "all" || which === (isQuiet(state) ? state : "needs");

/** Every task, by project or by what it is at. What is chosen stands in the address, so that Back from a task finds it again. */
export function WorkPage({ params }: { params: URLSearchParams }) {
  const work = useWork();
  const inbox = useRead(read.inbox).value;
  const about = useMemo(() => Map.groupBy(inbox?.items ?? [], (item) => item.taskId), [inbox]);
  const which = known(STATES, params.get("state")) ?? "all";
  const group = known(GROUPS, params.get("group")) ?? "project";
  const { projects, states } = work;
  const only = projects?.find((project) => project.id === params.get("project"))?.id;
  const choose = (next: { which?: Which; group?: Group; only?: string | undefined }) => {
    const now = { which, group, only, ...next };
    go(href(["work"], { state: now.which === "all" ? undefined : now.which, group: now.group === "project" ? undefined : now.group, project: now.only }), { replace: true });
  };
  const groups = useMemo((): Tasks[] | undefined => {
    if (!states || !projects) return undefined;
    const from = projects.filter((project) => only === undefined || project.id === only);
    const shown = (tasks: TaskSummary[]) => tasks.filter((task) => fits(which, states.get(task.id)!));
    if (group === "project") {
      return from.map((project) => {
        const all = work.of(project.id);
        return { key: project.id, name: <Inert text={project.name} />, detail: `${all.filter((task) => states.get(task.id) === "done").length} of ${all.length} done`, tasks: shown(all) };
      });
    }
    const all = shown(from.flatMap((project) => work.of(project.id)));
    return (["needs", "working", "waiting", "done"] as const).map((one) => {
      const tasks = all.filter((task) => fits(one, states.get(task.id)!));
      return { key: one, name: STATES[one], detail: count(tasks.length, "task"), tasks, projects: new Map(from.map((project) => [project.id, project.name])) };
    });
  }, [work, which, group, only]);
  const n = groups?.reduce((sum, { tasks }) => sum + tasks.length, 0);
  return (
    <div className="grid max-w-7xl grid-cols-[minmax(0,1fr)] content-start gap-3 px-4 pt-5 pb-16 font-sans text-base sm:px-6">
      <Title name="All work" className="font-sans text-xl font-bold tracking-normal">All work</Title>
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
        <Segmented aria-label="Groups" options={GROUPS} value={group} onValueChange={(next) => choose({ group: next })} />
        <Segmented aria-label="What it is at" options={STATES} value={which} onValueChange={(next) => choose({ which: next })} />
        {projects && projects.length > 1 && <Choice label="Project" all="Every project" options={projects.map(({ id, name }) => ({ value: id, name: plain(name) }))} value={only} onChange={(next) => choose({ only: next })} />}
        <p role="status" className="text-sm text-muted-foreground">{n !== undefined && count(n, "task")}</p>
      </div>
      <Wait of={useRead(read.allTasks)} what="all work">
        {(tasks) => tasks.length === 0 ? <p>No tasks yet. A task is one outcome with a design you approve.</p>
          : n === 0 ? <p>None. <a href={href(["work"])} className="text-primary">Show all work</a></p>
          : groups?.map((one) => one.tasks.length > 0 && <TaskGroup key={one.key} group={one} states={states!} about={about} />)}
      </Wait>
    </div>
  );
}

/** One group of tasks. Initiatives would be more of these inside a project. */
interface Tasks {
  key: string;
  name: ReactNode;
  detail: string;
  tasks: TaskSummary[];
  /** The names of the projects, for a group that holds tasks of several. Each row then says its own. */
  projects?: Map<string, string>;
}

function TaskGroup({ group: { name, detail, tasks, projects }, states, about }: { group: Tasks; states: Map<string, State>; about: Map<string, InboxItem[]> }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="pt-2">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h2 id={id} className="font-sans text-lg font-semibold">{name}</h2>
        <p className="text-sm text-muted-foreground">{detail}</p>
      </div>
      <ul className="list-none divide-y divide-border">
        {tasks.map((task) => <WorkRow key={task.id} task={task} project={projects?.get(task.projectId)} state={states.get(task.id)!} about={about.get(task.id) ?? []} />)}
      </ul>
    </section>
  );
}

/** What it is at, in words, and which phase that is about. */
function wordsFor(task: TaskSummary, state: State, about: InboxItem[]): string {
  if (state === "waiting" && about.some((item) => item.kind === "question")) return "The Lead is looking at a question";
  const inside = state === "working" ? task.phases.filter((phase) => phase.status === "working")
    : isQuiet(state) ? [] : task.phases.filter((phase) => about.some((item) => item.kind === state && item.phaseId === phase.id));
  const word = state === "branch" || !inside[0] ? stateWord[state] : phaseWord[inside[0].status];
  return inside.length ? `${list(inside.map((phase) => phase.name))}: ${word.toLowerCase()}` : word;
}

function WorkRow({ task, project, state, about }: { task: TaskSummary; project: string | undefined; state: State; about: InboxItem[] }) {
  return (
    <li className={`relative grid grid-cols-[1rem_minmax(0,1fr)_auto] items-start gap-x-2.5 px-1 py-2.25 hover:bg-hover lg:gap-x-4 ${project === undefined
      ? "lg:grid-cols-[1rem_minmax(0,1.4fr)_minmax(0,1fr)_auto]" : "lg:grid-cols-[1rem_minmax(0,.7fr)_minmax(0,1.4fr)_minmax(0,1fr)_auto]"}`}>
      <span className="flex h-5 items-center"><Glyph state={state} /></span>
      {project !== undefined && <p className="col-start-2 text-sm leading-5 text-muted-foreground lg:text-foreground"><span className="line-clamp-2"><Inert text={project} /></span></p>}
      <a href={href(["tasks", task.id])}
        className="col-start-2 lg:col-start-auto font-semibold text-foreground no-underline outline-none after:absolute after:inset-0 focus-visible:after:rounded-sm focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring focus-visible:after:outline-solid">
        <Inert text={task.title} />
      </a>
      <p className="col-start-2 text-sm text-muted-foreground lg:col-start-auto lg:leading-5"><Inert text={wordsFor(task, state, about)} /></p>
      <Phases task={task} about={about} />
    </li>
  );
}

/** One piece for each phase. Amber only if the Host says that it needs the owner. */
function Phases({ task, about }: { task: TaskSummary; about: InboxItem[] }) {
  const needs = new Set(about.filter((item) => item.section === "needs_you").map((item) => item.phaseId));
  const words = task.phases.map((phase) => `${plain(phase.name)}: ${phaseWord[phase.status].toLowerCase()}`).join(", ");
  return (
    <span role="img" aria-label={words} className="col-start-3 row-start-1 flex h-5 w-[min(4.5rem,20vw)] items-center gap-0.5 lg:col-start-auto lg:row-start-auto forced-color-adjust-none">
      {task.phases.map((phase) => (
        <span key={phase.id} className={`h-1.25 flex-1 rounded-[1px] ${needs.has(phase.id) ? "bg-needs-mark" : phase.status === "done" ? "bg-done" : phase.status === "working" ? "bg-working" : "bg-border"}`} />
      ))}
    </span>
  );
}

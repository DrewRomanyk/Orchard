import { useId, useMemo } from "react";
import type { InboxItem, Project, TaskSummary } from "../api/types.ts";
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

const STATES = { all: "All", needs: "Needs you", working: stateWord.working, waiting: stateWord.waiting, done: stateWord.done };
type Which = keyof typeof STATES;

const fits = (which: Which, state: State) => which === "all" || which === (isQuiet(state) ? state : "needs");

/** Every task, by project. What is chosen stands in the address, so that Back from a task finds it again. */
export function WorkPage({ params }: { params: URLSearchParams }) {
  const work = useWork();
  const inbox = useRead(read.inbox).value;
  const about = useMemo(() => Map.groupBy(inbox?.items ?? [], (item) => item.taskId), [inbox]);
  const asked = params.get("state") ?? "";
  const which = Object.hasOwn(STATES, asked) ? asked as Which : "all";
  const { projects = [], states } = work;
  const only = projects.find((project) => project.id === params.get("project"))?.id;
  const choose = (next: { which?: Which; only?: string }) => {
    const [state, project] = [next.which ?? which, next.only ?? only];
    go(href(["work"], { state: state === "all" ? undefined : state, project: project || undefined }), { replace: true });
  };
  const lists = states && projects.filter((project) => only === undefined || project.id === only).map((project) => {
    const all = work.of(project.id);
    return { project, all, shown: all.filter((task) => fits(which, states.get(task.id)!)) };
  });
  const n = lists?.reduce((sum, { shown }) => sum + shown.length, 0);
  return (
    <div className="grid max-w-7xl grid-cols-[minmax(0,1fr)] content-start gap-3 px-4 pt-5 pb-16 font-sans text-base sm:px-6">
      <Title name="All work" className="font-sans text-xl font-bold tracking-normal">All work</Title>
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
        <Segmented aria-label="What it is at" options={STATES} value={which} onValueChange={(next) => choose({ which: next })} />
        {projects.length > 1 && (
          <select aria-label="Project" value={only ?? ""} onChange={(event) => choose({ only: event.target.value })}
            className="min-h-8.5 w-auto max-w-full min-w-0 cursor-pointer rounded-md border border-input bg-background px-2.5 py-1 font-sans text-base font-semibold text-foreground sm:max-w-64 touch:min-h-11">
            <option value="">Every project</option>
            {projects.map((project) => <option key={project.id} value={project.id}>{plain(project.name)}</option>)}
          </select>
        )}
        <p role="status" className="text-sm text-muted-foreground">{n !== undefined && count(n, "task")}</p>
      </div>
      <Wait of={useRead(read.allTasks)} what="all work">
        {(tasks) => tasks.length === 0 ? <p>No tasks yet. A task is one outcome with a design you approve.</p>
          : n === 0 ? <p>None. <a href={href(["work"])} className="text-primary">Show all work</a></p>
          : lists?.map(({ project, all, shown }) => shown.length > 0 && (
            <ProjectWork key={project.id} project={project} all={all} shown={shown} states={states!} about={about} />
          ))}
      </Wait>
    </div>
  );
}

/** One group of tasks. Initiatives would be more of these inside a project. */
function ProjectWork({ project, all, shown, states, about }: {
  project: Project;
  all: TaskSummary[];
  shown: TaskSummary[];
  states: Map<string, State>;
  about: Map<string, InboxItem[]>;
}) {
  const id = useId();
  const done = all.filter((task) => states.get(task.id) === "done").length;
  return (
    <section aria-labelledby={id} className="pt-2">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h2 id={id} className="font-sans text-lg font-semibold"><Inert text={project.name} /></h2>
        <p className="text-sm text-muted-foreground">{done} of {all.length} done</p>
      </div>
      <ul className="list-none divide-y divide-border">
        {shown.map((task) => <WorkRow key={task.id} task={task} state={states.get(task.id)!} about={about.get(task.id) ?? []} />)}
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

function WorkRow({ task, state, about }: { task: TaskSummary; state: State; about: InboxItem[] }) {
  return (
    <li className="relative grid grid-cols-[1rem_minmax(0,1fr)_auto] items-start gap-x-2.5 px-1 py-2.25 hover:bg-hover lg:grid-cols-[1rem_minmax(0,1.4fr)_minmax(0,1fr)_auto] lg:gap-x-4">
      <span className="flex h-5 items-center"><Glyph state={state} /></span>
      <a href={href(["tasks", task.id])}
        className="font-semibold text-foreground no-underline outline-none after:absolute after:inset-0 focus-visible:after:rounded-sm focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring focus-visible:after:outline-solid">
        <Inert text={task.title} />
      </a>
      <p className="col-start-2 row-start-2 text-sm text-muted-foreground lg:col-start-3 lg:row-start-1 lg:leading-5"><Inert text={wordsFor(task, state, about)} /></p>
      <Phases task={task} about={about} />
    </li>
  );
}

/** One piece for each phase. Amber only if the Host says that it needs the owner. */
function Phases({ task, about }: { task: TaskSummary; about: InboxItem[] }) {
  const needs = new Set(about.filter((item) => item.section === "needs_you").map((item) => item.phaseId));
  const words = task.phases.map((phase) => `${plain(phase.name)}: ${phaseWord[phase.status].toLowerCase()}`).join(", ");
  return (
    <span role="img" aria-label={words} className="flex h-5 w-18 items-center gap-0.5 forced-color-adjust-none">
      {task.phases.map((phase) => (
        <span key={phase.id} className={`h-1.25 flex-1 rounded-[1px] ${needs.has(phase.id) ? "bg-needs-mark" : phase.status === "done" ? "bg-done" : phase.status === "working" ? "bg-working" : "bg-border"}`} />
      ))}
    </span>
  );
}

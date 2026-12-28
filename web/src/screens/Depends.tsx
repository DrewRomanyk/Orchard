import { useId, useMemo } from "react";
import type { InitiativeSummary, Project, TaskSummary } from "../api/types.ts";
import { Glyph } from "../frame/Glyph.tsx";
import { groupEdge, GROUPS } from "../frame/state.ts";
import { Inert } from "../text/Text.tsx";
import { draw, type Placed, type Tie } from "../ui/graph.ts";
import { Summary } from "../ui/parts.tsx";
import { ProjectName, TaskName } from "../ui/project.tsx";
import { href } from "../ui/route.ts";
import { count, list } from "../ui/words.ts";
import { cn } from "cn";
import { COVERS, saysOf } from "./InShort.tsx";
import { Dots, overWords, type Shown } from "./WorkView.tsx";

// What waits for what, from left to right, in an area for each initiative. No styles are allowed here, so the room above
// a card is an empty picture of that height, and the lines are one picture behind the cards.

/** In sixteenths of a rem, so that it all grows with the text. */
const SIZES = { width: 232, height: 80, across: 44, down: 16 };
const rem = (n: number) => `${n / 16}rem`;

interface Line extends Tie {
  /** What it waits for more than for the other task to be done. */
  until?: "merge" | "flag";
  over: boolean;
  /** One end of it is a suggested task that the owner leaves out. */
  faint?: boolean;
}

/** A task that does not exist yet, because the Lead only suggests it. */
export interface Suggestion {
  /** Never the ID of a task. */
  id: string;
  title: string;
  initiativeId: string | undefined;
  /** What it waits for: a task, or another suggestion by its `id`. */
  waits: { from: string; until: TaskSummary["waits"][number]["until"]; reached: boolean }[];
  left: boolean;
  /** Shows what it is about, in its place on the page. */
  look: () => void;
}

/** One line for each other task, as for a task that exists. */
function linesOf(it: Suggestion, all: Map<string, Suggestion>): Line[] {
  return [...Map.groupBy(it.waits, ({ from }) => from)].map(([from, waits]): Line => {
    const open = waits.filter(({ reached }) => !reached);
    return { ...tieOf(from, it.id, open), over: open.length === 0, faint: it.left || all.get(from)?.left === true };
  });
}

/** What of the project belongs in a picture of these: all that hangs together with one of them. */
export function around(suggested: Suggestion[], all: Shown[]): Shown[] {
  const open = all.filter(({ group }) => group !== "done");
  const near = Map.groupBy(open.flatMap(({ task }) => linesTo(task)).filter(({ over }) => !over).flatMap(({ from, to }) => [[from, to], [to, from]] as const), ([one]) => one);
  const found = new Set(suggested.flatMap(({ waits }) => waits.map(({ from }) => from)));
  for (const id of found) for (const [, other] of near.get(id) ?? []) found.add(other);
  return all.filter(({ task }) => found.has(task.id));
}

/** What waits for `task`, or rather for what it waits. One line for each other task, with the last thing that is missing there. */
function linesTo(task: TaskSummary): Line[] {
  const missing = Map.groupBy(task.waits, ({ on }) => on);
  return [
    ...task.followed.map((from) => ({ from, to: task.id, over: true })),
    ...[...missing].map(([from, waits]): Line => {
      return { ...tieOf(from, task.id, waits), over: false };
    }),
  ];
}

function tieOf(from: string, to: string, waits: Pick<TaskSummary["waits"][number], "until">[]): Omit<Line, "over"> {
  const until = waits.some((one) => one.until.startsWith("flag")) ? "flag" : waits.some((one) => one.until === "merged") ? "merge" : undefined;
  return { from, to, ...(until && { until, own: true }) };
}

interface Area { key: string; one: InitiativeSummary | undefined; project: Project; shown: Shown[]; fresh: Suggestion[] }

const NOTHING_NEW: Suggestion[] = [];

export function DependsView({ shown, tasks, initiatives, projects, many, one: alone, suggested = NOTHING_NEW }: {
  shown: Shown[];
  tasks: TaskSummary[];
  /** In the order in which they are drawn. */
  initiatives: InitiativeSummary[];
  projects: Project[];
  /** Each area names its project too. */
  many: boolean;
  /** The page is about this one area, and names it already. */
  one: boolean;
  /** New tasks for the only project here. They stand among the others with a dashed edge. */
  suggested?: Suggestion[];
}) {
  const areas = useMemo(() => {
    // These stand beside the suggestion that waits for them, whatever area they are in.
    const beside = new Set(suggested.flatMap(({ waits }) => waits.filter(({ reached }) => !reached).map(({ from }) => from)));
    const adds = ({ task, group }: Shown) => group !== "done" && (!beside.has(task.id) || task.waits.length > 0);
    const byProject = Map.groupBy(shown, ({ task }) => task.projectId);
    return projects.flatMap((project) => {
      const its = Map.groupBy(byProject.get(project.id) ?? [], ({ task }) => initiatives.find(({ id }) => id === task.initiativeId)?.id);
      const fresh = Map.groupBy(suggested, ({ initiativeId }) => initiatives.find(({ id }) => id === initiativeId)?.id);
      return [...initiatives.filter((one) => one.projectId === project.id), undefined].map((one): Area => ({ key: `${project.id} ${one?.id}`, one, project, shown: its.get(one?.id) ?? [], fresh: fresh.get(one?.id) ?? NOTHING_NEW }));
      // With suggestions the picture is about them, so an area without one is there only for what stands nowhere else.
    }).filter(({ shown, fresh }) => (suggested.length ? fresh.length > 0 || shown.some(adds) : shown.length > 0));
  }, [shown, initiatives, projects, suggested]);
  return <div className="grid grid-cols-[minmax(0,1fr)] gap-4">{areas.map((area) => <AreaOf key={area.key} area={area} tasks={tasks} initiatives={initiatives} many={many} alone={alone} suggested={suggested} />)}</div>;
}

function AreaOf({ area: { one, project, shown, fresh }, tasks, initiatives, many, alone, suggested }: { area: Area; tasks: TaskSummary[]; initiatives: InitiativeSummary[]; many: boolean; alone: boolean; suggested: Suggestion[] }) {
  const id = useId();
  const cards = useMemo(() => new Map(shown.map((one) => [one.task.id, one])), [shown]);
  const others = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks]);
  const news = useMemo(() => new Map(suggested.map((it) => [it.id, it])), [suggested]);
  const { parts, loose, past } = useMemo(() => {
    const open = shown.filter(({ group }) => group !== "done").map(({ task }) => task);
    const isOver = (id: string) => cards.get(id)?.group === "done";
    // Of what is done, only that stays which something open waited for. The rest is a number.
    const ties = [...open.flatMap(linesTo), ...fresh.flatMap((it) => linesOf(it, news))];
    const near = new Set(ties.filter(({ from }) => isOver(from) && cards.get(from)!.state !== "dropped").map(({ from }) => from));
    const old = shown.filter(({ task }) => near.has(task.id)).map(({ task }) => task);
    const drawn = [...open, ...old, ...fresh].map(({ id }) => id);
    const lines = [...ties, ...old.flatMap(linesTo).filter(({ from }) => near.has(from))];
    // What is missing in another area stands here too, or nobody would see why something waits.
    const far = new Set(lines.filter(({ from, over }) => !over && !cards.has(from) && !fresh.some(({ id }) => id === from) && (others.has(from) || news.has(from))).map(({ from }) => from));
    return { ...draw([...far, ...drawn], lines, SIZES), past: shown.filter(({ task, group }) => group === "done" && !near.has(task.id)) };
  }, [shown, fresh, cards, others, news]);
  const card = (at: string) => {
    const [its, it] = [cards.get(at), news.get(at)];
    if (it) return <Suggested key={at} it={it} all={news} tasks={others} here={fresh.includes(it) ? undefined : initiatives.find(({ id }) => id === it.initiativeId)?.name ?? "Without an initiative"} />;
    return its ? <Card key={at} one={its} tasks={others} /> : <Elsewhere key={at} task={others.get(at)!} here={project} initiatives={initiatives} />;
  };
  const inProject = many && <span className="font-normal text-muted-foreground"> <ProjectName of={project} /></span>;
  const links = (
    <ul className="flex list-none flex-wrap gap-x-5 gap-y-1 pt-1 pl-5.5 text-sm">
      {past.map(({ task, state }) => <li key={task.id}><a href={href(["tasks", task.id])} data-task={task.id} className="text-muted-foreground touch:inline-flex touch:min-h-touch touch:items-center"><Inert text={task.title} /></a>{state === "dropped" && ", dropped"}</li>)}
    </ul>
  );
  // Nothing in it is to come, so all of it is one line.
  if (past.length === shown.length && !fresh.length) return (
    <section aria-labelledby={id} className="rounded-lg bg-muted/70 px-4 py-1.5">
      <details>
        <Summary className="font-normal text-muted-foreground"><h2 id={id} className={alone ? "sr-only" : "inline text-base font-semibold tracking-normal"}>{one ? <Inert text={one.name} /> : "Without an initiative"}{inProject}</h2> {overWords(past)}</Summary>
        {one && !alone && <p className="pt-1 pl-5.5 text-sm"><a href={href(["initiatives", one.id])} className="text-primary touch:inline-flex touch:min-h-touch touch:items-center">Its page</a></p>}
        {links}
      </details>
    </section>
  );
  return (
    <section aria-labelledby={id} className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-lg bg-muted/70 px-4 pt-3 pb-4">
      <h2 id={id} className={alone ? "sr-only" : "text-base font-semibold tracking-normal"}>
        {one ? <a href={href(["initiatives", one.id])} className="text-foreground underline-offset-3 hover:underline touch:inline-flex touch:min-h-touch touch:items-center"><Inert text={one.name} /></a> : "Without an initiative"}
        {inProject}
      </h2>
      {parts.length > 0 && <div className="grid grid-cols-[minmax(0,1fr)] gap-5 overflow-x-auto p-px">{parts.map((part, i) => <Part key={i} part={part} card={card} />)}</div>}
      {loose.length > 0 && <ul className="flex list-none flex-wrap gap-4">{loose.map(card)}</ul>}
      {past.length > 0 && (
        <details>
          <Summary className="font-normal text-muted-foreground">{overWords(past)}</Summary>
          {links}
        </details>
      )}
    </section>
  );
}

function Part({ part: { columns, lines, width, height }, card }: { part: Placed<Line>; card: (id: string) => React.ReactNode }) {
  return (
    <div className="relative w-max">
      <svg width={rem(width)} height={rem(height)} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" className="pointer-events-none absolute top-0 left-0 fill-none stroke-input stroke-[1.3]">
        {lines.map(({ tie, path }) => <path key={`${tie.from} ${tie.to}`} d={`${path}m-5-4 5 4-5 4`} data-tie={tie.over ? "over" : tie.until ?? "done"} className={tie.over || tie.faint ? "opacity-40" : tie.until ? "stroke-[1.6]" : "opacity-75"} strokeDasharray={tie.over || !tie.until ? undefined : tie.until === "merge" ? "7 4" : "1.5 4"} strokeLinecap="round" />)}
        {/* Its own edge in the color of what is behind keeps a word readable on its line. */}
        {lines.map(({ tie, x, y }) => tie.until && <text key={`${tie.from} ${tie.to}`} x={x - 2} y={y - 6} textAnchor="middle" className="fill-muted-foreground stroke-muted stroke-[4] text-[11px] font-medium [paint-order:stroke]">{tie.until}</text>)}
      </svg>
      <div role="list" className="relative flex gap-11">
        {columns.map((some, i) => (
          <div key={i} className="w-58">
            {some.map(({ id, y }, j) => {
              const room = y - (j ? some[j - 1]!.y + SIZES.height / 2 : 0) - SIZES.height / 2;
              return <div key={id} className="contents">{room > 0 && <svg width="1" height={rem(room)} aria-hidden="true" className="block" />}{card(id)}</div>;
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

const CARD = "relative flex h-20 w-58 list-none flex-col justify-between rounded-md border px-3 py-2.25 text-sm";
const TITLE = "line-clamp-2 min-w-0 leading-[1.3] touch:min-h-touch";

/** What it needs or holds up, where that is not only another task. */
function short({ task, needs, group }: Shown): string {
  if (task.waitedForBy.length > 0 && group !== "done") return `Blocks ${count(task.waitedForBy.length, "task")}`;
  if (needs) return saysOf(needs, undefined).kind;
  const lines = group === "waiting" ? linesTo(task) : [];
  return lines.some(({ until }) => until === "flag") ? "Waiting for a flag" : lines.some(({ until }) => until === "merge") ? "Waiting for a merge" : "";
}

function Card({ one, tasks }: { one: Shown; tasks: Map<string, TaskSummary> }) {
  const { task, state, group } = one;
  const quiet = group === "done";
  const waits = [...new Set(task.waits.map(({ on }) => tasks.get(on)?.title).filter((title) => title !== undefined))];
  return (
    <div role="listitem" className={cn(CARD, groupEdge(group), !quiet && "bg-background", group !== "needs" && !quiet && "hover:border-input")}>
      <div className="flex justify-between gap-2">
        <a href={href(["tasks", task.id])} data-task={task.id} className={cn(COVERS, TITLE, quiet && "font-medium text-muted-foreground")}><Inert text={task.title} /></a>
        <Glyph state={state} />
      </div>
      <p className="sr-only">{GROUPS[group]}.{waits.length > 0 && <Inert text={` Waiting for ${list(waits.map((title) => `“${title}”`))}.`} />}</p>
      {!quiet && <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground"><span className="truncate"><TaskName of={task} /> {short(one)}</span><Dots one={one} /></div>}
    </div>
  );
}

/** A task that the Lead suggests. `here` is its initiative, where that is not the one around it. */
function Suggested({ it, all, tasks, here }: { it: Suggestion; all: Map<string, Suggestion>; tasks: Map<string, TaskSummary>; here: string | undefined }) {
  const waits = [...new Set(it.waits.filter(({ reached }) => !reached).map(({ from }) => (all.get(from) ?? tasks.get(from))?.title).filter((title) => title !== undefined))];
  return (
    <div role="listitem" data-suggested={it.left ? "left" : ""} className={cn(CARD, "border-dashed", it.left ? "border-input bg-muted" : "border-primary bg-accent hover:border-foreground")}>
      <button type="button" onClick={it.look} className={cn(COVERS, TITLE, "cursor-pointer text-left", it.left && "font-medium text-muted-foreground")}><Inert text={it.title} /></button>
      <p className="truncate text-xs text-muted-foreground [&_*]:whitespace-nowrap">{it.left ? "Left out" : "Suggested"}{here !== undefined && <>, <Inert text={here} /></>}<span className="sr-only">.{waits.length > 0 && <Inert text={` Waiting for ${list(waits.map((title) => `“${title}”`))}.`} />}</span></p>
    </div>
  );
}

/** A task of another area for which something here waits. */
function Elsewhere({ task, here, initiatives }: { task: TaskSummary; here: Project; initiatives: InitiativeSummary[] }) {
  const its = initiatives.find(({ id }) => id === task.initiativeId);
  return (
    <div role="listitem" className={cn(CARD, "border-dashed border-input hover:border-foreground")}>
      <a href={href(["tasks", task.id])} data-task={task.id} className={cn(COVERS, TITLE, "font-medium")}><Inert text={task.title} /></a>
      <p className="truncate text-xs text-muted-foreground [&_*]:whitespace-nowrap">{its ? <Inert text={its.name} /> : task.projectId === here.id ? "Without an initiative" : "In another project"}</p>
    </div>
  );
}

import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { together } from "../api/host.ts";
import { WISH_IN } from "../api/kept.ts";
import { read } from "../api/paths.ts";
import type { InitiativeSummary, Project, TaskSummary, Thread } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { ArrowLeft, ArrowRight, ChevronDown, ChevronRight, Gear, Home, List, Plus, Search as SearchIcon, Sidebar as SidebarIcon, Talk } from "../components/icons.tsx";
import { Inert, OneLine } from "../text/Text.tsx";
import { Shortly } from "../ui/parts.tsx";
import { href, NEEDS_YOU, NEW, promptAt, step, usePlace } from "../ui/route.ts";
import { choose, useSettings } from "../ui/settings.ts";
import { useDraft, useKeepPlace, useRead, useWide } from "../ui/use.ts";
import { count, stateWord, threadWord } from "../ui/words.ts";
import { cn } from "cn";
import { Demo } from "./Demo.tsx";
import { Glyph, LeadSign, leadTitle, Logo, NeedsNumber, NewAnswer, ThreadGlyph } from "./Glyph.tsx";
import { New } from "./New.tsx";
import { SEARCH_KEYS, SIDEBAR_KEYS } from "./Search.tsx";
import { PanelLink, useLeadOpen } from "./SidePanel.tsx";
import { homeOf, isQuiet, leadIs, live, QUIET, statesOf, threadGroup, type LeadIs, type State, type ThreadGroup } from "./state.ts";
import { ProjectLine } from "../ui/project.tsx";
import { menuOf, MoreAbout } from "../ui/more.tsx";

/** Where the owner is, as far as the sidebar knows it. */
export interface Here {
  page: string;
  project?: string | undefined;
  task?: string | undefined;
  initiative?: string | undefined;
  thread?: string | undefined;
}

/** Which lists of quiet tasks and of threads are unfolded. It outlives the drawer, and ends with the session. */
export type Folds = [open: ReadonlySet<string>, set: (key: string, open: boolean) => void];

export function useFolds(): Folds {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  return [open, (key, on) => setOpen((was) => {
    const next = new Set(was);
    if (on) next.add(key);
    else next.delete(key);
    return next;
  })];
}

/** What `useWork` reads. */
export const WORK = [read.projects, read.allTasks, read.inbox, read.initiatives, read.threads];

/** What the frame and the lists of work rest on. Each part is there as soon as it is known, and `all` once everything is. */
export function useWork() {
  const [projects, tasks, inbox, initiatives] = [useRead(read.projects), useRead(read.allTasks), useRead(read.inbox), useRead(read.initiatives)];
  const talks = useRead(read.threads);
  const [wishIn] = useDraft<string>(WISH_IN);
  return useMemo(() => {
    // If they are refused, the projects still have their place.
    const threads = talks.value ?? (talks.refusal && []);
    const states = tasks.value && inbox.value && statesOf(tasks.value, inbox.value.items);
    // If they are refused, each task stands under its project.
    const groups = initiatives.value ?? (initiatives.refusal && []);
    const homes = states && tasks.value && new Map(tasks.value.map((task) => [task.id, homeOf(task, states.get(task.id)!, groups)]));
    const listed = homes && Map.groupBy(tasks.value!, (task) => homes.get(task.id));
    const byProject = Map.groupBy(tasks.value ?? [], (task) => task.projectId);
    return {
      projects: projects.value, tasks: tasks.value, inbox: inbox.value, states, all: together({ projects, tasks, inbox }),
      /** An initiative that asks whether it is complete, a Lead that only the owner starts, its list of new tasks, a draft, a thread and a plugin that waits belong to no task. */
      needs: inbox.value && inbox.value.items.filter((item) => item.section === "needs_you").length + inbox.value.asks.length + inbox.value.leads.length + inbox.value.proposals.length + inbox.value.drafts.length + inbox.value.threads.length + inbox.value.plugins + inbox.value.kinds.length,
      /** The project for which the owner wrote a new task that they have not sent. */
      wishIn,
      initiatives, threads, noThreads: talks.value === undefined && talks.refusal !== undefined,
      of: (project: string) => byProject.get(project) ?? [],
      /** The place of each task in the sidebar, and what is listed at a place. */
      homes, at: (home: string) => listed?.get(home) ?? [],
      /** Whether these places are final. Until then only what needs the owner has one, under its project. */
      placed: homes !== undefined && groups !== undefined,
      /** Whether the task is of an initiative that the list does not have yet, as right after it was made. */
      early: (id: string | undefined) => {
        const of = tasks.value?.find((task) => task.id === id)?.initiativeId;
        return of !== undefined && initiatives.value !== undefined && !initiatives.value.some((one) => one.id === of);
      },
    };
  }, [projects, tasks, inbox, initiatives, talks, wishIn]);
}
export type Work = ReturnType<typeof useWork>;

/** The project the owner is in. */
const projectOf = ({ projects, tasks, initiatives }: Work, here: Here): string | undefined => {
  const near = here.project ?? tasks?.find((task) => task.id === here.task)?.projectId ?? initiatives.value?.find((one) => one.id === here.initiative)?.projectId;
  return projects?.find((project) => project.id === near)?.id;
};

/** That project, or else the one for which the owner began to write, or the first one whose Lead can begin. Without any it is a new one. Until it is known where the owner is, there is none, or a task would begin in another project. */
export const newTaskIn = (work: Work, here: Here): string | undefined => {
  const { tasks, all, initiatives } = work;
  const open = (here.task !== undefined && !tasks && !all.refusal) || (here.initiative !== undefined && !initiatives.value && !initiatives.refusal);
  if (open || !work.projects) return undefined;
  const begun = work.wishIn === NEW || work.projects.some(({ id }) => id === work.wishIn) ? work.wishIn : undefined;
  return projectOf(work, here) ?? begun ?? (work.projects.find(({ lead, paused }) => lead && !paused) ?? work.projects[0])?.id ?? NEW;
};

const ROW = "flex min-h-8.25 w-full items-center gap-2.25 rounded-md border border-transparent px-2 py-0.5 text-foreground no-underline hover:bg-border/50 focus-visible:-outline-offset-2 aria-[current]:border-border aria-[current]:bg-background aria-[current]:font-semibold aria-[current]:text-primary touch:min-h-touch";

const BESIDE_MORE = "w-auto min-w-0 flex-1";
const MORE = "min-h-8.25 w-8 shrink-0 touch:min-h-touch touch:w-touch";

/** Names a part of the sidebar. */
const Caption = ({ id, children }: { id: string; children: ReactNode }) => <p id={id} className="px-2 pt-3 pb-1 text-xs font-semibold text-muted-foreground">{children}</p>;

/** The pages of the sidebar that belong to no project, in both of its forms. */
const PLACES = [
  { name: "Home", to: NEEDS_YOU, icon: Home, pages: ["home"] },
  { name: "All work", to: href(["work"]), icon: List, pages: ["work"] },
];
const SETTINGS = { name: "Settings", to: href(["settings"]), icon: Gear, pages: ["settings"] };

const Fold = ({ folded, onFold }: { folded: boolean; onFold: () => void }) => {
  const what = folded ? "Show the sidebar" : "Hide the sidebar";
  return <Button id="fold" variant="ghost" size="icon" aria-label={what} title={`${what} (${SIDEBAR_KEYS})`} aria-keyshortcuts="Meta+B Control+B" onClick={onFold}><SidebarIcon /></Button>;
};

/** What stays of the sidebar while it is folded. */
export function Rail({ work, here, onSearch, onFold }: { work: Work; here: Here; onSearch: () => void; onFold: () => void }) {
  const row = ({ name, to, icon: Icon, pages }: typeof SETTINGS) => {
    const needs = to === NEEDS_YOU && work.needs ? work.needs : undefined;
    return (
      <a key={name} href={to} title={name} aria-label={needs ? `${name}, ${needs}` : name} aria-current={pages.includes(here.page) ? "page" : undefined}
        className="relative grid size-8 place-items-center rounded-md border border-transparent text-foreground hover:bg-border/50 aria-[current]:border-border aria-[current]:bg-background touch:size-touch">
        <Icon className="size-4" />{needs && <NeedsNumber n={needs} className="absolute -top-1.5 left-4" />}
      </a>
    );
  };
  return (
    <nav aria-label="Orchard" className="flex h-full flex-col items-center gap-1.5 bg-muted pt-2.25 pb-2 font-sans text-base text-foreground">
      <Fold folded onFold={onFold} />
      <Button variant="ghost" size="icon" onClick={onSearch} aria-label="Search" title={`Search (${SEARCH_KEYS})`} aria-keyshortcuts="Meta+K Control+K"><SearchIcon /></Button>
      <New target={newTaskIn(work, here)} look="ghost" side="right" />
      {PLACES.map(row)}
      <Button variant="ghost" size="icon" aria-label="Threads" title="Threads" onClick={onFold} className={cn((here.thread !== undefined || here.page === "new-thread") && "border-border bg-background")}><Talk /></Button>
      <div className="mt-auto">{row(SETTINGS)}</div>
    </nav>
  );
}

/** Without `onFold` it stands in a drawer, which closes by itself. */
export function Sidebar({ work, here, folds, onSearch, onFold }: { work: Work; here: Here; folds: Folds; onSearch: () => void; onFold?: () => void }) {
  const { projects, states, needs, homes, placed, at: listed } = work;
  const folded = useSettings().folded ?? [];
  const initiatives = work.initiatives.value ?? [];
  const open = here.task === undefined ? undefined : states?.get(here.task);
  const box = useRef<HTMLDivElement>(null);
  const home = here.task === undefined ? undefined : homes?.get(here.task);
  const fold = open && isQuiet(open) && home !== undefined && !work.early(here.task) ? home : undefined;
  // What has no row of its own any more is marked at its project.
  const over = initiatives.find((one) => one.id === here.initiative && (one.confirmedAt !== undefined || folded.includes(one.projectId)))?.projectId
    ?? (homes && (home === undefined || work.tasks?.some((task) => task.id === here.task && folded.includes(task.projectId))) ? work.tasks?.find((task) => task.id === here.task)?.projectId : undefined);
  const [, setFold] = folds;

  // What is open is unfolded under its own state and in sight, whichever page it was opened from. Only when
  // it opens or changes its state: afterwards the owner may fold it and look elsewhere. Each part of the list that
  // arrives pushes the rest down, so it is brought into sight after each.
  const parts = [projects, homes, placed, work.threads].filter(Boolean).length;
  const at = `${parts} ${here.page} ${here.project ?? here.task ?? here.initiative ?? here.thread ?? ""} ${open ?? ""} ${home ?? ""}`;
  const bring = useRef(false);
  useLayoutEffect(() => {
    bring.current = true;
    if (fold) setFold(fold, true);
  }, [at]);
  useLayoutEffect(() => {
    const list = box.current;
    const row = list?.querySelector("a[aria-current]");
    if (!bring.current || !list || !row) return;
    bring.current = false;
    const [around, inside] = [list.getBoundingClientRect(), row.getBoundingClientRect()];
    if (inside.top < around.top + 44) list.scrollTop -= around.top + 44 - inside.top;
    else if (inside.bottom > around.bottom - 14) list.scrollTop += inside.bottom - around.bottom + 14;
  });

  useKeepPlace(
    box,
    (el) => {
      const task = el.getAttribute("data-task");
      const thread = el.getAttribute("data-thread");
      if (thread) return { thread };
      if (!task) return undefined;
      const row = work.tasks?.find((one) => one.id === task);
      return row && { task, project: row.projectId, initiative: row.initiativeId };
    },
    ({ task, project, initiative, thread }: { task?: string; project?: string; initiative?: string | undefined; thread?: string }) => {
      const list = box.current;
      if (!list) return undefined;
      if (thread !== undefined) {
        const one = work.threads?.find((each) => each.id === thread);
        const place = one && threadGroup(one, work.inbox?.threads);
        return [...list.querySelectorAll<HTMLElement>("a[data-thread]")].find((el) => el.dataset.thread === thread)
          ?? [...list.querySelectorAll<HTMLElement>("button[data-fold]")].find((el) => el.dataset.fold === `threads ${place}`);
      }
      if (task === undefined) return undefined;
      const row = [...list.querySelectorAll<HTMLElement>("a[data-task]")].find((el) => el.getAttribute("data-task") === task);
      if (row) return row;
      const place = homes?.get(task);
      const state = states?.get(task);
      if (place !== undefined && state !== undefined && isQuiet(state)) {
        const button = [...list.querySelectorAll<HTMLElement>("button[data-fold]")].find((el) => el.getAttribute("data-fold") === place);
        if (button) return button;
      }
      const current = work.tasks?.find((one) => one.id === task);
      const goal = current ? current.initiativeId : initiative;
      if (goal) {
        const link = [...list.querySelectorAll<HTMLElement>("a[data-initiative]")].find((el) => el.dataset.initiative === goal);
        if (link) return link;
      }
      const of = current?.projectId ?? project;
      return [...list.querySelectorAll<HTMLElement>("a[data-project]")].find((el) => el.getAttribute("data-project") === of);
    },
    WORK,
  );

  const near = projectOf(work, here);
  const needsIn = (project: string) => {
    const own = live(initiatives).filter(({ projectId }) => projectId === project);
    return states && [project, ...own.map(({ id }) => id)].flatMap(listed).filter(({ id }) => !isQuiet(states.get(id)!)).length + own.filter(({ id }) => work.inbox?.asks.includes(id)).length;
  };
  const row = ({ name, to, icon: Icon, pages }: typeof SETTINGS) => (
    <a key={name} href={to} aria-current={pages.includes(here.page) ? "page" : undefined} className={ROW}>
      <Icon className="size-4 shrink-0 text-muted-foreground" />{name}{to === NEEDS_YOU && needs ? <NeedsNumber n={needs} className="ml-auto" /> : null}
    </a>
  );
  return (
    <nav aria-label="Orchard" className="flex h-full flex-col bg-muted font-sans text-base text-foreground">
      <div className="flex items-center gap-0.5 pt-2.25 pr-2.5 pb-2 pl-3">
        <a href={NEEDS_YOU} className="mr-auto flex min-h-8 items-center gap-2.25 rounded-sm pr-2 text-[1rem] font-bold tracking-tight text-foreground no-underline touch:min-h-touch"><Logo />Orchard</a>
        <Steps />
        {onFold && <Fold folded={false} onFold={onFold} />}
      </div>
      <div className="flex gap-1.5 px-2.5 pb-1.5">
        <Button variant="outline" onClick={onSearch} aria-keyshortcuts="Meta+K Control+K" className="min-w-0 flex-1 justify-start gap-2 border-border px-2.5 text-base font-normal text-muted-foreground">
          <SearchIcon />Search<kbd aria-hidden="true" className="ml-auto font-sans text-xs">{SEARCH_KEYS}</kbd>
        </Button>
        <New target={newTaskIn(work, here)} />
      </div>
      <div className="px-2 pb-2">{PLACES.map(row)}</div>
      <div ref={box} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-3" data-slot="projects">
        {/* Not before the threads, which would push them down. */}
        {work.threads && <Threads all={work.threads} unread={work.noThreads} needs={work.inbox?.threads} here={here} folds={folds} />}
        {projects !== undefined && work.threads && projects.length > 0 && (
          <>
            <Caption id="in-projects">Projects</Caption>
            <ul aria-labelledby="in-projects" className="list-none">
              {projects.map((one) => (
                <li key={one.id}>
                  <ProjectRow project={one} lead={leadIs(work, one.id)} needs={needsIn(one.id)} near={one.id === near} current={here.project === one.id && here.page === "projects" ? "page" : over === one.id ? "true" : undefined} />
                  {states && homes && !folded.includes(one.id) && (
                    <div className="ml-4 border-l border-border pl-1">
                      <Tasks of={one.id} name={one.name} tasks={listed(one.id)} states={states} here={here.task} folds={folds} />
                      <Initiatives all={live(initiatives).filter(({ projectId }) => projectId === one.id)} work={work} states={states} here={here} folds={folds} />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
        {projects?.length === 0 && work.threads && <a href={promptAt(NEW)} className={cn(ROW, "mt-3")}><Plus className="size-4 shrink-0" />New project</a>}
      </div>
      <div className="flex flex-wrap items-center border-t border-border p-2">
        <div className="min-w-max flex-1">{row(SETTINGS)}</div>
        {!onFold && <Demo className="hidden max-[17rem]:flex" />}
      </div>
    </nav>
  );
}

/** Since when it is the owner's turn. */
const since = ({ at, back }: Thread) => Math.max(Date.parse(at), back === undefined ? 0 : Date.parse(back));

/** So many stand in sight at once, or the projects below would be pushed out of it. */
const RECENT = 5;
/** So many of a group that the owner unfolds. */
const FEW = 10;

const GROUPS = [["working", "Working"], ["waiting", "Waiting"], ["snoozed", "Snoozed"], ["settled", "Settled"]] as const;

/**
 * The talks that belong to no project. Where it is the owner's turn they stand first, without a heading. Of these the
 * newest are in sight, and any whose message waits or that is back from a snooze. The rest says if there is something new in
 * it. The others are folded under what they are at, and one that is open there stays in sight below its heading.
 */
function Threads({ all, unread, needs, here, folds }: { all: Thread[]; unread: boolean; needs?: readonly string[] | undefined; here: Here; folds: Folds }) {
  const at = (place: ThreadGroup) => all.filter((one) => threadGroup(one, needs) === place);
  const fresh = here.page === "new-thread";
  return (
    <section aria-labelledby="in-threads">
      <div className="flex items-end justify-between">
        <Caption id="in-threads">Threads</Caption>
        {all.length > 0 && <a href={href(["threads", "new"])} aria-label="New thread" title="New thread" aria-current={fresh ? "page" : undefined} className={cn(ROW, "min-h-7 w-auto px-1.5 text-muted-foreground touch:min-w-touch touch:justify-center")}><Plus className="size-4" /></a>}
      </div>
      {all.length === 0 && <a href={href(["threads", "new"])} aria-current={fresh ? "page" : undefined} className={ROW}><Plus className="size-4 shrink-0" />New thread</a>}
      {unread && <p className="px-2 py-1 text-sm text-muted-foreground">Your threads could not be read.</p>}
      <SomeThreads of="threads" all={at("yours").toSorted((a, b) => since(b) - since(a))} most={RECENT} here={here} folds={folds} needs={needs} />
      {GROUPS.map(([place, name]) => <ThreadFold key={place} place={place} name={name} all={at(place)} here={here} folds={folds} needs={needs} />)}
    </section>
  );
}

function ThreadFold({ place, name, all, here, folds, needs }: { place: Exclude<ThreadGroup, "yours">; name: string; all: Thread[]; here: Here; folds: Folds; needs?: readonly string[] | undefined }) {
  const [open, setOpen] = folds;
  const key = `threads ${place}`;
  const expanded = open.has(key);
  const Chevron = expanded ? ChevronDown : ChevronRight;
  // Whatever comes back first stands first.
  const sorted = place === "snoozed" ? all.toSorted((a, b) => (a.until ?? "").localeCompare(b.until ?? "")) : all;
  const fresh = (place === "working" || place === "waiting") && all.some(({ unread }) => unread);
  return all.length > 0 && (
    <>
      <button type="button" data-fold={key} aria-expanded={expanded} onClick={() => setOpen(key, !expanded)} className={cn(ROW, "cursor-pointer text-sm text-muted-foreground")}>
        <Chevron className="size-4 shrink-0" />{name}
        {fresh && !expanded && <><NewAnswer /><span className="sr-only">, with a new answer</span></>}
        <span className="ml-auto text-xs"><span className="sr-only">, </span>{all.length}</span>
      </button>
      <SomeThreads of={key} all={expanded ? sorted : sorted.filter(({ id }) => id === here.thread)} most={FEW} here={here} folds={folds} name={name} needs={needs} />
    </>
  );
}

function SomeThreads({ of, all, most, here, folds: [open, setOpen], name, needs }: { of: string; all: Thread[]; most: number; here: Here; folds: Folds; name?: string; needs?: readonly string[] | undefined }) {
  const key = `${of} more`;
  const expanded = open.has(key);
  const first = all.filter((one, i) => i < most || one.id === here.thread || one.waits !== undefined || needs?.includes(one.id) || one.back !== undefined);
  // A row that says "1 more thread" would take the place of the thread itself.
  const shown = expanded || all.length === first.length + 1 ? all : first;
  const rest = all.filter((one) => !shown.includes(one));
  return all.length > 0 && (
    <>
      <ul aria-label={name ?? "Your turn"} className={cn("list-none", name !== undefined && "ml-4 border-l border-border pl-1")}>
        {shown.map((one) => {
          const word = needs?.includes(one.id) && one.waits === undefined ? "Needs you" : threadWord(one);
          return (
            <li key={one.id} className="flex">
              <a href={href(["threads", one.id])} data-thread={one.id} {...menuOf(`thread.${one.id}`)} aria-current={here.thread === one.id ? "page" : undefined} className={cn(ROW, BESIDE_MORE)}>
                <ThreadGlyph thread={one} needs={needs} />
                <OneLine text={one.begins} className={cn("flex-1", (one.unread || one.back) && "font-bold")} />
                {word !== undefined && <span className="sr-only">, {word.toLowerCase()}</span>}
                {one.until !== undefined && <span className="shrink-0 text-xs font-normal text-muted-foreground"><span className="sr-only">, back at </span><Shortly at={one.until} /></span>}
              </a>
              <MoreAbout about={`thread.${one.id}`} name={one.begins} className={MORE} />
            </li>
          );
        })}
      </ul>
      {(rest.length > 0 || expanded && all.length > first.length + 1) && (
        <button type="button" data-fold={key} aria-expanded={expanded} onClick={() => setOpen(key, !expanded)} className={cn(ROW, "cursor-pointer pl-8 text-xs text-muted-foreground")}>
          {expanded ? "Show fewer" : count(rest.length, "more thread")}
          {name === undefined && rest.some(({ unread }) => unread) && <><NewAnswer /><span className="sr-only">, with a new answer</span></>}
          {name !== undefined && <span className="sr-only">, {name.toLowerCase()}</span>}
        </button>
      )}
    </>
  );
}

/** Each with its tasks below it. What belongs to none stands above them, under the project itself. */
function Initiatives({ all, work, states, here, folds }: { all: InitiativeSummary[]; work: Work; states: Map<string, State>; here: Here; folds: Folds }) {
  return all.length > 0 && (
    <ul className="list-none">
      {all.map(({ id, name }) => {
        const tasks = work.at(id);
        const asks = work.inbox?.asks.includes(id) ?? false;
        const done = tasks.filter(({ stage }) => stage === "done").length;
        return (
          <li key={id} className="pt-1">
            <div className="flex">
              <a data-initiative={id} {...menuOf(`initiative.${id}`)} href={href(["initiatives", id])} aria-current={here.initiative === id ? "page" : undefined} className={cn(ROW, BESIDE_MORE, "font-semibold")}>
                <span className="grid min-w-0 flex-1 leading-tight">
                  <OneLine text={name} />
                  {!asks && tasks.length > 0 && <span className="truncate text-xs font-normal text-muted-foreground">{done} of {count(tasks.length, "task")} done</span>}
                </span>
                {asks && <><span className="sr-only">, ready to complete</span><Glyph state="complete" /></>}
              </a>
              <MoreAbout about={`initiative.${id}`} name={name} className={MORE} />
            </div>
            <Tasks of={id} name={name} tasks={tasks} states={states} here={here.task} folds={folds} />
          </li>
        );
      })}
    </ul>
  );
}

/** Where the owner is `near`, the project's Lead is one tap away, beside whatever is open. A folded one still says how many of its tasks and initiatives need them. */
function ProjectRow({ project, lead, needs, near, current }: { project: Project; lead: LeadIs; needs: number | undefined; near: boolean; current: "page" | "true" | undefined }) {
  const folded = useSettings().folded ?? [];
  const shut = folded.includes(project.id);
  const leadOpen = useLeadOpen(project.id);
  const Chevron = shut ? ChevronRight : ChevronDown;
  return (
    <div className="flex">
      <a href={href(["projects", project.id])} data-project={project.id} {...menuOf(`project.${project.id}`)} aria-current={current} className={cn(ROW, "min-w-0 flex-1 font-semibold")}>
        <ProjectLine of={project} className="flex-1" />
        {shut && needs ? <><span className="sr-only">, needs you: </span><NeedsNumber n={needs} /></> : null}
        {project.paused && <span className="text-xs font-normal text-muted-foreground"><span className="sr-only">, </span>Paused</span>}
      </a>
      {near && project.lead && <PanelLink panel={`lead.${project.id}`} open={leadOpen} title={leadTitle(lead)} className={cn(ROW, "w-auto shrink-0 gap-1 px-1.75 text-muted-foreground touch:min-w-touch touch:justify-center")}><Talk className="size-4" /><span className="sr-only">Ask the Lead</span><LeadSign is={lead} /></PanelLink>}
      <MoreAbout about={`project.${project.id}`} name={project.name} className={MORE} />
      <button type="button" aria-expanded={!shut} aria-label={`Tasks of ${project.name}`} title={shut ? "Unfold" : "Fold"} onClick={() => choose({ folded: shut ? folded.filter((id) => id !== project.id) : [...folded, project.id] })}
        className={cn(ROW, "w-auto shrink-0 cursor-pointer px-1.5 text-muted-foreground touch:min-w-touch touch:justify-center")}><Chevron className="size-4" /></button>
    </div>
  );
}

/** The tasks of one group. Those that need the owner are always listed. The rest unfold from one "N more" row, with counts by state in its tooltip and what is at work in sight. A single one stands there itself, in the place that this row would take. */
function Tasks({ of, name, tasks, states, here, folds: [open, setOpen] }: {
  of: string;
  name: string;
  tasks: TaskSummary[];
  states: Map<string, State>;
  here: string | undefined;
  folds: Folds;
}) {
  const line = (task: TaskSummary) => {
    const state = states.get(task.id)!;
    return (
      <li key={task.id} className="flex">
        <a href={href(["tasks", task.id])} data-task={task.id} {...menuOf(`task.${task.id}`)} aria-current={here === task.id ? "page" : undefined} className={cn(ROW, BESIDE_MORE)}>
          <Glyph state={state} />
          <OneLine text={task.title} className="flex-1" /><span className="sr-only">, {stateWord[state].toLowerCase()}</span>
        </a>
        <MoreAbout about={`task.${task.id}`} name={task.title} className={MORE} />
      </li>
    );
  };
  const quiet = QUIET.map((state) => ({ state, list: tasks.filter((task) => states.get(task.id) === state) })).filter(({ list }) => list.length);
  const all = quiet.flatMap(({ list }) => list);
  const rest = all.length > 1 ? all : [];
  const listed = [...tasks.filter((task) => !isQuiet(states.get(task.id)!)), ...(all.length === 1 ? all : [])];
  const working = rest.filter((task) => states.get(task.id) === "working").length;
  const expanded = open.has(of);
  const breakdown = quiet.map(({ state, list }) => `${list.length} ${stateWord[state].toLowerCase()}`).join(", ");
  return (
    <>
      {listed.length > 0 && <ul className="list-none">{listed.map(line)}</ul>}
      {rest.length > 0 && expanded && <ul aria-label="More tasks" className="list-none">{rest.map(line)}</ul>}
      {rest.length > 0 && (
        <button type="button" data-fold={of} aria-expanded={expanded} title={breakdown}
          aria-current={!expanded && rest.some((task) => task.id === here) ? "true" : undefined}
          onClick={() => setOpen(of, !expanded)}
          className={cn(ROW, "cursor-pointer pl-8 text-xs text-muted-foreground")}>
          <span>{expanded ? "Show fewer" : `${count(rest.length, "more task")}${working ? ` · ${working} working` : ""}`}<span className="sr-only"> of <Inert text={name} /></span></span>
        </button>
      )}
    </>
  );
}

/** In a browser its own buttons do this. */
function Steps() {
  usePlace();
  return useWide("(display-mode: browser)") ? null : (
    <>
      <Button variant="ghost" size="icon" aria-label="Back" title="Back" disabled={!step.canBack()} focusableWhenDisabled onClick={step.back} className="data-disabled:border-transparent data-disabled:opacity-50"><ArrowLeft /></Button>
      <Button variant="ghost" size="icon" aria-label="Forward" title="Forward" disabled={!step.canForward()} focusableWhenDisabled onClick={step.forward} className="data-disabled:border-transparent data-disabled:opacity-50"><ArrowRight /></Button>
    </>
  );
}

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Loaded } from "../api/host.ts";
import * as paths from "../api/paths.ts";
import type { AcceptProposal, Answer, Inbox, InboxItem, Project, Proposal, ResultDecision, SortInbox, Sorted, Task, TaskSummary } from "../api/types.ts";
import { Button, buttonVariants } from "../components/button.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "../components/dropdown-menu.tsx";
import { ChevronDown, ChevronRight } from "../components/icons.tsx";
import { Glyph, NeedsNumber, Sign } from "../frame/Glyph.tsx";
import { beginWalk, keepPlaces, useLines, type Waiting } from "../frame/lines.ts";
import { PanelLink } from "../frame/SidePanel.tsx";
import { useWork, type Work } from "../frame/Sidebar.tsx";
import type { State } from "../frame/state.ts";
import { plain } from "../text/inert.ts";
import { Inert, LeadFace } from "../text/Text.tsx";
import { updateWords } from "../ui/kinds.ts";
import { Act, Place, Quote, Title, Wait } from "../ui/parts.tsx";
import { href, parse } from "../ui/route.ts";
import { useClock } from "../ui/settings.ts";
import { useShown } from "../ui/shown.ts";
import { useChange, useDraft, useMinute, useRead } from "../ui/use.ts";
import { count, howLong, priorityWord, short } from "../ui/words.ts";
import { cn } from "cn";
import { Ask } from "./Ask.tsx";
import { approved, designChanged, worker, workerChanged } from "./facts.ts";
import { KindsWait } from "./Kinds.tsx";
import { PausedThere } from "./Pause.tsx";
import { Holding } from "./Plugins.tsx";
import { Bars, Level } from "./Priority.tsx";
import { questionChanged, wording } from "./Question.tsx";
import { inRow, ownPriority, plainList, plainResult, reasoned, suggested, TITLES } from "./quick.ts";
import { checksChanged, onlyPassed } from "./Result.tsx";

// One field for what should be done, then what needs the owner, then what is being worked on. See docs/proposals/calm-pages.md.

export function HomePage() {
  const work = useWork();
  const lines = useLines(work);
  const inbox = work.inbox;
  const answered = inbox?.items.filter((item) => item.kind === "lead_answered").length ?? 0;
  return (
    <div className="min-h-dvh bg-background px-4 pt-4 pb-16 font-sans text-base sm:px-8 sm:pt-7">
      <div className="@container mx-auto grid max-w-288 grid-cols-[minmax(0,1fr)] content-start gap-7">
        <Title name="Home" className="sr-only">Home</Title>
        {work.projects?.length ? <Field projects={work.projects} /> : null}
        <NeedsYou work={work} lines={lines} />
        <AtWork work={work} />
        {answered > 0 && (
          <a href={href(["answers"])} className="group flex items-center gap-x-2.5 px-1.5 py-1 text-sm text-muted-foreground no-underline touch:min-h-touch">
            <LeadFace asks={false} /><span>The Lead answered {count(answered, "question")} for you. <span className="font-semibold text-primary group-hover:underline">Look through {answered === 1 ? "it" : "them"}</span></span>
          </a>
        )}
        <PausedThere projects={work.projects} only={undefined} />
      </div>
    </div>
  );
}

function Field({ projects }: { projects: Project[] }) {
  const [chosen, choose] = useDraft<string>("home project");
  // Where something can be sent at once, unless the owner chose another one.
  const project = projects.find(({ id }) => id === chosen) ?? projects.find(({ lead, paused }) => lead && !paused) ?? projects.find(({ lead }) => lead) ?? projects[0]!;
  return <Ask project={project} projects={projects} pick={choose} home />;
}

const HEADING = "text-[1.0625rem] font-semibold tracking-normal";

const SORTED: Record<Sorted, string> = { blocking: "What blocks others first", priority: "By priority", oldest: "Oldest first" };

function Order({ sorted }: { sorted: Sorted }) {
  const change = useChange();
  return (
    <div className="ml-auto grid min-w-0 justify-items-end">
      <DropdownMenu>
        <DropdownMenuTrigger aria-label={`Order: ${SORTED[sorted]}`} render={<Button variant="ghost" size="sm" className="text-muted-foreground touch:min-h-touch" />}>{SORTED[sorted]}<ChevronDown /></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuRadioGroup value={sorted} disabled={change.busy} onValueChange={(next: Sorted) => {
            if (next !== sorted) void change.send<Inbox, SortInbox>(`${paths.read.inbox}/sorted`, { sorted: next }, { say: SORTED[next], shows: paths.read.inbox });
          }}>
            {(Object.keys(SORTED) as Sorted[]).map((one) => <DropdownMenuRadioItem key={one} value={one}>{SORTED[one]}</DropdownMenuRadioItem>)}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <Place id={change.place} />
    </div>
  );
}

/** A row that the owner decided stays where it is and says how, until they come back. `said` is absent while nobody knows the answer. */
interface Taken { one: Waiting; said?: string }

/** What a row's own buttons need: the row `holds` still from the tap on, and `says` what became of it. */
export interface Decides {
  hold: () => void;
  says: (said: string) => void;
  /** After the answer. Without one that counts, the row is like any other again. */
  over: () => void;
  focus: string;
}

function NeedsYou({ work, lines }: { work: Work; lines: Waiting[] | undefined }) {
  const [taken, take] = useState<ReadonlyMap<string, Taken>>(new Map());
  const now = useMemo(() => new Map(lines?.map((one) => {
    // What was decided keeps its row. If the same thing asks again meanwhile, that is a row of its own.
    let { key } = one;
    for (let was = taken.get(key); was?.said !== undefined && was.one.line.since !== one.line.since; was = taken.get(key)) key += " again";
    return [key, one];
  })), [lines, taken]);
  const last = useRef<string[]>([]);
  const order = keepPlaces(last.current, [...now.keys()], new Set(taken.keys()));
  useEffect(() => { last.current = order; });
  const left = order.filter((key) => taken.get(key)?.said === undefined);
  const { inbox, projects } = work;
  const above = (inbox?.plugins ?? 0) + (inbox?.kinds.length ?? 0);
  // The Host's inbox is enough to name all of it.
  const here: Loaded<unknown> = lines ? { value: lines } : work.all;
  const none = lines !== undefined && order.length + above === 0;
  const set = (key: string, change: (was: Taken | undefined) => Taken | undefined) => take((all) => {
    const next = new Map(all);
    const one = change(all.get(key));
    if (one) next.set(key, one);
    else next.delete(key);
    return next;
  });
  return (
    <section aria-labelledby="needs" className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <div className="flex min-h-8 flex-wrap items-center gap-2">
        <h2 id="needs" className={HEADING}>{none ? "Nothing needs you" : "Needs you"}</h2>
        {left.length + above > 0 && <span data-slot="many"><NeedsNumber n={left.length + above} /></span>}
        {inbox && order.length > 1 && <Order sorted={inbox.sorted} />}
      </div>
      <div className="grid gap-2 empty:hidden">
        <Holding many={inbox?.plugins ?? 0} />
        <KindsWait ids={inbox?.kinds ?? []} />
      </div>
      <Wait of={here} what="what needs you">
        {() => order.length > 0 ? (
          <Table framed name="Needs you" heads={["Kind", "Task", "Project", "Urgency", "Since", "Your decision"]}>
            {order.map((key) => {
              const one = taken.get(key)?.one ?? now.get(key)!;
              return <Row key={key} id={idOf(key)} one={one} said={taken.get(key)?.said} tasks={work.tasks} open={() => beginWalk(left.map((key) => (taken.get(key)?.one ?? now.get(key)!).key), one.key, one.to)} decides={{
                hold: () => set(key, () => ({ one })),
                says: (said) => set(key, () => ({ one, said })),
                over: () => set(key, (was) => (was?.said === undefined ? undefined : was)),
                focus: idOf(key),
              }} />;
            })}
          </Table>
        ) : projects?.length === 0 && <p>Nothing here yet. <a href={href(["projects", "new"])} className="text-primary">Add a project</a>, a git repository on this computer.</p>}
      </Wait>
    </section>
  );
}

const idOf = (key: string) => `needs-${key.replaceAll(" ", "-")}`;

const WIDE = "@4xl:grid-cols-[6.5rem_minmax(0,5fr)_5rem_4.75rem_3.25rem_minmax(6rem,2fr)]";

/** Some browsers forget that something is a table once it is laid out another way, so the roles say it again. What needs the owner is the one table with a frame and heads. */
function Table({ name, heads, framed = false, children }: { name: string; heads: string[]; framed?: boolean; children: ReactNode }) {
  return (
    <table role="table" aria-label={name} className={cn("block text-left", framed ? "border-y border-border @xl:overflow-hidden @xl:rounded-lg @xl:border-x" : "border-b border-border")}>
      <thead role="rowgroup" className={cn("sr-only", framed && "@4xl:not-sr-only @4xl:block")}>
        <tr role="row" className={cn(framed && "gap-x-3 bg-hover px-4 py-1.75 text-xs text-muted-foreground @4xl:grid", framed && WIDE)}>
          {heads.map((head, i) => <th key={head} role="columnheader" scope="col" className="p-0 font-medium">{i === heads.length - 1 && framed ? <span className="sr-only">{head}</span> : head}</th>)}
        </tr>
      </thead>
      <tbody role="rowgroup" className="block">{children}</tbody>
    </table>
  );
}

/** A line that somebody wrote never begins a new one, so none can look like Orchard's own. */
const ROW = "oneline relative grid items-center gap-x-3 border-t border-border hover:bg-hover has-aria-[current]:bg-accent";
const COVERS = "font-semibold text-foreground no-underline outline-none after:absolute after:inset-0 focus-visible:after:rounded-sm focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring focus-visible:after:outline-solid";

/** What the owner is asked for, in one word, and the words of the row. */
interface Says { kind: string; state: State | "complete"; title: ReactNode; about?: ReactNode }

const KIND: Partial<Record<InboxItem["kind"], string>> = {
  question: "Question", result: "Result", approve_design: "Design", start: "Start", continue: "Continue", stopped: "Stopped", unseen: "Not seen", branch: "Branch", pull_request: "Pull request", wish: "Pull request", action: "To send", news: "Updates",
};

function saysOf({ line, item, list: waits, thread, draft, initiative }: Waiting, tasks: TaskSummary[] | undefined): Says {
  if (item) {
    const task = tasks?.find((one) => one.id === item.taskId);
    const phase = task?.phases.find((one) => one.id === item.phaseId)?.name;
    const name = phase === undefined ? "the next phase" : phase;
    // Until its task is here, the Host's own line stands there.
    const title = <Inert text={task?.title ?? (item.kind === "question" ? item.detail : item.kind === "news" ? updateWords(item.title) : item.title)} />;
    const about = item.kind === "question" || item.kind === "action" ? <Inert text={item.title} />
      : item.kind === "news" ? <Inert text={updateWords(item.title)} />
      : item.kind === "result" ? <Inert text={item.detail} />
      : item.kind === "approve_design" ? "Read it and approve it"
      : item.kind === "branch" ? <>The result of <Inert text={name} /> is not in your repository</>
      : item.kind === "pull_request" ? "It stopped halfway"
      : item.kind === "wish" ? "Decide whether it is opened"
      : item.kind === "unseen" ? <>Orchard cannot see the worker of <Inert text={name} /></>
      : item.kind === "stopped" ? <><Inert text={name} /> stopped{item.detail && <>. <Inert text={item.detail} /></>}</>
      : item.kind === "continue" ? <>Continue <Inert text={name} /></> : <>Start <Inert text={name} /></>;
    return { kind: KIND[item.kind] ?? "Task", state: item.kind as State, title, about };
  }
  if (line.of === "initiative") return { kind: "Initiative", state: "complete", title: <Inert text={initiative?.name ?? "An initiative"} />, about: "Is it complete?" };
  if (waits) return { kind: "New tasks", state: "approve_design", title: "New tasks from the Lead" };
  if (line.of === "lead") return { kind: "Lead", state: "start", title: "Your message to the Lead waits", about: "It needs your tap to start" };
  if (line.of === "thread") return { kind: "Thread", state: "start", title: <Inert text={thread?.begins ?? "A thread"} />, about: "Your message waits for an agent" };
  return { kind: "Draft", state: "approve_design", title: <Inert text={draft?.title ?? "A draft of a task"} />, about: draft && <>Written by <Inert text={draft.tool} /></> };
}

/** The whole row is the link, so this is no second one. A phone has no room for it. */
const OPENS = <span aria-hidden="true" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "border-border")}>Open<ChevronRight /></span>;

/** All of a row opens what it is about, except for its own buttons. */
function Row({ id, one, said, tasks, open, decides }: { id: string; one: Waiting; said: string | undefined; tasks: TaskSummary[] | undefined; open: () => void; decides: Decides }) {
  const { line, to, item, project, list: waits } = one;
  const { kind, state, title, about } = saysOf(one, tasks);
  const panel = parse(to).query.get("panel");
  const words = <><span className="sr-only">{kind}: </span>{title}</>;
  const draw = (about: ReactNode, buttons: ReactNode) => (
    <tr role="row" className={cn(ROW, "grid-cols-[minmax(0,1fr)_auto_3.5rem] gap-y-0.5 py-2.75 first:border-t-0 @xl:px-3.5 @4xl:min-h-17 @4xl:gap-y-0 @4xl:px-4 @4xl:py-2 @4xl:first:border-t", WIDE)}>
      <td role="cell" className="p-0"><Sign state={said === undefined ? state : "done"}><span aria-hidden="true">{said === undefined ? kind : "Decided"}</span></Sign></td>
      <td role="cell" className="col-span-full row-start-2 p-0 @xl:col-span-1 @4xl:row-start-auto">
        <p>{panel === null ? <a id={id} href={to} onClick={open} className={COVERS}>{words}</a> : <PanelLink id={id} panel={panel} onClick={open} className={COVERS}>{words}</PanelLink>}</p>
        <div className="text-sm text-muted-foreground">{said === undefined ? about : <p role="status" className="font-semibold text-foreground"><Inert text={said} /></p>}</div>
      </td>
      <td role="cell" className="hidden truncate p-0 text-sm text-muted-foreground @4xl:block">{project && <Inert text={project.name} />}</td>
      <td role="cell" className="col-start-2 row-start-1 flex items-center justify-self-end gap-x-1.75 p-0 @4xl:flex-wrap text-sm text-muted-foreground @4xl:col-start-auto @4xl:row-start-auto @4xl:justify-self-start">
        <Bars level={line.priority} /><span className="sr-only">{priorityWord[line.priority]}</span>
        {line.holdsUp > 0 && <span>Blocks {count(line.holdsUp, "task")}</span>}
      </td>
      <td role="cell" className="col-start-3 row-start-1 p-0 text-right text-sm whitespace-nowrap text-muted-foreground @4xl:col-start-auto @4xl:row-start-auto @4xl:text-left">{line.since !== undefined && <Long since={line.since} />}</td>
      <td role="cell" className={cn("p-0 empty:hidden @xl:col-span-2 @xl:row-start-2 @xl:justify-self-end @4xl:col-span-1 @4xl:row-start-auto @4xl:empty:block", buttons === OPENS ? "hidden @xl:block" : "col-span-full row-start-3 pt-1.5 @xl:pt-0")}>
        {said === undefined && buttons}
      </td>
    </tr>
  );
  const plainly = <p className="line-clamp-2">{about}</p>;
  if (item?.kind === "question" || item?.kind === "result") {
    return <OfTask item={item} project={project} decides={decides} plainly={plainly} draw={draw} />;
  }
  if (waits) return <OfList message={waits.message} projectId={waits.projectId} project={project} decides={decides} plainly={plainly} draw={draw} />;
  return draw(plainly, OPENS);
}

/** Counts on by itself, and the exact time is a second look away. */
function Long({ since }: { since: string }) {
  const now = useMinute();
  const clock = useClock();
  return <time dateTime={since} title={clock(since)}>{howLong(since, now)}</time>;
}

/** The row draws what it says and offers. `plainly` is what it says while its decision is not short enough to be made there. */
interface Draws { decides: Decides; plainly: ReactNode; draw: (about: ReactNode, buttons: ReactNode) => ReactNode }

/** A question or a result. Until all that it rests on is here, or if it needs more words, the row only opens it. */
function OfTask({ item, project, decides, plainly, draw }: Draws & { item: InboxItem; project: Project | undefined }) {
  const task = useRead(paths.read.task(item.taskId)).value;
  const phase = task?.phaseDetails.find(({ id }) => id === item.phaseId);
  const request = task?.requests.find(({ id }) => id === item.requestId);
  const result = phase?.result;
  const asks = task && phase && request && inRow(request, task) ? request : undefined;
  const ready = task && phase && result && plainResult(phase, task, project) ? result : undefined;
  const answer = useChange();
  const receiver = phase && worker(phase);
  const question = useShown(asks && receiver && { question: { id: asks.id, ...wording(asks) }, receiver }, { question: questionChanged, receiver: workerChanged });
  const accept = useChange();
  const checks = phase?.checks.map(({ name, state, attempt }) => ({ name, state, attempt })) ?? [];
  const decision = useShown(ready && task && {
    result: { id: ready.id, commit: ready.commit, publication: ready.publication, summary: ready.summary }, design: approved(task), checks,
  }, {
    result: "the result", design: designChanged, checks: (was, now) => (onlyPassed(was, now) ? undefined : checksChanged(was, now)),
  });
  if (asks && task) {
    const [best, why] = [suggested(asks), reasoned(asks)];
    const options = best ? [best, ...asks.options.filter((one) => one !== best)] : asks.options;
    const send = (was: NonNullable<typeof question.facts>, option: (typeof options)[number]) => {
      decides.hold();
      void answer.send<Task, Answer>(`${paths.request(was.question.id)}/answer`, { version: was.question.version, publication: was.question.publication, responseId: option.responseId, ...was.receiver }, {
        say: `Answered: ${plain(option.label)}`, shows: paths.read.task(task.id), focus: decides.focus, done: () => decides.says(`“${option.label}”`),
      }).then(decides.over);
    };
    const [first, ...others] = options.map((option) => ({ name: <><Inert text={option.label} />{option === best && <span className="sr-only">, suggested</span>}</>, ...(option === best && { look: "first" as const }), onAct: (was: NonNullable<typeof question.facts>) => send(was, option) }));
    return draw(
      <>
        <p><span className="text-foreground"><Inert text={asks.ask} /></span> <Quote text={asks.situation} /></p>
        {asks.leadNote !== undefined && <p>The Lead says: <Quote text={asks.leadNote} /></p>}
        {asks.ownerBecause !== undefined && <p><Inert text={asks.ownerBecause} /></p>}
        {options.map(({ responseId, label, consequence }) => consequence && <p key={responseId}><b className="font-semibold"><Inert text={label} />:</b> <Inert text={consequence} /></p>)}
        {why !== undefined && <p>The worker suggests: <Quote text={why} /></p>}
        <p>If nobody answers: <Quote text={asks.safeDefault} /></p>
      </>,
      <Above><Act size="sm" about={decides.focus} change={answer} shown={question} {...first!} also={others}>{first!.name}</Act></Above>,
    );
  }
  if (ready && task && phase) {
    return draw(
      <><p><Inert text={ready.summary} /></p><p className="font-semibold text-done">{phase.checks.length === 1 ? "The check passed" : `All ${phase.checks.length} checks passed`}</p></>,
      <Above><Act size="sm" about={decides.focus} change={accept} shown={decision} title={`Commit ${short(ready.commit)}`} onAct={(was) => {
        decides.hold();
        void accept.send<Task, ResultDecision>(`${paths.phase(phase.id)}/result`, { resultId: was.result.id, commit: was.result.commit, publication: was.result.publication, checks: was.checks, decision: "accept" }, {
          say: "Accepted", shows: paths.read.task(task.id), focus: decides.focus, done: () => decides.says("Accepted"),
        }).then(decides.over);
      }}>Accept</Act></Above>,
    );
  }
  // What was refused may have changed so much that it is only opened now. The reason stays in the row.
  return draw(<>{plainly}<Place id={answer.place} /><Place id={accept.place} /></>, OPENS);
}

function OfList({ projectId, project, message, decides, plainly, draw }: Draws & { projectId: string; project: Project | undefined; message: number | undefined }) {
  const found = useRead(paths.read.proposals(projectId)).value?.find((one) => one.state === "open" && one.message?.n === message);
  const change = useChange();
  const shown = useShown(found && { list: { number: found.number, tasks: found.tasks }, base: found.base, flags: found.flags }, {
    list: "the list", base: "the base branch of the project", flags: "the flag of a task that this list waits for",
  });
  if (!found) return draw(plainly, OPENS);
  const { tasks } = found;
  const drawn = tasks.length > TITLES ? tasks.slice(0, TITLES - 1) : tasks;
  const titles = (
    <ul className="list-none pl-0!">
      {drawn.map((line) => {
        const priority = ownPriority(line, project);
        return <li key={line.key} className="flex flex-wrap items-center gap-x-2.5"><Quote text={line.title} />{priority && <Level level={priority} />}</li>;
      })}
      {drawn.length < tasks.length && <li>and {tasks.length - drawn.length} more</li>}
    </ul>
  );
  if (!plainList(found)) return draw(<>{titles}<Place id={change.place} /></>, OPENS);
  const many = tasks.length;
  return draw(
    titles,
    <Above><Act size="sm" about={decides.focus} change={change} shown={shown} title="Their designs stay drafts, and nothing starts" onAct={(was) => {
      decides.hold();
      void change.send<Proposal[], AcceptProposal>(`${paths.project(projectId)}/proposals/accept`, { proposal: was.list.number, base: was.base, flags: was.flags, starts: [] }, {
        say: `${count(many, "task")} created`, shows: paths.read.proposals(projectId), focus: decides.focus, done: () => decides.says(`${count(many, "task")} created`),
      }).then(decides.over);
    }}>{many === 1 ? "Accept it" : `Accept all ${many}`}</Act></Above>,
  );
}

/** Stands above the link that covers the row, so that its own buttons can be used. */
const Above = ({ children }: { children: ReactNode }) => <div className="relative z-1 inline-grid max-w-full text-left @xl:justify-items-end @xl:[&_.act>div]:justify-end">{children}</div>;

const RUNS = "grid-cols-[1rem_minmax(0,1fr)_auto] px-1.5 py-2.75 @xl:min-h-10.5 @xl:py-2.25 @xl:grid-cols-[1rem_minmax(0,44fr)_minmax(0,56fr)_4rem] @4xl:grid-cols-[1rem_minmax(0,34fr)_minmax(0,42fr)_9rem_4rem]";

/** Everything that somebody does right now, also a question or a result that the Lead looks at. */
function AtWork({ work: { inbox, tasks } }: { work: Work }) {
  const items = inbox?.items.filter(({ section, kind }) => section === "working" || section === "waiting" && (kind === "question" || kind === "result")) ?? [];
  if (!items.length) return null;
  return (
    <section aria-labelledby="at-work" className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <div className="flex min-h-8 items-center gap-2"><h2 id="at-work" className={HEADING}>Being worked on</h2><span className="text-sm text-muted-foreground">{items.length}</span></div>
      <Table name="Being worked on" heads={["State", "Task", "What happens now", "Who", "Since"]}>
        {items.map((item) => <Running key={item.id} item={item} title={tasks?.find((one) => one.id === item.taskId)?.title ?? item.title} />)}
      </Table>
    </section>
  );
}

function Running({ item, title }: { item: InboxItem; title: string }) {
  const lead = item.section === "waiting";
  const { step } = item;
  return (
    <tr role="row" className={cn(ROW, RUNS)}>
      <td role="cell" className="flex p-0"><Glyph state="working" /></td>
      <td role="cell" className="p-0"><a href={href(["tasks", item.taskId], { phase: item.phaseId })} className={COVERS}><Inert text={title} /></a></td>
      <td role="cell" className="col-start-2 row-start-2 p-0 text-muted-foreground @xl:col-start-auto @xl:row-start-auto"><p className="line-clamp-1 wrap-anywhere">
        {lead ? <>The Lead looks at its {item.kind}</>
          : !step ? "Begins"
          : step.kind === "ran" ? <>Runs <Inert text={step.text} /></> : step.kind === "edited" ? <>Changes <Inert text={step.text} /></> : <><Inert text={item.detail.replace(/^On /, "")} />: <Quote text={step.text} /></>}
      </p></td>
      <td role="cell" className="hidden truncate p-0 text-sm text-muted-foreground @4xl:block">{!lead && <Inert text={item.detail} />}</td>
      <td role="cell" className="col-start-3 row-start-1 p-0 text-right text-sm whitespace-nowrap text-muted-foreground @xl:col-start-auto @xl:row-start-auto"><Long since={item.at} /></td>
    </tr>
  );
}

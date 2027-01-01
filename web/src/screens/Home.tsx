import { PublishedBefore } from "./TaskAccess.tsx";
import { ofStep } from "../ui/changes.ts";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Loaded } from "../api/host.ts";
import * as paths from "../api/paths.ts";
import type { AcceptProposal, ArtifactSummary, Inbox, InboxItem, Phase, PhaseResult, Project, Proposal, ResultDecision, SortInbox, Sorted, Task, TaskSummary } from "../api/types.ts";
import { Button, buttonVariants } from "../components/button.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "../components/dropdown-menu.tsx";
import { ChevronDown, ChevronRight } from "../components/icons.tsx";
import { Glyph, NeedsNumber, Sign } from "../frame/Glyph.tsx";
import { beginWalk, keepPlaces, useLines, type Waiting } from "../frame/lines.ts";
import { acceptedByChecks, AcceptedSteps } from "./ChecksAccept.tsx";
import { RowLink } from "./RowLink.tsx";
import { useWork, type Work } from "../frame/Sidebar.tsx";
import { GROUPS, groupOf } from "../frame/state.ts";
import { Agent } from "../talk/Agent.tsx";
import { namedBy } from "../talk/models.ts";
import { Inert, LeadFace } from "../text/Text.tsx";
import { Act, Place, Quote, Title, Wait } from "../ui/parts.tsx";
import { ProjectLine, TaskName } from "../ui/project.tsx";
import { href, NEW, parse, promptAt } from "../ui/route.ts";
import { madeCommit } from "../ui/comparison.tsx";
import { afterAccepting } from "../ui/way.ts";
import { Effects } from "./Wish.tsx";
import { useShown } from "../ui/shown.ts";
import { focusOn, useAnswered, useChange, useDraft, useRead } from "../ui/use.ts";
import { count, every, priorityWord, short } from "../ui/words.ts";
import { cn } from "cn";
import { ticketOf } from "../ui/chips.ts";
import { checksChanged, onlyPassed, useAccept } from "./Accept.tsx";
import { useAnswerInRow } from "./AnswerInRow.tsx";
import { approved, BRANCHES_CHANGED, designChanged, olderOf, requestChecksChanged, steeredChanged } from "./facts.ts";
import { ArtifactChip } from "./Chip.tsx";
import { COVERS, Long, Now, OnItsWay, saysOf, useList } from "./InShort.tsx";
import { KindsWait } from "./Kinds.tsx";
import { PausedThere } from "./Pause.tsx";
import { LeftRunsWait } from "./LeftRuns.tsx";
import { Bars, Level } from "./Priority.tsx";
import { type Against, acceptable, against, checksInShort, inRow, isCut, ownPriority, plainList, reasoned, suggested, TITLES } from "./quick.ts";
import { type Chosen, chosenIn } from "./suggested.ts";
import { FoundAt } from "./ReviewText.tsx";
import { checksFor } from "./Shown.tsx";
import { hasLimits } from "./whatIsLeft.ts";
import { Wrong } from "./Wrong.tsx";

// What needs the owner, then what is being worked on. See docs/proposals/calm-pages.md.

export function HomePage() {
  const work = useWork();
  const inbox = work.inbox;
  const whole = useWhole(work);
  const artifacts = useRead(paths.read.artifacts).value;
  const all = useLines(work);
  const lines = whole ? all : undefined;
  const early = inbox !== undefined && !whole;
  const answered = inbox?.items.filter((item) => item.kind === "lead_answered").length ?? 0;
  return (
    <div className="min-h-dvh bg-background px-(--gutter) pt-4 pb-16 font-sans text-base sm:pt-7">
      <div className="@container mx-auto grid w-full max-w-(--col-table) grid-cols-[minmax(0,1fr)] content-start gap-7">
        <Title name="Home" className="sr-only">Home</Title>
        <NeedsYou work={work} lines={lines} artifacts={artifacts} />
        {!early && <AtWork work={work} artifacts={artifacts} />}
        {!early && answered > 0 && (
          <a href={href(["answers"])} className="group flex items-center gap-x-2.5 px-1.5 py-1 text-sm text-muted-foreground no-underline touch:min-h-touch">
            <LeadFace asks={false} /><span>The Lead answered {count(answered, "question")} for you. <span className="font-semibold text-primary group-hover:underline">Look through {answered === 1 ? "it" : "them"}</span></span>
          </a>
        )}
        {!early && <PausedThere projects={work.projects} only={undefined} />}
      </div>
    </div>
  );
}

/** A row grows with what it reads, and moves all below it. So the page waits a moment for what its first rows read, and for nothing that comes later. */
const MOMENT = 2000;
function useWhole({ inbox, tasks }: Work): boolean {
  const [whole, setWhole] = useState(false);
  const accounts = useRead(paths.read.accounts).value;
  const decided = inbox?.items.filter(({ section, kind }) => section === "needs_you" && (kind === "question" || kind === "result")) ?? [];
  // An answer lets the agent of the task go on, so its row says something of what is left there.
  const goOn = decided.flatMap(({ kind, taskId }) => (kind === "question" ? accounts?.find(({ id }) => id === tasks?.find((task) => task.id === taskId)?.agent) ?? [] : []));
  const read = useAnswered((said) => (whole || !inbox ? [] : [
    // The ticket before a title can make its row higher.
    paths.read.artifacts,
    ...inbox.proposals.map(({ projectId }) => paths.read.proposals(projectId)), ...decided.map(({ taskId }) => paths.read.task(taskId)),
    ...(decided.length ? [paths.read.accounts, paths.read.allTasks] : []), ...goOn.filter(hasLimits).map(({ id }) => paths.read.left(id)),
    ...decided.flatMap(({ taskId, phaseId, requestId }) => {
      const task = said(paths.read.task(taskId));
      const asked = task?.requests.find(({ id }) => id === requestId);
      const run = asked && inRow(asked, task!) ? task!.phaseDetails.find(({ id }) => id === phaseId)?.run : undefined;
      return run ? namedBy(accounts?.find(({ id }) => id === run.accountId), run.asks) : [];
    }),
  ]));
  const here = inbox !== undefined;
  if (!whole && here && read) setWhole(true);
  useEffect(() => {
    if (!here || whole) return undefined;
    const timer = setTimeout(() => setWhole(true), MOMENT);
    return () => clearTimeout(timer);
  }, [here, whole]);
  return whole;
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

function NeedsYou({ work, lines, artifacts }: { work: Work; lines: Waiting[] | undefined; artifacts: ArtifactSummary[] | undefined }) {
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
  const above = (inbox?.earlier?.length ? 1 : 0) + (inbox?.leftRuns ?? 0) + (inbox?.kinds.length ?? 0);
  // The Host's inbox is enough to name all of it.
  const here: Loaded<unknown> = lines ? { value: lines } : inbox ? {} : work.all;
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
        {!!inbox?.earlier?.length && <PublishedBefore links={inbox.earlier} />}
        <LeftRunsWait many={inbox?.leftRuns ?? 0} />
        <KindsWait ids={inbox?.kinds ?? []} />
      </div>
      <Wait of={here} what="what needs you">
        {() => order.length > 0 ? (
          <Table framed name="Needs you" heads={["Kind", "Task", "Project", "Urgency", "Since", "Your decision"]}>
            {order.map((key) => {
              const one = taken.get(key)?.one ?? now.get(key)!;
              return <Row key={key} id={idOf(key)} one={one} said={taken.get(key)?.said} tasks={work.tasks} ticket={ticketOf(one.item?.taskId, artifacts)} open={() => beginWalk(left.map((key) => (taken.get(key)?.one ?? now.get(key)!).key), one.key, one.to)} decides={{
                hold: () => set(key, () => ({ one })),
                says: (said) => set(key, () => ({ one, said })),
                over: () => set(key, (was) => (was?.said === undefined ? undefined : was)),
                focus: idOf(key),
              }} />;
            })}
          </Table>
        ) : projects?.length === 0 && <p>Nothing here yet. <a href={promptAt(NEW)} className="text-primary">Say what you want</a>, and Orchard makes a project for it. Or <a href={href(["projects", "new"])} className="text-primary">add a repository</a> that you have.</p>}
      </Wait>
    </section>
  );
}

const idOf = (key: string) => `needs-${key.replaceAll(" ", "-")}`;

/** One grid for the whole table, so that the column of the projects is as wide as their longest name. The first and the last column hold the padding of the row too. */
const WIDE = "@4xl:grid @4xl:gap-x-3 @4xl:grid-cols-[7.5rem_minmax(0,5fr)_fit-content(12.5rem)_8.5rem_3.5rem_minmax(12rem,2.2fr)]";
const WITHIN = "@4xl:col-span-full @4xl:grid @4xl:grid-cols-subgrid";

/** Some browsers forget that something is a table once it is laid out another way, so the roles say it again. What needs the owner is the one table with a frame and heads. */
function Table({ name, heads, framed = false, children }: { name: string; heads: string[]; framed?: boolean; children: ReactNode }) {
  return (
    <table role="table" aria-label={name} className={cn("block text-left", framed ? cn("border-y border-border @xl:overflow-hidden @xl:rounded-lg @xl:border-x", WIDE) : "border-b border-border")}>
      <thead role="rowgroup" className={cn("sr-only", framed && cn("@4xl:not-sr-only", WITHIN))}>
        <tr role="row" className={cn(framed && "bg-hover px-4 py-1.75 text-xs text-muted-foreground", framed && WITHIN)}>
          {heads.map((head, i) => <th key={head} role="columnheader" scope="col" className="p-0 font-medium">{i === heads.length - 1 && framed ? <span className="sr-only">{head}</span> : head}</th>)}
        </tr>
      </thead>
      <tbody role="rowgroup" className={cn("block", framed && WITHIN)}>{children}</tbody>
    </table>
  );
}

/** A line that somebody wrote never begins a new one, so none can look like Orchard's own. */
const ROW = "oneline relative grid items-center gap-x-3 border-t border-border hover:bg-hover has-aria-[current]:bg-accent";

/** The whole row is the link, so this is no second one. A phone has no room for it. */
const OPENS = <span aria-hidden="true" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "hidden border-border @xl:inline-flex")}>Open<ChevronRight /></span>;

/** On a phone the two menus each stand on the line of the thing they open. */
function RowTitle({ task, ticket, near, children }: { task: TaskSummary | undefined; ticket: ArtifactSummary | undefined; near: string | undefined; children: ReactNode }) {
  return (
    <span className={cn("touch:items-start touch:gap-x-1", ticket ? "touch:grid touch:grid-cols-[auto_minmax(0,1fr)]" : "touch:flex touch:flex-wrap")}>
      {task && <><TaskName of={task} className="touch:mt-3.5" /> </>}
      {ticket && <><ArtifactChip of={ticket} near={near} brief className="relative z-1 touch:col-start-2 touch:my-2.5 touch:justify-self-start touch:[&_.inert]:break-all" /> </>}
      <span className="touch:col-span-full touch:flex touch:min-w-[min(100%,9rem)] touch:flex-1 touch:items-start touch:gap-x-1 touch:[&>a]:min-h-touch touch:[&>a]:min-w-0 touch:[&>a]:flex-1 touch:[&>a]:pt-3">{children}</span>
    </span>
  );
}

/** All of a row opens what it is about, except for its own buttons. */
function Row({ id, one, said, tasks, ticket, open, decides }: { id: string; one: Waiting; said: string | undefined; tasks: TaskSummary[] | undefined; ticket: ArtifactSummary | undefined; open: () => void; decides: Decides }) {
  const { line, to, item, project, list: waits } = one;
  const { kind, state, title, about } = saysOf(one, tasks);
  const panel = parse(to).query.get("panel");
  const task = tasks?.find(({ id }) => id === item?.taskId);
  const words = <><span className="sr-only">{kind}: </span>{title}</>;
  const draw = (about: ReactNode, quick?: ReactNode) => (
    // The question that a button asks makes the row higher. The rest of a double tap then meets the link, and would open it.
    // Chrome can also count taps on two different menus at the same screen position as a double tap. MenuArea checks where each press began.
    <tr role="row" onClickCapture={(tap) => {
      if (tap.detail < 2 || (tap.target instanceof Element && tap.target.closest("button[data-more]"))) return;
      tap.preventDefault();
      tap.stopPropagation();
    }} className={cn(ROW, "grid-cols-[minmax(0,1fr)_auto_auto] gap-y-0.5 py-2.75 first:border-t-0 @xl:px-3.5 @4xl:min-h-17 @4xl:gap-y-0 @4xl:px-4 @4xl:py-2 @4xl:first:border-t", WITHIN)}>
      <td role="cell" className="p-0"><Sign state={said === undefined ? state : "done"}><span aria-hidden="true">{said === undefined ? kind : "Decided"}</span></Sign></td>
      <td role="cell" className="col-span-full row-start-2 p-0 @xl:col-span-1 @4xl:row-start-auto">
        <p><RowTitle task={task} ticket={ticket} near={item?.taskId}><RowLink of={task ?? one.initiative ?? one.thread} id={id} href={to} panel={panel} onClick={open} className={COVERS}>{words}</RowLink></RowTitle></p>
        <div className="text-sm text-muted-foreground">{said === undefined ? about : <p role="status" className="font-semibold text-foreground"><Inert text={said} /></p>}</div>
      </td>
      {/* The link of the row covers it, and then nobody could point at a name that is cut. So it lies above, and gives a tap on to the link. */}
      <td role="cell" className="relative z-1 hidden min-w-0 cursor-pointer p-0 text-sm text-muted-foreground @4xl:block" onClick={(tap) => document.getElementById(id)?.dispatchEvent(new MouseEvent("click", tap.nativeEvent))}>{project && <ProjectLine of={project} two />}</td>
      <td role="cell" className="col-start-2 row-start-1 flex items-center justify-self-end gap-x-1.75 p-0 text-sm @max-3xs:col-span-full @max-3xs:col-start-1 @max-3xs:row-start-4 @max-3xs:justify-self-start text-muted-foreground @4xl:whitespace-nowrap @4xl:col-start-auto @4xl:row-start-auto @4xl:justify-self-start">
        <Bars level={line.priority} /><span className="sr-only">{priorityWord[line.priority]}</span>
        {line.holdsUp > 0 && <span>Blocks {count(line.holdsUp, "task")}</span>}
      </td>
      <td role="cell" className="col-start-3 row-start-1 p-0 text-right text-sm whitespace-nowrap text-muted-foreground @4xl:col-start-auto @4xl:row-start-auto @4xl:text-left">{line.since !== undefined && <Long since={line.since} />}</td>
      <td role="cell" className={cn("flex-wrap items-center justify-end gap-1.5 p-0 @xl:col-span-2 @xl:row-start-2 @xl:flex @xl:max-w-64 @xl:justify-self-end @4xl:col-span-1 @4xl:row-start-auto @4xl:max-w-none", said === undefined && quick ? "col-span-full row-start-3 pt-1.5 @xl:pt-0" : "hidden")}>
        {said === undefined && quick}{OPENS}
      </td>
    </tr>
  );
  const plainly = <p className="line-clamp-2">{about}</p>;
  if (item?.kind === "question" || item?.kind === "result") {
    return <OfTask item={item} project={project} decides={decides} plainly={plainly} draw={draw} />;
  }
  if (waits) return <OfList message={waits.message} projectId={waits.projectId} project={project} decides={decides} plainly={plainly} draw={draw} />;
  return draw(plainly);
}

/** The row draws what it says and its own buttons, if it has any. "Open" stands beside them in any case. `plainly` is what it says while its decision is not short enough to be made there. */
interface Draws { decides: Decides; plainly: ReactNode; draw: (about: ReactNode, quick?: ReactNode) => ReactNode }

/** Only an expanded decision needs the comparison for its findings. */
function Reasons({ task, phase, result, speaks }: { task: Task; phase: Phase; result: PhaseResult; speaks: Against[] }) {
  const by = result.findings?.some((one) => one.place) ? madeCommit(task, phase, result.commit) : undefined;
  const { value } = useRead(by && paths.read.changes(by.id, result.commit));
  const changes = value?.of === result.commit ? value : undefined;
  return speaks.map(({ title, all, every }, i) => all.map((one, n) => (
    <p key={`${i} ${n}`} className="[&_a]:relative [&_a]:z-1">
      {title !== undefined && (n === 0 || every) && <b className="font-semibold">{title}: </b>}
      {typeof one === "string" ? <Inert text={one} /> : <><FoundAt finding={one} phase={by} changes={changes} /> <Inert text={one.text} /></>}
    </p>
  )));
}

/** A question or a result. Until all that it rests on is here, or if the answer needs more words, the row only opens it. */
function OfTask({ item, project, decides, plainly, draw }: Draws & { item: InboxItem; project: Project | undefined }) {
  const whole = useRead(paths.read.task(item.taskId)).value;
  const task = whole && ofStep(whole, item.phaseId);
  const phase = task?.phaseDetails.find(({ id }) => id === item.phaseId);
  const request = task?.requests.find(({ id }) => id === item.requestId);
  const asks = task && phase && request && inRow(request, task) ? request : undefined;
  const ready = task && phase && project && acceptable(phase, task);
  const answer = useAnswerInRow(asks && phase && task && { request: asks, phase, task }, project, decides);
  const accept = useChange();
  const checks = ready && phase ? checksFor(ready.commit, phase) : [];
  const speaks = ready && task ? against(ready, checks, task, project) : [];
  const after = task && ready ? afterAccepting(task, ready.id) : undefined;
  const decision = useShown(ready && task && {
    result: { id: ready.id, commit: ready.commit, publication: ready.publication, summary: ready.summary, gaps: ready.gaps, findings: ready.findings, review: ready.review?.word, scope: ready.review?.scope, outside: ready.outside },
    finishes: !!after, effects: after?.accept.map(({ fact }) => fact) ?? [],
    design: approved(task), checks: checks.map(({ name, state, attempt }) => ({ name, state, attempt })),
    accepted: acceptedByChecks(task), steered: ready.steered, offer: ready.offer, checksLeft: ready.checksLeft, requestChecks: ready.requestChecks, newest: task.design.edit && task.design.latest.number, older: olderOf(task, project),
  }, {
    finishes: "what accepting does", effects: "what accepting does", result: "the result", design: designChanged, checks: (was, now) => (onlyPassed(was, now) ? undefined : checksChanged(was, now)),
    accepted: "which steps Orchard accepted", steered: steeredChanged, offer: "why you have this, and not the Lead", checksLeft: "why Orchard did not accept this by itself", requestChecks: requestChecksChanged, newest: "the newest revision", older: "the checks of the project",
  });
  const asking = `${decides.focus}-asks`;
  const yes = useAccept({
    id: asking, shown: decision, checks, label: "Accept", brief: true,
    else: speaks.length > 0 && task && phase && ready && <Reasons task={task} phase={phase} result={ready} speaks={speaks} />,
    accept: (was, more) => {
      if (!task || !phase) return;
      decides.hold();
      void accept.send<Task, ResultDecision>(`${paths.phase(phase.id)}/result`, { resultId: was.result.id, commit: was.result.commit, publication: was.result.publication, checks: was.checks, effects: was.effects, finishes: was.finishes, decision: "accept", ...more }, {
        say: "Accepted", shows: paths.read.task(task.id), focus: decides.focus, done: () => decides.says("Accepted"),
      }).then(decides.over);
    },
  });
  if (asks && answer.offered) {
    const [best, why] = [suggested(asks), reasoned(asks)];
    const options = best ? [best, ...asks.options.filter((one) => one !== best)] : asks.options;
    const [first, ...others] = options.map((option) => ({ name: <><Inert text={option.label} />{option === best && <span className="sr-only">, suggested</span>}</>, ...(option === best && { look: "first" as const }), onAct: (was: NonNullable<typeof answer.shown.facts>) => answer.send(was, option) }));
    return draw(
      <>
        <p><span className="text-foreground"><Inert text={asks.ask} /></span> <Quote text={asks.situation} /></p>
        {asks.leadNote !== undefined && <p>The Lead says: <Quote text={asks.leadNote} /></p>}
        {asks.ownerBecause !== undefined && <p><Inert text={asks.ownerBecause} /></p>}
        {options.map(({ responseId, label, consequence }) => consequence && <p key={responseId}><b className="font-semibold"><Inert text={label} />:</b> <Inert text={consequence} /></p>)}
        {why !== undefined && <p>The worker suggests: <Quote text={why} /></p>}
        {answer.line}
      </>,
      <Above><Act size="sm" about={decides.focus} who={answer.who} change={answer.change} shown={answer.shown} {...first!} also={others}>{first!.name}</Act></Above>,
    );
  }
  if (ready) {
    const next = phase?.tries?.next;
    const [ended, ...few] = [checksInShort(checks), ...speaks.flatMap(({ few }) => few ?? [])];
    const failed = checks.some(({ state }) => state === "fail");
    const fine = few.length === 0 && checks.length > 0 && checks.every(({ state }) => state === "pass");
    return draw(
      <>
        {task && <AcceptedSteps {...acceptedByChecks(task)} />}
        {next?.is === "owner" && <p><Inert text={next.says} /></p>}
        {!(yes.asked && isCut(ready)) && <p className={isCut(ready) ? "line-clamp-2" : ""}><Inert text={ready.summary} /></p>}
        {after && <Effects after={after} tap="accept" />}
        {yes.asked ?? <p className={cn("font-semibold", fine ? "text-done" : "text-foreground")}>{failed ? <Wrong>{ended}</Wrong> : ended}{few.length > 0 && <Inert text={` · ${few.join(" · ")}`} />}</p>}
      </>,
      <Above>
        <div className="flex max-w-full flex-wrap items-end gap-1.5 @xl:justify-end">
          {yes.asked && <Button variant="outline" size="sm" onClick={(tap) => { if (tap.detail < 2) { yes.leave(); focusOn(decides.focus); } }}>Go back</Button>}
          <Act {...yes.act} size="sm" about={decides.focus} change={accept} shown={decision} title={`Commit ${short(ready.commit)}`} />
        </div>
      </Above>,
    );
  }
  // What was refused may have changed so much that it is only opened now. The reason stays in the row.
  return draw(<>{plainly}<Place id={answer.change.place} /><Place id={accept.place} /></>);
}

function OfList({ projectId, project, message, decides, plainly, draw }: Draws & { projectId: string; project: Project | undefined; message: number | undefined }) {
  const list = useList(projectId, message);
  const found = list?.state === "open" ? list : undefined;
  const { left = [] } = useDraft<Chosen>(chosenIn(found?.number ?? 0))[0] ?? {};
  const change = useChange();
  const shown = useShown(found && project && { list: { number: found.number, tasks: found.tasks }, from: { base: found.base, startsFrom: project.startsFrom }, flags: found.flags }, {
    list: "the list", from: BRANCHES_CHANGED, flags: "the flag of a task that this list waits for",
  });
  if (!found) return draw(plainly);
  const { tasks } = found;
  const drawn = tasks.length > TITLES ? tasks.slice(0, TITLES - 1) : tasks;
  const titles = (
    <ul className="list-none pl-0!">
      {drawn.map((line) => {
        const priority = ownPriority(line, project);
        return <li key={line.key} className="flex flex-wrap items-center gap-x-2.5"><Quote text={line.title} />{priority && <Level level={priority} />}</li>;
      })}
      {drawn.length < tasks.length && <li>{count(tasks.length - drawn.length, "more task")} in this list</li>}
    </ul>
  );
  // A choice made on the list's own page holds here too, and this row has no room to show it.
  if (left.length > 0) return draw(<>{titles}<p>You left out some of these. Open the list to decide.</p><Place id={change.place} /></>);
  if (!project || !plainList(found)) return draw(<>{titles}<Place id={change.place} /></>);
  const many = tasks.length;
  return draw(
    titles,
    <Above><Act size="sm" about={decides.focus} change={change} shown={shown} title="Their briefs stay drafts, and nothing starts" onAct={(was) => {
      decides.hold();
      void change.send<Proposal[], AcceptProposal>(`${paths.project(projectId)}/proposals/accept`, { proposal: was.list.number, ...was.from, flags: was.flags, starts: [] }, {
        say: `${count(many, "task")} created`, shows: paths.read.proposals(projectId), focus: decides.focus, done: () => decides.says(`${count(many, "task")} created`),
      }).then(decides.over);
    }}>{many === 1 ? "Accept" : `Accept ${every(many)}`}</Act></Above>,
  );
}

/** Stands above the link that covers the row, so that its own buttons can be used. */
const Above = ({ children }: { children: ReactNode }) => <div className="relative z-1 inline-grid max-w-full text-left @xl:justify-items-end @xl:[&_.act>div]:justify-end">{children}</div>;

const RUNS = "grid-cols-[1rem_minmax(0,1fr)_auto] py-2.75 @xl:min-h-10.5 @xl:px-1.5 @xl:py-2.25 @xl:grid-cols-[1rem_minmax(0,44fr)_minmax(0,56fr)_4rem] @4xl:grid-cols-[1rem_minmax(0,34fr)_minmax(0,42fr)_12rem_4rem]";

/** Everything that somebody does right now, also a question or a result that the Lead looks at, and what was accepted and is not finished yet. */
function AtWork({ work: { inbox, tasks, states }, artifacts }: { work: Work; artifacts: ArtifactSummary[] | undefined }) {
  const items = inbox?.items.filter(({ section, kind }) => section === "working" || section === "waiting" && (kind === "question" || kind === "result")) ?? [];
  const accepted = tasks?.filter(({ id }) => states?.get(id) === "on_its_way" && groupOf("on_its_way", inbox?.items.filter(({ taskId }) => taskId === id) ?? []) === "working" && !items.some(({ taskId }) => taskId === id)) ?? [];
  if (!items.length && !accepted.length) return null;
  return (
    <section aria-labelledby="at-work" className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <div className="flex min-h-8 items-center gap-2"><h2 id="at-work" className={HEADING}>{GROUPS.working}</h2><span className="text-sm text-muted-foreground">{items.length + accepted.length}</span></div>
      <Table name={GROUPS.working} heads={["State", "Task", "What happens now", "Who", "Since"]}>
        {items.map((item) => {
          const task = tasks?.find((one) => one.id === item.taskId);
          return <Running key={item.id} item={item} task={task} title={task?.title ?? item.title} agent={task?.agent} ticket={ticketOf(item.taskId, artifacts)} />;
        })}
        {accepted.map((task) => (
          <AtWorkRow key={task.id} to={href(["tasks", task.id])} task={task} ticket={ticketOf(task.id, artifacts)} title={task.title} since={task.updatedAt} now={<OnItsWay task={task} artifacts={artifacts} />} />
        ))}
      </Table>
    </section>
  );
}

function Running({ item, task, title, agent, ticket }: { item: InboxItem; task: TaskSummary | undefined; title: string; agent: string | undefined; ticket: ArtifactSummary | undefined }) {
  const lead = item.section === "waiting";
  const phase = useRead(lead ? undefined : paths.read.task(item.taskId)).value?.phaseDetails.find(({ id }) => id === item.phaseId);
  const account = useRead(lead ? undefined : paths.read.accounts).value?.find((one) => one.id === (phase?.run?.accountId ?? agent));
  return (
    <AtWorkRow to={href(["tasks", item.taskId], { phase: item.phaseId })} task={task} ticket={ticket} title={title} since={item.at} now={<Now item={item} />}
      who={!lead && (account ? <Agent account={account} of={phase?.run} bare /> : <Inert text={item.detail.startsWith("On ") ? item.detail.slice(3) : ""} />)} />
  );
}

function AtWorkRow({ to, task, ticket, title, now, who, since }: { to: string; task: TaskSummary | undefined; ticket: ArtifactSummary | undefined; title: string; now: ReactNode; who?: ReactNode; since: string }) {
  return (
    <tr role="row" className={cn(ROW, RUNS)}>
      <td role="cell" className="flex p-0 @max-xl:row-start-2"><Glyph state="working" /></td>
      <td role="cell" className="p-0 @max-xl:col-span-full @max-xl:row-start-1"><RowTitle task={task} ticket={ticket} near={task?.id}><RowLink of={task} href={to} className={COVERS}><Inert text={title} /></RowLink></RowTitle></td>
      <td role="cell" className="col-start-2 row-start-2 p-0 text-muted-foreground @xl:col-start-auto @xl:row-start-auto"><p className="line-clamp-1 wrap-anywhere">{now}</p></td>
      <td role="cell" className="hidden min-w-0 truncate p-0 text-sm text-muted-foreground @4xl:block">{who}</td>
      <td role="cell" className="col-start-3 row-start-2 p-0 text-right text-sm whitespace-nowrap text-muted-foreground @xl:col-start-auto @xl:row-start-auto"><Long since={since} /></td>
    </tr>
  );
}

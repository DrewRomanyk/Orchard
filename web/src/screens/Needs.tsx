import { useId, useMemo, useState, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { Loaded } from "../api/host.ts";
import type { InboxItem, Task, TaskSummary, Thread } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Glyph } from "../frame/Glyph.tsx";
import { useWork } from "../frame/Sidebar.tsx";
import type { State } from "../frame/state.ts";
import { Inert } from "../text/Text.tsx";
import { placeOf } from "../ui/notices.ts";
import { Place, Quote, Title, Wait, When } from "../ui/parts.tsx";
import { go, href } from "../ui/route.ts";
import { useRead } from "../ui/use.ts";
import { count, list, stateWord } from "../ui/words.ts";
import { Choice, known, projectIn, type Option } from "./Choices.tsx";
import { AsksComplete, asking } from "./AsksComplete.tsx";
import { NotDelivered } from "./Delivery.tsx";
import { whyFinal } from "./facts.ts";
import { KindsWait } from "./Kinds.tsx";
import { LeadWaits } from "./LeadWaits.tsx";
import { PausedThere } from "./Pause.tsx";
import { DraftWaits } from "./Drafts.tsx";
import { Holding } from "./Plugins.tsx";
import { ListWaits } from "./Proposal.tsx";
import { Chosen, TakeOver } from "./Question.tsx";

/** What stops work until the owner has read and decided. Everything else can wait for a good moment. */
const FIRST: InboxItem["kind"][] = ["question", "result"];
const isFirst = (item: InboxItem) => FIRST.includes(item.kind);

/** The items of one task stay together. Tasks with a question or a result come first, else the Host's order holds. */
function byTask(items: InboxItem[]): InboxItem[] {
  const sorted = [...Map.groupBy(items, (item) => item.taskId).values()]
    .map((group) => [...group.filter(isFirst), ...group.filter((item) => !isFirst(item))]);
  return [...sorted.filter((group) => group.some(isFirst)), ...sorted.filter((group) => !group.some(isFirst))].flat();
}

const KINDS = { question: "Questions", result: "Results", design: "Designs", list: "Lists of new tasks", draft: "Drafts of tasks", start: "Work to start", unseen: "Workers not seen", action: "Something to send", news: "News to read", lead: "Messages to a Lead", thread: "Messages in a thread", initiative: "Initiatives" };
/** The sign its rows have. */
const SIGNS: Record<Kind, State | "complete"> = { question: "question", result: "result", design: "approve_design", list: "approve_design", draft: "approve_design", start: "start", unseen: "unseen", action: "action", news: "news", lead: "start", thread: "start", initiative: "complete" };
type Kind = keyof typeof KINDS;

/** Under which of the kinds something is found. */
const kindOf: Partial<Record<InboxItem["kind"], Kind>> = {
  question: "question", result: "result", branch: "result", pull_request: "result", approve_design: "design", start: "start", continue: "start", stopped: "start", unseen: "unseen", action: "action", wish: "action", news: "news",
};

/** What is chosen stands in the address, so that Back from a task finds it again. */
export function NeedsPage({ params }: { params: URLSearchParams }) {
  const inbox = useRead(paths.read.inbox);
  const work = useWork();
  const tasks = useMemo(() => new Map(work.tasks?.map((task) => [task.id, task])), [work.tasks]);
  const needs = inbox.value?.items.filter((item) => item.section === "needs_you");
  const asks = asking(work.initiatives.value, inbox.value?.asks);
  const total = work.needs;
  // A plugin and a kind of artifacts that wait stand above the table.
  const n = total === undefined ? undefined : total - inbox.value!.plugins - inbox.value!.kinds.length;
  const kind = known(KINDS, params.get("kind"));
  const only = projectIn(work.projects, params.get("project"));
  // Only the tasks say which project something belongs to. Without one, what needs the owner waits for nothing else.
  const rests: Loaded<unknown> = only === undefined ? inbox : work.all;
  const choose = (next: { kind?: Kind | undefined; project?: string | undefined }) => go(href(["needs-you"], { kind, project: only, ...next }), { replace: true });
  const fitsProject = (item: InboxItem) => only === undefined || tasks.get(item.taskId)?.projectId === only;
  const fits = (item: InboxItem) => (kind === undefined || kindOf[item.kind] === kind) && fitsProject(item);
  const shown = needs?.filter(fits);
  const completes = asks.filter((one) => (kind === undefined || kind === "initiative") && (only === undefined || one.projectId === only));
  const talks = inbox.value?.leads.filter((project) => (kind === undefined || kind === "lead") && (only === undefined || project === only)) ?? [];
  const lists = inbox.value?.proposals.filter(({ projectId }) => (kind === undefined || kind === "list") && (only === undefined || projectId === only)) ?? [];
  // They belong to no project. The one that waits the longest comes first.
  const threads = (work.threads ?? []).filter((one) => inbox.value?.threads.includes(one.id) && (kind === undefined || kind === "thread") && only === undefined)
    .sort((a, b) => (a.waits ?? "").localeCompare(b.waits ?? ""));
  const written = useRead(inbox.value?.drafts.length ? paths.read.drafts : undefined);
  const left = kind !== undefined && kind !== "draft" ? [] : (inbox.value?.drafts ?? []).map((number) => ({ number, draft: written.value?.find((one) => one.number === number) }))
    .filter(({ draft }) => only === undefined || draft?.projectId === only);
  const many = (shown?.length ?? 0) + lists.length + left.length + talks.length + threads.length + completes.length;
  const about = [(shown?.length || lists.length || left.length) && "Task", talks.length && "Lead", threads.length && "Thread", completes.length && "Initiative"].filter((one) => typeof one === "string");
  // Only the inbox says how many initiatives ask, and threads wait. Until their lists are here, nobody can say that there is nothing of a kind.
  const all = inbox.value !== undefined && (inbox.value.asks.length === 0 || work.initiatives.value !== undefined) && (inbox.value.threads.length === 0 || work.threads !== undefined);
  const lead = inbox.value?.items.filter((item) => item.kind === "lead_answered" || isFirst(item) && item.section === "waiting") ?? [];
  const kinds = (Object.keys(KINDS) as Kind[]).map((one) => [one, one === "initiative" ? inbox.value?.asks.length ?? 0 : one === "lead" ? inbox.value?.leads.length ?? 0 : one === "thread" ? inbox.value?.threads.length ?? 0 : one === "list" ? inbox.value?.proposals.length ?? 0 : one === "draft" ? inbox.value?.drafts.length ?? 0 : needs?.filter((item) => kindOf[item.kind] === one).length ?? 0] as const)
    .filter(([one, many]) => many > 0 || one === kind).map(([one, many]): Option<Kind> => ({ value: one, name: `${KINDS[one]} (${many})`, icon: <Glyph state={SIGNS[one]} /> }));
  const of = (kind: InboxItem["kind"]) => needs?.filter((item) => item.kind === kind).length ?? 0;
  const first = [of("question") && count(of("question"), "question"), of("result") && count(of("result"), "result")].filter((x) => x !== 0);
  return (
    <div className="grid max-w-7xl grid-cols-[minmax(0,1fr)] content-start gap-3 px-4 pt-5 pb-16 font-sans text-base sm:px-6">
      <div className="grid gap-1">
        <Title name="Needs you" className="font-sans text-xl font-bold tracking-normal">
          {total === undefined ? "Needs you" : total === 0 ? "Nothing needs you" : total === 1 ? "One thing needs you" : `${total} things need you`}
        </Title>
        {n ? (
          <p className="text-muted-foreground" data-slot="summary">
            {of("branch") > 0 && `${of("branch") === 1 ? "An accepted commit is" : `${of("branch")} accepted commits are`} not in your repository yet. `}
            {first.length ? `${list(first)} ${of("question") + of("result") === 1 ? "holds up work, so it comes" : "hold up work, so they come"} first. The rest can wait for a good moment.`
              : !of("branch") ? "Nothing is held up. These can wait for a good moment." : n > of("branch") && "The rest can wait for a good moment."}
          </p>
        ) : null}
      </div>
      <PausedThere projects={work.projects} only={only} />
      <Holding many={inbox.value?.plugins ?? 0} />
      <KindsWait ids={inbox.value?.kinds ?? []} />
      {(n || lead.length > 0) && (
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
          {work.projects && work.projects.length > 1 && <Choice label="Project" all="Every project" options={work.projects.map(({ id, name }) => ({ value: id, name }))} value={only} onChange={(project) => choose({ project })} />}
          {kinds.length > 0 && <Choice label="Kind" all="Every kind" options={kinds} value={kind} onChange={(next) => choose({ kind: next })} />}
          <p role="status" className="text-sm text-muted-foreground">{rests.value !== undefined && all && n ? many === n ? `${n} in all` : `${many} of ${n}` : null}</p>
        </div>
      )}
      <Wait of={rests} what="what needs you">
        {() => {
          const { items } = inbox.value!;
          return (<>
            {items.length === 0 && !n ? (
              <p>Nothing here yet. {work.projects?.length === 0
                ? <><a href={href(["projects", "new"])} className="text-primary">Add a project</a>, a git repository on this computer, and write its first task.</>
                : <><a href={href(["projects"])} className="text-primary">Open a project</a> and write its first task.</>}</p>
            ) : n === 0 && <p>Everything else is under <a href={href(["work"])} className="text-primary">All work</a>.</p>}
            {many > 0 ? (
              <Things name={{ "aria-label": "Needs you" }} of={about.map((one, i) => (i ? one.replace(/^[IT]/, (first) => first.toLowerCase()) : one)).join(" or ")} what="What you decide" at="Waiting since">
                {byTask(shown!).map((item) => <NeedsRow key={item.id} item={item} task={tasks.get(item.taskId)} />)}
                {lists.map((one) => <ListWaits key={`${one.projectId} ${one.message}`} of={one} project={work.projects?.find(({ id }) => id === one.projectId)} />)}
                {left.map(({ number, draft }) => <DraftWaits key={number} number={number} draft={draft} project={work.projects?.find((one) => one.id === draft?.projectId)} />)}
                {talks.map((id) => <LeadWaits key={id} id={id} project={work.projects?.find((one) => one.id === id)} />)}
                {threads.map((one) => <ThreadWaits key={one.id} thread={one} />)}
                <AsksComplete initiatives={completes} projects={work.projects} />
              </Things>
            ) : all && n! > 0 && <p>None. <a href={href(["needs-you"])} className="text-primary">Show everything that needs you</a></p>}
            {inbox.value!.asks.length > 0 && !work.initiatives.value && <Wait of={work.initiatives} what="initiatives">{() => null}</Wait>}
            <Lead items={lead.filter((item) => (kind === undefined || kind === (item.kind === "result" ? "result" : "question")) && fitsProject(item))} tasks={tasks} />
          </>);
        }}
      </Wait>
    </div>
  );
}

/** What starts and who pays is on the thread's own page, so there is no second button for it here. */
function ThreadWaits({ thread: { id, begins, waits, status } }: { thread: Thread }) {
  return (
    <Line id={`h-${id}`} to={href(["threads", id])} where={undefined} name={begins} state="start" {...(waits !== undefined && { at: waits })} title="Start an agent for your message, or write another one">
      <p className="text-sm text-muted-foreground">{status === "stopped" ? "The last run ended without an answer to it." : "The last run ended before it read it."}</p>
    </Line>
  );
}

const COLUMNS = "lg:grid-cols-[minmax(0,.8fr)_minmax(0,1.5fr)_minmax(0,2fr)_7rem] lg:gap-x-4";

/**
 * A table with its place first, because that gives the rest its context. Below a wide screen each row stacks.
 * Some browsers forget that something is a table once it is laid out another way, so the roles say it again.
 */
function Things({ name, of = "Task", what, at, children }: { name: { "aria-label": string } | { "aria-labelledby": string }; of?: string; what: string; at: string; children: ReactNode }) {
  return (
    <table role="table" className="block text-left" {...name}>
      <thead role="rowgroup" className="block max-lg:sr-only">
        <tr role="row" className={`grid border-b border-border px-1 pb-1.5 text-sm text-muted-foreground ${COLUMNS}`}>
          {["Where", of, what, at].map((head) => <th key={head} role="columnheader" scope="col" className="p-0 font-semibold last:text-right">{head}</th>)}
        </tr>
      </thead>
      <tbody role="rowgroup" className="block divide-y divide-border">{children}</tbody>
    </table>
  );
}

/** What is asked of the owner. Until its task is here, the Host's own line stands beside it. */
function asked(item: InboxItem, task: TaskSummary | undefined): ReactNode {
  if (item.kind === "question") return <><span className="sr-only">Question: </span><Inert text={item.title} /></>;
  if (item.kind === "approve_design") return "Read and approve the design";
  if (item.kind === "pull_request") return "Look at the pull request that stopped halfway";
  if (item.kind === "wish") return "Decide about a pull request for this work";
  if (item.kind === "action" || item.kind === "news") return <Inert text={item.title} />;
  if (!task) return stateWord[item.kind];
  const phase = task.phases.find((one) => one.id === item.phaseId)?.name;
  if (phase === undefined) return <>{stateWord[item.kind]}: <Inert text={item.title} /></>;
  const name = <Inert text={phase} />;
  switch (item.kind) {
    case "result": return <>Review the result of {name}</>;
    case "stopped": return <>{name} stopped</>;
    case "unseen": return <>Orchard cannot see the worker of {name}</>;
    case "continue": return <>Continue {name}</>;
    case "start": return <>Start {name}</>;
    case "branch": return <>The result of {name} is not in your repository</>;
    default: return <Inert text={item.title} />;
  }
}

function NeedsRow({ item, task }: { item: InboxItem; task: TaskSummary | undefined }) {
  return (
    <Row item={item} task={task} state={item.kind as State} title={asked(item, task)}>
      {item.kind === "branch" ? <BranchMissing item={item} />
        : item.kind === "result" ? <p className="line-clamp-3 text-sm text-muted-foreground">The worker says: <Quote text={item.detail} /></p>
        : item.kind !== "question" && item.detail && <p className="oneline line-clamp-3 text-sm text-muted-foreground"><Inert text={item.detail} /></p>}
      {item.why && <p className="line-clamp-3 text-sm text-muted-foreground">The reason given: <Quote text={item.why} /></p>}
    </Row>
  );
}

/** One item about one task. All of it leads there, except for what has a button of its own. */
function Row({ item, task, state, title, children }: { item: InboxItem; task: TaskSummary | undefined; state: State; title: ReactNode; children: ReactNode }) {
  const name = task?.title ?? (item.kind === "question" ? item.detail : item.title);
  return <Line id={`i-${item.id}`} to={placeOf(item)} where={item.project} name={name} state={state} title={title} at={item.at}>{children}</Line>;
}

/** A row of the table. All of it is a link, except for what stands above that. */
export function Line({ id: link, to, where, name, state, title, at, children }: {
  id: string; to: string; where: string | undefined; name: string; state: State | "complete"; title: ReactNode; at?: string; children: ReactNode;
}) {
  const id = useId();
  return (
    <tr role="row" className={`relative grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 px-1 py-2.5 align-top hover:bg-hover ${COLUMNS}`}>
      <td role="cell" className="p-0 leading-5 max-lg:text-sm max-lg:text-muted-foreground"><span className="line-clamp-2">{where !== undefined && <Inert text={where} />}</span></td>
      <th role="rowheader" scope="row" id={`${id}t`} className="col-span-2 row-start-2 grid grid-cols-[1rem_minmax(0,1fr)] gap-x-2.5 p-0 leading-5 font-normal lg:col-span-1 lg:col-start-2 lg:row-start-1">
        <span className="flex h-5 items-center"><Glyph state={state} /></span>
        <span><Inert text={name} /></span>
      </th>
      <td role="cell" className="col-span-2 row-start-3 p-0 pl-6.5 lg:col-span-1 lg:col-start-3 lg:row-start-1 lg:pl-0">
        <div className="grid content-start gap-1">
          <p>
            <a id={link} href={to} aria-labelledby={`${id}q ${id}t`}
              className="font-semibold text-foreground no-underline outline-none after:absolute after:inset-0 focus-visible:after:rounded-sm focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring focus-visible:after:outline-solid">
              <span id={`${id}q`} className="oneline">{title}</span>
            </a>
          </p>
          {children}
        </div>
      </td>
      <td role="cell" className="col-start-2 row-start-1 p-0 text-right text-sm leading-5 text-muted-foreground lg:col-start-4">{at !== undefined && <When at={at} />}</td>
    </tr>
  );
}

/** So many are shown at first, those it looks at before those it answered. Each reads its task, and a project gathers more and more of them. */
const MOST = 5;

function resultOf(item: InboxItem, task: TaskSummary | undefined): ReactNode {
  const phase = task?.phases.find((one) => one.id === item.phaseId)?.name;
  return phase === undefined ? <>{stateWord.result}: <Inert text={item.title} /></> : <>The result of <Inert text={phase} /></>;
}

/** What the Lead took care of, or is looking at. It needs nothing, but the owner may want to step in. */
function Lead({ items, tasks }: { items: InboxItem[]; tasks: Map<string, TaskSummary> }) {
  const [most, setMost] = useState(MOST);
  if (!items.length) return null;
  const [answered, looks] = [items.filter((item) => item.kind === "lead_answered"), items.filter((item) => item.kind !== "lead_answered")];
  const all = [...looks, ...answered];
  const next = all[most];
  return (
    <section aria-labelledby="with-lead" className="grid gap-1 pt-5">
      <h2 id="with-lead" className="font-sans text-lg font-semibold">What the Lead takes care of</h2>
      <Things name={{ "aria-labelledby": "with-lead" }} what="What it is about" at="When">
        {all.slice(0, most).map((item) => item.kind === "question" ? (
          <Row key={item.id} item={item} task={tasks.get(item.taskId)} state="waiting" title={<Inert text={item.title} />}>
            <p className="text-sm text-muted-foreground">The Lead is looking at it</p>
            <Take item={item} />
          </Row>
        ) : item.kind === "result" ? (
          <Row key={item.id} item={item} task={tasks.get(item.taskId)} state="waiting" title={resultOf(item, tasks.get(item.taskId))}>
            <p className="text-sm text-muted-foreground">The Lead is looking at it</p>
          </Row>
        ) : (
          <Row key={item.id} item={item} task={tasks.get(item.taskId)} state="done" title={<Inert text={item.title} />}>
            <p className="text-sm text-muted-foreground">{stateWord.lead_answered}</p>
            <LeadAnswered item={item} />
          </Row>
        ))}
      </Things>
      {next && (
        <Button variant="outline" className="justify-self-start" onClick={() => {
          setMost(most + 20);
          // The button may be gone then, and the first new one is what the owner asked for.
          setTimeout(() => document.getElementById(`i-${next.id}`)?.focus());
        }}>Show {Math.min(20, all.length - most)} more of {all.length}</Button>
      )}
    </section>
  );
}

const requestOf = (task: Task | undefined, item: InboxItem) => task?.requests.find((r) => r.id === item.requestId);

/** The answer and what it rests on, because the owner may want to correct it. */
function LeadAnswered({ item }: { item: InboxItem }) {
  const task = useRead(paths.read.task(item.taskId)).value;
  const request = requestOf(task, item);
  const phase = task?.phaseDetails.find((p) => p.id === item.phaseId);
  const answer = request?.answer;
  if (!task || !phase || !answer) return <p className="text-sm text-muted-foreground"><Inert text={item.detail} /></p>;
  const final = whyFinal(request, phase, task);
  return (
    <div className="grid justify-items-start gap-1 text-sm">
      <Chosen answer={answer} />
      {answer.note && <p>Its note: <Quote text={answer.note} /></p>}
      {answer.basis && <p className="text-muted-foreground">Based on: <Quote text={answer.basis} /></p>}
      {final ? <p className="text-muted-foreground"><Inert text={final} /></p>
        : <a href={href(["tasks", item.taskId], { phase: item.phaseId, question: item.requestId, correct: 1 })}
            className="relative z-1 inline-flex min-h-6 items-center font-semibold text-primary touch:min-h-touch">Correct this</a>}
    </div>
  );
}

/** Orchard's own problem, so the reason is never shown as something a worker said. */
function BranchMissing({ item }: { item: InboxItem }) {
  const phase = useRead(paths.read.task(item.taskId)).value?.phaseDetails.find((p) => p.id === item.phaseId);
  if (phase?.delivery?.state !== "failed") return null;
  return <Above><Place id={`phase ${phase.id}`} /><NotDelivered phase={phase} /></Above>;
}

function Take({ item }: { item: InboxItem }) {
  const request = requestOf(useRead(paths.read.task(item.taskId)).value, item);
  if (!request || request.with !== "lead" || request.state !== "open") return null;
  return <Above><TakeOver request={request} to={placeOf(item)} /></Above>;
}

/** Stands above the link that covers the row, so that its own buttons can be used. */
export const Above = ({ children }: { children: ReactNode }) => <div className="relative z-1 grid justify-items-start gap-2 text-sm">{children}</div>;

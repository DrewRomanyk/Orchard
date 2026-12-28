import { useId, useRef, useState, type ReactNode } from "react";
import { together } from "../api/host.ts";
import * as paths from "../api/paths.ts";
import type { AcceptProposal, Account, Agent, ChosenOptional, DeclineProposal, Id, InitiativeSummary, ListWaits, Project, Proposal, ProposalLine } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { cardVariants } from "../components/card.tsx";
import { Choice } from "../components/choice.tsx";
import { Ways } from "../frame/Bar.tsx";
import { Sign } from "../frame/Glyph.tsx";
import { Doc, Inert, Said } from "../text/Text.tsx";
import { Act, Facts, Missing, More, Quote, Title, WaitPage, When } from "../ui/parts.tsx";
import { chosenOf, isOn, type Switched } from "../ui/optional.ts";
import { href } from "../ui/route.ts";
import { same, useShown } from "../ui/shown.ts";
import { useChange, useHandsOver, useRead } from "../ui/use.ts";
import { accountName, count, every, lastToChange, list as both, stillTemplate } from "../ui/words.ts";
import { Agents, AgentWords, BeforeStart, Changeable } from "./AgentLine.tsx";
import { notNamed, ChooseAsks, sentAsks, useAsks } from "./Asks.tsx";
import { useUsualIn, whyNotItself } from "./ByItself.tsx";
import { accountsChanged, agentChanged, BRANCHES_CHANGED, chosenAccount, pauseChanged, pauseFor, terms } from "./facts.ts";
import { FromThread } from "./HandOver.tsx";
import { useAccounts } from "./Limit.tsx";
import { Switches } from "./Optional.tsx";
import { Level } from "./Priority.tsx";
import { CommandLine } from "./ProjectSettings.tsx";
import { ownPriority } from "./quick.ts";
import { HowOften, MOST as MOST_TRIES } from "./Tries.tsx";

/** Where one of the Lead's lists stands. Each message of the owner has its own. */
export const listAt = ({ projectId, message }: ListWaits) => href(["projects", projectId, "proposal"], { message });

/** The way to each of a Lead's lists that wait, from where one reads what the Lead writes. */
export function ListsWait({ project }: { project: Id }) {
  const waits = useRead(paths.read.inbox).value?.proposals.filter((one) => one.projectId === project) ?? [];
  const lists = useRead(waits.length ? paths.read.proposals(project) : undefined).value;
  return waits.map((one) => {
    const words = lists?.find(({ message }) => message !== undefined && message.n === one.message)?.message?.text;
    return <p key={one.message ?? 0} className="line-clamp-2"><a className="text-primary" href={listAt(one)}>Read its list of new tasks and decide</a>{words !== undefined && <>. For <Quote text={words} /></>}</p>;
  });
}

const Titles = ({ of }: { of: ProposalLine[] }) => <Inert text={both(of.map(({ title }) => `“${title}”`))} />;

/**
 * A list of tasks that a project's Lead proposes. Until the owner accepts all of it, none of them exists. Without a `message` it
 * is the one that waits the longest. The page stays with it once it is decided, and does not go on to the next one by itself.
 */
export function ProposalPage({ id, message }: { id: Id; message: number | undefined }) {
  const [first, hold] = useState<{ message: number | undefined }>();
  const [projects, lists, initiatives] = [useRead(paths.read.projects), useRead(paths.read.proposals(id)), useRead(paths.read.initiatives).value];
  return (
    <WaitPage of={together({ projects, lists })} name="project">
      {({ projects, lists }) => {
        const at = message === undefined ? first : { message };
        const list = at ? lists.find((one) => one.message?.n === at.message) : lists[0];
        if (!at && list) hold({ message: list.message?.n });
        const others = lists.filter((one) => one !== list && one.state === "open");
        const project = projects.find((one) => one.id === id);
        if (!project) return <Missing title="This project does not exist" />;
        return (
          <div className="mx-auto grid w-full max-w-[calc(var(--col-reading)+2*var(--gutter))] grid-cols-[minmax(0,1fr)] content-start gap-5 px-(--gutter) pt-4 pb-16 font-sans text-base sm:pt-7">
            {list ? <List list={list} project={project} initiatives={initiatives} /> : (
              <div className="grid gap-1">
                <Title name="New tasks from the Lead" className="font-sans text-xl font-bold tracking-normal">No new tasks from the Lead</Title>
                <p>{message === undefined ? "The Lead of this project has not proposed any so far." : "The list for this message is not here any more."}</p>
              </div>
            )}
            {others.length > 0 && (
              <section aria-labelledby="others" className="grid justify-items-start gap-1 border-t border-border pt-4">
                <h2 id="others" className="font-semibold">Other lists that wait</h2>
                {others.map((one) => <a key={one.number} className="inline-flex min-h-8 items-center text-primary touch:min-h-touch" href={listAt({ projectId: id, ...(one.message && { message: one.message.n }) })}><span>{count(one.tasks.length, "new task")}{one.message && <>, for <Quote text={one.message.text} /></>}</span></a>)}
              </section>
            )}
          </div>
        );
      }}
    </WaitPage>
  );
}

const STATE = { open: "Needs your decision", accepted: "Accepted", declined: "Declined" };

/** Who starts a line: an account, or nobody (`null`), so that it asks the owner first. Without either no agent is known for it. */
type Starter = Id | null | undefined;

/** A line that the owner does not want to be asked about, and why nothing of it can start by itself now. */
interface Wanted { line: ProposalLine; accountId: Id | undefined; phases: string[]; why: string | undefined; usual: boolean }
type Begins = Wanted & { accountId: Id };

const chosenIn = ({ optional = [], workflow }: ProposalLine, switched: Switched) => chosenOf(optional, switched, false, workflow.phases);

/** A line as the tap would make it: only with the phases that are on. Without a Lead that named some, all of those start. */
function withOnly(line: ProposalLine, switched: Switched): ProposalLine {
  if (!line.approves || !line.optional) return line;
  const { starts, ...rest } = line;
  const chosen = chosenIn(line, switched);
  const phases = line.workflow.phases.filter((phase) => isOn(chosen, phase));
  const may = phases.flatMap(({ name }) => (starts?.accountId === undefined || starts.phases.includes(name) ? [name] : []));
  return { ...rest, workflow: { ...line.workflow, phases }, ...(starts && may.length > 0 && { starts: { ...starts, phases: may } }) };
}

function List({ list, project, initiatives }: { list: Proposal; project: Project; initiatives: InitiativeSummary[] | undefined }) {
  const accounts = useAccounts().value;
  const open = list.state === "open";
  // What was chosen or read for one list says nothing about the next one.
  const at = (key: string) => `${list.number} ${key}`;
  const [chosen, setChosen] = useState<Record<string, Starter>>({});
  const [full, setFull] = useState<Record<string, boolean>>({});
  const [late, setLate] = useState<number>();
  const later = late === list.number;
  const [switched, setSwitched] = useState<Record<string, Switched>>({});
  const switchedAt = (key: string) => switched[at(key)] ?? {};
  const lines = open ? list.tasks.map((line) => withOnly(line, switchedAt(line.key))) : list.tasks;
  const { usual, sure } = useUsualIn(project.id, { own: project.agent, project, projectUnread: false, accounts }, whyNotItself);
  // What the owner chose, or else the Lead's suggestion, or else the same agent as on a task's page.
  const starter = (line: ProposalLine): Starter => (!line.starts ? null : Object.hasOwn(chosen, at(line.key)) ? chosen[at(line.key)] : line.starts.accountId ?? usual?.accountId);
  const wants = lines.flatMap((line): Wanted[] => {
    const accountId = starter(line);
    if (!open || !line.starts || accountId === null) return [];
    const account = accounts?.find((a) => a.id === accountId);
    const why = !accounts ? undefined : accountId === undefined ? "Choose an agent first." : account ? whyNotItself(account) : "Its account is not here any more.";
    return [{ line, accountId, phases: line.starts.phases, why, usual: !Object.hasOwn(chosen, at(line.key)) && line.starts.accountId === undefined }];
  });
  const known = accounts !== undefined && (sure || later || !wants.some((one) => one.usual));
  const begins = later ? [] : wants.filter((one): one is Begins => one.accountId !== undefined && one.why === undefined);
  const cut = (line: ProposalLine) => line.approves && !full[at(line.key)] && line.design.split("\n").length > MOST;
  const n = list.tasks.length;
  const change = useChange();
  return (
    <>
      <div className="grid gap-1">
        <p><Sign state={open ? "approve_design" : list.state === "accepted" ? "done" : "dropped"}>{STATE[list.state]}</Sign></p>
        <Title name="New tasks from the Lead" className="font-sans text-xl font-bold tracking-normal">{count(n, "new task")} from the Lead</Title>
        {list.message && <p className="line-clamp-3 text-muted-foreground">For your message <Quote text={list.message.text} /></p>}
        {list.decision && <p className="text-muted-foreground">Decided by you, <When at={list.decision.at} /></p>}
      </div>
      {!open && <Decided list={list} />}
      <Said lead={open ? "asks" : "says"} by={`The Lead, with ${accountName(accounts, list.accountId)}`}>
        <p><Inert text={list.why} /></p>
        <p className="text-sm text-muted-foreground"><When at={list.at} /></p>
      </Said>
      <ol className="grid list-none grid-cols-[minmax(0,1fr)] gap-4">
        {lines.map((line, i) => (
          <Task key={line.key} line={line} list={list} project={project} initiative={initiatives?.find((one) => one.id === line.initiativeId)}>
            <Design line={line} cut={cut(line)} open={open} showAll={() => setFull({ ...full, [at(line.key)]: true })} />
            {open && line.approves && line.optional && <Switches id={at(line.key)} of={line.optional} steps={list.tasks[i]!.workflow.phases} switched={switchedAt(line.key)} approved={false} disabled={change.busy} set={(next) => setSwitched({ ...switched, [at(line.key)]: next })} />}
            {list.state === "accepted" && line.starts?.accountId !== undefined && <p>You let <Inert text={both(line.starts.phases)} /> start by {line.starts.phases.length === 1 ? "itself" : "themselves"} with <Inert text={accountName(accounts, line.starts.accountId)} />.</p>}
            {open && <Starting line={line} group={at(line.key)} accounts={accounts} starter={starter(line)} sure={sure} later={later} why={wants.find((one) => one.line === line)?.why} disabled={change.busy} choose={(next) => setChosen({ ...chosen, [at(line.key)]: next })} />}
          </Task>
        ))}
      </ol>
      {open && <Decide list={list} chosen={(line) => chosenIn(line, switchedAt(line.key))} project={project} accounts={accounts} usual={usual} known={known} wants={wants} begins={begins} later={later} setLater={(yes) => setLate(yes ? list.number : undefined)} unread={lines.find(cut)} change={change} />}
    </>
  );
}

/** How many of the tasks, at the start of a sentence. */
const share = (n: number, many: number) => (n < many ? `${n} of ${many}` : n === 1 ? "It" : n === 2 ? "Both" : `All ${n}`);

function Decided({ list }: { list: Proposal }) {
  return list.state === "accepted" ? <p>Each of these is a task now. Open it to see where it stands.</p>
    : <p>Nothing of this was created. <a className="text-primary" href={href(["projects", list.projectId, "lead"])}>Tell the Lead what should be different</a>, and it can send a new list.</p>;
}

function Task({ line, list, project, initiative, children }: { line: ProposalLine; list: Proposal; project: Project; initiative: InitiativeSummary | undefined; children: ReactNode }) {
  const id = useId();
  const { title, outcome, workflow, flag, waits, taskId, initiativeId, cameFrom } = line;
  const priority = ownPriority(line, project);
  const open = waits.filter(({ reached }) => !reached);
  return (
    <li>
      <section className={cardVariants()} aria-labelledby={id}>
        <div className="grid gap-1">
          <div className="flex flex-wrap items-center gap-x-3"><h2 id={id} className="text-lg font-semibold">{taskId === undefined ? <Inert text={title} /> : <a className="text-primary" href={href(["tasks", taskId])}><Inert text={title} /></a>}</h2>{priority && <Level level={priority} />}</div>
          <p><Inert text={outcome} /></p>
        </div>
        {workflow.packFrom !== "orchard" && <p>Its workflow <Inert text={workflow.name} /> comes from the pack <Inert text={workflow.pack} />, which is not Orchard’s own.</p>}
        {open.length > 0 && <Waits of={open} />}
        {children}
        <More title="Details">{() => (
          <Facts rows={[
            ["Workflow", <><Inert text={workflow.name} />. Pack: <Inert text={workflow.pack} /></>],
            ["Phases", (
              <ul className="grid list-none gap-0.5">
                {workflow.phases.map((phase) => <li key={phase.name}><Inert text={phase.name} />{phase.readOnly ? " reads only, changes no files" : " may change files"}{phase.optional && (!line.approves ? ". Off until you switch it on" : list.state === "accepted" && !isOn(line.optional ?? [], phase) && ". Left out")}</li>)}
              </ul>
            )],
            ...(initiativeId === undefined ? [] : [["Goes into", <a className="text-primary" href={href(["initiatives", initiativeId])}>{initiative ? <Inert text={initiative.name} /> : "An initiative"}</a>] as [string, ReactNode]]),
            ...(flag === undefined ? [] : [["Ships behind", <>the flag <code><Inert text={flag} /></code></>] as [string, ReactNode]]),
            ["Waits", waits.length === 0 ? "For no other task" : <Waits of={waits} flags={list.flags} />],
            ...(cameFrom ? [["From the thread", <FromThread from={cameFrom} />] as [string, ReactNode]] : []),
          ]} />
        )}</More>
      </section>
    </li>
  );
}

/** What a task waits for. With `flags` also why, and the flag that a wait is about, as it is called now. The Host names it only for such a wait. */
function Waits({ of, flags }: { of: ProposalLine["waits"]; flags?: Proposal["flags"] }) {
  return (
    <ul className="grid list-none gap-1.5">
      {of.map((wait, i) => {
        const flag = flags?.find(({ taskId }) => taskId === wait.on)?.flag;
        return (
          <li key={i}>
            <Inert text={wait.says} />{flags && wait.why && <> <span className="text-muted-foreground">Why: <Quote text={wait.why} /></span></>}
            {wait.on !== undefined && <> <a className="text-primary" href={href(["tasks", wait.on])}>Open task</a>{flag !== undefined && <>. Its flag is <code><Inert text={flag} /></code>.</>}</>}
          </li>
        );
      })}
    </ul>
  );
}

/** So many lines of a design are drawn at once, as on a task's page. */
const MOST = 2000;

/** Accepting the list approves some of the designs, so those are open. A draft is for later. */
function Design({ line: { design, approves, untouched }, cut, open, showAll }: { line: ProposalLine; cut: boolean; open: boolean; showAll: () => void }) {
  const own = open && approves;
  const box = useRef<HTMLDivElement>(null);
  const text = <div className="rounded-lg border border-border px-4 py-3.5 sm:px-5"><Doc text={cut ? design.split("\n", MOST).join("\n") : design} top={own ? 4 : 3} /></div>;
  if (!own) return <More title={approves ? "Its design" : "The draft of its design"}>{() => text}</More>;
  return (
    <div ref={box} tabIndex={-1} role="group" aria-label="Its design" className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
      <h3 className="font-semibold">Its design</h3>
      {untouched && <p><Inert text={stillTemplate(untouched)} /></p>}
      {text}
      {cut && (
        <div className="note">
          <p>{count(design.split("\n").length - MOST, "more line")} not shown yet.</p>
          <Button variant="outline" className="mt-2" onClick={() => { box.current?.focus({ preventScroll: true }); showAll(); }}>Show all of it</Button>
        </div>
      )}
    </div>
  );
}

/** What starts by itself in one task, and the same line about who does it as at any start. The phases change only with a new list. */
function Starting({ line, group, accounts, starter, sure, later, why, disabled, choose }: {
  line: ProposalLine; group: string; accounts: Account[] | undefined; starter: Starter; sure: boolean; later: boolean; why: string | undefined; disabled: boolean; choose: (next: Id | null) => void;
}) {
  const { starts } = line;
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useHandsOver(box, "title");
  const account = accounts?.find((a) => a.id === starter);
  if (!starts) return null;
  if (later) return <p className="text-muted-foreground">It asks you before each start.</p>;
  return (
    <div ref={box} className="grid grid-cols-[minmax(0,1fr)] gap-2">
      {!accounts ? <p className="text-muted-foreground">The accounts have not loaded.</p> : starter === undefined && !sure ? <p className="text-muted-foreground">The agent has not loaded.</p> : (
        <Changeable changes={`the agent of “${line.title}”`} open={open} setOpen={setOpen} choices={() => (
          <Agents group={`starter ${group}`} accounts={accounts} chosen={starter ?? undefined} whyNot={whyNotItself} pick={choose} disabled={disabled} {...(starts.accountId !== undefined && { mark: { id: starts.accountId, says: "The Lead suggests this" } })}>
            <Choice group={`starter ${group}`} checked={starter === null} disabled={disabled} onChoose={() => choose(null)} title="Ask me first">You start each phase with a tap.</Choice>
          </Agents>
        )}>
          {starter === null ? "It asks you before each start" : why !== undefined ? <>{account && <><Inert text={account.name} />: </>}<Inert text={why} /> Nothing of it starts</> : <>{starts.phases.length < line.workflow.phases.length ? <>Only <Inert text={both(starts.phases)} /> {starts.phases.length === 1 ? "starts by itself" : "start by themselves"}, with </> : "Starts with "}<Inert text={account?.name ?? ""} /></>}
        </Changeable>
      )}
    </div>
  );
}

/** Which of the phases that start by themselves may change files, as their workflow says. */
function writers(mine: { line: ProposalLine; phases: string[] }[]): string {
  const all = mine.flatMap(({ line, phases }) => {
    const may = line.workflow.phases.filter(({ name, readOnly }) => !readOnly && phases.includes(name)).map(({ name }) => name);
    return may.length ? [`${both(may)} of “${line.title}”`] : [];
  });
  return all.length ? both(all) : "Nothing. These phases only read.";
}

/** When each phase of a line starts that does so by itself. A wait that is not over yet can also be for a later phase only. */
function WhenItStarts({ line: { title, waits, workflow }, phases, account }: { line: ProposalLine; phases: string[]; account: Account }) {
  const free = waits.every(({ reached }) => reached);
  const now = phases.filter((name) => name === workflow.phases[0]?.name);
  const later = phases.filter((name) => !now.includes(name));
  return (
    <li>
      “<Inert text={title} />”:{" "}
      {now.length > 0 && <><Inert text={both(now)} /> {account.limit
        // Orchard starts nothing by itself at a limit. It tries again, also while the owner is away.
        ? <>starts once {!free && "no wait holds it back and "}<Inert text={account.name} /> is past its limit.</>
        : free ? "starts right after your tap." : "starts as soon as no wait holds it back. That can be right after your tap."} </>}
      {later.length > 0 && <><Inert text={both(later)} /> {later.length === 1 ? "starts" : "each start"} once the phase before is accepted{!free && " and no wait holds it back"}.</>}
    </li>
  );
}

const WAYS = { now: "Accept and start when ready", later: "Accept, start later" };

/** What is different in the same list. Most of it stands under closed details, so its name says where to look. */
function inTheList(was: Proposal["tasks"], now: Proposal["tasks"]): string {
  const parts = now.flatMap((line, i) => {
    const before = was[i];
    const what = [!same(before?.workflow, line.workflow) && "the workflow", !same(before?.optional, line.optional) && "what can be left out", !same(before?.waits, line.waits) && "the waits", !same(before?.flag, line.flag) && "the flag", before?.initiativeId !== line.initiativeId && "the initiative"].filter((one) => one !== false);
    return what.length ? [`${both(what)} of “${line.title}”`] : [];
  });
  return both(parts) || "something about a task of this list";
}

/** Whether the tap has to say what of this line is on. */
const leaves = ({ approves, optional }: ProposalLine) => approves && optional !== undefined;

/** What one tap does, and the tap. What it rests on besides is one tap away, and is named if it changes. */
function Decide({ list, chosen, project, accounts, usual, known, wants, begins, later, setLater, unread, change }: {
  list: Proposal; chosen: (line: ProposalLine) => ChosenOptional[]; project: Project; accounts: Account[] | undefined; usual: Agent | undefined; known: boolean; wants: Wanted[]; begins: Begins[]; later: boolean; setLater: (yes: boolean) => void; unread: ProposalLine | undefined; change: ReturnType<typeof useChange>;
}) {
  const { number, tasks, checks, base, flags } = list;
  const box = useRef<HTMLElement>(null);
  useHandsOver(box, "title");
  const declining = useChange();
  const choosing = useAsks(`list ${number}`, (id) => (id === usual?.accountId ? usual.asks : undefined));
  const [changing, setChanging] = useState<Id>();
  const [tries, setTries] = useState(MOST_TRIES);
  // An earlier phase that changes files can leave a failing test on purpose.
  const changers = begins.flatMap(({ line, phases }) => { const name = lastToChange(line.workflow.phases)?.name; return name !== undefined && phases.includes(name) ? [name] : []; });
  const used = [...Map.groupBy(begins, ({ accountId }) => accountId)];
  // Also one that cannot start anything now, because it can by the time of the tap.
  const watched = later ? [] : [...new Set(wants.flatMap(({ accountId }) => accountId ?? []))];
  const shown = useShown(known && accounts ? {
    list: { number, tasks, checks }, from: { base, startsFrom: project.startsFrom }, flags, accounts: accounts.map((a) => ({ ...terms(a), kind: a.kind })),
    usual, agent: project.agent, pause: pauseFor(project),
  } : undefined, {
    // In the same list a title or a point that it waits for can change, or where the pack of a workflow comes from.
    list: (was, now) => (was.number !== now.number ? "the list, because the Lead sent a new one" : !same(was.checks, now.checks) ? "the checks that test the work" : inTheList(was.tasks, now.tasks)),
    from: (was, now) => (was.base === now.base ? BRANCHES_CHANGED : `the base branch of the project, from ${was.base} to ${now.base}`),
    flags: "the flag of a task that this list waits for",
    accounts: (was, now) => both(watched.flatMap((id) => accountsChanged(was, now, id) ?? [])) || undefined,
    usual: (was, now) => (later ? undefined : wants.some((one) => one.usual) ? agentChanged({ picked: false, accountId: undefined })(was, now)
      : watched.map((accountId) => agentChanged({ picked: true, accountId })(was, now)).find(Boolean)),
    // Only the Host compares it. Where it changes who starts, `usual` says so.
    agent: () => undefined,
    pause: (was, now) => (used.length ? pauseChanged(was, now) : undefined),
  });
  const [approved, drafts] = [tasks.filter((line) => line.approves), tasks.filter((line) => !line.approves)];
  // What cannot start says so at its line, and the rest can. The button waits only where nothing is left to start, or for a tool's first answer.
  const stuck = later || !accounts ? undefined : wants.flatMap(({ line, accountId, why }) => {
    const held = why === undefined ? notNamed(choosing.of(accountId)) : !begins.length || accounts.some((a) => a.id === accountId && a.asking) ? why : undefined;
    return held === undefined ? [] : [`“${line.title}” cannot start by itself. ${held} Or choose “Ask me first” for it.`];
  })[0];
  const accept = (
    <Act look="go" change={change} shown={shown} about={approved.some(({ untouched }) => untouched) ? "untouched" : undefined} off={declining.busy ? "Off while the list is being declined." : unread ? `First show the whole design of “${unread.title}”.` : stuck} onAct={(was) =>
      void change.send<Proposal[], AcceptProposal>(`${paths.project(list.projectId)}/proposals/accept`, {
        proposal: was.list.number, ...was.from, flags: was.flags,
        starts: begins.flatMap(({ line, accountId }) => {
          const on = was.accounts.find((a) => a.id === accountId);
          return on ? [{ key: line.key, kind: on.kind, ...chosenAccount(on), ...sentAsks(choosing.of(accountId)) }] : [];
        }),
        ...(begins.some((one) => one.usual) && { usual: was.agent ? { agent: was.agent } : {} }),
        ...(begins.length > 0 && { ...was.pause, tries }),
        ...(was.list.tasks.some(leaves) && { optional: was.list.tasks.filter(leaves).map((line) => ({ key: line.key, chosen: chosen(line) })) }),
      }, { say: `${count(was.list.tasks.length, "task")} created`, shows: paths.read.proposals(list.projectId), sent: choosing.draft, focus: "title" })}>{wants.length ? later ? WAYS.later : WAYS.now : tasks.length === 1 ? "Accept" : `Accept ${every(tasks.length)}`}</Act>
  );
  return (
    <section ref={box} className={cardVariants({ tone: "needs" })} aria-labelledby="decide">
      <h2 id="decide" className="text-lg font-semibold">Your decision</h2>
      {known && used.length === 0 && <p>Nothing starts. Each task asks you first.</p>}
      {used.map(([id, mine]) => {
        const account = accounts?.find((a) => a.id === id);
        if (!account) return null;
        const words = <span className="text-foreground">{share(mine.length, tasks.length)} {mine.length === 1 ? "starts by itself" : "start by themselves"}{project.paused && " once the project goes on,"} with <AgentWords account={account} of={choosing.of(id)} /></span>;
        return (
          <div key={id} role="group" aria-label={`Starts with ${account.name}`} className="grid grid-cols-[minmax(0,1fr)] gap-2">
            {account.kind === "stand_in" ? <p>{words}</p> : (
              <Changeable changes={`what ${account.name} is asked for`} open={changing === id} setOpen={(open) => setChanging(open ? id : undefined)} choices={() => <ChooseAsks alone group={`list ${id}`} account={account} asking={choosing.of(id)} onAsk={(next) => choosing.ask(id, next)} />}>{words}</Changeable>
            )}
            <BeforeStart alone account={account} who="worker" />
          </div>
        );
      })}
      {begins.length > 0 && <HowOften tries={tries} set={setTries} runs={begins.reduce((all, { phases }) => all + phases.length + tries, 0)} change={[...new Set(changers)]} each={begins.length > 1} />}
      <p>
        {approved.length > 0 && <>You approve the {approved.length === 1 ? "design" : "designs"} of <Titles of={approved} />.</>}
        {drafts.length > 0 && <> <Titles of={drafts} /> {drafts.length === 1 ? "stays a draft" : "stay drafts"} for later.</>}
        {approved.length > 0 && checks.length === 0 && " This project has no checks."}
      </p>
      {approved.some(({ untouched }) => untouched) && (
        <div id="untouched" className="grid gap-1">
          {approved.map(({ key, title, untouched }) => untouched && <p key={key}>“<Inert text={title} />”: <Inert text={stillTemplate(untouched)} /></p>)}
        </div>
      )}
      <More title="Details">{() => (
        <>
          <Facts rows={[
            ["Starts from", <>the branch <code><Inert text={base} /></code></>],
            ...(approved.length > 0 && checks.length > 0 ? [["Checks", <ul className="grid list-none gap-1">{checks.map((check) => <li key={check.name}><CommandLine check={check} /></li>)}</ul>] as [string, ReactNode]] : []),
          ]} />
          {used.map(([id, mine]) => {
            const account = accounts?.find((a) => a.id === id);
            return account && (
              <Facts key={id} rows={[
                ["Agent", <Inert text={account.name} />],
                ["Starts", <ul className="grid list-none gap-1">{mine.map(({ line, phases }) => <WhenItStarts key={line.key} line={line} phases={phases} account={account} />)}</ul>],
                // A tool either names a person, whom Orchard can tell from another one, or the Host says above that it cannot.
                ...(account.runsAs !== undefined || account.signedIn === undefined ? [] : [["Runs as", <>The person who is signed in to <Inert text={account.name} /> now. If that is somebody else later, it asks you before each start.</>] as [string, ReactNode]]),
                ...(account.plugin === undefined ? [["Can reach", <Inert text={account.reach} />] as [string, ReactNode]] : []),
                ["Changes files", <Inert text={writers(mine)} />],
              ]} />
            );
          })}
        </>
      )}</More>
      <div className="flex flex-wrap items-start justify-end gap-2">
        <a className="inline-flex min-h-8 items-center px-2 text-sm text-muted-foreground touch:min-h-touch" href={href(["projects", list.projectId, "lead"])}>Ask the Lead for changes</a>
        <Decline list={list} draft={choosing.draft} change={declining} off={change.busy && "Off while the list is being accepted."} />
        {wants.length ? <Ways of={WAYS} value={later ? "later" : "now"} onValue={(way) => setLater(way === "later")}>{accept}</Ways> : accept}
      </div>
    </section>
  );
}

function Decline({ list, draft, change, off }: { list: Proposal; draft: string; change: ReturnType<typeof useChange>; off: string | false }) {
  const shown = useShown({ number: list.number }, { number: "the list, because the Lead sent a new one" });
  return (
    <Act change={change} shown={shown} off={off} onAct={(was) =>
      void change.send<Proposal[], DeclineProposal>(`${paths.project(list.projectId)}/proposals/decline`, { proposal: was.number }, {
        say: "Declined. Nothing was created", shows: paths.read.proposals(list.projectId), sent: draft, focus: "title",
      })}>Decline</Act>
  );
}

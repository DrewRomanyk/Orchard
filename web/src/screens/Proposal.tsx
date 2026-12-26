import { useId, useRef, useState, type ReactNode } from "react";
import { together } from "../api/host.ts";
import * as paths from "../api/paths.ts";
import type { AcceptProposal, Account, DeclineProposal, Id, InitiativeSummary, ListWaits, Project, Proposal, ProposalLine } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { cardVariants } from "../components/card.tsx";
import { Choice, Choices } from "../components/choice.tsx";
import { Sign } from "../frame/Glyph.tsx";
import { Doc, Inert, Said } from "../text/Text.tsx";
import { Act, Facts, Missing, More, Quote, Title, WaitPage, When } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { focusOn, useChange, useHandsOver, useRead } from "../ui/use.ts";
import { accountName, count, list as both, stillTemplate } from "../ui/words.ts";
import { Kept, RunsAs } from "./AskAgain.tsx";
import { ChooseAsks, notNamed, sentAsks, useAsks } from "./Asks.tsx";
import { whyNotItself } from "./ByItself.tsx";
import { accountsChanged, chosenAccount, terms } from "./facts.ts";
import { FromThread } from "./HandOver.tsx";
import { Limit, useAccounts } from "./Limit.tsx";
import { Line } from "./Needs.tsx";
import { CommandLine } from "./ProjectSettings.tsx";

/** Where one of the Lead's lists stands. Each message of the owner has its own. */
export const listAt = ({ projectId, message }: ListWaits) => href(["projects", projectId, "proposal"], { message });

/** One of the Lead's lists, as a row under "Needs you". The Host's inbox says which ones wait. */
export function WaitingList({ of, project }: { of: ListWaits; project: Project | undefined }) {
  const list = useRead(paths.read.proposals(of.projectId)).value?.find((one) => one.state === "open" && one.message?.n === of.message);
  return (
    <Line id={`p-${of.projectId}-${of.message ?? ""}`} to={listAt(of)} where={project?.name} name="New tasks" state="approve_design" {...(list && { at: list.at })}
      title={list ? `Accept the Lead’s list of ${count(list.tasks.length, "new task")}?` : "Accept the Lead’s list of new tasks?"}>
      {list && <p className="line-clamp-3 text-sm text-muted-foreground"><Titles of={list.tasks} /></p>}
    </Line>
  );
}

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
          <div className="grid max-w-3xl grid-cols-[minmax(0,1fr)] content-start gap-5 px-4 pt-5 pb-16 font-sans text-base sm:px-6">
            {list ? <List list={list} project={project} initiatives={initiatives} /> : (
              <div className="grid gap-1">
                <Above project={project} />
                <Title name="New tasks from the Lead" className="font-sans text-xl font-bold tracking-normal">No new tasks from the Lead</Title>
                <p>{message === undefined ? "The Lead of this project has not proposed any so far." : "The list for this message is not here any more."}</p>
              </div>
            )}
            {others.length > 0 && (
              <section aria-labelledby="others" className="grid justify-items-start gap-1 border-t border-border pt-4">
                <h2 id="others" className="font-semibold">Other lists that wait</h2>
                {others.map((one) => <a key={one.number} className="inline-flex min-h-8 items-center text-primary touch:min-h-touch" href={listAt({ projectId: id, ...(one.message && { message: one.message.n }) })}>{count(one.tasks.length, "new task")}{one.message && <>, for <Quote text={one.message.text} /></>}</a>)}
              </section>
            )}
          </div>
        );
      }}
    </WaitPage>
  );
}

const Above = ({ project }: { project: Project }) => <p className="text-sm"><a className="text-primary" href={href(["projects", project.id])}><Inert text={project.name} /></a></p>;

const STATE = { open: "Needs your decision", accepted: "Accepted", declined: "Declined" };

/** Who starts a line: an account, or nobody (`null`), so that it asks the owner first. */
type Starter = Id | null;

function List({ list, project, initiatives }: { list: Proposal; project: Project; initiatives: InitiativeSummary[] | undefined }) {
  const accounts = useAccounts().value;
  const open = list.state === "open";
  // What was chosen or read for one list says nothing about the next one.
  const at = (key: string) => `${list.number} ${key}`;
  const [chosen, setChosen] = useState<Record<string, Starter>>({});
  const [full, setFull] = useState<Record<string, boolean>>({});
  const starter = (line: ProposalLine): Starter => (line.starts ? chosen[at(line.key)] ?? (Object.hasOwn(chosen, at(line.key)) ? null : line.starts.accountId) : null);
  const cut = (line: ProposalLine) => line.approves && !full[at(line.key)] && line.design.split("\n").length > MOST;
  const n = list.tasks.length;
  const change = useChange();
  return (
    <>
      <div className="grid gap-1">
        <Above project={project} />
        <p><Sign state={open ? "approve_design" : list.state === "accepted" ? "done" : "dropped"}>{STATE[list.state]}</Sign></p>
        <Title name="New tasks from the Lead" className="font-sans text-xl font-bold tracking-normal">{count(n, "new task")} from the Lead</Title>
        {list.message && <p className="line-clamp-3 text-muted-foreground">For your message <Quote text={list.message.text} /></p>}
        {list.decision && <p className="text-muted-foreground">Decided by <Inert text={list.decision.by} />, <When at={list.decision.at} /></p>}
      </div>
      {open && <InShort list={list} accounts={accounts} starter={starter} />}
      {!open && <Decided list={list} />}
      <Said lead={open ? "asks" : "says"} by={`The Lead, with ${accountName(accounts, list.accountId)}`}>
        <p><Inert text={list.why} /></p>
        <p className="text-sm text-muted-foreground"><When at={list.at} /></p>
      </Said>
      <ol className="grid list-none grid-cols-[minmax(0,1fr)] gap-4">
        {list.tasks.map((line) => (
          <Task key={line.key} line={line} list={list} initiative={initiatives?.find((one) => one.id === line.initiativeId)}>
            <Design line={line} cut={cut(line)} open={open} showAll={() => setFull({ ...full, [at(line.key)]: true })} />
            {list.state === "accepted" && line.starts && <p>You let <Inert text={both(line.starts.phases)} /> start by {line.starts.phases.length === 1 ? "itself" : "themselves"} with <Inert text={accountName(accounts, line.starts.accountId)} />.</p>}
            {open && <Starting line={line} group={at(line.key)} accounts={accounts} starter={starter(line)} disabled={change.busy} choose={(next) => setChosen({ ...chosen, [at(line.key)]: next })} />}
          </Task>
        ))}
      </ol>
      {open && <Decide list={list} project={project} accounts={accounts} starter={starter} unread={list.tasks.find(cut)} change={change} />}
    </>
  );
}

/** What the decision comes to, for whoever has not read all of it yet. It stands far below on a phone. */
function InShort({ list: { tasks }, accounts, starter }: { list: Proposal; accounts: Account[] | undefined; starter: (line: ProposalLine) => Starter }) {
  const on = tasks.flatMap((line) => starter(line) ?? []);
  return (
    <p>
      {on.length === 0 ? "Nothing starts by itself." : <>{on.length} of {tasks.length} {on.length === 1 ? "starts by itself" : "start by themselves"}, on <Inert text={both([...new Set(on)].map((id) => accountName(accounts, id)))} />.</>}
      {" "}You decide <button type="button" className="link" onClick={() => focusOn("decide")}>at the end</button>.
    </p>
  );
}

function Decided({ list }: { list: Proposal }) {
  return list.state === "accepted" ? <p>Each of these is a task now. Open it to see where it stands.</p>
    : <p>Nothing of this was created. <ToTheLead project={list.projectId}>Tell the Lead what should be different</ToTheLead>, and it can send a new list.</p>;
}

const ToTheLead = ({ project, children }: { project: Id; children: ReactNode }) => <a className="text-primary" href={href(["projects", project, "lead"])}>{children}</a>;

function Task({ line, list, initiative, children }: { line: ProposalLine; list: Proposal; initiative: InitiativeSummary | undefined; children: ReactNode }) {
  const id = useId();
  const { title, outcome, workflow, flag, waits, taskId, initiativeId, cameFrom } = line;
  return (
    <li>
      <section className={cardVariants()} aria-labelledby={id}>
        <div className="grid gap-1">
          <h2 id={id} className="text-lg font-semibold">{taskId === undefined ? <Inert text={title} /> : <a className="text-primary" href={href(["tasks", taskId])}><Inert text={title} /></a>}</h2>
          <p><Inert text={outcome} /></p>
          {cameFrom && <p className="text-muted-foreground">From the thread <FromThread from={cameFrom} /></p>}
        </div>
        <Facts rows={[
          ["Workflow", <><Inert text={workflow.name} />. Pack: <Inert text={workflow.pack} />{workflow.packFrom !== "orchard" && ", not Orchard’s own"}</>],
          ["Phases", (
            <ul className="grid list-none gap-0.5">
              {workflow.phases.map((phase) => <li key={phase.name}><Inert text={phase.name} />{phase.readOnly ? " reads only, changes no files" : " may change files"}</li>)}
            </ul>
          )],
          ...(initiativeId === undefined ? [] : [["Goes into", <a className="text-primary" href={href(["initiatives", initiativeId])}>{initiative ? <Inert text={initiative.name} /> : "An initiative"}</a>] as [string, ReactNode]]),
          ...(flag === undefined ? [] : [["Ships behind", <>the flag <code><Inert text={flag} /></code></>] as [string, ReactNode]]),
          ["Waits", waits.length === 0 ? "For no other task" : (
            <ul className="grid list-none gap-1.5">
              {waits.map((wait, i) => (
                <li key={i}>
                  <Inert text={wait.says} />{wait.why && <> <span className="text-muted-foreground">Why: <Quote text={wait.why} /></span></>}{" "}
                  {wait.on !== undefined ? <><a className="text-primary" href={href(["tasks", wait.on])}>Open that task</a><Awaited flag={list.flags.find(({ taskId }) => taskId === wait.on)?.flag} /></>
                    : list.tasks.some((one) => one.key === wait.onNew) && <span className="text-muted-foreground">It is in this list too.</span>}
                </li>
              ))}
            </ul>
          )],
        ]} />
        {children}
      </section>
    </li>
  );
}

/** The flag that a wait is about, as it is called now. The Host names it only for such a wait. */
const Awaited = ({ flag }: { flag: string | undefined }) => flag !== undefined && <>. Its flag is <code><Inert text={flag} /></code>.</>;

/** So many lines of a design are drawn at once, as on a task's page. */
const MOST = 2000;

/** Accepting the list approves some of the designs, so those are open. A draft is for later. */
function Design({ line: { design, approves, untouched }, cut, open, showAll }: { line: ProposalLine; cut: boolean; open: boolean; showAll: () => void }) {
  const own = open && approves;
  const box = useRef<HTMLDivElement>(null);
  const text = <div className="rounded-lg border border-border px-4 py-3.5 sm:px-5"><Doc text={cut ? design.split("\n", MOST).join("\n") : design} top={own ? 4 : 3} /></div>;
  if (!own) return <More title={approves ? "Its design" : open ? "The draft of its design. You approve it later" : "The draft of its design"}>{() => text}</More>;
  return (
    <div ref={box} tabIndex={-1} role="group" aria-label="Its design" className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
      <h3 className="font-semibold">Its design, which you approve with this list</h3>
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

/** What starts by itself in one task, and the owner's choice of who does it. The phases change only with a new list. */
function Starting({ line, group, accounts, starter, disabled, choose }: {
  line: ProposalLine; group: string; accounts: Account[] | undefined; starter: Starter; disabled: boolean; choose: (next: Starter) => void;
}) {
  const { approves, starts } = line;
  const box = useRef<HTMLFieldSetElement>(null);
  useHandsOver(box, "title");
  if (!starts) return <p>{approves ? "It asks you before each start." : "Nothing of it starts before you approve its design."}</p>;
  return (
    <fieldset ref={box} className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <legend className="mb-2 font-semibold">How {starts.phases.length === 1 ? "does" : "do"} <Inert text={both(starts.phases)} /> start?</legend>
      {!accounts ? <p className="text-muted-foreground">The accounts have not loaded.</p> : (
        <Choices>
          {accounts.map((a) => {
            const why = whyNotItself(a);
            return (
              <Choice key={a.id} group={`starter ${group}`} checked={a.id === starter} disabled={disabled || why !== undefined} onChoose={() => choose(a.id)}
                title={<>By {starts.phases.length === 1 ? "itself" : "themselves"} with <Inert text={a.name} />{a.id === starts.accountId && <span className="font-normal text-muted-foreground"> · The Lead suggests this</span>}</>}>
                {why === undefined ? <>Who pays: <Inert text={a.pays} /></> : <Inert text={why} />}
              </Choice>
            );
          })}
          <Choice group={`starter ${group}`} checked={starter === null} disabled={disabled} onChoose={() => choose(null)} title="Ask me first">You start each phase with a tap.</Choice>
        </Choices>
      )}
    </fieldset>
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

/** Everything that one tap does, in one place, and the tap. */
function Decide({ list, project, accounts, starter, unread, change }: {
  list: Proposal; project: Project; accounts: Account[] | undefined; starter: (line: ProposalLine) => Starter; unread: ProposalLine | undefined; change: ReturnType<typeof useChange>;
}) {
  const { number, tasks, checks, base, flags } = list;
  const box = useRef<HTMLElement>(null);
  useHandsOver(box, "title");
  const declining = useChange();
  const choosing = useAsks(`list ${number}`);
  const lines = tasks.flatMap((line) => {
    const accountId = starter(line);
    return line.starts && accountId !== null ? [{ line, accountId, phases: line.starts.phases }] : [];
  });
  const used = [...Map.groupBy(lines, ({ accountId }) => accountId)];
  const shown = useShown(accounts && { list: { number, tasks, checks }, base, flags, accounts: accounts.map((a) => ({ ...terms(a), kind: a.kind })) }, {
    // In the same list a title or a point that it waits for can change, or where the pack of a workflow comes from.
    list: (was, now) => (was.number === now.number ? "something about a task of this list" : "the list, because the Lead sent a new one"),
    base: (was, now) => `the base branch of the project, from ${was} to ${now}`,
    flags: "the flag of a task that this list waits for",
    accounts: (was, now) => both(used.flatMap(([id]) => accountsChanged(was, now, id) ?? [])) || undefined,
  });
  const [approved, drafts] = [tasks.filter((line) => line.approves), tasks.filter((line) => !line.approves)];
  const stuck = accounts && lines.flatMap(({ line, accountId }) => {
    const account = accounts.find((a) => a.id === accountId);
    const why = account ? whyNotItself(account) ?? notNamed(choosing.of(accountId)) : "Its account is not here any more.";
    return why === undefined ? [] : [`“${line.title}” cannot start by itself. ${why} Or choose “Ask me first” for it.`];
  })[0];
  const all = tasks.length === 1 ? "Accept this task" : `Accept all ${tasks.length} tasks`;
  return (
    <section ref={box} className={cardVariants({ tone: "needs" })} aria-labelledby="decide">
      <h2 id="decide" tabIndex={-1} className="text-lg font-semibold">What happens if you accept</h2>
      <p>{tasks.length === 1 ? "This task is" : `All ${tasks.length} tasks are`} created in <Inert text={project.name} />, and {tasks.length === 1 ? "its work starts" : "their work starts"} from the branch <code><Inert text={base} /></code>. Until then {tasks.length === 1 ? "it does not exist" : "none exists"}.</p>
      {approved.length > 0 && (
        <div className="grid gap-1">
          <p><b>You approve {approved.length === 1 ? "the design" : `${approved.length} designs`}</b> of <Titles of={approved} />{checks.length ? `, and that ${checks.length === 1 ? "this check tests" : "these checks test"} the work:` : ". This project has no checks."}</p>
          {checks.length > 0 && <ul className="grid gap-1 pl-4.5">{checks.map((check) => <li key={check.name}><CommandLine check={check} /></li>)}</ul>}
        </div>
      )}
      {drafts.length > 0 && <p>The design of <Titles of={drafts} /> stays a draft. You approve {drafts.length === 1 ? "it" : "each"} later.</p>}
      {used.map(([id, mine]) => {
        const account = accounts?.find((a) => a.id === id);
        const agents = mine.reduce((sum, { phases }) => sum + phases.length, 0);
        return account && (
          <div key={id} role="group" aria-label={`Starts with ${account.name}`} className="grid grid-cols-[minmax(0,1fr)] gap-2">
            <p><b>This starts {agents === 1 ? "an agent" : `${agents} agents`} on <Inert text={account.name} /> without another tap.</b></p>
            <ul className="grid gap-1 pl-4.5">{mine.map(({ line, phases }) => <WhenItStarts key={line.key} line={line} phases={phases} account={account} />)}</ul>
            <Facts rows={[
              ["Who pays", <Inert text={account.pays} />],
              // A tool either names a person, whom Orchard can tell from another one, or the Host says that it cannot.
              ...(account.runsAs !== undefined ? [["Runs as", <RunsAs account={account} />] as [string, ReactNode]] : account.signedIn === undefined ? [] : [["Runs as", <>The person who is signed in to <Inert text={account.name} /> now. If that is somebody else later, it asks you before each start.</>] as [string, ReactNode]]),
              ["Can reach", <Inert text={account.reach} />],
              ["Changes files", <Inert text={writers(mine)} />],
            ]} />
            <Limit account={account} />
            <Kept account={account} />
            <ChooseAsks alone group={`list ${id}`} account={account} asking={choosing.of(id)} onAsk={(next) => choosing.ask(id, next)} />
          </div>
        );
      })}
      {used.length === 0 ? <p>Nothing starts. Each task asks you first.</p>
        : <p className="text-sm text-muted-foreground">If a phase fails, only that phase asks you again; later ones still start by themselves. For a task it all ends if its design, its flag, what it waits for or the account changes.</p>}
      {approved.some(({ untouched }) => untouched) && (
        <div id="untouched" className="grid gap-1">
          {approved.map(({ key, title, untouched }) => untouched && <p key={key}>“<Inert text={title} />”: <Inert text={stillTemplate(untouched)} /></p>)}
        </div>
      )}
      <Act look="go" change={change} shown={shown} about={approved.some(({ untouched }) => untouched) ? "untouched" : undefined} off={declining.busy ? "Off while the list is being declined." : unread ? `First show the whole design of “${unread.title}”.` : stuck} onAct={(was) =>
        void change.send<Proposal[], AcceptProposal>(`${paths.project(list.projectId)}/proposals/accept`, {
          proposal: was.list.number, base: was.base, flags: was.flags,
          starts: lines.flatMap(({ line, accountId }) => {
            const on = was.accounts.find((a) => a.id === accountId);
            return on ? [{ key: line.key, kind: on.kind, ...chosenAccount(on), ...sentAsks(choosing.of(accountId)) }] : [];
          }),
        }, { say: `${count(was.list.tasks.length, "task")} created`, shows: paths.read.proposals(list.projectId), sent: choosing.draft, focus: "title" })}>{all}</Act>
      <Decline list={list} draft={choosing.draft} change={declining} off={change.busy && "Off while the list is being accepted."} />
    </section>
  );
}

function Decline({ list, draft, change, off }: { list: Proposal; draft: string; change: ReturnType<typeof useChange>; off: string | false }) {
  const shown = useShown({ number: list.number }, { number: "the list, because the Lead sent a new one" });
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2 border-t border-border pt-3">
      <p>You take all of it or nothing. If something should be different, decline the list and <ToTheLead project={list.projectId}>write to the Lead</ToTheLead>. It can send a new one.</p>
      <Act change={change} shown={shown} off={off} onAct={(was) =>
        void change.send<Proposal[], DeclineProposal>(`${paths.project(list.projectId)}/proposals/decline`, { proposal: was.number }, {
          say: "Declined. Nothing was created", shows: paths.read.proposals(list.projectId), sent: draft, focus: "title",
        })}>Decline the list</Act>
    </div>
  );
}

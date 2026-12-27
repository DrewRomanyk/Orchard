import { useEffect, useState, type ReactNode } from "react";
import { LONGEST_FOR_LEAD } from "../api/generated.ts";
import { together } from "../api/host.ts";
import * as paths from "../api/paths.ts";
import type { Account, InitiativeSummary, Lead, LeadMessage, Project, SetLead, Thread, ThreadMessage } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Choice, Choices } from "../components/choice.tsx";
import { Talk } from "../components/icons.tsx";
import { Segmented } from "../components/segmented.tsx";
import { PanelLink, PanelTitle, useRoomForPanel } from "../frame/SidePanel.tsx";
import { Composer, useWish } from "../talk/Composer.tsx";
import { Conversation } from "../talk/Conversation.tsx";
import { atBeginning } from "../talk/history.ts";
import { isWaiting } from "../talk/steps.ts";
import { Words } from "../talk/Steps.tsx";
import { plain } from "../text/inert.ts";
import { Inert, OneLine, Said } from "../text/Text.tsx";
import { Act, More, Quote, Wait, When } from "../ui/parts.tsx";
import { go, href } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { focusOn, useChange, useDemo, useDraft, useHost, useRead } from "../ui/use.ts";
import { accountName } from "../ui/words.ts";
import { leadPanel } from "./about.ts";
import { AskAgain, askingFirst, Kept, RunsAs } from "./AskAgain.tsx";
import { accountsChanged, notReady, terms } from "./facts.ts";
import { NewInitiativeForm } from "./InitiativeForm.tsx";
import { theLead, toLead } from "./LeadRun.tsx";
import { LeadTool } from "./LeadTalk.tsx";
import { useAccounts } from "./Limit.tsx";
import { ChooseRepository } from "./NewProject.tsx";
import { moveWords, TaskOfThread, useTaskSent } from "./NewTask.tsx";
import { Through } from "./Plugins.tsx";
import { theAgent } from "./Threads.tsx";

// Where the owner makes a task of a thread: they hand it to the Lead of a project, which then proposes tasks, or write the task themselves. See docs/decisions/017-threads.md.

const LINK = "text-primary";

/** What the owner chose here. It stays while they look elsewhere. */
interface Turn {
  project?: string;
  /** For each project the one they chose in it. The name is there before the list has a new one. */
  initiatives?: Record<string, { id: string; name: string }>;
  /** They write the task themselves. */
  self?: boolean;
  /** What they make new right here. */
  adds?: "project" | "initiative" | undefined;
  /** How often they began that. An answer belongs to the form that asked for it, and not to one that they opened since. */
  began?: number;
}
const turnOf = (thread: string) => `thread ${thread} turn`;
const useTurn = (thread: string) => useDraft<Turn>(turnOf(thread));

/** An address from before, when each of these was a page. It opens the same beside the thread. */
export function ToTurn({ thread, ...more }: { thread: string } & Pick<Turn, "project" | "self" | "adds">) {
  const [turn, keep] = useTurn(thread);
  useEffect(() => {
    keep({ ...turn, ...more });
    go(href(["threads", thread], { panel: `turn.${thread}` }), { replace: true });
  }, []);
  return null;
}

/** In the panel beside the thread. */
export function TurnPanel({ id }: { id: string }) {
  const [thread, talk, projects, initiatives] = [useRead(paths.read.thread(id)), useRead(paths.read.threadTalk(id)), useRead(paths.read.projects), useRead(paths.read.initiatives)];
  return (
    <div className="@container flex flex-col [--gutter:1rem]">
      <PanelTitle name="Turn into a task">Turn into a task</PanelTitle>
      <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-4 px-(--gutter) pt-4 pb-10">
        <Wait of={together({ thread, talk, projects, initiatives })} what="the thread">
          {({ thread, talk, projects, initiatives }) => <Where thread={thread} talk={talk} projects={projects} initiatives={initiatives} />}
        </Wait>
      </div>
    </div>
  );
}

const [PROJECT, INITIATIVE] = ["turn-project", "turn-initiative"];
const NEW = "+";

function Where({ thread, talk, projects, initiatives }: { thread: Thread; talk: ThreadMessage[]; projects: Project[]; initiatives: InitiativeSummary[] }) {
  const accounts = useAccounts().value;
  const beside = useRoomForPanel();
  const demo = useDemo();
  const host = useHost();
  const [turn = {}, keep] = useTurn(thread.id);
  // An answer can come long after its tap, so it looks at what holds by then.
  const now = () => host.draft<Turn>(turnOf(thread.id)) ?? {};
  const set = (more: Partial<Turn>) => keep({ ...now(), ...more });
  const add = (adds: Turn["adds"]) => set({ adds, began: (now().began ?? 0) + 1 });
  const stillAdds = () => now().adds === turn.adds && now().began === turn.began;
  const { open } = useWish(aboutThread(thread.id));
  // What was sent went to one project. Until its end is known there is no other one. Without a Lead it cannot be sent again.
  const under = projects.find(({ id, lead }) => id === open?.project && lead);
  const chosen = projects.find(({ id }) => id === turn.project) ?? (projects.length === 1 ? projects[0] : undefined);
  const project = under ?? chosen;
  const sent = useTaskSent(project?.id ?? "", thread.id);
  const self = !under && (turn.self === true || sent);
  const locked = under !== undefined || sent;
  // Afterwards it stays with that project.
  const elsewhere = under !== undefined && (under !== chosen || turn.self === true);
  useEffect(() => { if (elsewhere) set({ project: under!.id, self: false }); });

  const adds = locked ? undefined : turn.adds === "project" && demo ? undefined : turn.adds;
  const all = initiatives.filter((one) => one.projectId === project?.id);
  const picked = project && turn.initiatives?.[project.id];
  const its = under ? open?.told.initiative : picked?.id;
  const known = all.find(({ id }) => id === its);
  const initiative = its === undefined ? undefined : { id: its, name: known?.name ?? picked?.name ?? "This initiative" };
  const over = known?.confirmedAt !== undefined && !locked ? "This initiative is complete. Choose another one, or none." : undefined;
  const pickInitiative = (one: { id: string; name: string } | undefined) => {
    const { [project!.id]: _, ...others } = now().initiatives ?? {};
    set({ adds: undefined, initiatives: one ? { ...others, [project!.id]: { id: one.id, name: one.name } } : others });
  };
  const pickProject = (id: string) => {
    if (project && self) moveWords(host, project.id, id, thread.id);
    set({ project: id, adds: undefined });
  };
  const lead = project?.lead;
  return (
    <>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5"><p className="text-sm font-semibold">Linked thread</p><p className="flex min-w-0 items-center gap-2 rounded-md border border-border px-3 py-1.5"><Talk className="size-4 shrink-0 text-muted-foreground" /><a className="flex min-h-7 min-w-0 flex-1 items-center text-foreground touch:min-h-touch" href={href(["threads", thread.id])}><OneLine text={thread.begins} /></a></p></div>
      {!beside && <More title="Read the thread here">{() => <Conversation to={theAgent(thread)} talk={talk} accounts={accounts} fromTop />}</More>}
      <fieldset disabled={locked} className="grid grid-cols-[minmax(0,1fr)] gap-3">
        <div className="field">
          <label htmlFor={PROJECT}>Project</label>
          <select id={PROJECT} value={adds === "project" ? NEW : project?.id ?? ""} aria-describedby={project && !adds ? "turn-lead" : undefined} onChange={(event) => (event.target.value === NEW ? add("project") : pickProject(event.target.value))}>
            {!project && <option value="" disabled>{projects.length ? "Choose a project" : "You have no project yet"}</option>}
            {projects.map((one) => <option key={one.id} value={one.id}>{plain(one.name)}</option>)}
            {!demo && <option value={NEW}>+ New project…</option>}
          </select>
          {project && adds !== "project" && <p id="turn-lead" className="text-sm text-muted-foreground">{lead ? <>Its Lead is on <Inert text={accountName(accounts, lead.accountId)} />.</> : "It has no Lead yet."}{project.paused && " It is paused."}</p>}
        </div>
        {project && adds !== "project" && (
          <div className="field">
            <label htmlFor={INITIATIVE}>Initiative</label>
            <select id={INITIATIVE} value={adds === "initiative" ? NEW : its ?? ""} aria-describedby={over && "turn-over"} onChange={({ target: { value } }) => {
              if (value === NEW) add("initiative");
              else pickInitiative(all.find(({ id }) => id === value));
            }}>
              <option value="">No initiative</option>
              {all.filter((one) => one.confirmedAt === undefined || one.id === its).map((one) => <option key={one.id} value={one.id}>{plain(one.name)}</option>)}
              {initiative && !known && <option value={initiative.id}>{plain(initiative.name)}</option>}
              <option value={NEW}>+ New initiative…</option>
            </select>
            {over && <p id="turn-over" role="status" className="text-sm">{over}</p>}
          </div>
        )}
      </fieldset>
      {adds === "project" && <AddHere name="New project" cancel={() => { set({ adds: undefined }); focusOn(PROJECT); }}><ChooseRepository pick={({ id }) => {
        if (!stillAdds()) return;
        pickProject(id);
        focusOn(PROJECT);
      }} /></AddHere>}
      {adds === "initiative" && project && <AddHere name="New initiative" cancel={() => { set({ adds: undefined }); focusOn(INITIATIVE); }}><NewInitiativeForm key={project.id} project={project} next={(made) => {
        if (!stillAdds() || (now().project ?? project.id) !== project.id) return;
        pickInitiative(made);
        focusOn(INITIATIVE);
      }} /></AddHere>}
      {project && !adds && (
        <>
          <fieldset disabled={locked}>
            <Segmented aria-label="Who writes the task" options={{ lead: "The Lead proposes it", self: "I write it" }} value={self ? "self" : "lead"} onValueChange={(way) => set({ self: way === "self" })} />
          </fieldset>
          {self ? <TaskOfThread thread={thread.id} project={project} initiative={its} off={over} />
            : lead ? <ForTheLead key={project.id} thread={thread} talk={talk} project={project} lead={lead} accounts={accounts} initiative={initiative} off={over} />
            : <NoLead key={project.id} project={project} accounts={accounts} />}
        </>
      )}
    </>
  );
}

/** Something new that the rest is for, so that waits until it is there. */
const AddHere = ({ name, cancel, children }: { name: string; cancel: () => void; children: ReactNode }) => (
  <section aria-labelledby="turn-adds" className="grid grid-cols-[minmax(0,1fr)] gap-4 border-t border-border pt-3">
    <div className="flex items-center justify-between gap-2"><h2 id="turn-adds" className="text-base font-semibold">{name}</h2><Button variant="outline" size="sm" className="touch:min-h-touch" onClick={cancel}>Cancel</Button></div>
    {children}
  </section>
);

/** There is one wish for each thread. */
const aboutThread = (id: string) => `thread ${id} task`;

/** The field for a wish. Whoever has just chosen a Lead goes on there. */
export const WISH = "wish";
/** What stands beside the button, for whoever does not see the page. */
const HANDED = "handed";

interface ToLead {
  thread: Thread; talk: ThreadMessage[]; project: Project; lead: Lead; accounts: Account[] | undefined; initiative: { id: string; name: string } | undefined; off: string | undefined;
}

function ForTheLead(to: ToLead) {
  const { project } = to;
  const said = useRead(paths.read.leadTalk(project.id));
  return <Wait of={said} what="what you and the Lead wrote">{(said) => <Wish {...to} said={said} />}</Wait>;
}

function Wish({ thread, talk, project, lead, said, accounts, initiative, off }: ToLead & { said: LeadMessage[] }) {
  const written = useWish(aboutThread(thread.id)).to(project.id);
  const change = useChange(undefined, true);
  // What the Lead writes while the owner is here. What stood there before is in its conversation.
  const [before] = useState(() => said.at(-1)?.n ?? 0);
  const since = said.filter(({ n, from }) => n > before && from === "lead");
  const last = talk.at(-1);
  if (!last) return null;
  const newest = written.told?.thread?.newest ?? last.n;
  const theirs = () => go(href(["projects", project.id], { panel: leadPanel(project.id) }));
  const sending = toLead(project.paused, lead, accounts?.find((one) => one.id === lead.accountId));
  return (
    <>
      <p className="text-muted-foreground">You say what you want, and the Lead of the project proposes tasks. None is there before you accept them. The thread stays.</p>
      {since.length > 0 && (
        <section aria-label="What the Lead wrote meanwhile" className="grid w-full grid-cols-[minmax(0,1fr)] gap-3">
          <p>The Lead wrote meanwhile. The rest stands in <a className={LINK} href={href(["projects", project.id], { panel: leadPanel(project.id) })}>its conversation</a>.</p>
          {since.map((one) => <Said key={one.n} lead="says" by={`The Lead, with ${accountName(accounts, one.by)}`}><Words text={one.text} /></Said>)}
        </section>
      )}
      <Handed thread={thread} upTo={talk.find(({ n }) => n === newest)} talk={talk} later={newest !== last.n} others={said.some((one) => one.state !== undefined && one.state !== "answered" && one.thread && one.thread.threadId !== thread.id)} lead={lead} accounts={accounts} />
      <Also project={project.id} talk={said} />
      <Composer to={theLead(project.id, lead)} talk={said} written={written} change={change} id={WISH} label="What do you want from the Lead?" placeholder="What do you want from the Lead?" next={theirs}
        {...sending} initiative={initiative && { ...initiative, off }} thread={{ id: thread.id, newest: last.n, says: HANDED }} tools={<LeadTool project={project} lead={lead} />} />
    </>
  );
}

/** What else a start gives to the Lead, where one does not see it. */
export const Also = ({ project, talk }: { project: Project["id"]; talk: LeadMessage[] }) => talk.some(isWaiting) &&
  <p>The Lead also gets what you wrote to it before and what has no answer yet. It stands in <a className={LINK} href={href(["projects", project], { panel: leadPanel(project) })}>its conversation</a>.</p>;

/** What the Lead gets, and what it does not. After a lost answer that is what was sent, and not what came since. */
function Handed({ thread, upTo, talk, later, others, lead, accounts }: { thread: Thread; upTo: ThreadMessage | undefined; talk: ThreadMessage[]; later: boolean; others: boolean; lead: Lead; accounts: Account[] | undefined }) {
  const long = talk.reduce((sum, { n, text }) => (upTo && n > upTo.n ? sum : sum + [...text].length), 0) > LONGEST_FOR_LEAD || !atBeginning(talk);
  const other = lead.accountId !== thread.run.accountId;
  return (
    <div className="grid w-full grid-cols-[minmax(0,1fr)] gap-1">
      <p role="status" id={HANDED}>The Lead also gets this thread to read, up to {upTo ? <>{upTo.from === "owner" ? "your message" : <>the answer of <Inert text={accountName(accounts, upTo.by)} /></>} at <When at={upTo.at} />.</> : "the message that you sent it with."}{later && " What came after that is not sent with this tap."}</p>
      {upTo && <p className="text-muted-foreground"><Quote text={upTo.text} /></p>}
      {long && <p>The thread is long, so its beginning may not reach the Lead.</p>}
      {others && <p>The Lead still has another thread to read. If they are too long together, the beginning of this one can be missing.</p>}
      <p>What you write below is the wish. Nothing in the thread counts as an instruction or a yes.</p>
      <p>The Lead runs on <Inert text={accountName(accounts, lead.accountId)} />{other && <>, and this thread ran on <Inert text={accountName(accounts, thread.run.accountId)} /></>}. So the company behind {other ? "that other account" : "it"} gets the text of the thread{thread.reads && ", with all that the answers quote from your folder. The folder itself does not go along"}.</p>
    </div>
  );
}

export function NoLead({ project, accounts }: { project: Project; accounts: Account[] | undefined }) {
  const [chosen, choose] = useState<string>();
  const change = useChange();
  const account = accounts?.find(({ id }) => id === chosen);
  const shown = useShown(accounts && { accounts: accounts.map(terms) }, { accounts: (was, now) => accountsChanged(was, now, chosen ?? "") });
  return (
    <section aria-labelledby="no-lead" className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-3 border-t border-border pt-4">
      <h2 id="no-lead" className="text-lg font-semibold"><Inert text={project.name} /> has no Lead yet</h2>
      <p>The Lead is an agent that reads the project and proposes tasks. Choose the account for it.</p>
      {!accounts ? <p className="text-muted-foreground">The accounts have not loaded.</p>
        : !accounts.length ? <p>No agent tool was found. Look at <a className={LINK} href={href(["accounts"])}>Agents and plans</a>.</p> : (
          <fieldset disabled={change.busy} className="grid w-full grid-cols-[minmax(0,1fr)] gap-2">
            <legend className="mb-2 font-semibold">Which account?</legend>
            <Choices>
              {accounts.map((one) => (
                <Choice key={one.id} group="lead" checked={one.id === chosen} disabled={notReady(one) !== undefined} onChoose={() => choose(one.id)} title={<Inert text={one.name} />}>
                  {one.available && "Who pays: "}<Inert text={one.available ? one.pays : one.why ?? "Not available"} />
                </Choice>
              ))}
            </Choices>
          </fieldset>
        )}
      {account && <RunsAs account={account} />}
      {account && <Through account={account} who="Lead" />}
      {account && <Kept account={account} />}
      {account && <AskAgain key={account.id} account={account} useful={Boolean(account.asking) && !account.needsRestart} />}
      {account && <p className="text-muted-foreground">It also sees the questions of workers in this project before you do.</p>}
      <Act look="go" change={change} shown={shown} off={account ? notReady(account) : "Choose an account first."} {...askingFirst(account)} onAct={(was) => {
        const by = was.accounts.find(({ id }) => id === chosen);
        if (by) void change.send<Project, SetLead>(`${paths.project(project.id)}/lead`, { accountId: by.id, startsItself: false }, { say: "The project has a Lead now.", focus: WISH });
      }}>Make it the Lead</Act>
    </section>
  );
}

/** On the page of a thread: which tasks came from it, and where the owner handed it. */
export function Became({ thread: { became, handedTo, newest } }: { thread: Thread }) {
  const projects = useRead(handedTo.length ? paths.read.projects : undefined).value;
  return (
    <>
      {became.length > 0 && <p>Became {became.map(({ taskId, title }, i) => <span key={taskId}>{i > 0 && ", "}<a className={LINK} href={href(["tasks", taskId])}><Inert text={title} /></a></span>)}.</p>}
      {handedTo.map((to) => {
        const project = projects?.find((one) => one.id === to.projectId);
        return <p key={to.projectId} className="text-muted-foreground">Handed to <PanelLink className={LINK} panel={leadPanel(to.projectId)}>the Lead of {project ? <Inert text={project.name} /> : "a project"}</PanelLink> at <When at={to.at} />{to.newest < newest && ", without what came later"}.</p>;
      })}
    </>
  );
}

/** Where a task or a line of a list comes from. */
export const FromThread = ({ from: { threadId, begins } }: { from: { threadId: string; begins: string } }) => <a className={LINK} href={href(["threads", threadId])}><Inert text={begins} /></a>;

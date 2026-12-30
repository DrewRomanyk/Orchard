import { useEffect, useState, type ReactNode } from "react";
import { LONGEST_FOR_LEAD } from "../api/generated.ts";
import { together } from "../api/host.ts";
import { NEW_TASK } from "../api/kept.ts";
import * as paths from "../api/paths.ts";
import type { Account, InitiativeSummary, LeadMessage, Project, Thread, ThreadMessage } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Talk } from "../components/icons.tsx";
import { PanelLink, PanelTitle, useRoomForPanel } from "../frame/SidePanel.tsx";
import { useWish, type Written } from "../talk/Composer.tsx";
import { Conversation } from "../talk/Conversation.tsx";
import { atBeginning } from "../talk/history.ts";
import { Words } from "../talk/Steps.tsx";
import { RowLink } from "./RowLink.tsx";
import { Inert, OneLine, Said } from "../text/Text.tsx";
import { More, Wait, When } from "../ui/parts.tsx";
import { ProjectName } from "../ui/project.tsx";
import { go, href, NEW } from "../ui/route.ts";
import { focusOn, useDraft, useHost, useRead } from "../ui/use.ts";
import { accountName } from "../ui/words.ts";
import { leadPanel } from "./about.ts";
import { InitiativeChoice, ProjectChoice } from "./Choices.tsx";
import { NewInitiativeForm } from "./InitiativeForm.tsx";
import { useAccounts } from "./Limit.tsx";
import { theAgent } from "./Threads.tsx";
import { ToTheLead, useBegunIn, useChosenLead, type Where } from "./ToLead.tsx";

// Where the owner makes a task of a thread: they hand it to the Lead of a project, which then proposes tasks. See docs/decisions/017-threads.md.

const LINK = "text-primary";

/** What the owner chose here. It stays while they look elsewhere. */
interface Turn {
  /** Its ID, or "new". */
  project?: string;
  /** For each project the one they chose in it. The name is there before the list has a new one. */
  initiatives?: Record<string, { id: string; name: string }>;
  /** They make a new initiative right here. */
  adds?: boolean | undefined;
  /** How often they began that. An answer belongs to the form that asked for it, and not to one that they opened since. */
  began?: number;
}
/** There is one wish for each thread. */
const aboutThread = (id: string) => `${NEW_TASK} of thread ${id}`;
const turnOf = (thread: string) => `${aboutThread(thread)} turn`;
const useTurn = (thread: string) => useDraft<Turn>(turnOf(thread));

/** An address from before, when each of these was a page. It opens the same beside the thread. `project` can be "new". */
export function ToTurn({ thread, project }: { thread: string; project?: string | undefined }) {
  const [turn, keep] = useTurn(thread);
  useEffect(() => {
    if (project !== undefined) keep({ ...turn, project });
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
          {({ thread, talk, projects, initiatives }) => <Hand thread={thread} talk={talk} projects={projects} initiatives={initiatives} />}
        </Wait>
      </div>
    </div>
  );
}

/** The page beside the panel can have a field to a Lead too, and that Lead can be another one. */
const [PROJECT, INITIATIVE, WISH] = ["turn-project", "turn-initiative", "turn-wish"];

function Hand({ thread, talk, projects, initiatives }: { thread: Thread; talk: ThreadMessage[]; projects: Project[]; initiatives: InitiativeSummary[] }) {
  const accounts = useAccounts().value;
  const beside = useRoomForPanel();
  const host = useHost();
  const [turn = {}, keep] = useTurn(thread.id);
  // An answer can come long after its tap, so it looks at what holds by then.
  const now = () => host.draft<Turn>(turnOf(thread.id)) ?? {};
  const set = (more: Partial<Turn>) => keep({ ...now(), ...more });
  const key = aboutThread(thread.id);
  const wish = useWish(key);
  // What was sent went to one project. Until its end is known there is no other one.
  const under = useBegunIn(key) ?? projects.find(({ id }) => id === wish.open?.project)?.id;
  const chosen = under ?? turn.project ?? (projects.length ? undefined : NEW);
  const project = projects.find(({ id }) => id === chosen) ?? (chosen === undefined && projects.length === 1 ? projects[0] : undefined);
  const where: Where = project ? { project } : chosen === NEW ? NEW : undefined;
  const locked = under !== undefined;
  // Afterwards it stays with that project.
  const elsewhere = locked && under !== turn.project;
  useEffect(() => { if (elsewhere) set({ project: under }); }, [elsewhere, under]);

  const adds = !locked && project !== undefined && turn.adds === true;
  const all = initiatives.filter((one) => one.projectId === project?.id);
  const picked = project && turn.initiatives?.[project.id];
  const its = wish.open ? wish.open.told.initiative : picked?.id;
  const known = all.find(({ id }) => id === its);
  const initiative = its === undefined ? undefined : { id: its, name: known?.name ?? picked?.name ?? "This initiative" };
  const over = known?.confirmedAt !== undefined && !locked ? "This initiative is complete. Choose another one, or none." : undefined;
  const pickInitiative = (one: { id: string; name: string } | undefined) => {
    const { [project!.id]: _, ...others } = now().initiatives ?? {};
    set({ adds: undefined, initiatives: one ? { ...others, [project!.id]: { id: one.id, name: one.name } } : others });
  };
  const pick = (to: string) => { set({ project: to, adds: undefined }); focusOn(to === NEW ? WISH : PROJECT); };
  return (
    <>
      <Handed thread={thread} talk={talk} project={project} written={wish.to(project?.id ?? "")} accounts={accounts} />
      {!beside && <More title="Read the thread here">{() => <Conversation to={theAgent(thread)} talk={talk} accounts={accounts} fromTop />}</More>}
      <fieldset disabled={locked} className="grid grid-cols-[minmax(0,1fr)] gap-3">
        <div className="field">
          <label htmlFor={PROJECT}>Project</label>
          <ProjectChoice id={PROJECT} projects={projects} value={where === NEW ? NEW : project} disabled={locked} describedBy={project?.paused && "turn-paused"} onChange={pick} onNew={() => pick(NEW)} className="justify-between border border-input text-foreground touch:min-h-touch" />
          {project?.paused && <p id="turn-paused" className="text-sm text-muted-foreground">It is paused.</p>}
        </div>
        {project && (
          <div className="field">
            <label htmlFor={INITIATIVE}>Initiative</label>
            <InitiativeChoice id={INITIATIVE} describedBy={over && "turn-over"} value={its} adding={adds} disabled={locked} className="border border-input text-foreground touch:min-h-touch"
              initiatives={[...all.filter((one) => one.confirmedAt === undefined || one.id === its), ...(initiative && !known ? [initiative] : [])]}
              onChange={(id) => pickInitiative(all.find((one) => one.id === id) ?? (id === its ? initiative : undefined))} onNew={() => set({ adds: true, began: (now().began ?? 0) + 1 })} />
            {over && <p id="turn-over" role="status" className="text-sm">{over}</p>}
          </div>
        )}
      </fieldset>
      {adds && <AddHere name="New initiative" cancel={() => { set({ adds: undefined }); focusOn(INITIATIVE); }}><NewInitiativeForm key={project.id} project={project} from={wish.text.trim() || thread.begins} next={(made) => {
        if (now().adds !== true || now().began !== turn.began || (now().project ?? project.id) !== project.id) return;
        pickInitiative(made);
        focusOn(INITIATIVE);
      }} /></AddHere>}
      {!adds && (
        <>
          {project?.lead && !locked && <Meanwhile key={project.id} project={project} accounts={accounts} />}
          <ToTheLead id={WISH} where={where} label="What do you want from the Lead?" without="Write what you want first." written={wish.to(project?.id ?? "")} take={pick}
            about={thread.begins} next={(to) => { keep(undefined); go(href(["projects", to], { panel: leadPanel(to) })); }} initiative={initiative && { ...initiative, off: over }}
            {...(talk.length > 0 && { thread: { id: thread.id, newest: talk.at(-1)!.n, says: HANDED } })} />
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

/** What stands beside the button, for whoever does not see the page. */
const HANDED = "handed";

/** What the Lead writes while the owner is here. What stood there before is in its conversation. */
function Meanwhile({ project, accounts }: { project: Project; accounts: Account[] | undefined }) {
  const said = useRead(paths.read.leadTalk(project.id)).value;
  return said && <Since project={project} said={said} accounts={accounts} />;
}
function Since({ project, said, accounts }: { project: Project; said: LeadMessage[]; accounts: Account[] | undefined }) {
  const [before] = useState(() => said.at(-1)?.n ?? 0);
  const since = said.filter(({ n, from }) => n > before && from === "lead");
  return since.length > 0 && (
    <section aria-label="What the Lead wrote meanwhile" className="grid w-full grid-cols-[minmax(0,1fr)] gap-3">
      <p>The Lead wrote meanwhile. The rest stands in <a className={LINK} href={href(["projects", project.id], { panel: leadPanel(project.id) })}>its thread</a>.</p>
      {since.map((one) => <Said key={one.n} lead="says" by={`The Lead, with ${accountName(accounts, one.by)}`}><Words text={one.text} /></Said>)}
    </section>
  );
}

/** The thread, and what the Lead gets of it. After a lost answer that is what was sent, and not what came since. */
function Handed({ thread, talk, project, written: { key, told }, accounts }: { thread: Thread; talk: ThreadMessage[]; project: Project | undefined; written: Written; accounts: Account[] | undefined }) {
  const chosen = useChosenLead(key);
  const said = useRead(project && paths.read.leadTalk(project.id)).value;
  const last = talk.at(-1);
  if (!last) return null;
  const newest = told?.thread?.newest ?? chosen.newest ?? last.n;
  const upTo = talk.find(({ n }) => n === newest);
  const long = talk.reduce((sum, { n, text }) => (n > newest ? sum : sum + [...text].length), 0) > LONGEST_FOR_LEAD || !atBeginning(talk);
  const others = said?.some((one) => one.state !== undefined && one.state !== "answered" && one.thread && one.thread.threadId !== thread.id);
  const lead = project?.lead?.accountId ?? chosen.accountId;
  return (
    <div className="grid w-full grid-cols-[minmax(0,1fr)] gap-1.5">
      <p className="text-sm font-semibold">Linked thread</p>
      <p className="flex min-w-0 items-center gap-2 rounded-md border border-border px-3 py-1.5"><Talk className="size-4 shrink-0 text-muted-foreground" /><RowLink of={thread} className="flex min-h-7 min-w-0 flex-1 items-center text-foreground touch:min-h-touch" href={href(["threads", thread.id])}><OneLine text={thread.begins} /></RowLink></p>
      <p role="status" id={HANDED} className="text-sm text-muted-foreground">
        The Lead gets this thread to read{upTo && <>, up to <When at={upTo.at} /></>}.
        {newest !== last.n && " What came after that is not sent with this tap."}
        {long ? " It is long, so its beginning may be missing." : others && " Another thread still waits for the Lead too, so the beginning of this one may be missing."}
        {lead !== undefined && lead !== thread.run.accountId && <> It ran on <Inert text={accountName(accounts, thread.run.accountId)} />, and now the company behind <Inert text={accountName(accounts, lead)} /> reads it too{thread.reads && ", with all that it quotes from your folder"}.</>}
      </p>
    </div>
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
        return <p key={to.projectId} className="text-muted-foreground">Handed to <PanelLink className={LINK} panel={leadPanel(to.projectId)}>the Lead of {project ? <ProjectName of={project} /> : "a project"}</PanelLink> at <When at={to.at} />{to.newest < newest && ", without what came later"}.</p>;
      })}
    </>
  );
}

/** Where a task or a line of a list comes from. */
export const FromThread = ({ from: { threadId, begins } }: { from: { threadId: string; begins: string } }) => <RowLink of={{ id: threadId, begins }} className={LINK} href={href(["threads", threadId])}><Inert text={begins} /></RowLink>;

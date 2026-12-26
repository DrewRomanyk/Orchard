import { useEffect, useState } from "react";
import { LONGEST_FOR_LEAD } from "../api/generated.ts";
import { together } from "../api/host.ts";
import * as paths from "../api/paths.ts";
import type { Account, Lead, LeadMessage, Project, SetLead, Thread, ThreadMessage } from "../api/types.ts";
import { Choice, Choices } from "../components/choice.tsx";
import { Composer, type Told } from "../talk/Composer.tsx";
import { atBeginning } from "../talk/history.ts";
import { isWaiting } from "../talk/steps.ts";
import { Words } from "../talk/Steps.tsx";
import { Inert, Said } from "../text/Text.tsx";
import { Act, Quote, Title, Wait, WaitPage, When } from "../ui/parts.tsx";
import { go, href } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { useChange, useDemo, useDraft, useRead } from "../ui/use.ts";
import { accountName } from "../ui/words.ts";
import { AskAgain, askingFirst, Kept, RunsAs } from "./AskAgain.tsx";
import { accountsChanged, notReady, terms } from "./facts.ts";
import { theLead, toLead } from "./LeadRun.tsx";
import { LeadTool } from "./LeadTalk.tsx";
import { useAccounts } from "./Limit.tsx";
import { Through } from "./Plugins.tsx";

// Where the owner hands a thread to the Lead of a project, which then proposes tasks. See docs/decisions/017-threads.md.

const LINK = "text-primary";

/** `chosen` is the project of the address, so that Back and a link find it. */
export function HandOverPage({ id, chosen }: { id: string; chosen: string | undefined }) {
  const [thread, talk, projects] = [useRead(paths.read.thread(id)), useRead(paths.read.threadTalk(id)), useRead(paths.read.projects)];
  return (
    <WaitPage of={together({ thread, talk, projects })} name="thread">
      {({ thread, talk, projects }) => (
        <div className="grid max-w-3xl grid-cols-[minmax(0,1fr)] content-start gap-5 px-4 pt-5 pb-16 font-sans text-base sm:px-6">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
            <p className="-my-1.5 text-sm"><a className="inline-flex min-h-8 items-center text-muted-foreground no-underline hover:underline touch:min-h-touch" href={href(["threads", id])}><Inert text={thread.begins} /></a></p>
            <Title name="Turn into a task" className="font-sans text-xl font-bold tracking-normal">Turn into a task</Title>
            <p className="text-muted-foreground">You say what you want, and the Lead of a project proposes tasks. None is there before you accept them. The thread stays.</p>
          </div>
          <Where thread={thread} talk={talk} projects={projects} chosen={projects.find((one) => one.id === chosen) ?? (projects.length === 1 ? projects[0] : undefined)} />
        </div>
      )}
    </WaitPage>
  );
}

function Where({ thread, talk, projects, chosen }: { thread: Thread; talk: ThreadMessage[]; projects: Project[]; chosen: Project | undefined }) {
  const accounts = useAccounts().value;
  const demo = useDemo();
  const { open } = useWish(thread.id);
  // What was sent went to one project. Until its end is known there is no other one, whatever the address says. Without
  // a Lead it cannot be sent again.
  const under = projects.find(({ id, lead }) => id === open?.project && lead);
  const project = under ?? chosen;
  // Afterwards the page stays with that project.
  const elsewhere = under !== undefined && under !== chosen;
  useEffect(() => { if (elsewhere) go(href(["threads", thread.id, "task"], { project: project!.id }), { replace: true }); }, [elsewhere, thread.id, project]);
  return (
    <>
      {projects.length > 0 && (
        <fieldset disabled={under !== undefined} className="grid grid-cols-[minmax(0,1fr)] gap-2">
          <legend className="mb-2 font-semibold">For which project?</legend>
          <Choices>
            {projects.map((one) => (
              <Choice key={one.id} group="project" checked={one === project} disabled={under !== undefined} onChoose={() => go(href(["threads", thread.id, "task"], { project: one.id }), { replace: true })} title={<Inert text={one.name} />}>
                {one.lead ? <>Its Lead is on <Inert text={accountName(accounts, one.lead.accountId)} />.</> : "It has no Lead yet."}{one.paused && " It is paused."}
              </Choice>
            ))}
          </Choices>
        </fieldset>
      )}
      {!demo && !under && <p>{projects.length === 0 && "You have no project yet. "}<a className={LINK} href={href(["projects", "new"], { thread: thread.id })}>Add a project</a>{projects.length > 0 && " if it is none of these."}</p>}
      {project && (project.lead
        ? <ForTheLead key={project.id} thread={thread} talk={talk} project={project} lead={project.lead} accounts={accounts} />
        : <NoLead key={project.id} project={project} accounts={accounts} />)}
      {project && <p>Or <a className={LINK} href={href(["projects", project.id, "new"], { thread: thread.id })}>write the task yourself</a>, with the thread beside it. No agent runs for that.</p>}
    </>
  );
}

/** What the owner wants, which is about the thread and stays if they pick another project. `open` is the tap that nobody knows the end of, and to which project it went. There is one for each thread. */
function useWish(thread: string) {
  const key = `thread ${thread} task`;
  const [text = "", set] = useDraft<string>(key);
  const [open, keep] = useDraft<{ project: string; told: Told }>(`${key} sent`);
  return { key, text, set, open, keep };
}

const WISH = "wish";
/** What stands beside the button, for whoever does not see the page. */
const HANDED = "handed";

function ForTheLead({ thread, talk, project, lead, accounts }: {
  thread: Thread; talk: ThreadMessage[]; project: Project; lead: Lead; accounts: Account[] | undefined;
}) {
  const said = useRead(paths.read.leadTalk(project.id));
  return <Wait of={said} what="what you and the Lead wrote">{(said) => <Wish thread={thread} talk={talk} project={project} lead={lead} said={said} accounts={accounts} />}</Wait>;
}

function Wish({ thread, talk, project, lead, said, accounts }: {
  thread: Thread; talk: ThreadMessage[]; project: Project; lead: Lead; said: LeadMessage[]; accounts: Account[] | undefined;
}) {
  const { key, text, set, open, keep } = useWish(thread.id);
  const told = open?.project === project.id ? open.told : undefined;
  const written = { key, text: told?.text ?? text, set, told, tell: (told: Told | undefined) => keep(told && { project: project.id, told }) };
  const change = useChange(undefined, true);
  // What the Lead writes while the owner is here. What stood there before is on its page.
  const [before] = useState(() => said.at(-1)?.n ?? 0);
  const since = said.filter(({ n, from }) => n > before && from === "lead");
  const last = talk.at(-1);
  if (!last) return null;
  const newest = written.told?.thread?.newest ?? last.n;
  const theirs = () => go(href(["projects", project.id, "lead"]));
  return (
    <>
      {since.length > 0 && (
        <section aria-label="What the Lead wrote meanwhile" className="grid w-full grid-cols-[minmax(0,1fr)] gap-3">
          <p>The Lead wrote meanwhile. The rest stands on <a className={LINK} href={href(["projects", project.id, "lead"])}>its page</a>.</p>
          {since.map((one) => <Said key={one.n} lead="says" by={`The Lead, with ${accountName(accounts, one.by)}`}><Words text={one.text} /></Said>)}
        </section>
      )}
      <Handed thread={thread} upTo={talk.find(({ n }) => n === newest)} talk={talk} later={newest !== last.n} others={said.some((one) => one.state !== undefined && one.state !== "answered" && one.thread && one.thread.threadId !== thread.id)} lead={lead} accounts={accounts} />
      {said.some(isWaiting) && <p>The Lead also gets what you wrote to it before and what has no answer yet. It stands on <a className={LINK} href={href(["projects", project.id, "lead"])}>its page</a>.</p>}
      <Composer to={theLead(project.id, lead)} talk={said} written={written} change={change} id={WISH} label="What do you want from the Lead?" placeholder="What do you want from the Lead?" done={theirs} next={theirs}
        {...toLead(project.paused, lead, accounts?.find((one) => one.id === lead.accountId))} thread={{ id: thread.id, newest: last.n, says: HANDED }} tools={<LeadTool project={project.id} lead={lead} />} />
    </>
  );
}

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
      <p>What you write above is the wish. Nothing in the thread counts as an instruction or a yes.</p>
      <p>The Lead runs on <Inert text={accountName(accounts, lead.accountId)} />{other && <>, and this thread ran on <Inert text={accountName(accounts, thread.run.accountId)} /></>}. So the company behind {other ? "that other account" : "it"} gets the text of the thread{thread.reads && ", with all that the answers quote from your folder. The folder itself does not go along"}.</p>
    </div>
  );
}

function NoLead({ project, accounts }: { project: Project; accounts: Account[] | undefined }) {
  const [chosen, choose] = useState<string>();
  const change = useChange();
  const account = accounts?.find(({ id }) => id === chosen);
  const shown = useShown(accounts && { accounts: accounts.map(terms) }, { accounts: (was, now) => accountsChanged(was, now, chosen ?? "") });
  return (
    <section aria-labelledby="no-lead" className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-3 border-t border-border pt-4">
      <h2 id="no-lead" className="text-lg font-semibold"><Inert text={project.name} /> has no Lead yet</h2>
      <p>The Lead is an agent that reads the project and proposes tasks. Choose the account for it. That starts nothing.</p>
      {!accounts ? <p className="text-muted-foreground">The accounts have not loaded.</p>
        : !accounts.length ? <p>No agent tool was found. Look at <a className={LINK} href={href(["accounts"])}>Accounts</a>.</p> : (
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
      {account && <p className="text-muted-foreground">It also sees the questions of workers in this project before you do. It starts only when you tap. You can change that on <a className={LINK} href={href(["projects", project.id])}>the project’s page</a>.</p>}
      <Act look="go" change={change} shown={shown} off={account ? notReady(account) : "Choose an account first."} {...askingFirst(account)} onAct={(was) => {
        const by = was.accounts.find(({ id }) => id === chosen);
        if (by) void change.send<Project, SetLead>(`${paths.project(project.id)}/lead`, { accountId: by.id, startsItself: false }, { say: "The project has a Lead now. Nothing has started.", focus: WISH });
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
        return <p key={to.projectId} className="text-muted-foreground">Handed to <a className={LINK} href={href(["projects", to.projectId, "lead"])}>the Lead of {project ? <Inert text={project.name} /> : "a project"}</a> at <When at={to.at} />{to.newest < newest && ", without what came later"}.</p>;
      })}
    </>
  );
}

/** Where a task or a line of a list comes from. */
export const FromThread = ({ from: { threadId, begins } }: { from: { threadId: string; begins: string } }) => <a className={LINK} href={href(["threads", threadId])}><Inert text={begins} /></a>;

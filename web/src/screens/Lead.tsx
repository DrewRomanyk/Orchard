import { useState, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import { Button } from "../components/button.tsx";
import { Setting } from "../components/setting.tsx";
import type { Account, Agent, Lead, Project, SetLead, WhoAccepts } from "../api/types.ts";
import { Agent as Shown } from "../talk/Agent.tsx";
import { nextAs } from "../talk/models.ts";
import { Inert } from "../text/Text.tsx";
import { Act, Facts, More, Place, When, Wait } from "../ui/parts.tsx";
import { same, useShown } from "../ui/shown.ts";
import { focusOn, useChange, useDraft, useHost, useRead } from "../ui/use.ts";
import { afterInterrupt, count, modelWord, runWord } from "../ui/words.ts";
import { standing } from "./acceptDraft.ts";
import { AskAgain, Kept, RunsAs } from "./AskAgain.tsx";
import { MayGo, NotListed } from "./AgentLine.tsx";
import { sentAsks, takesChanged, useChosen, useTakes } from "./Asks.tsx";
import { accountsChanged, notReady, terms } from "./facts.ts";
import { Files } from "./Files.tsx";
import { Limit, useAccounts } from "./Limit.tsx";
import { ModelPicker } from "./ModelPicker.tsx";
import { hasBill, PaidBy } from "./Paid.tsx";
import { Through } from "./Plugins.tsx";
import { ListsWait } from "./Proposal.tsx";
import { href } from "../ui/route.ts";

const STATUS: Record<Lead["status"], string> = {
  idle: "Not at work",
  working: "At work",
  stopped: "Stopped",
};

/** Its agent, and whether a question may start it. Both have to come back together. */
export const leadDrafts = (project: string) => [`agent lead ${project}`, `lead starts ${project}`] as const;

/** Who accepts the results of a project, in a few words. */
export function acceptsWord(accepts: WhoAccepts, lead: Lead | undefined): string {
  const may = accepts.onlyByTap ? [] : standing(accepts.settings, lead);
  const flows = may.filter((one) => one.since === "same").length;
  return flows ? `You, and the Lead where you let it: in ${count(flows, "workflow")}` : may.length ? "You. The Lead only for older tasks." : "You";
}

/** In the settings of a project. What it did is folded, because its conversation is in the panel. */
export function LeadArea({ project }: { project: Project }) {
  const accounts = useAccounts().value;
  const host = useHost();
  // What the owner began there stays in sight until it is saved.
  const [editing, setEditing] = useState(() => leadDrafts(project.id).some((key) => host.draft(key) !== undefined));
  const { lead } = project;
  const account = accounts?.find((a) => a.id === lead?.accountId);
  const accepts = useRead(paths.read.accepts(project.id)).value;
  const may = lead && accepts && !accepts.onlyByTap ? standing(accepts.settings, lead) : [];
  return (
    <Setting id="lead" name="Project Lead"
      says={!lead ? "None. Every question from a worker comes straight to you." : (
        <>{account ? <Shown account={account} of={nextAs(lead.asks)} /> : <Inert text={lead.accountId} />}. {lead.startsItself && account?.byUse !== undefined && account.starts === "ask" ? <>Only when you tap, until you <a className="text-primary" href={href(["accounts"])}>allow it for the account</a> too</>
          : lead.startsItself ? `By itself, when a worker asks${may.length ? " or leaves a result that it may accept" : ""}` : "Starts only when you tap"}</>
      )}
      end={!editing && <Button variant="outline" size="sm" className="touch:min-h-touch" onClick={() => setEditing(true)}>{lead ? "Change the Lead" : "Choose a Lead"}</Button>}>
      <Place id="lead" />
      {editing && accounts && <Settings project={project} accounts={accounts} close={() => { setEditing(false); focusOn("lead"); }} />}
      {lead && <Current project={project} lead={lead} accepts={accepts} may={may} />}
    </Setting>
  );
}

function Current({ project, lead, accepts, may }: { project: Project; lead: Lead; accepts: WhoAccepts | undefined; may: ReturnType<typeof standing> }) {
  const run = lead.run;
  const inFlows = may.filter((one) => one.since === "same").length;
  return (
    <>
      <ListsWait project={project.id} />
      {lead.detail && <p className="note">New questions skip the Lead for now. <Inert text={lead.detail} /></p>}
      {lead.status === "working" && run && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <StopLead project={project} generation={run.generation} />
          <p className="text-sm text-muted-foreground">It is at work. A question that it is looking at then comes to you.</p>
        </div>
      )}
      <More title="What it did and what it may do">{() => (
        <>
          <p className="text-muted-foreground">It sees a worker’s question before you do, and answers a routine one or passes it to you. It cannot approve a brief or give permission.</p>
          <Facts rows={[
            ["Now", <span className={lead.status === "working" ? "font-semibold text-working" : undefined}>{STATUS[lead.status]}</span>],
            ...(lead.had ? [["Since your last tap here", `It got ${count(lead.had, "question")}${may.length ? ` or ${lead.had === 1 ? "result" : "results"}` : ""}.`] as [string, ReactNode]] : []),
            ["Accepts results", <>{accepts && (inFlows ? `Of ${count(inFlows, "workflow")}. ` : may.length ? "Only for older tasks. " : "None. ")}<a className="text-primary" href={href(["projects", project.id, "accepts"])}>Who accepts results</a></>],
            ...(run ? [["Last run", <>
              {runWord(run)}, started <When at={run.startedAt} />{run.endedAt && <>, ended <When at={run.endedAt} /></>}
              {modelWord(run) && <>. <Inert text={modelWord(run)!} /></>}
              {run.detail && <>. <Inert text={run.detail} /></>}{run.interrupted && <> <Inert text={afterInterrupt(run)!} /></>}
            </>] as [string, ReactNode]] : []),
          ]} />
          <More title="The Lead’s notes">{() => <Notes id={project.id} />}</More>
        </>
      )}</More>
    </>
  );
}

function StopLead({ project, generation }: { project: Project; generation: number }) {
  const change = useChange("lead");
  const shown = useShown({ generation }, { generation: "which run of the Lead this is" });
  return (
    <Act look="stop" change={change} shown={shown} onAct={(was) =>
      void change.send(paths.project(project.id) + "/lead/stop", { generation: was.generation }, { say: "The Lead was stopped", focus: "lead" })}>
      Stop
    </Act>
  );
}

function Notes({ id }: { id: string }) {
  return (
    <>
      <p className="quiet">What the Lead wrote down for itself. Workers never get these.</p>
      <Wait of={useRead(paths.read.leadNotes(id))} what="the notes">
        {(notes) => notes.files.length ? <Files changes={notes} /> : <p>No notes yet.</p>}
      </Wait>
    </>
  );
}

/**
 * Who the Lead is, for the whole project. `asked` is one that the owner took from the list where they write to the Lead. Then this
 * only asks what is new with it: who pays, and what may start by itself there.
 */
export function Settings({ project, accounts, close, asked, place = "lead" }: { project: Project; accounts: Account[]; close: () => void; asked?: Agent | null; place?: string }) {
  const host = useHost();
  const change = useChange(place);
  const now = project.lead;
  // An unfinished choice in the settings stays there. What is asked beside the Lead is for this once and leaves that one alone.
  const settings = useDraft<boolean>(leadDrafts(project.id)[1]), once = useState<boolean>();
  const [ticked, tick] = asked === undefined ? settings : once;
  const itself = ticked ?? now?.startsItself ?? false;
  const { agent: kept, pick, drop, draft } = useChosen<Agent | null>(`lead ${project.id}`, now ? { accountId: now.accountId, ...sentAsks(now) } : null);
  const agent = asked === undefined ? kept : asked;
  const chosen = agent?.accountId ?? "";
  // The setting keeps what the owner chose. What that means now is news all the same, if it changes while they look at it.
  const takes = useTakes(agent, accounts);
  const shown = useShown({
    lead: now && { accountId: now.accountId, startsItself: now.startsItself, ...(now.asks && { asks: now.asks }) },
    working: now?.status === "working" ? now.run?.generation : undefined,
    accounts: accounts.map(terms), takes, chose: agent ?? undefined,
  }, { takes: takesChanged, chose: () => undefined, lead: "the Lead of this project", working: "whether the Lead is at work", accounts: (was, now) => accountsChanged(was, now, chosen) });
  const account = accounts.find((a) => a.id === chosen);
  // The owner can change that for an account that is paid by use.
  const accepts = useRead(paths.read.accepts(project.id)).value;
  const ends = now !== undefined && now.accountId !== chosen && standing(accepts?.settings ?? [], now).length > 0;
  const never = account?.starts === "ask" && account.byUse === undefined;
  const startsItself = Boolean(account) && !never && itself;
  return (
    <div className="panel">
      {asked !== undefined ? (
        <>
          <h2 className="text-base font-semibold">{!account ? "Go on without a Lead?" : account.id === now?.accountId ? "Save this for the Lead?" : <>Make <Inert text={account.name} /> the Lead?</>}</h2>
          {!account && <p>Every question then comes straight to you.</p>}
          {account && <p><Shown account={account} of={nextAs(asked?.asks)} listed /> <span className="text-sm text-muted-foreground"><PaidBy account={account} /></span></p>}
          {account && account.id === now?.accountId && now.asks?.effort !== undefined && asked?.asks?.effort === undefined && (
            <p>The effort <Inert text={now.asks.effort} /> does not go along. <Inert text={account.name} /> then chooses how much, and that can cost more.</p>
          )}
        </>
      ) : <>
      <h4 className="font-semibold">Who sees questions first?</h4>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <ModelPicker setting called="Agent for the Lead" accounts={accounts} chosen={agent ?? undefined} onPick={pick} whyNot={notReady} alone={startsItself}
          others={[{ title: "Nobody", says: "Every question comes straight to you.", chosen: !agent, onPick: () => pick(null) }]} />
        {account && <span className="text-sm text-muted-foreground"><PaidBy account={account} /></span>}
      </div>
      </>}
      {account && <NotListed account={account} asks={agent?.asks} alone={startsItself} />}
      {account && startsItself && agent?.asks?.model !== undefined && <MayGo name={account.name} />}
      {account && <Kept account={account} />}
      {account && <AskAgain key={account.id} account={account} useful={!account.needsRestart && (account.kept !== undefined || (!account.available && !account.limit))} />}
      {account && <Limit account={account} />}
      {account?.limit && !never && <p className="quiet">Until then the Lead does not start by itself, and questions come to you. You can still ask it.</p>}
      {account && never && (
        <p className="note">
          On this account the Lead never starts by itself. Each question comes to you with two choices: ask the Lead, or answer it yourself.
        </p>
      )}
      {account && !never && (
        <>
          <label className="tick">
            <input type="checkbox" checked={itself} onChange={(e) => tick(e.target.checked === (now?.startsItself ?? false) ? undefined : e.target.checked)} />
            <span>A worker’s question may start the Lead</span>
          </label>
          <p className="note">
            {itself ? "When you save this, " : "If you turn this on, "}
            a worker’s question may start the Lead on <Inert text={account.name} /> without asking you, up to 10 times
            without an action from you. A result that you let it accept may do so too, and counts as well.{hasBill(account) && <> Who pays: <Inert text={account.pays} /></>}
          </p>
          {itself && account.starts === "ask" && (
            <p className="note">This account asks you first, so the Lead will not start by itself until you <a href={href(["accounts"])}>allow that for the account</a> too.</p>
          )}
          {itself && account.budget === "not_set" && (
            <p className="note">This account has no budget choice yet, so the Lead will not start by itself until you <a href={href(["accounts"])}>make one</a>.</p>
          )}
        </>
      )}
      {now?.status === "working" && chosen !== now.accountId && (
        <p className="note"><b>Saving this stops the Lead,</b> which is at work now. Its open questions come to you.</p>
      )}
      {ends && <p className="note"><b>Saving this ends what the Lead may accept.</b> Every result then comes to you, until you allow it again under <a href={href(["projects", project.id, "accepts"])}>Who accepts results</a>.</p>}
      {account && now?.status === "working" && chosen === now.accountId && !same(agent?.asks ?? {}, now.asks ?? {}) && (
        <p className="note">The Lead at work goes on with what it has. Its next run asks for this.</p>
      )}
      {account && <RunsAs account={account} />}
      {account && <Through account={account} who="Lead" />}
      <div className="flex flex-wrap items-start justify-end gap-2">
        <Button variant="outline" onClick={() => { if (asked === undefined) drop(); tick(undefined); close(); }}>Cancel</Button>
        <Act look="go" change={change} shown={shown} off={account && notReady(account)} onAct={(was) => {
          const next = was.accounts.find((a) => a.id === chosen);
          void change.send<Project, SetLead>(paths.project(project.id) + "/lead", {
            ...(next ? { accountId: next.id } : {}), startsItself, ...(next && sentAsks(was.chose)), ...(was.lead ? { was: was.lead } : {}),
            ...(was.working === undefined ? {} : { working: was.working }),
          }, { say: next ? "Lead saved" : "Lead turned off", ...(asked === undefined && { sent: draft }), done: (answer) => {
            // The list beside it is there again at once, and would still take the one before for the one that is there.
            if (asked !== undefined) host.renew(paths.read.projects, (all) => all.map((one) => (one.id === answer.id ? answer : one)));
            tick(undefined);
            close();
          } });
        }}>
          {!account ? "Save without a Lead" : startsItself ? "Save and let questions start it" : "Save this Lead"}
        </Act>
      </div>
    </div>
  );
}

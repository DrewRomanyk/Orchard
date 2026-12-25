import { useState, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { Account, Lead, Project, SetLead } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { Act, Facts, More, Place, When, Wait } from "../ui/parts.tsx";
import { same, useShown } from "../ui/shown.ts";
import { focusOn, useChange, useRead } from "../ui/use.ts";
import { accountName, count, modelWord, runWord } from "../ui/words.ts";
import { standing } from "./acceptDraft.ts";
import { AskAgain, Kept, RunsAs } from "./AskAgain.tsx";
import { ChooseAsks, InWords, notNamed, sentAsks, useAsks } from "./Asks.tsx";
import { accountsChanged, notReady, terms } from "./facts.ts";
import { Files } from "./Files.tsx";
import { Limit, useAccounts } from "./Limit.tsx";
import { Through } from "./Plugins.tsx";
import { Log } from "./Log.tsx";
import { href } from "../ui/route.ts";

const STATUS: Record<Lead["status"], string> = {
  idle: "Not at work",
  working: "At work",
  stopped: "Stopped",
};

export function LeadArea({ project }: { project: Project }) {
  const accounts = useAccounts().value;
  const [editing, setEditing] = useState(false);
  const lead = project.lead;
  return (
    <section aria-labelledby="lead">
      <h2 id="lead" tabIndex={-1}>Project Lead</h2>
      <Place id="lead" />
      {lead ? <Current project={project} lead={lead} accounts={accounts} /> : (
        <p>No Lead. Every question from a worker comes straight to you.</p>
      )}
      {editing && accounts
        ? <Settings project={project} accounts={accounts} close={() => { setEditing(false); focusOn("lead"); }} />
        : <button type="button" className="btn plain" onClick={() => setEditing(true)}>{lead ? "Change the Lead" : "Choose a Lead"}</button>}
    </section>
  );
}

function Current({ project, lead, accounts }: { project: Project; lead: Lead; accounts: Account[] | undefined }) {
  const run = lead.run;
  const account = accounts?.find((a) => a.id === lead.accountId);
  const asksFirst = account?.byUse !== undefined && account.starts === "ask";
  const accepts = useRead(paths.read.accepts(project.id)).value;
  const may = accepts && !accepts.onlyByTap ? standing(accepts.settings, lead) : [];
  const inFlows = may.filter((one) => one.since === "same").length;
  const proposes = useRead(paths.read.inbox).value?.proposals.includes(project.id);
  return (
    <>
      <p className="quiet">Sees a worker’s question before you do. It can answer a routine one or pass it to you. It cannot decide a design or give permission. It accepts results only where you let it.</p>
      <Facts rows={[
        ["Account", <Inert text={accountName(accounts, lead.accountId)} />],
        ...(lead.asks ? [["Asks for", <InWords asks={lead.asks} account={accountName(accounts, lead.accountId)} />] as [string, ReactNode]] : []),
        ["Now", <span className={lead.status === "working" ? "font-semibold text-working" : undefined}>{STATUS[lead.status]}</span>],
        ["Starts", lead.startsItself && asksFirst ? <>Only when you tap, until you <a href={href(["accounts"])}>allow it for the account</a> too</>
          : lead.startsItself ? `By itself, when a worker asks${may.length ? " or leaves a result that it may accept" : ""}` : "Only when you write to it, or tap “Ask the Lead” on a question"],
        ["Before it needs you", lead.left > 0
          ? `It may take ${count(lead.left, "more question")}${may.length ? ` or ${lead.left === 1 ? "result" : "results"}` : ""}. Anything you do in this project resets the count.`
          : `It has used ${may.length ? "its limit. The next questions and results" : "its questions. The next ones"} come to you.`],
        ["Accepts results", <>{accepts && (inFlows ? `Of ${count(inFlows, "workflow")}. ` : may.length ? "Only for older tasks. " : "None. ")}<a href={href(["projects", project.id, "accepts"])}>Who accepts results</a></>],
        ...(run ? [["Last run", <>
          {runWord(run)}, started <When at={run.startedAt} />{run.endedAt && <>, ended <When at={run.endedAt} /></>}
          {modelWord(run) && <>. <Inert text={modelWord(run)!} /></>}
          {run.detail && <>. <Inert text={run.detail} /></>}
        </>] as [string, ReactNode]] : []),
      ]} />
      <p><a href={href(["projects", project.id, "lead"])}>Write to the Lead</a></p>
      {proposes && <p><a href={href(["projects", project.id, "proposal"])}>Read its list of new tasks and decide</a></p>}
      {lead.detail && <p className="note">New questions skip the Lead for now. <Inert text={lead.detail} /></p>}
      {lead.status === "working" && run && (
        <>
          <StopLead project={project} generation={run.generation} />
          <p className="quiet">A question it is looking at then comes to you.</p>
        </>
      )}
      <More title="The Lead’s log">{() => <Log path={paths.read.leadLog(project.id)} run={run} />}</More>
      <More title="The Lead’s notes">{() => <Notes id={project.id} />}</More>
    </>
  );
}

function StopLead({ project, generation }: { project: Project; generation: number }) {
  const change = useChange("lead");
  const shown = useShown({ generation }, { generation: "which run of the Lead this is" });
  return (
    <Act look="stop" change={change} shown={shown} onAct={(was) =>
      void change.send(paths.project(project.id) + "/lead/stop", { generation: was.generation }, { say: "The Lead was stopped", focus: "lead" })}>
      Stop the Lead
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

function Settings({ project, accounts, close }: { project: Project; accounts: Account[]; close: () => void }) {
  const change = useChange("lead");
  const now = project.lead;
  const [chosen, setChosen] = useState(now?.accountId ?? "");
  const [itself, setItself] = useState(now?.startsItself ?? false);
  const choosing = useAsks(`lead ${project.id}`, (id) => (now?.accountId === id ? now.asks : undefined));
  const shown = useShown({
    lead: now && { accountId: now.accountId, startsItself: now.startsItself, ...(now.asks && { asks: now.asks }) },
    working: now?.status === "working" ? now.run?.generation : undefined,
    accounts: accounts.map(terms),
  }, { lead: "the Lead of this project", working: "whether the Lead is at work", accounts: (was, now) => accountsChanged(was, now, chosen) });
  const account = accounts.find((a) => a.id === chosen);
  // The owner can change that for an account that is paid by use.
  const accepts = useRead(paths.read.accepts(project.id)).value;
  const ends = now !== undefined && now.accountId !== chosen && standing(accepts?.settings ?? [], now).length > 0;
  const never = account?.starts === "ask" && account.byUse === undefined;
  const startsItself = Boolean(account) && !never && itself;
  const asking = choosing.of(account?.id);
  return (
    <div className="panel">
      <h3>Who sees questions first?</h3>
      <fieldset>
        <legend className="unseen">Account for the Lead</legend>
        <ul className="plain options">
          <li><label>
            <input type="radio" name="lead" checked={chosen === ""} onChange={() => setChosen("")} />
            <span><b>Nobody</b><small>Every question comes straight to you.</small></span>
          </label></li>
          {accounts.map((a) => (
            <li key={a.id}>
              <label>
                <input type="radio" name="lead" checked={chosen === a.id} disabled={notReady(a) !== undefined} onChange={() => setChosen(a.id)} />
                <span>
                  <b><Inert text={a.name} /></b>
                  <small>{a.available && "Who pays: "}<Inert text={a.available ? a.pays : (a.why ?? "Not available")} /></small>
                </span>
              </label>
              <Kept account={a} />
              <AskAgain account={a} useful={!a.needsRestart && (a.kept !== undefined || (!a.available && !a.limit))} />
            </li>
          ))}
        </ul>
      </fieldset>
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
            <input type="checkbox" checked={itself} onChange={(e) => setItself(e.target.checked)} />
            <span>A worker’s question may start the Lead</span>
          </label>
          <p className="note">
            {itself ? "When you save this, " : "If you turn this on, "}
            a worker’s question may start the Lead on <Inert text={account.name} /> without asking you, up to 10 times
            without an action from you. A result that you let it accept may do so too, and counts as well. Who pays: <Inert text={account.pays} />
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
      {account && <ChooseAsks group={`lead ${project.id}`} alone={startsItself} account={account} asking={asking} onAsk={(next) => choosing.ask(account.id, next)} />}
      {account && now?.status === "working" && chosen === now.accountId && !same(asking.asks, now.asks ?? {}) && (
        <p className="note">The Lead at work goes on with what it has. Its next run asks for this.</p>
      )}
      {account && <RunsAs account={account} />}
      {account && <Through account={account} who="Lead" />}
      <div className="btns">
        <Act look="go" change={change} shown={shown} off={account && (notReady(account) ?? notNamed(asking))} onAct={(was) => {
          const next = was.accounts.find((a) => a.id === chosen);
          void change.send<Project, SetLead>(paths.project(project.id) + "/lead", {
            ...(next ? { accountId: next.id } : {}), startsItself, ...(next && sentAsks(choosing.of(next.id))), ...(was.lead ? { was: was.lead } : {}),
            ...(was.working === undefined ? {} : { working: was.working }),
          }, { say: next ? "Lead saved" : "Lead turned off", sent: choosing.draft, done: close });
        }}>
          {!account ? "Save without a Lead" : startsItself ? "Save and let questions start it" : "Save this Lead"}
        </Act>
        <button type="button" className="btn plain" onClick={() => { choosing.drop(); close(); }}>Cancel</button>
      </div>
    </div>
  );
}

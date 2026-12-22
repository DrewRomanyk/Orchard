import { useState, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { Account, Continue, Phase, Start, Task } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { Act, Facts, When, focusOn } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useChange } from "../ui/use.ts";
import { accountName, count, howItEnded, short } from "../ui/words.ts";
import type { TaskView } from "./Task.tsx";

function what(account: Account | undefined, task: Task): [string, ReactNode][] {
  const { publication } = task.design;
  return [
    ["Works from", publication ? <>Design r{publication.revision}, approved <When at={publication.at} /></> : "Nothing approved yet"],
    ...(account ? [["Who pays", <Inert text={account.pays} />], ["Can reach", <Inert text={account.reach} />]] as [string, ReactNode][] : []),
  ];
}

/** Start the first worker of a phase, or continue with the next one. */
export function Begin({ phase, view }: { phase: Phase; view: TaskView }) {
  const { task, accounts = [] } = view;
  const change = useChange();
  const last = phase.run;
  const [chosen, setChosen] = useState(last?.accountId);
  const [reviewed, setReviewed] = useState(false);
  const account = accounts.find((a) => a.id === chosen);
  const publication = task.design.publication;
  const aside = last?.setAside;
  const verb = last ? "Continue" : "Start";
  const off =
    phase.handoffBlocked ? "Not possible yet. The reason is above."
    : !publication ? "Approve the design first."
    : !account ? "Choose an account first."
    : !account.available ? "This account is not available."
    : account.budget === "spent" ? "This account’s budget is used up."
    : last && phase.needsReview && !reviewed ? "First confirm that you looked at the last worker’s log."
    : undefined;
  const send = () => {
    if (!publication || !account) return;
    const start = { accountId: account.id, publication: publication.number, generation: last?.generation ?? 0 };
    const then = {
      say: `${phase.name} is working on ${account.name}`,
      shows: paths.read.task(task.id),
      done: () => focusOn(`phase-${phase.id}`),
    };
    if (!last) return void change.send<Task, Start>(paths.phase(phase.id) + "/start", start, then);
    void change.send<Task, Continue>(paths.phase(phase.id) + "/continue", {
      ...start, reviewed, save: phase.save?.number ?? 0, ...(aside ? { setAside: aside.ref } : {}),
    }, then);
  };

  return (
    <section className="panel" aria-label={`${verb} ${phase.name}`}>
      <h4>{last ? "Continue with a new worker" : "Start a worker"}</h4>
      {phase.handoffBlocked && <p className="note"><Inert text={phase.handoffBlocked} /></p>}
      {last && (
        <>
          <p>
            The last worker {howItEnded(last)}
            {last.endedAt && <> at <When at={last.endedAt} /></>}. {last.detail && <Inert text={last.detail} />}
          </p>
          <p>
            {phase.save
              ? <>The next one starts from save {phase.save.number}, <code>{short(phase.save.commit)}</code>: <Inert text={phase.save.note} /></>
              : "Nothing was saved, so the next one starts from the beginning."}
          </p>
          {aside && (
            <p className="note">
              {count(aside.files, "file")} changed after that save. {aside.files === 1 ? "It is" : "They are"} set aside
              as unfinished, and the next worker does not get {aside.files === 1 ? "it" : "them"}.{" "}
              <button type="button" className="link" onClick={() => view.show("changes", { of: aside.ref })}>See what was set aside</button>
            </p>
          )}
        </>
      )}
      <fieldset>
        <legend>Account</legend>
        <ul className="plain options">
          {accounts.map((a) => (
            <li key={a.id}><label>
              <input type="radio" name={`account ${phase.id}`} checked={a.id === chosen} disabled={!a.available} onChange={() => setChosen(a.id)} />
              <span><b><Inert text={a.name} /></b><small>{a.available && "Who pays: "}<Inert text={a.available ? a.pays : (a.why ?? "Not available")} /></small></span>
            </label></li>
          ))}
        </ul>
        {!accounts.length && <p className="quiet">No account found. Look at <a href={href(["accounts"])}>Accounts</a>.</p>}
      </fieldset>
      <Facts rows={what(account, task)} />
      {last && phase.needsReview && (
        <div className="review">
          <p>The last worker may have used your own logins, and Orchard cannot see everything it did there. Read its log before you go on.</p>
          <button type="button" className="btn plain" onClick={() => view.show("log")}>Open its log</button>
          <label className="tick">
            <input type="checkbox" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} />
            <span>I looked at what the last worker did</span>
          </label>
        </div>
      )}
      <Act look="go" change={change} off={off} onAct={send}>
        {verb}{account ? <> on <Inert text={account.name} /></> : null}
      </Act>
    </section>
  );
}

export function Stop({ phase, view }: { phase: Phase; view: TaskView }) {
  const [asked, setAsked] = useState(false);
  const change = useChange();
  const { task, accounts } = view;
  const run = phase.run;
  if (!run) return null;
  const account = accounts?.find((a) => a.id === run.accountId);
  return (
    <section className="panel" aria-label={`Worker of ${phase.name}`}>
      <h4><span className="live">Working</span> on <Inert text={accountName(accounts, run.accountId)} /> since <When at={run.startedAt} /></h4>
      <Facts rows={what(account, task).map((row, i) => i === 0 && run.publication !== task.design.publication?.number
        ? ["Works from", "An earlier approval of the design"] : row)} />
      {!asked ? (
        <button type="button" className="btn plain" onClick={() => { setAsked(true); focusOn(`stop-${phase.id}`); }}>Stop this worker</button>
      ) : (
        <div className="confirm">
          <p id={`stop-${phase.id}`} tabIndex={-1}>
            Stop it now? {phase.save
              ? <>Save {phase.save.number} (<code>{short(phase.save.commit)}</code>) is kept. Anything newer is set aside as unfinished.</>
              : "It has not saved anything yet. What it did so far is set aside as unfinished."} What it used so far still counts on your plan.
          </p>
          <div className="btns">
            <Act look="stop" change={change} onAct={() => void change.send(paths.phase(phase.id) + "/stop", { generation: run.generation }, {
              say: `${phase.name} was stopped`, shows: paths.read.task(task.id), done: () => focusOn(`phase-${phase.id}`),
            })}>Stop now</Act>
            <button type="button" className="btn plain" onClick={() => { setAsked(false); focusOn(`phase-${phase.id}`); }}>Keep working</button>
          </div>
        </div>
      )}
    </section>
  );
}

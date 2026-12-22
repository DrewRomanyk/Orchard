import { useEffect, useRef, useState } from "react";
import * as paths from "../api/paths.ts";
import type { Answer, HelpRequest, Phase, Task } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { Act, Field, Wait, When, focusOn } from "../ui/parts.tsx";
import { go, href } from "../ui/route.ts";
import { useChange, useDraft, useRead } from "../ui/use.ts";
import { accountName, requestWord } from "../ui/words.ts";
import type { TaskView } from "./Task.tsx";

const NONE = "none";

export function Question({ request: r, phase, view, focus = false, correct = false }: {
  request: HelpRequest; phase: Phase; view: TaskView; focus?: boolean; correct?: boolean;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [correcting, setCorrecting] = useState(correct);
  useEffect(() => {
    if (!focus) return;
    heading.current?.focus({ preventScroll: true });
    heading.current?.closest("article")?.scrollIntoView({ block: "start" });
  }, [focus]);

  const { publication } = view.task.design;
  const current = publication?.number === r.publication;
  const revision = current ? publication?.revision : undefined;
  const byLead = r.answer?.kind === "interpretation";
  const canAnswer = current && ((r.state === "open" && r.with === "owner") || (r.state === "answered" && byLead && correcting));
  const passedUp = r.leadNote !== undefined || r.wordings > 1;

  return (
    <article className={r.state === "open" && r.with === "owner" ? "card" : "card calm"} aria-labelledby={`q-${r.id}`}>
      <p className="src">
        <b>{requestWord[r.kind]}</b>
        <span><Inert text={accountName(view.accounts, r.account)} /></span>
        {revision === undefined
          ? <span>About an earlier approval of the design</span>
          : <span>About design <button type="button" className="link" onClick={() => view.show("design", { rev: revision })}>r{revision}</button></span>}
        <When at={r.askedAt} />
      </p>
      <h4 id={`q-${r.id}`} ref={heading} tabIndex={-1}><Inert text={r.ask} /></h4>
      <p><Inert text={r.situation} /></p>
      <p className="quiet"><b>Goal:</b> <Inert text={r.goal} /></p>
      {r.requestedScope && <p className="note"><b>Asks to be allowed:</b> <Inert text={r.requestedScope} /></p>}
      {r.attempts.length > 0 && (
        <details><summary>What the worker already tried</summary>
          <ul>{r.attempts.map((a, i) => <li key={i}><Inert text={a} /></li>)}</ul>
        </details>
      )}
      {r.leadNote && <p className="lead-note"><b>The Lead says:</b> <Inert text={r.leadNote} /></p>}
      {r.wordings > 1 && <Original id={r.id} />}

      {canAnswer
        ? <Form request={r} phase={phase} view={view} revision={revision!} passedUp={passedUp} replaces={byLead} cancel={() => setCorrecting(false)} />
        : <Reading request={r} passedUp={passedUp} />}

      {r.state === "open" && !current && <p className="note">The design was approved again after this was asked, so it cannot be answered any more.</p>}
      {r.state === "open" && r.with === "lead" && <WithLead request={r} task={view.task} />}
      {r.state === "closed" && <p className="note"><b>Closed without an answer.</b> <Inert text={r.closedBecause ?? ""} /></p>}
      {r.answer && <Answered request={r} revision={revision} />}
      {byLead && !correcting && r.state === "answered" && (current
        ? <button type="button" className="btn plain" onClick={() => setCorrecting(true)}>Correct this</button>
        : <p className="quiet">The design has a newer approval, so this can no longer be corrected here. Leave the worker a note instead.</p>)}
    </article>
  );
}

function Original({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Read the worker’s own words</summary>
      {open && <Wording id={id} />}
    </details>
  );
}

function Wording({ id }: { id: string }) {
  return (
    <Wait of={useRead(paths.read.wordings(id))} what="the first wording">
      {([first]) => first ? (
        <blockquote>
          <p><b><Inert text={first.ask} /></b></p>
          <p><Inert text={first.situation} /></p>
          {first.requestedScope && <p>Asks to be allowed: <Inert text={first.requestedScope} /></p>}
          <ul>{first.options.map((o) => <li key={o.responseId}><b><Inert text={o.label} /></b>. <Inert text={o.consequence} /></li>)}</ul>
          {first.recommendation && <p>The worker suggested: <Inert text={first.recommendation} /></p>}
        </blockquote>
      ) : <p>The first wording is missing.</p>}
    </Wait>
  );
}

const suggests = (passedUp: boolean) => (passedUp ? "The Lead suggests:" : "The worker suggests:");

function Reading({ request: r, passedUp }: { request: HelpRequest; passedUp: boolean }) {
  return (
    <>
      {r.options.length > 0 && (
        <ul className="plain options">
          {r.options.map((o) => <li key={o.responseId}><b><Inert text={o.label} /></b><small><Inert text={o.consequence} /></small></li>)}
        </ul>
      )}
      {r.recommendation && <p className="quiet"><b>{suggests(passedUp)}</b> <Inert text={r.recommendation} /></p>}
      {r.state === "open" && <p className="quiet"><b>If nobody answers:</b> <Inert text={r.safeDefault} /></p>}
    </>
  );
}

function Answered({ request: r, revision }: { request: HelpRequest; revision: number | undefined }) {
  const a = r.answer!;
  const lead = a.kind === "interpretation";
  return (
    <div className={lead ? "answered lead" : "answered"} id={`a-${r.id}`} tabIndex={-1}>
      <p>
        <b>{lead ? "The Lead answered" : <>Your decision{revision ? ` for r${revision}` : ""}</>}</b>{" "}
        <span className="quiet"><When at={a.at} /></span>
      </p>
      <p><Inert text={a.label} /></p>
      {a.note && <p><Inert text={a.note} /></p>}
      {lead && <p className="quiet"><b>Based on:</b> {a.basis ? <Inert text={a.basis} /> : "It did not say."}</p>}
      {lead && <p className="quiet">This is the Lead’s reading of what you approved. You did not decide it.</p>}
      {r.corrected && (
        <p className="quiet">
          <b>Replaced the Lead’s answer:</b> <s><Inert text={r.corrected.label} /></s>{r.corrected.note && <> <s><Inert text={r.corrected.note} /></s></>} <When at={r.corrected.at} />
        </p>
      )}
    </div>
  );
}

function WithLead({ request: r, task }: { request: HelpRequest; task: Task }) {
  const change = useChange();
  return (
    <div className="with-lead">
      <p><b>The Lead is looking at it.</b> It answers, or passes it to you.</p>
      <Act change={change} onAct={() => void change.send(paths.request(r.id) + "/take", { version: r.version }, {
        say: "The question is yours now", shows: paths.read.task(task.id), done: () => focusOn(`q-${r.id}`),
      })}>Answer it myself</Act>
    </div>
  );
}

interface Draft {
  version: number;
  choice?: string;
  note: string;
}

function Form({ request: r, phase, view, revision, passedUp, replaces, cancel }: {
  request: HelpRequest; phase: Phase; view: TaskView; revision: number; passedUp: boolean; replaces: boolean; cancel: () => void;
}) {
  const [kept, set] = useDraft<Draft>(`answer ${r.id}`);
  // A choice belongs to the exact wording it was made for. Only the note survives a new wording.
  const draft: Draft = kept?.version === r.version ? kept : { version: r.version, note: kept?.note ?? "" };
  const change = useChange();
  const free = r.options.length === 0;
  const none = free || draft.choice === NONE;
  const lead = view.project?.lead;
  const canAskLead = r.state === "open" && lead !== undefined && !lead.startsItself && !passedUp;
  const off =
    !free && !draft.choice ? "Choose an answer first."
    : none && !draft.note.trim() ? "Write your answer first."
    : undefined;
  const record = () => {
    const note = draft.note.trim();
    void change.send<Task, Answer>(paths.request(r.id) + "/answer", {
      version: r.version,
      publication: r.publication,
      ...(none ? {} : { responseId: draft.choice! }),
      ...(note ? { note } : {}),
    }, {
      say: "Answer recorded. Nothing has started.",
      shows: paths.read.task(view.task.id),
      done: () => {
        set(undefined);
        go(href(["tasks", view.task.id], { phase: phase.id, question: r.id }), { replace: true });
        focusOn(`a-${r.id}`);
      },
    });
  };
  return (
    <>
      {canAskLead && <AskLead request={r} view={view} accountId={lead.accountId} />}
      {!free && (
        <fieldset>
          <legend>{replaces ? "Your answer instead" : "Your answer"}</legend>
          <ul className="plain options">
            {r.options.map((o) => (
              <li key={o.responseId}><label>
                <input type="radio" name={r.id} checked={draft.choice === o.responseId} onChange={() => set({ ...draft, choice: o.responseId })} />
                <span><b><Inert text={o.label} /></b><small><Inert text={o.consequence} /></small></span>
              </label></li>
            ))}
            <li><label>
              <input type="radio" name={r.id} checked={draft.choice === NONE} onChange={() => set({ ...draft, choice: NONE })} />
              <span><b>None of these</b><small>Say what you want instead.</small></span>
            </label></li>
          </ul>
        </fieldset>
      )}
      {r.recommendation && <p className="quiet"><b>{suggests(passedUp)}</b> <Inert text={r.recommendation} /></p>}
      {!replaces && <p className="quiet"><b>If you do nothing:</b> <Inert text={r.safeDefault} /></p>}
      {(free || draft.choice) && (
        <Field label={none ? "Your answer in your own words" : "Add a note (optional)"}>
          {(ids) => <textarea {...ids} rows={none ? 3 : 2} value={draft.note} onChange={(e) => set({ ...draft, note: e.target.value })} />}
        </Field>
      )}
      <div className="btns">
        <Act look="go" change={change} off={off} onAct={record}>{replaces ? `Record my answer for r${revision}` : `Record for r${revision}`}</Act>
        {replaces
          ? <button type="button" className="btn plain" onClick={() => { set(undefined); cancel(); }}>Keep the Lead’s answer</button>
          : <a className="btn plain" href={href([])}>Not now</a>}
      </div>
      <p className="quiet">Recording saves your answer for the next worker. It starts nothing.</p>
    </>
  );
}

function AskLead({ request: r, view, accountId }: { request: HelpRequest; view: TaskView; accountId: string }) {
  const change = useChange();
  const account = view.accounts?.find((a) => a.id === accountId);
  return (
    <div className="with-lead">
      <p>Your project has a Lead that waits for your tap. Ask it, or answer yourself below.</p>
      <p className="quiet">Asking starts it on <Inert text={account?.name ?? accountId} />. {account && <>Who pays: <Inert text={account.pays} /></>}</p>
      <Act change={change} off={account && !account.available && "This account is not available."} onAct={() => void change.send(paths.request(r.id) + "/ask-lead", { version: r.version, accountId }, {
        say: "The Lead is looking at it", shows: paths.read.task(view.task.id), done: () => focusOn(`phase-${r.phaseId}`),
      })}>Ask the Lead</Act>
    </div>
  );
}

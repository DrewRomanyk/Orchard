import { useEffect, useRef, useState } from "react";
import * as paths from "../api/paths.ts";
import type { Answer, AskLead as Ask, HelpRequest, Lead, Phase, Task } from "../api/types.ts";
import { Inert, Said } from "../text/Text.tsx";
import { Act, Field, More, OldWords, Place, Quote, Wait, When } from "../ui/parts.tsx";
import { go, href, returnTo } from "../ui/route.ts";
import { useConfirmed, useShown } from "../ui/shown.ts";
import { useChange, useRead, useSeenEnd, useWords } from "../ui/use.ts";
import { accountName, count, howItEnded, requestWord } from "../ui/words.ts";
import { instructions, terms, undecided } from "./facts.ts";
import { Log, logOf } from "./Log.tsx";
import type { TaskView } from "./Task.tsx";

const NONE = -1;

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

  const current = view.task.design.publication?.number === r.publication;
  const byLead = r.answer?.kind === "interpretation";
  const canAnswer = current && ((r.state === "open" && r.with === "owner") || (r.state === "answered" && byLead && correcting));
  const passedUp = r.leadNote !== undefined || r.wordings > 1;

  return (
    <article className={r.state === "open" && r.with === "owner" ? "card question" : "card question calm"} aria-labelledby={`q-${r.id}`}>
      <p className="src">
        <b>{requestWord[r.kind]}</b>
        <span><Inert text={accountName(view.accounts, r.account)} /></span>
        <span>
          About design <button type="button" className="link" onClick={() => view.show("design", { rev: r.revision })}>r{r.revision}</button>
          {!current && ", an earlier approval"}
        </span>
        <When at={r.askedAt} />
      </p>
      <Said by={passedUp ? "The Lead asks" : "The worker asks"}>
        <h4 id={`q-${r.id}`} ref={heading} tabIndex={-1}><Inert text={r.ask} /></h4>
        <p><Inert text={r.situation} /></p>
        {r.requestedScope && <p><b>Asks to be allowed:</b> <Quote text={r.requestedScope} /></p>}
        {r.leadNote && <p><b>The Lead says:</b> <Quote text={r.leadNote} /></p>}
      </Said>
      <More title={r.wordings > 1 ? "Goal, tries and the worker’s own words" : "Goal and tries"}>{() => (
        <>
          <Said by="The worker’s goal"><p><Inert text={r.goal} /></p></Said>
          {r.attempts.length > 0 && <Said by="What the worker says it tried"><ul>{r.attempts.map((a, i) => <li key={i}><Inert text={a} /></li>)}</ul></Said>}
          {r.wordings > 1 && <Original id={r.id} />}
        </>
      )}</More>

      <Place id={`question ${r.id}`} />
      {canAnswer
        ? <Form request={r} phase={phase} view={view} passedUp={passedUp} replaces={byLead} cancel={() => setCorrecting(false)} />
        : <Reading request={r} passedUp={passedUp} />}

      {r.state === "open" && !current && <p className="note">The design was approved again after this was asked, so it cannot be answered any more.</p>}
      {r.state === "open" && r.with === "lead" && <WithLead request={r} />}
      {r.state === "closed" && <p className="note"><b>Closed without an answer.</b> <Inert text={r.closedBecause ?? ""} /></p>}
      {r.answer && <Answered request={r} />}
      {byLead && !correcting && r.state === "answered" && (current
        ? <button type="button" className="btn plain" onClick={() => setCorrecting(true)}>Correct this</button>
        : <p className="quiet">The design has a newer approval, so this can no longer be corrected here. Leave the worker a note instead.</p>)}
    </article>
  );
}

function Original({ id }: { id: string }) {
  return (
    <Wait of={useRead(paths.read.wordings(id))} what="the first wording">
      {([first]) => first ? (
        <Said by="How the worker first asked it">
          <p><b><Inert text={first.ask} /></b></p>
          <p><Inert text={first.situation} /></p>
          {first.requestedScope && <p>Asks to be allowed: <Quote text={first.requestedScope} /></p>}
          <ul>{first.options.map((o) => <li key={o.responseId}><b><Inert text={o.label} /></b>. <Inert text={o.consequence} /></li>)}</ul>
          {first.recommendation && <p>Suggested: <Quote text={first.recommendation} /></p>}
        </Said>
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
      {r.recommendation && <p className="quiet"><b>{suggests(passedUp)}</b> <Quote text={r.recommendation} /></p>}
      {r.state === "open" && <p className="quiet"><b>If nobody answers:</b> <Quote text={r.safeDefault} /></p>}
    </>
  );
}

/** What was answered, with what the chosen option said would follow. `none` says that none of the options was it. */
export function Chosen({ answer: a, none = false }: { answer: NonNullable<HelpRequest["answer"]>; none?: boolean }) {
  return (
    <>
      <p>{none && a.responseId === undefined && <><b>None of the options.</b> </>}<Quote text={a.label} /></p>
      {a.consequence && <p className="quiet"><b>What that means:</b> <Quote text={a.consequence} /></p>}
    </>
  );
}

function Answered({ request: r }: { request: HelpRequest }) {
  const a = r.answer!;
  const lead = a.kind === "interpretation";
  return (
    <div className={lead ? "answered lead" : "answered"} id={`a-${r.id}`} tabIndex={-1}>
      <p>
        <b>{lead ? "The Lead answered" : `Your decision for r${r.revision}`}</b>{" "}
        <span className="quiet"><When at={a.at} /></span>
      </p>
      <Chosen answer={a} none={r.options.length > 0} />
      {a.note && <p>{lead ? "Its note: " : "Your note: "}<Quote text={a.note} /></p>}
      {lead && <p className="quiet"><b>Based on:</b> {a.basis ? <Quote text={a.basis} /> : "It did not say."}</p>}
      {lead && <p className="quiet">This is the Lead’s reading of what you approved. You did not decide it.</p>}
      {r.corrected && (
        <p className="quiet">
          <b>Replaced the Lead’s answer:</b> <s><Quote text={r.corrected.label} /></s>{r.corrected.note && <> <s><Quote text={r.corrected.note} /></s></>} <When at={r.corrected.at} />
        </p>
      )}
    </div>
  );
}

/** Everything of a question that an answer, or giving it to someone else, rests on. */
export const wording = (r: HelpRequest) => ({
  version: r.version, publication: r.publication, revision: r.revision, state: r.state, with: r.with,
  ask: r.ask, situation: r.situation, scope: r.requestedScope, note: r.leadNote, suggestion: r.recommendation, otherwise: r.safeDefault,
  options: r.options, answer: r.answer?.at,
});
type Wording = ReturnType<typeof wording>;

/** The version goes up with every change, so say which one it was. */
export function questionChanged(was: Wording, now: Wording): string {
  const same = (...keys: (keyof Wording)[]) => keys.every((key) => JSON.stringify(was[key]) === JSON.stringify(now[key]));
  return !same("ask", "situation", "scope", "note", "otherwise", "options") ? "the words of the question"
    : !same("suggestion") ? "what is suggested"
    : !same("with", "state") ? "who the question is with"
    : "the question";
}

function WithLead({ request: r }: { request: HelpRequest }) {
  return (
    <div className="with-lead">
      <p><b>The Lead is looking at it.</b> It answers, or passes it to you.</p>
      <TakeOver request={r} focus={`q-${r.id}`} />
    </div>
  );
}

export function TakeOver({ request: r, focus, to }: { request: HelpRequest; focus?: string; to?: string }) {
  const change = useChange(`question ${r.id}`);
  const shown = useShown({ question: wording(r) }, { question: questionChanged });
  return (
    <Act change={change} shown={shown} onAct={(was) => void change.send<Task, { requestId: string; version: number }>(paths.request(r.id) + "/take", { version: was.question.version }, {
      say: "The question is yours now", shows: paths.read.task(r.taskId), ...(focus ? { focus } : {}), ...(to ? { next: () => go(to) } : {}),
    })}>Answer it myself</Act>
  );
}

function Form({ request: r, phase, view, passedUp, replaces, cancel }: {
  request: HelpRequest; phase: Phase; view: TaskView; passedUp: boolean; replaces: boolean; cancel: () => void;
}) {
  const key = `answer ${r.id}`;
  const [words, set, drop] = useWords(key, JSON.stringify([r.wordings, r.ask, r.situation, r.options]));
  const change = useChange(`question ${r.id}`);
  const outdates = replaces ? undecided(phase) : undefined;
  const shown = useShown({ question: wording(r), outdates }, { question: questionChanged, outdates: "the result that waits for you" });
  const free = r.options.length === 0;
  const none = free || words.choice === NONE;
  const lead = view.project?.lead;
  const canAskLead = r.state === "open" && lead !== undefined && !lead.startsItself && !passedUp;
  const off =
    !free && words.choice === undefined ? "Choose an answer first."
    : none && !words.text.trim() ? "Write your answer first."
    : undefined;
  const text = (label: string, rows: number) => (
    <Field label={label}>
      {(ids) => <textarea {...ids} rows={rows} value={words.text} onChange={(e) => set({ text: e.target.value })} />}
    </Field>
  );
  return (
    <>
      {!free && (
        <fieldset>
          <legend>{replaces ? "Your answer instead" : "Your answer"}</legend>
          <ul className="plain options">
            {r.options.map((o, i) => (
              <li key={i}><label>
                <input type="radio" name={r.id} checked={words.choice === i} onChange={() => set({ choice: i })} />
                <span><b><Inert text={o.label} /></b><small><Inert text={o.consequence} /></small></span>
              </label></li>
            ))}
            <li><label>
              <input type="radio" name={r.id} checked={words.choice === NONE} onChange={() => set({ choice: NONE })} />
              <span><b>None of these</b><small>Say what you want instead.</small></span>
            </label></li>
          </ul>
        </fieldset>
      )}
      {r.recommendation && <p className="quiet"><b>{suggests(passedUp)}</b> <Quote text={r.recommendation} /></p>}
      {!replaces && <p className="quiet"><b>If you do nothing:</b> <Quote text={r.safeDefault} /></p>}
      <OldWords words={words} set={set} />
      {none ? text("Your answer in your own words", 2) : words.choice !== undefined && text("Add a note (optional)", 1)}
      <div className="btns">
        <Act look="go" change={change} shown={shown} off={off} onAct={({ question: was, outdates }) => {
          const note = words.text.trim();
          const option = none ? undefined : was.options[words.choice!];
          if (!none && !option) return;
          void change.send<Task, Answer>(paths.request(r.id) + "/answer", {
            version: was.version, publication: was.publication, ...(option ? { responseId: option.responseId } : {}), ...(note ? { note } : {}),
            ...(outdates ? { outdates: outdates.id } : {}),
          }, {
            say: "Answer recorded. Nothing has started.", shows: paths.read.task(view.task.id), sent: key, focus: `a-${r.id}`,
            next: () => go(href(["tasks", view.task.id], { phase: phase.id, question: r.id }), { replace: true }),
          });
        }}>{replaces ? `Record my answer for r${r.revision}` : `Record for r${r.revision}`}</Act>
        {replaces
          ? <button type="button" className="btn plain" onClick={() => { drop(); cancel(); }}>Keep the Lead’s answer</button>
          : <a className="btn plain" href={href([])} onClick={(e) => { e.preventDefault(); returnTo(href([])); }}>Not now</a>}
      </div>
      {outdates && <Outdates />}
      <p className="quiet">Recording starts nothing. The next worker gets your answer.</p>
      {canAskLead && <AskLead request={r} view={view} lead={lead} />}
    </>
  );
}

/** Said before the owner writes to a worker whose result they have not decided on. */
export function Outdates() {
  return <p className="note">This makes the result that waits for you outdated. The next worker handles your words first, and then proposes a result again.</p>;
}

function AskLead({ request: r, view, lead }: { request: HelpRequest; view: TaskView; lead: Lead }) {
  const change = useChange(`question ${r.id}`);
  const account = view.accounts?.find((a) => a.id === lead.accountId);
  const { run } = lead;
  const log = paths.read.leadLog(view.task.projectId);
  const seen = useSeenEnd(run && logOf(log, run));
  const shown = useShown(account && {
    question: wording(r), lead: terms(account), needsReview: lead.needsReview, working: lead.status === "working", waiting: instructions(lead.waiting),
    run: run && { generation: run.generation, startedAt: run.startedAt, endedAt: run.endedAt, ending: run.ending, detail: run.detail },
  }, {
    question: questionChanged,
    lead: (was, now) => (was.id === now.id ? `what ${now.name} costs or may do` : `the Lead’s account, from ${was.name} to ${now.name}`),
    needsReview: "whether you have to look at the Lead’s log",
    working: "whether the Lead is at work", waiting: "the other questions that the Lead gets",
    run: "the last run of the Lead",
  });
  const [reviewed, setReviewed] = useConfirmed(shown);
  const off =
    account && !account.available ? "This account is not available."
    : lead.needsReview && !reviewed ? "First confirm that you looked at the Lead’s log."
    : undefined;
  return (
    <div className="with-lead">
      <p className="quiet">
        Or ask the project’s Lead, which waits for your tap. {lead.status === "working"
          ? "It is at work now and gets this question too. Nothing else starts."
          : <>Asking starts it on <Inert text={account?.name ?? lead.accountId} />.</>} {account && <>Who pays: <Inert text={account.pays} /></>}
      </p>
      {lead.waiting.length > 0 && (
        <>
          <p className="quiet">It also has {count(lead.waiting.length, "other question")} that {lead.waiting.length === 1 ? "waits" : "wait"}:</p>
          <ul>{lead.waiting.map((m) => <li key={m.id}><Quote text={m.text} /></li>)}</ul>
        </>
      )}
      {lead.needsReview && (
        <>
          <p>
            {run && <>The Lead’s last run {howItEnded(run)}{run.endedAt && <> at <When at={run.endedAt} /></>}. </>}
            It may have used your own logins, and Orchard cannot see everything it did there. Read its log before you ask again.
          </p>
          <More title="The log of its last run">{() => <Log path={log} run={run} />}</More>
          <label className="tick">
            <input type="checkbox" checked={reviewed} disabled={!seen || shown.changed.length > 0} onChange={(e) => setReviewed(e.target.checked)} />
            <span>I looked at what the Lead did</span>
          </label>
          {!seen && <p className="hint">Open its log and go to the end first.</p>}
        </>
      )}
      <Act change={change} shown={shown} off={off} onAct={(was) =>
        void change.send<Task, Ask>(paths.request(r.id) + "/ask-lead", {
          version: was.question.version, accountId: was.lead.id, generation: was.run?.generation ?? 0,
          working: was.working, waiting: was.waiting.map((m) => m.id), reviewed,
        }, {
          say: "The Lead is looking at it", shows: paths.read.task(view.task.id), focus: `phase-${r.phaseId}`,
        })}>Ask the Lead</Act>
    </div>
  );
}

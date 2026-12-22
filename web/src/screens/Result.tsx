import { useState } from "react";
import * as paths from "../api/paths.ts";
import type { Check, Phase, PhaseResult, ResultDecision, Task } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { Act, Field, When, focusOn } from "../ui/parts.tsx";
import { useChange, useDraft } from "../ui/use.ts";
import { checkWord, count, list, short } from "../ui/words.ts";
import type { TaskView } from "./Task.tsx";

/** Every check the project asks for, on one exact commit. One without a result counts as not run. */
export function checksFor(commit: string, phase: Phase, required: string[]): Check[] {
  const known = phase.checks.filter((c) => c.commit === commit);
  const missing = required.filter((name) => !known.some((c) => c.name === name));
  return [...known, ...missing.map((name): Check => ({ name, state: "waiting", commit }))];
}

function doubt(checks: Check[]): string | undefined {
  const named = (states: Check["state"][]) => checks.filter((c) => states.includes(c.state)).map((c) => c.name);
  const parts = [
    [named(["fail"]), "failed"],
    [named(["running"]), "still running"],
    [named(["waiting", "cancelled", "skipped", "unknown"]), "without a result"],
  ] as const;
  const said = parts.filter(([names]) => names.length).map(([names, word]) => `${list(names)} ${word}`);
  return said.length ? list(said) : undefined;
}

export function Result({ result, phase, view }: { result: PhaseResult; phase: Phase; view: TaskView }) {
  const { task, project } = view;
  const checks = checksFor(result.commit, phase, project?.checks.map((c) => c.name) ?? []);
  const problem = doubt(checks);
  const current = task.design.publication?.number === result.publication;
  const claims = phase.evidence.length;
  const old = phase.evidence.filter((e) => !e.current).length;
  const open = !result.decision;
  return (
    <article className={open && current ? "card" : "card calm"} aria-labelledby={`r-${result.id}`}>
      <p className="src">
        <b>Result</b><span>Commit <code>{short(result.commit)}</code></span>
        <span>{current ? `For design r${task.design.publication?.revision}` : "For an earlier approval"}</span>
        <When at={result.at} />
      </p>
      <h4 id={`r-${result.id}`} tabIndex={-1}><Inert text={result.summary} /></h4>
      <p><b>Known gaps</b></p>
      {result.gaps.length
        ? <ul>{result.gaps.map((gap, i) => <li key={i}><Inert text={gap} /></li>)}</ul>
        : <p className="quiet">The worker named none.</p>}
      <p><b>Checks on this commit</b></p>
      {checks.length ? (
        <ul className="plain checks">
          {checks.map((c) => <li key={c.name} className={c.state}><Inert text={c.name} /> <b>{checkWord[c.state]}</b></li>)}
        </ul>
      ) : <p className="quiet">This project has no checks, so nothing but the worker’s word supports this result.</p>}
      <p className="links">
        <button type="button" className="link" onClick={() => view.show("changes")}>See changed files</button>
        <button type="button" className="link" onClick={() => view.show("checks")}>
          Check output and {count(claims, "claim")}{old ? `, ${old} outdated` : ""}
        </button>
      </p>
      {result.decision ? <Decided result={result} phase={phase} />
        : current ? <Decide result={result} phase={phase} task={task} problem={problem} />
        : <p className="note"><b>Outdated.</b> The design was approved again after this was made, so it cannot be accepted. Continue the work, and the next worker brings it up to date.</p>}
    </article>
  );
}

function Decided({ result, phase }: { result: PhaseResult; phase: Phase }) {
  const d = result.decision!;
  return (
    <div className="answered">
      <p><b>{d.kind === "accepted" ? "Accepted" : "Sent back"}</b> <span className="quiet">by <Inert text={d.by} />, <When at={d.at} /></span></p>
      {d.note && <p><Inert text={d.note} /></p>}
      {d.kind === "accepted" && phase.branch && (
        <p className="quiet">Your repository has it as the branch <code><Inert text={phase.branch} /></code>. Merging is up to you.</p>
      )}
    </div>
  );
}

function Decide({ result, phase, task, problem }: { result: PhaseResult; phase: Phase; task: Task; problem: string | undefined }) {
  const [step, setStep] = useState<"choose" | "despite" | "back">("choose");
  const [note = "", setNote] = useDraft<string>(`back ${result.id}`);
  const change = useChange();
  const commit = short(result.commit);
  const send = (body: Pick<ResultDecision, "decision" | "note" | "despiteChecks">, say: string) =>
    void change.send<Task, ResultDecision>(paths.phase(phase.id) + "/result", {
      resultId: result.id, commit: result.commit, publication: result.publication, ...body,
    }, {
      say, shows: paths.read.task(task.id), done: () => { setNote(undefined); focusOn(`phase-${phase.id}`); },
    });
  const accept = (despiteChecks: boolean) =>
    send({ decision: "accept", ...(despiteChecks ? { despiteChecks } : {}) }, `Accepted commit ${commit}. Nothing has started.`);
  const turn = (to: typeof step) => {
    setStep(to);
    focusOn(to === "choose" ? `r-${result.id}` : `d-${result.id}`);
  };
  return (
    <div className="decide">
      {step === "choose" && (
        <>
          <div className="btns">
            <Act look="go" change={change} onAct={() => (problem ? turn("despite") : accept(false))}>
              Accept commit {commit}{problem ? "…" : ""}
            </Act>
            <button type="button" className="btn plain" onClick={() => turn("back")}>Send back…</button>
          </div>
          <p className="quiet">
            {phase.readOnly ? "Accepting finishes this phase." : <>Accepting adds the branch <code><Inert text={phase.branch ?? "for this phase"} /></code> to your repository.</>}{" "}
            It merges nothing and starts nothing.
          </p>
        </>
      )}
      {step === "despite" && (
        <div className="confirm">
          <p id={`d-${result.id}`} tabIndex={-1}>
            <b>The checks do not support this commit.</b> <Inert text={problem ?? "They have changed since"} />. If you accept it anyway,
            the phase is done with that on record.
          </p>
          <div className="btns">
            <Act look="stop" change={change} onAct={() => accept(true)}>Accept {commit} despite the checks</Act>
            <button type="button" className="btn plain" onClick={() => turn("choose")}>Go back</button>
          </div>
        </div>
      )}
      {step === "back" && (
        <div className="confirm">
          <p id={`d-${result.id}`} tabIndex={-1}><b>Send it back with a note.</b> The next worker gets the note. Nothing starts until you continue.</p>
          <Field label="What should change?">
            {(ids) => <textarea {...ids} rows={4} value={note} onChange={(e) => setNote(e.target.value || undefined)} />}
          </Field>
          <div className="btns">
            <Act look="go" change={change} off={!note.trim() && "Write the note first."}
              onAct={() => send({ decision: "send_back", note: note.trim() }, "Sent back. Nothing has started.")}>Send back</Act>
            <button type="button" className="btn plain" onClick={() => turn("choose")}>Go back</button>
          </div>
        </div>
      )}
    </div>
  );
}

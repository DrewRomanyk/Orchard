import * as paths from "../api/paths.ts";
import type { Phase, Reopen as ReopenBody, Task } from "../api/types.ts";
import { Textarea } from "../components/textarea.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, Field, OldWords, Quote } from "../ui/parts.tsx";
import { useShown } from "../ui/shown.ts";
import { useChange, useWords } from "../ui/use.ts";
import { count, isRunning, list, short } from "../ui/words.ts";
import { opening, OPENS, useOpens } from "./Drop.tsx";
import { designChanged, LEFT_OUT, leftOut, yesFor } from "./facts.ts";
import { useGoesOut } from "./Note.tsx";
import { StaysSent } from "./PullRequest.tsx";

/** Of the words for it, wherever the owner began them. */
export const reopenKey = (phase: Phase) => `reopen ${phase.id}`;

/** Opens a phase again whose result was accepted. Everything after it waits then. One that designs only has to do with what comes before the approval. */
export function Reopen({ phase, task, resultId }: { phase: Phase; task: Task; resultId: string }) {
  const key = reopenKey(phase);
  const [words, set] = useWords(key, resultId);
  const { goes, over } = useGoesOut(key, phase);
  const change = useChange(`phase ${phase.id}`);
  const { designs } = phase;
  const later = task.phaseDetails.slice(task.phaseDetails.findIndex((p) => p.id === phase.id) + 1).filter((p) => p.designs === designs);
  const running = later.filter(isRunning);
  const undoes = later.flatMap((p) => (p.result?.decision?.kind === "accepted" ? [{ id: p.result.id, name: p.name, commit: p.result.commit }] : []));
  const closes = task.requests.filter((r) => r.state === "open" && later.some((p) => p.id === r.phaseId)).map((r) => ({ id: r.id, version: r.version, ask: r.ask }));
  const saves = later.flatMap((p) => (p.save ? [{ phaseId: p.id, name: p.name, number: p.save.number }] : []));
  const { known, opens } = useOpens(task);
  const left = leftOut(task);
  const { pullRequest: sent } = task;
  const pull = sent && { state: sent.state, stands: sent.stands, changed: sent.changed, number: sent.number, merged: task.plan.merged.includes(sent.resultId) };
  const shown = useShown(
    known ? { design: yesFor(task, phase), undoes, closes, saves, resultId, commit: phase.result?.commit, later: later.map((p) => ({ name: p.name, running: isRunning(p) })), opens, leftOut: left, pull } : undefined,
    {
      design: designChanged, undoes: "what this undoes", closes: "the open questions that this closes", saves: "the saves that no longer count",
      resultId: "the accepted result", commit: "the accepted commit", later: "what the later phases are doing", opens: OPENS, leftOut: LEFT_OUT,
      pull: "how the pull request stands",
    },
  );
  return (
    <>
      {later.length > 0 && (
        <p className="note">
          <Inert text={list(later.map((p) => p.name))} /> {designs ? "comes again after the next version of the design" : "will wait until you accept this phase again, and then work from the new commit"}.
          {running.length > 0 && <> Stop <Inert text={list(running.map((p) => p.name))} /> first.</>}
        </p>
      )}
      {undoes.length > 0 && !designs && (
        <p className="note"><b>This undoes what you accepted:</b> <Inert text={list(undoes.map((r) => `${r.name} at ${short(r.commit)}`))} />.</p>
      )}
      {left && <p className="note">You went on without <Inert text={list(left.phases)} />. That was for the work you accepted, so reopening brings {left.phases.length === 1 ? "it" : "them"} back.</p>}
      {closes.length > 0 && (
        <>
          <p>It closes {count(closes.length, "open question")} without an answer:</p>
          <ul className="pl-4.5">{closes.map((r) => <li key={r.id}><Quote text={r.ask} /></li>)}</ul>
        </>
      )}
      {saves.length > 0 && <p className="note">What <Inert text={list(saves.map((s) => `${s.name} saved up to save ${s.number}`))} /> no longer counts. It started from the commit you are reopening.</p>}
      {opens && <p className="note">Its initiative <Inert text={opens.name} /> is complete. Reopening this phase opens it again.</p>}
      {sent && <StaysSent task={task} sent={sent} />}
      <OldWords words={words} set={set} />
      <Field label="What should change?" hint={designs ? "Its agent gets this note. Sending it back starts nothing." : "The next worker gets this note. Reopening starts nothing."}>
        {(ids) => <Textarea {...ids} rows={3} value={words.text} onChange={(e) => set({ text: e.target.value })} />}
      </Field>
      <Act change={change} shown={shown} off={!words.text.trim() && (designs ? "Write first what should change." : "Write the note first.")} onAct={(was) => {
        goes(words.text.trim());
        void change.send<Task, ReopenBody>(paths.phase(phase.id) + "/reopen", { resultId: was.resultId, publication: was.design?.number ?? 0, undoes: was.undoes.map((r) => r.id), closes: was.closes.map(({ id, version }) => ({ id, version })), saves: was.saves.map(({ phaseId, number }) => ({ phaseId, number })), ...opening(was.opens), ...(was.leftOut && { leftOut: was.leftOut.id }), note: words.text.trim() }, {
          say: `${designs ? "The design is sent back" : `${phase.name} is open again`}. Nothing has started.`, shows: paths.read.task(task.id), sent: key, done: over, refused: over, focus: "title",
        });
      }}>{designs ? "Send it back" : <>Reopen <Inert text={phase.name} /></>}</Act>
    </>
  );
}

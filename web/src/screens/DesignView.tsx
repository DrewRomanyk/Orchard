import { useState } from "react";
import * as paths from "../api/paths.ts";
import type { Account, Approval, NewRevision, Task } from "../api/types.ts";
import { Doc, Inert } from "../text/Text.tsx";
import { compare, condense } from "../ui/lines.ts";
import { Act, Field, Wait, When, focusOn } from "../ui/parts.tsx";
import { useChange, useDraft, useRead } from "../ui/use.ts";
import { accountName, count, isRunning, list } from "../ui/words.ts";
import type { TaskView } from "./Task.tsx";

interface Draft {
  after: number;
  text: string;
}

export function DesignView({ task, accounts, revision, show }: {
  task: Task; accounts: Account[] | undefined; revision: number | undefined; show: TaskView["show"];
}) {
  const { design } = task;
  const { latest, publication, edit } = design;
  // What is on screen stays on screen. A newer revision is offered, never swapped in under a tap.
  const [reading, setReading] = useState(latest.number);
  const [draft, setDraft] = useDraft<Draft>(`design ${task.id}`);
  const [whole, setWhole] = useState(false);
  const shown = revision ?? reading;
  const isLatest = shown === latest.number;
  const fetched = useRead(isLatest ? undefined : paths.read.revision(task.id, shown));
  const text = isLatest ? { value: latest } : fetched;
  const approved = publication?.revision === shown;
  const comparable = isLatest && edit !== undefined && publication !== undefined;
  const at = design.revisions.find((r) => r.number === shown);
  const read = (n: number) => {
    setReading(n);
    show("design", { rev: n === latest.number ? undefined : n });
  };

  if (draft) return <Editor task={task} draft={draft} setDraft={setDraft} saved={(n) => { setDraft(undefined); setReading(n); show("design"); }} />;
  return (
    <>
      <div className="design-head">
        <div>
          <p className="doc-title"><Inert text={design.title} /></p>
          <p className="quiet">
            {approved ? <b className="ok">Approved r{shown}</b> : <b>r{shown}, {isLatest ? "not approved" : publication && shown < publication.revision ? "an older revision" : "not the newest"}</b>}
            {at && <> by <Inert text={at.author} />, <When at={at.at} /></>}
          </p>
        </div>
        <label className="pick">
          <span className="quiet">Revision</span>
          <select value={shown} onChange={(e) => read(Number(e.target.value))}>
            {[...design.revisions].reverse().map((r) => (
              <option key={r.number} value={r.number}>{nameOf(r.number, publication?.revision, latest.number)}</option>
            ))}
          </select>
        </label>
      </div>
      {!isLatest && (
        <p className="note" role="status">
          r{latest.number} is the newest revision{revision === undefined ? " and was saved after you opened this" : ""}.{" "}
          <button type="button" className="link" onClick={() => read(latest.number)}>Read r{latest.number}</button>
        </p>
      )}
      {isLatest && !approved && <Approve key={shown} task={task} accounts={accounts} shown={shown} />}
      {comparable && (
        <div className="tabs small" role="group" aria-label="How to read it">
          <button type="button" aria-pressed={!whole} onClick={() => setWhole(false)}>What changed since r{publication.revision}</button>
          <button type="button" aria-pressed={whole} onClick={() => setWhole(true)}>All of r{shown}</button>
        </div>
      )}
      <Wait of={text} what={`r${shown}`}>
        {(r) => comparable && !whole
          ? <Compared taskId={task.id} from={publication.revision} to={r.text} />
          : <Doc text={r.text} top={3} />}
      </Wait>
      {isLatest && (
        <p><button type="button" className="btn plain" onClick={() => { setDraft({ after: latest.number, text: latest.text }); focusOn("inspector"); }}>Edit the design</button></p>
      )}
    </>
  );
}

function nameOf(n: number, approved: number | undefined, newest: number): string {
  const marks = [...(n === approved ? ["approved"] : []), ...(n === newest ? ["newest"] : [])];
  return `r${n}${marks.length ? ` (${marks.join(", ")})` : ""}`;
}

function Approve({ task, accounts, shown }: { task: Task; accounts: Account[] | undefined; shown: number }) {
  const change = useChange();
  const { publication, edit } = task.design;
  const closes = task.requests.filter((r) => edit?.closes.includes(r.id));
  const running = publication ? task.phaseDetails.filter(isRunning) : [];
  const results = publication ? task.phaseDetails.filter((p) => p.result && !p.result.decision) : [];
  return (
    <section className="card" aria-label={`Approve r${shown}`}>
      {edit && edit.protectedSections.length > 0 && (
        <p><b>{edit.protectedSections.length === 1 ? "A protected section" : "Protected sections"} changed: <Inert text={list(edit.protectedSections)} />.</b> Read the change closely. It alters what you agreed to.</p>
      )}
      {edit && edit.otherSections.length > 0 && <p>Also changed: <Inert text={list(edit.otherSections)} />.</p>}
      {edit && edit.closes.length > 0 && (
        <>
          <p>Approving closes {count(edit.closes.length, "open question")} about r{publication?.revision}, without an answer:</p>
          <ul>{closes.map((r) => <li key={r.id}><Inert text={r.ask} /></li>)}</ul>
        </>
      )}
      {running.length > 0 && (
        <>
          <p><b>Approving stops work that is running now:</b></p>
          <ul>{running.map((p) => <li key={p.id}><Inert text={p.name} /> on <Inert text={accountName(accounts, p.run!.accountId)} />. It waits until you continue it.</li>)}</ul>
        </>
      )}
      {results.length > 0 && <p>The result of <Inert text={list(results.map((p) => p.name))} /> becomes outdated and can no longer be accepted.</p>}
      <Act look="go" change={change} onAct={() => void change.send<Task, Approval>(paths.task(task.id) + "/approve", {
        revision: shown, publication: publication?.number ?? 0, closes: edit?.closes ?? [],
      }, {
        say: `Approved r${shown}. Nothing has started.`, shows: paths.read.task(task.id), done: () => focusOn("inspector"),
      })}>Approve r{shown}</Act>
      <p className="quiet">Approving starts nothing.</p>
    </section>
  );
}

function Compared({ taskId, from, to }: { taskId: string; from: number; to: string }) {
  return (
    <Wait of={useRead(paths.read.revision(taskId, from))} what={`r${from}`}>
      {(before) => (
        <div className="compared">
          {condense(compare(before.text, to)).map((row, i) => {
            if (row.kind === "gap") return <p key={i} className="gap">{count(row.lines, "line")} without a change</p>;
            const body = <Inert text={row.line.text || " "} />;
            if (row.line.kind === "added") return <ins key={i}><span className="tag">Added</span>{body}</ins>;
            if (row.line.kind === "removed") return <del key={i}><span className="tag">Removed</span>{body}</del>;
            return <div key={i}><span className="tag" />{body}</div>;
          })}
        </div>
      )}
    </Wait>
  );
}

function Editor({ task, draft, setDraft, saved }: {
  task: Task; draft: Draft; setDraft: (draft: Draft | undefined) => void; saved: (revision: number) => void;
}) {
  const change = useChange();
  const [leaving, setLeaving] = useState(false);
  const { latest } = task.design;
  const behind = latest.number > draft.after;
  const before = useRead(behind ? paths.read.revision(task.id, draft.after) : undefined);
  const start = behind ? before.value?.text : latest.text;
  const same = draft.text === start;
  return (
    <>
      <p className="doc-title">Editing r{draft.after}</p>
      {behind && (
        <div className="note" role="status">
          <p>r{latest.number} was saved while you were editing. Your text below does not include it.</p>
          {start !== undefined && <details><summary>See what r{latest.number} changed</summary><ChangesOnly before={start} after={latest.text} /></details>}
          <button type="button" className="link" onClick={() => setDraft({ ...draft, after: latest.number })}>I included what I need. Save mine after r{latest.number}</button>
        </div>
      )}
      <Field label="Design" hint="Plain text with # headings and - lists. Links and pictures stay as text.">
        {(ids) => <textarea {...ids} className="design-text" rows={26} value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} />}
      </Field>
      <div className="btns">
        <Act look="go" change={change} off={same ? "Nothing changed yet." : behind && "First look at the newer revision above."}
          onAct={() => void change.send<Task, NewRevision>(paths.task(task.id) + "/design", { text: draft.text, after: draft.after }, {
            say: "Saved as a new revision. It is not approved yet.", shows: paths.read.task(task.id),
            done: (next) => { saved(next.design.latest.number); focusOn("inspector"); },
          })}>Save as a new revision</Act>
        <button type="button" className="btn plain" onClick={() => (same || leaving ? setDraft(undefined) : setLeaving(true))}>
          {leaving && !same ? "Yes, throw my edit away" : same ? "Stop editing" : "Discard my edit"}
        </button>
      </div>
      <p className="quiet">Saving does not approve it. Work continues on the approved revision.</p>
    </>
  );
}

function ChangesOnly({ before, after }: { before: string; after: string }) {
  return (
    <div className="compared">
      {condense(compare(before, after), 0).filter((row) => row.kind === "line").map((row, i) => {
        const body = <Inert text={row.line.text || " "} />;
        if (row.line.kind === "added") return <ins key={i}><span className="tag">Added</span>{body}</ins>;
        if (row.line.kind === "removed") return <del key={i}><span className="tag">Removed</span>{body}</del>;
        return <div key={i}><span className="tag" />{body}</div>;
      })}
    </div>
  );
}

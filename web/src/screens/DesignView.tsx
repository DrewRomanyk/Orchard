import { useMemo, useState } from "react";
import * as paths from "../api/paths.ts";
import type { Account, Approval, NewRevision, Task } from "../api/types.ts";
import { Doc, Inert } from "../text/Text.tsx";
import { compare, condense, type Row } from "../ui/lines.ts";
import { Act, Field, More, Place, Wait, When } from "../ui/parts.tsx";
import { useShown } from "../ui/shown.ts";
import { focusOn, useChange, useDraft, useHost, useRead } from "../ui/use.ts";
import { accountName, count, list } from "../ui/words.ts";
import { approved as approvedOf, designChanged, undecided } from "./facts.ts";
import type { TaskView } from "./Task.tsx";

interface Draft {
  after: number;
  text: string;
}

type Mode = "changes" | "all" | "exact";

/** A browser draws this many lines at once without a pause. More of them wait for a tap. */
const MOST = 2000;

/** `heading` is the ID of the heading above it, which gets the focus after a change. */
export function DesignView({ task, accounts, revision, show, heading }: {
  task: Task; accounts: Account[] | undefined; revision: number | undefined; show: TaskView["show"]; heading: string;
}) {
  const { design } = task;
  const { latest, publication, edit } = design;
  // What is on screen stays on screen. A newer revision is offered, never swapped in under a tap.
  const [opened] = useState(latest.number);
  const [reading, setReading] = useState(latest.number);
  const [draft, setDraft] = useDraft<Draft>(`design ${task.id}`);
  const [picked, pick] = useState<Mode>();
  const [full, setFull] = useState(0);
  const shown = revision ?? reading;
  const isLatest = shown === latest.number;
  const approved = publication?.revision === shown;
  const since = isLatest && edit && publication ? publication.revision : undefined;
  const fetched = useRead(isLatest ? undefined : paths.read.revision(task.id, shown));
  const text = isLatest ? latest.text : fetched.value?.text;
  const before = useRead(since === undefined ? undefined : paths.read.revision(task.id, since));
  const old = before.value?.text;
  const rows = useMemo(() => (since === undefined || old === undefined || text === undefined ? undefined : condense(compare(old, text))), [since, old, text]);
  const mode = picked === "changes" || !picked ? (since === undefined ? "all" : "changes") : picked;
  const written = design.revisions.find((r) => r.number === shown);
  const read = (n: number) => {
    setReading(n);
    setFull(0);
    show("design", { rev: n });
  };
  const write = () => {
    if (!draft) setDraft({ after: latest.number, text: latest.text });
    show("design");
    focusOn(heading);
  };

  if (draft && revision === undefined) {
    return <Editor task={task} draft={draft} setDraft={setDraft} saved={read} heading={heading} />;
  }

  const lines = text === undefined ? 0 : text.split("\n").length;
  const total = mode === "changes" ? (rows?.length ?? 0) : mode === "all" ? lines : 0;
  const cut = total > MOST && full !== shown;
  const waits = mode === "changes" ? before : fetched;
  const off = mode === "changes" && !rows ? "Off until both revisions have loaded." : cut && "Show the whole text first.";
  return (
    <>
      <div className="design-head">
        <div>
          <p className="doc-title"><Inert text={design.title} /></p>
          <p className="quiet">
            {approved ? <b className="ok">Approved r{shown}</b> : <b>r{shown}, {isLatest ? "not approved yet" : publication && shown < publication.revision ? "an older revision" : "not the newest"}</b>}
            {approved ? <> by <Inert text={publication.by} />, <When at={publication.at} /></> : written && <>, written by <Inert text={written.author} />, <When at={written.at} /></>}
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
      <Place id="design" />
      {!isLatest && (
        <p className="note" role="status">
          r{latest.number} is the newest revision{latest.number > opened ? " and was saved after you opened this" : ""}.{" "}
          <button type="button" className="link" onClick={() => read(latest.number)}>Read r{latest.number}</button>
        </p>
      )}
      {draft && (
        <p className="note">
          You have an edit of r{draft.after} that is not saved. <button type="button" className="link" onClick={write}>Go on with my edit</button>
        </p>
      )}
      {isLatest && !approved && (
        <p className={edit?.protectedSections.length ? "note" : "quiet"}>
          {edit && edit.protectedSections.length > 0 && (
            <><b>{edit.protectedSections.length === 1 ? "A protected section" : "Protected sections"} changed: <Inert text={list(edit.protectedSections)} />.</b> Read the change closely. It alters what you agreed to. </>
          )}
          {edit && edit.otherSections.length > 0 && <>{edit.protectedSections.length ? "Also changed" : "Changed"}: <Inert text={list(edit.otherSections)} />. </>}
          You decide <button type="button" className="link" onClick={() => focusOn("approve")}>at the end</button>.
        </p>
      )}
      <div className="tabs small" role="group" aria-label="How to read it">
        {since !== undefined && <button type="button" aria-pressed={mode === "changes"} onClick={() => pick("changes")}>What changed since r{since}</button>}
        <button type="button" aria-pressed={mode === "all"} onClick={() => pick("all")}>All of r{shown}</button>
        <button type="button" aria-pressed={mode === "exact"} onClick={() => pick("exact")}>Exact text</button>
      </div>
      {mode === "changes" ? (rows ? <Compared rows={cut ? rows.slice(0, MOST) : rows} /> : <Wait of={waits} what={`r${since}`}>{() => null}</Wait>)
        : text === undefined ? <Wait of={waits} what={`r${shown}`}>{() => null}</Wait>
        : mode === "exact" ? <pre className="exact"><Inert text={text} /></pre>
        : <Doc text={cut ? text.split("\n", MOST).join("\n") : text} top={3} />}
      {cut && (
        <div className="note">
          <p>{count(total - MOST, "more line")} {total - MOST === 1 ? "is" : "are"} not shown yet.</p>
          <button type="button" className="btn plain" onClick={() => setFull(shown)}>Show all of it</button>
        </div>
      )}
      {isLatest && !approved && <Approve key={shown} task={task} accounts={accounts} shown={shown} off={off} heading={heading} />}
      {isLatest && !draft && <p><button type="button" className="btn plain" onClick={write}>Edit the design</button></p>}
    </>
  );
}

function nameOf(n: number, approved: number | undefined, newest: number): string {
  const marks = [...(n === approved ? ["approved"] : []), ...(n === newest ? ["newest"] : [])];
  return `r${n}${marks.length ? ` (${marks.join(", ")})` : ""}`;
}

function Approve({ task, accounts, shown: revision, off, heading }: {
  task: Task; accounts: Account[] | undefined; shown: number; off: string | false; heading: string;
}) {
  const change = useChange("design");
  const { publication, edit, latest } = task.design;
  const asks = new Map(task.requests.map((r) => [r.id, r]));
  const now = {
    revision, newest: latest.number, text: latest.text, publication: approvedOf(task),
    sections: edit && [edit.protectedSections, edit.otherSections],
    closes: (edit?.closes ?? []).map((id) => ({ id, ask: asks.get(id)?.ask, version: asks.get(id)?.version ?? 0 })),
    running: publication ? task.phaseDetails.filter((p) => p.status === "working").map((p) => ({ id: p.id, name: p.name, accountId: p.run!.accountId, generation: p.run!.generation })) : [],
    results: publication ? task.phaseDetails.flatMap((p) => { const r = undecided(p); return r ? [{ id: r.id, name: p.name }] : []; }) : [],
  };
  const { closes, running, results } = now;
  const shown = useShown(now, {
    revision: "the revision", newest: "the newest revision", text: "the text", publication: designChanged, sections: "which sections differ",
    closes: "the open questions that this closes", running: "the work that this stops", results: "the results that this makes outdated",
  });
  return (
    <section className="card" aria-label={`Approve r${revision}`} id="approve" tabIndex={-1}>
      {closes.length > 0 && (
        <>
          <p>Approving closes {count(closes.length, "open question")} about r{publication?.revision}, without an answer:</p>
          <ul>{closes.map((r) => <li key={r.id}>{r.ask === undefined ? "A question that has not loaded" : <Inert text={r.ask} />}</li>)}</ul>
        </>
      )}
      {running.length > 0 && (
        <>
          <p><b>Approving stops work that is running now:</b></p>
          <ul>{running.map((p) => <li key={p.id}><Inert text={p.name} /> on <Inert text={accountName(accounts, p.accountId)} />. It waits until you continue it.</li>)}</ul>
        </>
      )}
      {results.length > 0 && <p>The result of <Inert text={list(results.map((p) => p.name))} /> becomes outdated and can no longer be accepted.</p>}
      <Act look="go" change={change} shown={shown} off={closes.some((r) => r.ask === undefined) ? "Off until every question it closes has loaded." : off} onAct={(was) =>
        void change.send<Task, Approval>(paths.task(task.id) + "/approve", {
          revision: was.revision, newest: was.newest, publication: was.publication?.number ?? 0, closes: was.closes.map(({ id, version }) => ({ id, version })),
          stops: was.running.map(({ id, generation }) => ({ phaseId: id, generation })), outdates: was.results.map((r) => r.id),
        }, { say: `Approved r${was.revision}. Nothing has started.`, shows: paths.read.task(task.id), focus: heading })}>Approve r{revision}</Act>
      <p className="quiet">Approving starts nothing.</p>
    </section>
  );
}

function Compared({ rows }: { rows: Row[] }) {
  return (
    <div className="compared">
      {rows.map((row, i) => {
        if (row.kind === "gap") return <p key={i} className="gap">{count(row.lines, "line")} without a change</p>;
        const body = <Inert text={row.line.text || " "} />;
        if (row.line.kind === "added") return <ins key={i}><span className="tag">Added</span>{body}</ins>;
        if (row.line.kind === "removed") return <del key={i}><span className="tag">Removed</span>{body}</del>;
        return <div key={i}><span className="tag" />{body}</div>;
      })}
    </div>
  );
}

function Editor({ task, draft, setDraft, saved, heading }: {
  heading: string; task: Task; draft: Draft; setDraft: (draft: Draft | undefined) => void; saved: (revision: number) => void;
}) {
  const host = useHost();
  const key = `design ${task.id}`;
  const change = useChange("design", true);
  const { latest } = task.design;
  const shown = useShown({ after: draft.after, latest: latest.number }, { after: "the revision you started from", latest: "the newest revision" });
  const [leaving, setLeaving] = useState(false);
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
          {start !== undefined && <More title={`See what r${latest.number} changed`}>{() => <Compared rows={condense(compare(start, latest.text), 0).filter((row) => row.kind === "line").slice(0, MOST)} />}</More>}
          <button type="button" className="link" onClick={() => setDraft({ ...draft, after: latest.number })}>I included what I need. Save mine after r{latest.number}</button>
        </div>
      )}
      <Field label="Design" hint="Plain text with # headings and - lists. Links and pictures stay as text.">
        {(ids) => <textarea {...ids} className="design-text" rows={26} value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} />}
      </Field>
      <div className="btns">
        <Act look="go" change={change} shown={shown} off={same ? "Nothing changed yet." : behind && "First look at the newer revision above."}
          onAct={(was) => void change.send<Task, NewRevision>(paths.task(task.id) + "/design", { text: draft.text, after: was.after }, {
            say: "Saved as a new revision. It is not approved yet.", shows: paths.read.task(task.id), sent: key, focus: heading,
            // Whatever the owner typed meanwhile goes on from the revision that was just saved.
            done: (next) => {
              const more = host.draft<Draft>(key);
              if (more && next.design.latest.text === draft.text) host.setDraft(key, { ...more, after: next.design.latest.number });
            },
            next: (next) => { if (!host.draft(key)) saved(next.design.latest.number); },
          })}>Save as a new revision</Act>
        <button type="button" className="btn plain" onClick={() => (same || leaving ? setDraft(undefined) : setLeaving(true))}>
          {leaving && !same ? "Yes, throw my edit away" : same ? "Stop editing" : "Discard my edit"}
        </button>
      </div>
      <p className="quiet">Saving does not approve it. Work continues on the approved revision.</p>
    </>
  );
}

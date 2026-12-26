import { useEffect, useLayoutEffect, useMemo, useState, type RefObject } from "react";
import { LONGEST_DESIGN } from "../api/generated.ts";
import * as paths from "../api/paths.ts";
import type { Account, Approval, ByItself, CheckCommand, NewRevision, Project, Task } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { cardVariants } from "../components/card.tsx";
import { Segmented } from "../components/segmented.tsx";
import { Doc, Inert } from "../text/Text.tsx";
import { compare, condense, type Row } from "../ui/lines.ts";
import { Act, Field, More, Place, Wait, When } from "../ui/parts.tsx";
import { same, useShown } from "../ui/shown.ts";
import { focusOn, useChange, useDraft, useHost, useRead } from "../ui/use.ts";
import { accountName, count, list, ONLY_YOU, stillTemplate, tooLong } from "../ui/words.ts";
import { Plan } from "./Begin.tsx";
import { KeepAgent, Starting, starting, startingFacts, startingNames, useStarting, whyNotStarting } from "./ByItself.tsx";
import { commandsOf, OlderChecks, Unread } from "./OlderChecks.tsx";
import { approved as approvedOf, designChanged, isHeld, LEFT_OUT, leftOut, undecided } from "./facts.ts";
import { Next, nextOf } from "./Next.tsx";
import type { TaskView } from "./Task.tsx";

interface Draft {
  after: number;
  text: string;
}

type Mode = "changes" | "all" | "exact";

/** A browser draws this many lines at once without a pause. More of them wait for a tap. */
const MOST = 2000;

/** Which revision the owner has in front of them, and which was the newest when they opened it. */
export interface Reading {
  opened: number;
  revision: number;
}

/**
 * `heading` is the ID of the heading above it, which gets the focus after a change. `kept` holds what is
 * being read while the owner looks at something else, so that no other revision takes its place unseen.
 */
export function DesignView({ task, project, projectUnread, accounts, revision, show, open, heading, kept }: {
  kept: RefObject<Reading | undefined>;
  task: Task; project: Project | undefined; projectUnread: boolean; accounts: Account[] | undefined; revision: number | undefined; show: TaskView["show"]; open: TaskView["open"]; heading: string;
}) {
  const { design } = task;
  const { latest, publication, edit } = design;
  const dropped = task.stage === "dropped";
  const next = nextOf(task);
  // What is on screen stays on screen. A newer revision is offered, never swapped in under a tap.
  const [at, setAt] = useState<Reading>(() => kept.current ?? { opened: latest.number, revision: latest.number });
  const { opened } = at;
  const [draft, setDraft] = useDraft<Draft>(`design ${task.id}`);
  const [picked, pick] = useState<Mode>();
  const [full, setFull] = useState(0);
  const shown = revision ?? at.revision;
  useEffect(() => { kept.current = { opened, revision: shown }; }, [kept, opened, shown]);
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
    setAt({ ...at, revision: n });
    setFull(0);
    show("design", { rev: n });
  };
  const write = () => {
    if (!draft) setDraft({ after: latest.number, text: latest.text });
    setAt({ ...at, revision: latest.number });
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
    <div className="grid max-w-180 grid-cols-[minmax(0,1fr)] gap-4 font-sans text-base">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <p className="text-lg font-semibold"><Inert text={design.title} /></p>
          <p className="text-sm text-muted-foreground">
            {approved ? <b className="font-semibold text-done">Approved r{shown}</b>
              : <b className={`font-semibold ${isLatest ? "text-needs" : ""}`}>r{shown}, {isLatest ? "not approved yet" : publication && shown < publication.revision ? "an older revision" : "not the newest"}</b>}
            {approved ? <> by <Inert text={publication.by} />, <When at={publication.at} /></> : written && (
              // The owner made the task, so the revision is theirs. That does not say who wrote it.
              shown === 1 && task.draftedBy !== undefined
                ? <>, saved by <Inert text={written.author} /> from a draft by <Inert text={task.draftedBy} />, <When at={written.at} /></>
                : <>, written by <Inert text={written.author} />, <When at={written.at} /></>
            )}
          </p>
        </div>
        <label className="flex max-w-full items-center gap-2 text-sm font-normal">
          <span className="text-muted-foreground">Revision</span>
          <select value={shown} onChange={(e) => read(Number(e.target.value))} className="min-h-8.5 w-auto min-w-0 rounded-md px-2.5 py-1 font-semibold touch:min-h-touch">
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
        <p className={edit?.protectedSections.length ? "note needs" : "text-sm text-muted-foreground"}>
          {edit && edit.protectedSections.length > 0 && (
            <><b>{edit.protectedSections.length === 1 ? "A protected section" : "Protected sections"} changed: <Inert text={list(edit.protectedSections)} />.</b> Read the change closely. It alters what you agreed to. </>
          )}
          {edit && edit.otherSections.length > 0 && <>{edit.protectedSections.length ? "Also changed" : "Changed"}: <Inert text={list(edit.otherSections)} />. </>}
          You decide <button type="button" className="link" onClick={() => focusOn("approve")}>at the end</button>.
        </p>
      )}
      <Segmented aria-label="How to read it" value={mode} onValueChange={pick} className="justify-self-start" options={{
        ...(since === undefined ? {} : { changes: `What changed since r${since}` }), all: `All of r${shown}`, exact: "Exact text",
      } as Record<Mode, string>} />
      {mode === "changes" ? (rows ? <Compared rows={cut ? rows.slice(0, MOST) : rows} /> : <Wait of={waits} what={`r${since}`}>{() => null}</Wait>)
        : text === undefined ? <Wait of={waits} what={`r${shown}`}>{() => null}</Wait>
        : mode === "exact" ? <pre className="exact"><Inert text={text} /></pre>
        : <div className="rounded-lg border border-border px-4 py-3.5 sm:px-5"><Doc text={cut ? text.split("\n", MOST).join("\n") : text} top={3} /></div>}
      {cut && (
        <div className="note">
          <p>{count(total - MOST, "more line")} {total - MOST === 1 ? "is" : "are"} not shown yet.</p>
          <Button variant="outline" className="mt-2" onClick={() => setFull(shown)}>Show all of it</Button>
        </div>
      )}
      {isLatest && !approved && !dropped && <Approve key={shown} task={task} project={project} projectUnread={projectUnread} accounts={accounts} shown={shown} off={off} heading={heading} />}
      {isLatest && approved && next && <Next id={APPROVED} task={task} phase={next} done="Approved." open={open} />}
      {isLatest && !draft && !dropped && <p><Button variant="outline" onClick={write}>Edit the design</Button></p>}
    </div>
  );
}

function nameOf(n: number, approved: number | undefined, newest: number): string {
  const marks = [...(n === approved ? ["approved"] : []), ...(n === newest ? ["newest"] : [])];
  return `r${n}${marks.length ? ` (${marks.join(", ")})` : ""}`;
}

/** What takes the place of the card once its revision is approved. */
const APPROVED = "approved";
const CHECKS = "the checks that count for this task";

function Approve({ task, project, projectUnread, accounts, shown: revision, off, heading }: {
  task: Task; project: Project | undefined; projectUnread: boolean; accounts: Account[] | undefined; shown: number; off: string | false; heading: string;
}) {
  const change = useChange("design");
  const known = commandsOf({ task, project, projectUnread });
  const { publication, edit, latest, untouched } = task.design;
  const asks = new Map(task.requests.map((r) => [r.id, r]));
  const now = {
    revision, newest: latest.number, text: latest.text, publication: approvedOf(task), plan: task.plan.version,
    sections: edit && [edit.protectedSections, edit.otherSections],
    ...startingFacts(task, project, accounts),
    // Before the first approval the task has none of its own.
    checks: publication && known?.commands,
    closes: (edit?.closes ?? []).map((id) => ({ id, ask: asks.get(id)?.ask, version: asks.get(id)?.version ?? 0 })),
    running: publication ? task.phaseDetails.filter((p) => p.status === "working").map((p) => ({ id: p.id, name: p.name, accountId: p.run!.accountId, generation: p.run!.generation })) : [],
    results: publication ? task.phaseDetails.flatMap((p) => { const r = undecided(p); return r ? [{ id: r.id, name: p.name }] : []; }) : [],
    leftOut: leftOut(task),
  };
  const itself = useStarting(task, project);
  const { chosen, choosing } = itself;
  const [kept, keep] = useState(true);
  const [refused, setRefused] = useState(false);
  const { closes, running, results, leftOut: left } = now;
  const shown = useShown(known && now, {
    revision: "the revision", newest: "the newest revision", text: "the text", publication: designChanged, plan: "what this task waits for", sections: "which sections differ",
    checks: CHECKS, ...startingNames(chosen, itself.picked),
    closes: "the open questions that this closes", running: "the work that this stops", results: "the results that this makes outdated", leftOut: LEFT_OUT,
  });
  // The owner's own tap just below is no news to them. Whatever else changed still is.
  const [taken, setTaken] = useState<CheckCommand[]>();
  const { changed, round, read } = shown;
  const own = taken && same(taken, now.checks) && same(changed, [CHECKS]);
  useLayoutEffect(() => {
    if (!own) return;
    read(round);
    setTaken(undefined);
  }, [own, read, round]);
  const starts = itself.phases.length > 0;
  const notYet = closes.some((r) => r.ask === undefined) ? "Off until every question it closes has loaded." : off;
  const approve = (was: typeof now, startsItself?: ByItself) => {
    setRefused(false);
    void change.send<Task, Approval>(paths.task(task.id) + "/approve", {
      revision: was.revision, newest: was.newest, publication: was.publication?.number ?? 0, plan: was.plan, closes: was.closes.map(({ id, version }) => ({ id, version })),
      stops: was.running.map(({ id, generation }) => ({ phaseId: id, generation })), outdates: was.results.map((r) => r.id), ...(was.leftOut && { leftOut: was.leftOut.id }),
      ...(startsItself && { startsItself }),
    }, {
      say: (now) => `Approved r${was.revision}. ${startsItself ? now.startsItself?.says ?? "It has started." : "Nothing has started."}`,
      shows: paths.read.task(task.id), sent: choosing.draft, focus: [APPROVED, heading], refused: () => setRefused(startsItself !== undefined),
    });
  };
  return (
    <section className={cardVariants({ tone: isHeld(task, project) ? "calm" : "needs" })} aria-label={`Approve r${revision}`} id="approve" tabIndex={-1}>
      <h3 className="text-lg font-semibold">{publication ? "Is this change right?" : "Is this the right thing to build?"}</h3>
      {closes.length > 0 && (
        <>
          <p>Approving closes {count(closes.length, "open question")} about r{publication?.revision}, without an answer:</p>
          <ul className="pl-4.5">{closes.map((r) => <li key={r.id}>{r.ask === undefined ? "A question that has not loaded" : <Inert text={r.ask} />}</li>)}</ul>
        </>
      )}
      {running.length > 0 && (
        <>
          <p><b>Approving stops work that is running now:</b></p>
          <ul className="pl-4.5">{running.map((p) => <li key={p.id}><Inert text={p.name} /> on <Inert text={accountName(accounts, p.accountId)} />. It waits until you continue it.</li>)}</ul>
        </>
      )}
      {results.length > 0 && <p>The result of <Inert text={list(results.map((p) => p.name))} /> becomes outdated and can no longer be accepted.</p>}
      {left && <p>You went on without <Inert text={list(left.phases)} />. That was for the design before this one, so approving brings {left.phases.length === 1 ? "it" : "them"} back.</p>}
      <Plan task={task} />
      {projectUnread && <Unread />}
      <OlderChecks task={task} project={project} focus="approve" taken={setTaken} />
      {starts && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3 border-t border-border pt-3">
          <Starting id={`approve ${task.id}`} task={task} accounts={accounts} held={isHeld(task, project)} of={itself} />
          <KeepAgent project={project} kept={kept} keep={keep} />
        </div>
      )}
      {untouched && <p id="untouched"><Inert text={stillTemplate(untouched)} /></p>}
      <div className="btns">
        {starts && (
          <Act look="go" change={change} shown={shown} about={untouched && "untouched"} off={notYet || whyNotStarting(task, chosen, accounts, choosing)} onAct={(was) => {
              const itself = starting(was, chosen, choosing);
              if (itself) approve(was, { ...itself, ...(kept && project && !project.agent && { keep: true }) });
            }}>Approve and start</Act>
        )}
        <Act look={starts ? "plain" : "go"} second={starts} change={change} shown={shown} about={untouched && "untouched"} off={notYet} onAct={(was) => approve(was)}>{starts ? "Approve, start later" : `Approve r${revision}`}</Act>
      </div>
      {refused && <p className="note"><b>The design is not approved yet.</b> Choose another agent, or approve it and start later.</p>}
    </section>
  );
}

/** What was taken out and what came, line by line. */
export function Compared({ rows }: { rows: Row[] }) {
  return (
    <div className="compared overflow-clip rounded-lg border border-border py-1">
      {rows.map((row, i) => {
        if (row.kind === "gap") return <p key={i} className="my-1 border-y border-dashed border-border px-3 py-1.5 text-sm text-muted-foreground">{count(row.lines, "line")} without a change</p>;
        const body = <Inert text={row.line.text || " "} />;
        if (row.line.kind === "added") return <ins key={i} className={`${LINE} bg-done-soft`}><span className="text-xs leading-5 font-semibold text-done">Added</span>{body}</ins>;
        if (row.line.kind === "removed") return <del key={i} className={`${LINE} bg-destructive-soft`}><span className="text-xs leading-5 font-semibold text-destructive">Removed</span>{body}</del>;
        return <div key={i} className={LINE}><span className="hidden sm:block" />{body}</div>;
      })}
    </div>
  );
}

const LINE = "grid grid-cols-[minmax(0,1fr)] px-3 py-0.75 no-underline sm:grid-cols-[4.5rem_minmax(0,1fr)]";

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
  // One from before there was an end can still be corrected, but not grow.
  const long = tooLong("The design", draft.text, Math.max(LONGEST_DESIGN, latest.text.length));
  return (
    <div className="grid max-w-180 grid-cols-[minmax(0,1fr)] gap-4 font-sans text-base">
      <p className="text-lg font-semibold">Editing r{draft.after}</p>
      {behind && (
        <div className="note" role="status">
          <p>r{latest.number} was saved while you were editing. Your text below does not include it.</p>
          {start !== undefined && <More title={`See what r${latest.number} changed`}>{() => <Compared rows={condense(compare(start, latest.text), 0).filter((row) => row.kind === "line").slice(0, MOST)} />}</More>}
          <button type="button" className="link" onClick={() => setDraft({ ...draft, after: latest.number })}>I included what I need. Save mine after r{latest.number}</button>
        </div>
      )}
      <Field label="Design" hint={`Plain text with # headings and - lists. Links and pictures stay as text. ${ONLY_YOU}`}>
        {(ids) => <textarea {...ids} className="design-text" rows={26} value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} />}
      </Field>
      <div className="btns">
        <Act look="go" change={change} shown={shown} off={same ? "Nothing changed yet." : behind ? "First look at the newer revision above." : long}
          onAct={(was) => void change.send<Task, NewRevision>(paths.task(task.id) + "/design", { text: draft.text, after: was.after }, {
            say: "Saved as a new revision. It is not approved yet.", shows: paths.read.task(task.id), sent: key, focus: heading,
            // Whatever the owner typed meanwhile goes on from the revision that was just saved.
            done: (next) => {
              const more = host.draft<Draft>(key);
              if (more && next.design.latest.text === draft.text) host.setDraft(key, { ...more, after: next.design.latest.number });
            },
            next: (next) => { if (!host.draft(key)) saved(next.design.latest.number); },
          })}>Save as a new revision</Act>
        <Button variant="outline" onClick={() => (same || leaving ? setDraft(undefined) : setLeaving(true))}>
          {leaving && !same ? "Yes, throw my edit away" : same ? "Stop editing" : "Discard my edit"}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">Saving does not approve it. {task.design.publication ? "Work continues on the approved revision." : "No work can start before you approve a revision."}</p>
    </div>
  );
}

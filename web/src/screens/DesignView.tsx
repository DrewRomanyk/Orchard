import { useContext, useEffect, useId, useMemo, useState } from "react";
import { LONGEST_DESIGN } from "../api/generated.ts";
import * as paths from "../api/paths.ts";
import type { NewRevision, Task } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Segmented } from "../components/segmented.tsx";
import { Decide } from "../frame/Bar.tsx";
import { PanelLink } from "../frame/SidePanel.tsx";
import { Doc, Inert } from "../text/Text.tsx";
import { compare, condense, type Row } from "../ui/lines.ts";
import { Act, Field, More, Place, Wait, When } from "../ui/parts.tsx";
import { canChooseAgain, chosenOf, everyStep, switchingOf, type Switched, type Switching } from "../ui/optional.ts";
import { same, useNothingShown, useShown } from "../ui/shown.ts";
import { designPanel } from "../ui/tabs.ts";
import { useChange, useDraft, useHost, useRead, useSent, useTapped, VoiceContext } from "../ui/use.ts";
import { count, list, ONLY_YOU, tooLong } from "../ui/words.ts";
import { WithChips } from "./Chip.tsx";
import { OneOf } from "./Choices.tsx";
import { Approve, useSwitched } from "./Approve.tsx";
import { LeftToOwner, OPTIONAL } from "./Optional.tsx";
import { leadTo } from "./Part.tsx";
import type { TaskView } from "./Task.tsx";
import { Follows } from "./TaskHead.tsx";

interface Draft {
  after: number;
  text: string;
}

type Mode = "changes" | "all";

/** A browser draws this many lines at once without a pause. More of them wait for a tap. */
const MOST = 2000;

/** What gets the focus after a change to it. */
const HEAD = "design";

/** Which revision the owner has in front of them, and which was the newest when they opened it. */
interface Reading {
  opened: number;
  revision: number;
}

/**
 * The design, and what the owner decides about it, or its `exact` text. What is being read keeps its place, so that no other revision
 * takes it unseen. Something else can have the `bar`, and then this is only for reading.
 */
export function DesignView({ view, revision, exact, bar }: { view: TaskView; revision: number | undefined; exact: boolean; bar: boolean }) {
  const { task } = view;
  const { design } = task;
  const { latest, publication, edit } = design;
  const dropped = task.stage === "dropped";
  // What is on screen stays on screen. A newer revision is offered, never swapped in under a tap.
  window.count358?.("DesignView"); const [at, setAt] = useState<Reading>({ opened: latest.number, revision: latest.number });
  const { opened } = at;
  const [draft, setDraft] = useDraft<Draft>(`design ${task.id}`);
  const { kept, lapsed, switched, set: setSwitched } = useSwitched(task);
  const [picked, pick] = useState<Mode>();
  const [full, setFull] = useState(0);
  const revisionId = useId();
  const shown = revision ?? at.revision;
  const isLatest = shown === latest.number;
  const approved = publication?.revision === shown;
  const since = isLatest && edit && publication ? publication.revision : undefined;
  const fetched = useRead(isLatest ? undefined : paths.read.revision(task.id, shown));
  const text = isLatest ? latest.text : fetched.value?.text;
  const before = useRead(since === undefined ? undefined : paths.read.revision(task.id, since));
  const old = before.value?.text;
  const rows = useMemo(() => (since === undefined || old === undefined || text === undefined ? undefined : condense(compare(old, text))), [since, old, text]);
  const mode = exact ? "exact" : since === undefined ? "all" : picked ?? "changes";
  const written = design.revisions.find((r) => r.number === shown);
  const read = (n: number) => {
    setAt({ ...at, revision: n });
    setFull(0);
    view.design({ rev: n, ...(exact && { read: "exact" }) });
  };
  const write = () => {
    if (!draft) setDraft({ after: latest.number, text: latest.text });
    setAt({ ...at, revision: latest.number });
    view.design();
  };

  const { optional } = task;
  const chosen = (by: Switched) => chosenOf(optional ?? [], by, true, everyStep(task));
  // The owner's own approval chose just that, and is no news to them.
  const missed = lapsed && !same(chosen(kept!.switched), chosen({}));
  const isOver = lapsed && approved && !missed;
  useEffect(() => { if (isOver) window.count358?.("isOver"); if (isOver) setSwitched(undefined); }, [isOver]);

  if (draft && revision === undefined && bar) {
    return <Editor task={task} draft={draft} setDraft={setDraft} saved={read} view={view} />;
  }

  const canSwitch = isLatest && !draft && canChooseAgain(task);
  const again = canSwitch && bar && switched !== undefined;
  const lines = text === undefined ? 0 : text.split("\n").length;
  const total = mode === "changes" ? (rows?.length ?? 0) : mode === "all" ? lines : 0;
  const cut = total > MOST && full !== shown;
  const waits = mode === "changes" ? before : fetched;
  const off = mode === "changes" && !rows ? "Off until both revisions have loaded." : cut && "Show the whole text first.";
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 font-sans text-base">
      {(design.revisions.length > 1 || approved || !isLatest) && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm text-muted-foreground">
          <p>
            {approved ? <b className="font-semibold text-done">Approved r{shown}</b>
              : <b className="font-semibold">r{shown}, {isLatest ? "not approved yet" : publication && shown < publication.revision ? "an older revision" : "not the newest"}</b>}
            {approved ? <> by you, <When at={publication.at} /></> : written && (
              // Only the owner saves one. That does not say who wrote it.
              <>, saved by you{shown === 1 && task.draftedBy !== undefined && <> from a draft by <Inert text={task.draftedBy} /></>}, <When at={written.at} /></>
            )}
          </p>
          {design.revisions.length > 1 && (
            <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 font-normal">
              <label htmlFor={revisionId}>Revision</label>
              <OneOf id={revisionId} label="Revision" align="end" className="w-auto font-semibold" value={String(shown)} onChange={(next) => read(Number(next))}
                options={[...design.revisions].reverse().map((r) => ({ value: String(r.number), name: nameOf(r.number, publication?.revision, latest.number) }))} />
            </div>
          )}
        </div>
      )}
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
      {isLatest && !approved && edit && edit.protectedSections.length + edit.otherSections.length > 0 && (
        <p className={edit.protectedSections.length ? "note" : "text-sm text-muted-foreground"}>
          {edit.protectedSections.length > 0 && (
            <><b>{edit.protectedSections.length === 1 ? "A protected section" : "Protected sections"} changed: <Inert text={list(edit.protectedSections)} />.</b> Read the change closely. It alters what you agreed to. </>
          )}
          {edit.otherSections.length > 0 && <>{edit.protectedSections.length ? "Also changed" : "Changed"}: <Inert text={list(edit.otherSections)} />. </>}
        </p>
      )}
      {mode === "exact" ? <p className="text-muted-foreground">This is its exact text, every sign as it is stored. <button type="button" className="link" onClick={() => view.design(revision === undefined ? {} : { rev: revision })}>Read it as usual</button></p>
        : since !== undefined && <Segmented aria-label="How to read it" value={mode} onValueChange={pick} className="justify-self-start" options={{ changes: `What changed since r${since}`, all: `All of r${shown}` }} />}
      {mode === "changes" ? (rows ? <Compared rows={cut ? rows.slice(0, MOST) : rows} /> : <Wait of={waits} what={`r${since}`}>{() => null}</Wait>)
        : text === undefined ? <Wait of={waits} what={`r${shown}`}>{() => null}</Wait>
        : mode === "exact" ? <pre className="exact"><Inert text={text} /></pre>
        : <div className="max-w-184 text-[.9375rem]/[1.6] [&_*]:max-w-none"><WithChips><Doc text={cut ? text.split("\n", MOST).join("\n") : text} top={3} /></WithChips></div>}
      {cut && (
        <div className="note">
          <p>{count(total - MOST, "more line")} {total - MOST === 1 ? "is" : "are"} not shown yet.</p>
          <Button variant="outline" className="mt-2" onClick={() => setFull(shown)}>Show all of it</Button>
        </div>
      )}
      {approved && optional && !again && (
        <section aria-label={OPTIONAL} className="grid max-w-184 grid-cols-[minmax(0,1fr)] justify-items-start gap-2">
          <h3 className="font-semibold">{OPTIONAL}</h3>
          {missed && (
            <p className="note" role="status">
              <b>r{shown} was approved since you switched something here.</b> What you switched does not count any more. Below is what that approval chose.{" "}
              <button type="button" className="link" onClick={() => setSwitched(undefined)}>Dismiss</button>
            </p>
          )}
          <LeftToOwner of={optional} steps={everyStep(task)} />
          {canSwitch && <Button variant="outline" onClick={() => { setSwitched(switched ?? {}); view.design(); setTimeout(() => leadTo("approve", "design")); }}>Change this</Button>}
        </section>
      )}
      {again && <Approve key={`again ${shown}`} view={view} shown={shown} off={off} write={undefined} again={{ leave: () => { setSwitched(undefined); view.design(); } }} />}
      {!bar && text !== undefined && <p><PanelLink panel={designPanel(task, isLatest ? undefined : shown)} className="inline-flex min-h-8 items-center text-primary touch:min-h-touch">Keep it open beside the task</PanelLink></p>}
      {isLatest && !approved && !dropped && !bar && <p><Button variant="outline" onClick={() => view.design()}>Decide about r{shown}</Button></p>}
      {isLatest && !approved && !dropped && bar && <Approve key={shown} view={view} shown={shown} off={off} write={draft ? undefined : write} />}
      {isLatest && approved && !dropped && !draft && !again && <p><Button variant="outline" onClick={write}>Edit the brief</Button></p>}
    </div>
  );
}

function nameOf(n: number, approved: number | undefined, newest: number): string {
  const marks = [...(n === approved ? ["approved"] : []), ...(n === newest ? ["newest"] : [])];
  return `r${n}${marks.length ? ` (${marks.join(", ")})` : ""}`;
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

const SAVE = "Save as a new revision";
type Saving = Omit<NewRevision, "requestId">;

function Editor({ task, draft, setDraft, saved, view }: {
  view: TaskView; task: Task; draft: Draft; setDraft: (draft: Draft | undefined) => void; saved: (revision: number) => void;
}) {
  const host = useHost();
  const key = `design ${task.id}`;
  const change = useChange("design", true);
  const { latest } = task.design;
  const [leaving, setLeaving] = useState(false);
  // While nobody knows whether it was saved, the same text goes out as it did. The newest revision can be this very text by then.
  const path = `${paths.task(task.id)}/design`;
  const sent = useSent<NewRevision>(path);
  const again = sent?.text === draft.text && sent.after === draft.after ? sent : undefined;
  const { troubles } = useContext(VoiceContext);
  const isNow = (one: Saving | undefined) => one !== undefined && latest.number === one.after + 1 && latest.text === one.text;
  const arrived = sent?.after === draft.after && isNow(sent) && !again;
  const tapped = useTapped<NewRevision>(path);
  // What the owner saved themselves is no news to them.
  const news = (what: string) => (_: number, now: number) => (now === latest.number && isNow(tapped) ? undefined : what);
  const shown = useShown({ after: draft.after, latest: latest.number }, { after: news("the revision you started from"), latest: news("the newest revision") });
  const nothing = useNothingShown();
  // Their own save changes nothing about what they had switched for the brief before it. A newer revision than theirs is still news.
  const keepsSwitched = (after: number) => {
    const at = switchingOf(task.id), switching = host.draft<Switching>(at);
    if (switching?.revision === after) host.setDraft(at, { ...switching, revision: after + 1 });
  };
  useEffect(() => {
    // Whatever the owner typed since goes on from it, as after an answer.
    if (!arrived) return;
    host.forget(path);
    troubles.drop(path);
    keepsSwitched(draft.after);
    setDraft({ ...draft, after: latest.number });
  });
  const behind = latest.number > draft.after && !again && !arrived;
  const before = useRead(behind ? paths.read.revision(task.id, draft.after) : undefined);
  const start = behind ? before.value?.text : latest.text;
  const same = draft.text === start;
  // One from before there was an end can still be corrected, but not grow.
  const long = tooLong("The brief", draft.text, Math.max(LONGEST_DESIGN, latest.text.length));
  const save = (body: Saving) => {
    // The Host answers a repeat with the task as it is by then, which can have a newer revision, or an approval of this one.
    const number = body.after + 1;
    return void change.send<Task, NewRevision>(path, body, {
      say: ({ design }) => (design.publication?.revision === number ? "Saved as a new revision, and approved since." : "Saved as a new revision. It is not approved yet."),
      shows: paths.read.task(task.id), sent: key, focus: HEAD,
      // Whatever the owner typed meanwhile goes on from the revision that was just saved.
      done: () => {
        keepsSwitched(body.after);
        const more = host.draft<Draft>(key);
        if (more?.after === body.after) host.setDraft(key, { ...more, after: number });
      },
      next: () => { if (!host.draft(key)) saved(number); },
    });
  };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 font-sans text-base">
      <h3 className="text-title font-semibold">Editing r{draft.after}</h3>
      <Place id="design" />
      {behind && (
        <div className="note" role="status">
          <p>r{latest.number} was saved while you were editing. Your text below does not include it.</p>
          {start !== undefined && <More title={`See what r${latest.number} changed`}>{() => <Compared rows={condense(compare(start, latest.text), 0).filter((row) => row.kind === "line").slice(0, MOST)} />}</More>}
          <button type="button" className="link" onClick={() => setDraft({ ...draft, after: latest.number })}>I included what I need. Save mine after r{latest.number}</button>
        </div>
      )}
      <Field label="Brief" hint={`Plain text with # headings and - lists. Links and pictures stay as text. ${ONLY_YOU}`}>
        {(ids) => <textarea {...ids} className="design-text" rows={26} value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} />}
      </Field>
      <Decide next={<Follows view={view} />}>
        <Button variant="outline" onClick={() => (same || leaving ? setDraft(undefined) : setLeaving(true))}>
          {leaving && !same ? "Yes, throw my edit away" : same ? "Stop editing" : "Discard my edit"}
        </Button>
        {again ? <Act key="save" look="go" change={change} shown={nothing} onAct={() => save(again)}>{SAVE}</Act>
          : <Act key="save" look="go" change={change} shown={shown} off={same ? "Nothing changed yet." : behind ? "First look at the newer revision above." : long}
            onAct={(was) => save({ text: draft.text, after: was.after })}>{SAVE}</Act>}
      </Decide>
      <p className="text-sm text-muted-foreground">Saving does not approve it. {task.design.publication ? "Work continues on the approved revision." : "No work can start before you approve a revision."}</p>
    </div>
  );
}

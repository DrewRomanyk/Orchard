import { useState } from "react";
import * as paths from "../api/paths.ts";
import type { ChangeDecisions, ChangePick, DecideChanges, MergeReview, Task, TaskChange } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { cardVariants } from "../components/card.tsx";
import { Tick } from "../components/choice.tsx";
import { Inert } from "../text/Text.tsx";
import { Act } from "../ui/parts.tsx";
import { useNothingShown, useShown } from "../ui/shown.ts";
import { useChange, useCreation, useReads } from "../ui/use.ts";
import { Comparison } from "./ReviewMerge.tsx";

const openPull = (line: TaskChange) => !line.out && line.pullRequest?.stands === "open" ? line.pullRequest.artifactId : undefined;

type Confirmation = ReturnType<typeof useCreation<ChangeDecisions, DecideChanges>>;
type Keep = (receipt: ChangeDecisions) => void;

export function DecideTogether({ task }: { task: Task }) {
  const [opened, open] = useState<Task>();
  const [receipt, keep] = useState<ChangeDecisions>();
  const path = `${paths.task(task.id)}/decide-changes`;
  const confirmation = useCreation<ChangeDecisions, DecideChanges>(path, path);
  const { sent, send, change, unsure, forget } = confirmation;
  const retry = useNothingShown();
  if (sent) return (
    <section className={cardVariants()} aria-label="Decisions sent">
      {sent.picks.map(({ line, head, merge }) => (
        <p key={line} className="break-all"><Inert text={task.changes?.find((one) => one.id === line)?.title ?? line} /> · <code>{head}</code>{merge && " · Merge"}</p>
      ))}
      {unsure ? <>
        <p>Orchard has not answered. Trying again sends the same choices once.</p>
        <Act retry change={change} shown={retry} onAct={() => send(sent, { say: "Decisions received", done: keep })}>Try again</Act>
        <Button variant="outline" onClick={forget}>Leave the answer unknown</Button>
      </> : <p role="status">Sending…</p>}
    </section>
  );
  if (!opened && !receipt && (task.stage === "dropped" || (task.changes?.length ?? 0) < 2 || !task.changes?.some(openPull))) return null;
  return (
    <div>
      <Button aria-expanded={!!opened || !!receipt} onClick={() => { open(opened || receipt ? undefined : task); keep(undefined); }}>{opened || receipt ? "Close list" : "Review changes together"}</Button>
      {receipt ? (
        <section className="grid gap-3 pt-3" aria-label="Review changes together">
          {receipt.rows.map(({ line, head, refused, confirmation }) => (
            <div key={line} className={cardVariants()}>
              <h3><Inert text={(opened ?? task).changes?.find((one) => one.id === line)?.title ?? line} /></h3>
              <p className="break-all">Commit <code>{head}</code></p>
              {refused ? <p>Left out. <Inert text={refused} /></p> : <p>Accepted. {confirmation !== undefined && "Merge confirmed."}</p>}
            </div>
          ))}
        </section>
      ) : opened && <ReadList task={opened} confirmation={confirmation} keep={keep} />}
    </div>
  );
}

interface Row {
  line: TaskChange;
  review?: MergeReview;
  reason?: string;
  accept: boolean;
  merge: boolean;
}

function ReadList({ task, confirmation, keep }: { task: Task; confirmation: Confirmation; keep: Keep }) {
  const lines = task.changes!;
  const ids = lines.flatMap((line) => openPull(line) ?? []);
  const loaded = useReads(ids.map(paths.read.mergeReview));
  if (loaded.some((one) => !one.value && !one.refusal)) return <p role="status">Reading the changes…</p>;
  const rows = lines.map((line): Row => {
    const id = openPull(line);
    const one = id ? loaded[ids.indexOf(id)] : undefined;
    const review = one?.value;
    const left = { line, accept: false, merge: false };
    if (!review) return { ...left, reason: one?.refusal?.message ?? line.says };
    const sent = line.pullRequest!;
    if (review.taskId !== task.id || review.number !== sent.number || review.head !== sent.commit || review.changes.to !== review.head) {
      return { ...left, reason: "The change moved. Open the list again." };
    }
    if (!review.shown) return { ...left, reason: [review.checks, review.reviews, review.acceptance].join(" ") };
    return { line, review, accept: !review.accepted, merge: false };
  });
  return <Choices task={task.id} initial={rows} confirmation={confirmation} keep={keep} />;
}

function pick({ line, review, accept, merge }: Row): ChangePick[] {
  if (!review?.shown || (!accept && !merge)) return [];
  return [{ line: line.id, artifact: openPull(line)!, head: review.head, review: review.shown, merge, withoutChecks: merge && review.withoutChecks }];
}

const bulk = (row: Row) => row.review && !row.review.withoutChecks && (row.accept || row.review.accepted);

function Choices({ task, initial, confirmation, keep }: { task: string; initial: Row[]; confirmation: Confirmation; keep: Keep }) {
  // Later readings must never substitute a commit or add a change under the owner's hand.
  const [rows, set] = useState(initial);
  const [preview, show] = useState<ChangeDecisions>();
  const change = useChange();
  const picks = rows.flatMap(pick);
  const view = useNothingShown();
  const edit = (next: Row[]) => { show(undefined); set(next); };
  const path = `${paths.task(task)}/decide-changes`;
  return (
    <section className="grid gap-3 pt-3" aria-label="Review changes together">
      {rows.some(bulk) && <Tick checked={rows.filter(bulk).every((row) => row.merge)} disabled={change.busy} onTick={(merge) => edit(rows.map((row) => bulk(row) ? { ...row, merge } : row))}>Merge all selected changes with checks</Tick>}
      {rows.map((row) => {
        const { line, review, reason, accept, merge } = row;
        const update = (values: Partial<Row>) => edit(rows.map((other) => other === row ? { ...row, ...values } : other));
        const result = preview?.rows.find((one) => one.line === line.id);
        return (
          <section key={line.id} className={cardVariants()} aria-label={line.title}>
            <h3><Inert text={line.title} /></h3>
            {reason && <p>Left out. <Inert text={reason} /></p>}
            {review && (
              <>
                {review.accepted ? <p>Already accepted.</p> : <Tick checked={accept} disabled={change.busy} onTick={(yes) => update({ accept: yes, merge: yes && merge })}>Accept <Inert text={line.title} /></Tick>}
                <Tick checked={merge} disabled={change.busy || (!accept && !review.accepted)} onTick={(yes) => update({ merge: yes })}>Merge #{review.number}{review.withoutChecks && " without checks"}</Tick>
                <Comparison now={review} merge={merge} />
              </>
            )}
            {result?.refused && <p role="status">Left out. <Inert text={result.refused} /></p>}
            {result?.effects.map((words, i) => <p key={i}><Inert text={words} /></p>)}
          </section>
        );
      })}
      {preview?.shown
        ? <Confirm picks={picks} shown={preview.shown} confirmation={confirmation} keep={keep} />
        : <Act change={change} shown={view} off={picks.length === 0 && "Choose a change first."} onAct={() => void change.send<ChangeDecisions, DecideChanges>(path, { picks, shown: "preview" }, { at: `${path}/preview`, say: "Choices reviewed", done: show })}>Review choices</Act>}
    </section>
  );
}

function Confirm({ picks, shown, confirmation, keep }: { picks: ChangePick[]; shown: string; confirmation: Confirmation; keep: Keep }) {
  const seen = useShown({ picks, shown }, { picks: "the selection", shown: "what would happen" });
  return <Act change={confirmation.change} look="go" shown={seen} onAct={(was) => confirmation.send(was, { say: "Decisions received", done: keep })}>Yes to all ({picks.length})</Act>;
}

import { useState } from "react";
import * as paths from "../api/paths.ts";
import type { Artifact, ConfirmMerge, MergeOffer, MergeReview, WithdrawMerge } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { cardVariants } from "../components/card.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, Wait } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { useChange, useRead } from "../ui/use.ts";
import { Proof } from "./Proof.tsx";
import { Files } from "./Files.tsx";

/** Only opening the change fetches the comparison. The summary has no confirmation to send. */
export function ReviewMerge({ artifact, offer }: { artifact: Artifact; offer: MergeOffer }) {
  const [open, show] = useState(false);
  const review = useRead(open && !offer.waiting && !offer.reviews ? paths.read.mergeReview(artifact.id) : undefined);
  const change = useChange();
  const pending = useShown(offer.withdraw === undefined ? undefined : { number: offer.withdraw, taskId: offer.taskId }, { number: "the confirmation", taskId: "the task" });
  if (offer.reviews) return (
    <section className={cardVariants()} aria-label="Reviews before merging">
      <p><b>Decide on these reviews before merging #{offer.number}</b></p>
      <ul>{offer.reviews.map((step) => (
        <li key={step.id}><a className="font-semibold text-primary" href={href(["tasks", offer.taskId], { phase: step.id })}><Inert text={step.name} /></a></li>
      ))}</ul>
    </section>
  );
  if (offer.waiting) return (
    <section className={cardVariants()} aria-label="Confirmed merge">
      <p><b>Merge #{offer.number}</b></p>
      <p><Inert text={offer.waiting} /></p>
      {offer.withdraw !== undefined && <Act change={change} shown={pending} onAct={(was) => void change.send<Artifact, WithdrawMerge>(`${paths.artifact(artifact.id)}/withdraw-merge`, was, { say: "Confirmation withdrawn", shows: paths.read.artifact(artifact.id), focus: "artifact" })}>Withdraw confirmation</Act>}
    </section>
  );
  return (
    <section className={cardVariants()} aria-label="Review and merge">
      {offer.notice && <p role="status"><Inert text={offer.notice} /></p>}
      <Button aria-expanded={open} onClick={() => show(!open)}>{open ? "Close review" : `Review #${offer.number} for merge`}</Button>
      {open && <Wait of={review} what="the comparison">{(now) => <Review artifact={artifact} offer={offer} now={now} />}</Wait>}
    </section>
  );
}

function Review({ artifact, offer, now }: { artifact: Artifact; offer: MergeOffer; now: MergeReview }) {
  const change = useChange();
  const shown = useShown(now.shown === undefined ? undefined : { shown: now.shown }, { shown: "the change or its terms" });
  if (now.head !== artifact.version || now.number !== offer.number || now.taskId !== offer.taskId || now.changes.to !== now.head) {
    return <p role="status">The change moved. Look again before you merge.</p>;
  }
  return (
    <>
      <Comparison now={now} merge />
      {now.shown !== undefined && <Act change={change} shown={shown} look="go" onAct={(was) => void change.send<Artifact, ConfirmMerge>(`${paths.artifact(artifact.id)}/confirm-merge`, was, { say: "Merge confirmed", shows: paths.read.artifact(artifact.id), focus: "artifact" })}>Accept and merge #{now.number}</Act>}
    </>
  );
}

export function Comparison({ now, merge }: { now: MergeReview; merge: boolean }) {
  return (
    <>
      <p><b><Inert text={now.repository} /> #{now.number}</b> into <code><Inert text={now.base} /></code></p>
      <p className="break-all">Commit <code>{now.head}</code> · Target <code>{now.tip}</code></p>
      <p>Design v{now.design} · <Inert text={now.summary} /></p>
      {now.gaps.length > 0 && <><h3>What is missing</h3><ul>{now.gaps.map((gap, i) => <li key={i}><Inert text={gap} /></li>)}</ul></>}
      <Proof evidence={now.evidence} />
      {now.evidence.map((one, i) => one.claim && <p key={i}><b><Inert text={one.claim} /></b> <Inert text={one.method} /> <Inert text={one.observed} /></p>)}
      <Files changes={now.changes} />
      <p>{(merge || !now.withoutChecks) && <Inert text={now.checks} />} <Inert text={now.reviews} /></p>
      {merge && <>
      <p>Merge as <b><Inert text={now.account} /></b> · <Inert text={now.method} /></p>
      {now.hold && <p className="note bad"><Inert text={now.hold} /></p>}
      <p><Inert text={now.acceptance} /> <Inert text={now.conditions} /></p>
      </>}
    </>
  );
}

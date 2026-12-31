import { useEffect } from "react";
import { RUNS_EVERYWHERE } from "../api/generated.ts";
import { same } from "../api/host.ts";
import * as paths from "../api/paths.ts";
import type { EndDoes, EndFlag, FlagEnd, PlaceIs, Rollout, Task } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Check, Failed } from "../components/icons.tsx";
import { Textarea } from "../components/textarea.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, More, When } from "../ui/parts.tsx";
import { useConfirmed, useShown } from "../ui/shown.ts";
import { type Change, focusOn, useChange, useWords } from "../ui/use.ts";
import { tapped, type Opens } from "./Artifacts.tsx";

/** What the owner is told once the Host has done it. */
const SAID: Record<EndDoes, string> = {
  take_out: "The work is open again for this. Continue it, and an agent takes the flag out",
  keep: "The flag stays",
  is_live: "Orchard counts it as live",
  delete: "Orchard tried to delete the flag, and the card says what came of it",
};

const IS: Record<PlaceIs, string> = { runs: "Live", not_yet: "Not live yet", taken_back: "Taken back", unknown: "Not known" };

const PLACE_ICON: Record<PlaceIs, typeof Check | undefined> = { runs: Check, not_yet: undefined, taken_back: Failed, unknown: undefined };

/** A flag that everyone has: where it is on its way out, and what the owner can do about it. */
export function EndOf({ task, of, end, heading, ...opens }: { task: Task; of: Rollout; end: FlagEnd; heading: string } & Opens) {
  const { id, flag } = of;
  const source = task.artifacts.find(({ artifact }) => artifact.id === of.artifactId)?.artifact.theirs;
  const change = useChange();
  const { can, shown: mark, tells, delete: deletes, places, reads, names, until, at, over } = end;
  const shown = useShown({ id, shown: mark, source }, { source: "where the flag is", id: "which flag this is", shown: "how the flag stands, or where its change runs" });
  const [asked, ask] = useConfirmed(shown);
  const [{ text }, write, forget] = useWords(`keep ${id}`, id);
  const [keeping, keep] = useConfirmed(useShown({ id }, { id: "which flag this is" }));
  // The words outlive a tap whose answer was lost, and go once the flag is kept.
  const { kept } = end;
  useEffect(() => { if (kept && text) forget(); });
  const does = (what: EndDoes, more?: { why: string }) => (was: { id: string; shown: string }) => void change.send<Task, EndFlag>(`${paths.rollout(was.id)}/end`, { does: what, shown: was.shown, ...more }, { say: SAID[what], shows: paths.read.task(task.id), focus: heading });
  const [question, reason] = [`delete-${id}`, `keep-${id}`];
  const keeps = can.includes("keep") && !keeping && <Button variant="outline" onClick={() => { ask(false); keep(true); focusOn(reason); }}>Keep the flag…</Button>;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <p><Inert text={end.now} />{until && <> Until <When at={until} />.</>}{at && <span className="text-sm text-muted-foreground"> <When at={at} />.</span>}</p>
      {places.length > 0 && (
        <ul aria-label="Where the change without the flag runs" className="grid list-none gap-1 text-sm">
          {places.map((one) => {
            const Icon = PLACE_ICON[one.is];
            return (
              <li key={one.artifactId} className="flex flex-wrap items-center justify-between gap-x-4">
                <a href={opens.to(one.artifactId)} onClick={(event) => tapped(event, one.artifactId, opens.open)} className="text-foreground touch:inline-flex touch:min-h-touch touch:items-center"><Inert text={one.title} /></a>
                <span className="flex items-center gap-1">{Icon && <Icon className={one.is === "runs" ? "size-4 text-done" : "size-4"} />}<b className="font-semibold">{IS[one.is]}</b></span>
              </li>
            );
          })}
        </ul>
      )}
      {reads && <p className="text-sm">Is it still read? <Inert text={reads} /></p>}
      {!over && <Names names={names} source={source} />}
      {tells && <More title="What the agent is told">{() => <p className="text-sm"><Inert text={tells} /></p>}</More>}
      {asked && deletes && (
        <div id={question} tabIndex={-1} role="group" aria-label={`Delete ${flag}`} className="note grid grid-cols-[minmax(0,1fr)] gap-2 outline-none">
          {source && <p className="wrap-anywhere">Source <Inert text={source} /></p>}
          <p><b>Delete the flag <Inert text={flag} /> for good?</b> <Inert text={deletes.changes} /></p>
          <p><Inert text={deletes.protects} /></p>
          {deletes.risk && <p><Inert text={deletes.risk} /></p>}
          <p>Nobody can undo this. Orchard never does it without this tap.</p>
        </div>
      )}
      {keeping && can.includes("keep") && (
        <div className="field">
          <label htmlFor={reason}>Why does the flag stay?</label>
          <p className="quiet" id={`${reason}-hint`}>It stands on this card from then on, and the task needs nothing more for this flag.</p>
          <Textarea id={reason} aria-describedby={`${reason}-hint`} rows={2} value={text} readOnly={change.busy} onChange={(event) => write({ text: event.target.value })} />
        </div>
      )}
      {can.length > 0 && (
        <div className="flex flex-wrap items-start gap-2">
          {keeping && can.includes("keep") ? (
            <>
              <Button variant="outline" onClick={() => { keep(false); focusOn(heading); }}>Go back</Button>
              <Keep change={change} id={id} end={end} why={text.trim()} onKeep={does("keep", { why: text.trim() })} />
            </>
          ) : asked && can.includes("delete") ? (
            <>
              <Button variant="outline" onClick={() => { ask(false); focusOn(heading); }}>Go back</Button>
              <Act look="stop" change={change} shown={shown} late="Its source has not answered yet…" onAct={does("delete")}>Delete it for good</Act>
            </>
          ) : (
            <>
              {can.includes("take_out") && <Act look="go" change={change} shown={shown} onAct={does("take_out")}>Take it out of the code</Act>}
              {can.includes("is_live") && <Act look="go" change={change} shown={shown} onAct={does("is_live")}>{RUNS_EVERYWHERE}</Act>}
              {can.includes("delete") && <Act look="stop" change={change} shown={shown} onAct={() => { ask(true); focusOn(question); }}>Delete the flag…</Act>}
              {keeps}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** The owner starts a reason with the flag they see when they open the field. */
function Keep({ change, id, end, why, onKeep }: { change: Change; id: string; end: FlagEnd; why: string; onKeep: (was: { id: string; shown: string }) => void }) {
  const shown = useShown({ id, flag: { shown: end.keepShown, names: end.names } }, {
    id: "which flag this is",
    flag: (before, now) => same(before.names, now.names) ? "how the flag stands or where it is used" : "which files name the flag",
  });
  return <Act look="go" change={change} shown={shown} off={!why && "Write why it stays first."} onAct={(was) => onKeep({ id: was.id, shown: was.flag.shown })}>Keep the flag</Act>;
}

/** A name alone can match a different flag, so these are only possible uses. */
function Names({ names, source }: { names: string[] | undefined; source: string | undefined }) {
  const which = source ? `the flag at ${source}` : "this flag";
  if (!names) return <p className="wrap-anywhere text-sm text-muted-foreground">Nobody could search the code for <Inert text={which} />.</p>;
  if (!names.length) return <p className="wrap-anywhere text-sm">No file matched the search for <Inert text={which} />.</p>;
  return (
    <More title={<span className="wrap-anywhere">Possible uses of <Inert text={which} /> ({names.length})</span>}>
      {() => <ul className="grid list-none gap-0.5 text-sm">{names.map((one) => <li key={one}><code className="wrap-anywhere"><Inert text={one} /></code></li>)}</ul>}
    </More>
  );
}

/** What the work of now takes back for good. Whoever accepts or sends it reads that first. */
export function TakesOut({ task }: { task: Task }) {
  return task.takesOut.map((one) => <p key={one} className="note"><Inert text={one} /></p>);
}

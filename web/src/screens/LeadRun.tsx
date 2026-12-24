import * as paths from "../api/paths.ts";
import type { Account, Run } from "../api/types.ts";
import { Tick } from "../components/choice.tsx";
import { Inert } from "../text/Text.tsx";
import { More, When } from "../ui/parts.tsx";
import { useSeenEnd } from "../ui/use.ts";
import { howItEnded } from "../ui/words.ts";
import { accountsChanged, type terms } from "./facts.ts";
import { Log, logOf } from "./Log.tsx";

// What the owner reads and confirms before a tap of theirs starts the Lead again.

export const LOOK_FIRST = "First confirm that you looked at the Lead’s log.";

type Terms = ReturnType<typeof terms>;
export const leadChanged = (was: Terms, now: Terms) =>
  (was.id === now.id ? accountsChanged([was], [now]) : `the Lead’s account, from ${was.name} to ${now.name}`);

/** Which run a confirmation is about. */
export const ranAs = (run: Run | undefined) =>
  run && { generation: run.generation, startedAt: run.startedAt, endedAt: run.endedAt, ending: run.ending, detail: run.detail };

/** One sentence for each button that starts the Lead. */
export function Starts({ account }: { account: Account }) {
  return <p className="text-muted-foreground">This starts an agent, the Lead, on the account <Inert text={account.name} />. Who pays: <Inert text={account.pays} /></p>;
}

/** So that nobody takes another start for the first one. */
export function LastRun({ run }: { run: Run | undefined }) {
  return run && <p>The Lead’s last run {howItEnded(run)}{run.endedAt && <> at <When at={run.endedAt} /></>}.</p>;
}

/** How the last run ended and its log, with the owner's word that they looked at it. */
export function LookedAt({ project, run, checked, changed, onTick }: {
  project: string; run: Run | undefined; checked: boolean; changed: boolean; onTick: (on: boolean) => void;
}) {
  const log = paths.read.leadLog(project);
  const seen = useSeenEnd(run && logOf(log, run));
  return (
    <>
      <LastRun run={run} />
      <p>
        It may have used your own logins, and Orchard cannot see everything it did there. Read its log before you ask again.
      </p>
      <More title="The log of its last run">{() => <Log path={log} run={run} />}</More>
      <Tick checked={checked} disabled={!seen || changed} onTick={onTick}>I looked at what the Lead did</Tick>
      {!seen && <p className="text-sm text-muted-foreground">Open its log and go to the end first.</p>}
    </>
  );
}

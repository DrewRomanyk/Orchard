import * as paths from "../api/paths.ts";
import { LONGEST_MESSAGE } from "../api/generated.ts";
import type { Account, Lead, LeadMessage, Paused, Run, WriteToLead } from "../api/types.ts";
import { Tick } from "../components/choice.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, More, When } from "../ui/parts.tsx";
import { useConfirmed, useShown } from "../ui/shown.ts";
import { type Change, useSeenEnd } from "../ui/use.ts";
import { howItEnded, tooLong } from "../ui/words.ts";
import { AskAgain, askingFirst, Kept, RunsAs } from "./AskAgain.tsx";
import { accountsChanged, chosenAccount, notReady, pauseChanged, terms } from "./facts.ts";
import { Limit, useAccounts } from "./Limit.tsx";
import { Log, logOf } from "./Log.tsx";
import { Through } from "./Plugins.tsx";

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

/** The owner's messages that no run has. The next one gets them all. */
export const waiting = (talk: LeadMessage[]) => talk.filter((one) => one.state === "waits");

export type ToldLead = Omit<WriteToLead, "requestId">;

/** What the owner wrote, and the key of its draft. */
export interface Written {
  text: string;
  key: string;
  /** The tap that nobody knows the end of. Only the very same one is safe to repeat: with other facts it would be a second message. */
  told: ToldLead | undefined;
  tell: (told: ToldLead | undefined) => void;
}

/**
 * Sends a message to the Lead, and starts it with the same tap unless it is at work. Without a text it only starts it,
 * for the messages that have no answer.
 */
export function ToLead({ project, paused, lead, talk, written, focus, change }: {
  project: string; paused: Paused | undefined; lead: Lead; talk: LeadMessage[]; written?: Written; focus: string; change: Change;
}) {
  const account = useAccounts().value?.find((one) => one.id === lead.accountId);
  const { run, needsReview } = lead;
  const atWork = lead.status === "working";
  // Without a field this only starts it. The inbox can be ahead of the project, which still says that the Lead is at work: nothing to decide on yet.
  const starts = !written || !atWork;
  const text = written?.text.trim() ?? "";
  // Until there is something to send, nobody decides about anything, so nothing can change under them.
  const idle = !text && !(starts && waiting(talk).length > 0);
  const named = <T,>(name: (was: T, now: T) => string | undefined) => (was: T, now: T) => (idle ? undefined : name(was, now));
  const shown = useShown(account && (written || !atWork) ? {
    lead: terms(account), needsReview, run: { working: !starts, ...ranAs(run) }, talk: talk.map(({ n, from }) => ({ n, from })), pause: paused && { pause: paused.number },
  } : undefined, {
    // What a start costs is nothing to a message that starts none. Another account is another reader.
    lead: named((was, now) => (!starts && was.id === now.id ? undefined : leadChanged(was, now))),
    // A new need is never silent, because a confirmation counts for one run only. That it is met takes nothing from anybody.
    needsReview: (_, now) => (now ? "whether you have to look at the Lead’s log" : undefined),
    // Once it is at work, a message starts nothing any more. That takes nothing from what the owner read.
    run: (_, now) => (now.working || idle && !needsReview ? undefined : "that the Lead is not at work any more"),
    // One at work gets it, whatever is paused.
    pause: named((was, now) => (starts ? pauseChanged(was, now) : undefined)),
    // Where the owner writes, they know their own words.
    talk: named((was, now) => (now.some(({ n, from }) => (from === "lead" || !written) && n > (was.at(-1)?.n ?? 0)) ? "what you and the Lead wrote" : undefined)),
  });
  const [reviewed, setReviewed] = useConfirmed(shown);
  const off = tooLong("The message", text, LONGEST_MESSAGE) ?? (idle ? "Write your message first."
    : !starts ? undefined
    : account && notReady(account) ? notReady(account)
    : needsReview && !reviewed ? LOOK_FIRST
    : undefined);
  return (
    <>
      {starts ? account && <Starts account={account} />
        : <p className="text-muted-foreground">The Lead is at work and reads this before it ends. Nothing else starts.</p>}
      {starts && paused && <p className="text-muted-foreground">The project is paused. Only the Lead starts with this tap.</p>}
      {starts && account && <RunsAs account={account} />}
      {starts && (needsReview ? <LookedAt project={project} run={run} checked={reviewed} changed={shown.changed.length > 0} onTick={setReviewed} /> : !atWork && <LastRun run={run} />)}
      {starts && account && <Through account={account} who="Lead" />}
      {starts && account && <Limit account={account} />}
      {starts && account && <Kept account={account} />}
      {starts && account && <AskAgain key={account.id} account={account} useful={Boolean(account.asking) && !account.needsRestart} />}
      <Act change={change} shown={shown} off={off} look={written ? "go" : "plain"} {...(starts && askingFirst(account))} onAct={(was) => {
        const told = written?.told ?? {
          ...(text && { text }), ...chosenAccount(was.lead), generation: was.run.generation ?? 0, working: was.run.working, newest: was.talk.at(-1)?.n ?? 0, reviewed, ...was.pause,
        };
        const over = () => written?.tell(undefined);
        if (text) written?.tell(told);
        void change.send<LeadMessage[], WriteToLead>(paths.leadTalk(project), told, {
          say: starts ? "The Lead has started and gets your message" : "Sent. The Lead reads it before it ends", shows: paths.read.leadTalk(project), focus, done: over, refused: over, ...(text && written && { sent: written.key }),
        });
      }}>
        {!starts ? "Send" : account?.limit ? <>Try anyway with <Inert text={account.name} /></> : text ? "Send and start the Lead" : "Start the Lead"}
      </Act>
    </>
  );
}

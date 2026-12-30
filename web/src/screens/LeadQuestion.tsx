import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { Account, Agent, Lead, LeadMessage, Project, RefreshLead, SetLead } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Again } from "../components/icons.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../components/popover.tsx";
import { Agent as Shown } from "../talk/Agent.tsx";
import { markBelow } from "../talk/Composer.tsx";
import { nextAs } from "../talk/models.ts";
import { Inert } from "../text/Text.tsx";
import { plain } from "../text/inert.ts";
import { useFocusBack } from "../ui/focus.ts";
import { Act } from "../ui/parts.tsx";
import { toSettings } from "../ui/groups.ts";
import { href } from "../ui/route.ts";
import { same, useShown } from "../ui/shown.ts";
import { DoneContext, useChange, useHost, useRead } from "../ui/use.ts";
import { isGoingOn } from "../ui/words.ts";
import { TO_LEAD } from "./about.ts";
import { standing } from "./acceptDraft.ts";
import { RunsAs } from "./AskAgain.tsx";
import { sentAsks, takesChanged, useTakes } from "./Asks.tsx";
import { accountsChanged, notReady, terms } from "./facts.ts";
import { Bill, hasBill, PaidBy } from "./Paid.tsx";
import { Through } from "./Plugins.tsx";

/**
 * The one question before the Lead is another one, nobody, or one that remembers nothing. It hangs on the button that led to it, says only
 * what comes of it now, and asks for no setting. Every way out but its own button keeps the Lead.
 */
function LeadQuestion({ open, set, title, trigger, on, act, children }: {
  open: boolean; set: (open: boolean) => void; title: string; act: ReactNode; children: ReactNode;
  /** Its button, or where that stands if it was a line of a list. */
  trigger?: ReactElement; on?: string;
}) {
  const [button, back] = useFocusBack();
  const place = () => (on === undefined ? null : document.getElementById(on));
  const closed = (open: boolean) => {
    if (on !== undefined) button.current = place() as HTMLButtonElement | null;
    back(open);
  };
  return (
    <Popover open={open} onOpenChange={set} onOpenChangeComplete={closed}>
      {trigger && <PopoverTrigger ref={button} render={trigger} />}
      <PopoverContent {...(on === undefined ? { align: "end" } : { anchor: place, finalFocus: () => place() ?? true })} aria-label={title} className="grid w-[calc(100vw-1rem)] gap-3 p-4 text-sm sm:w-96">
        <h2 className="text-base font-semibold wrap-anywhere">{title}</h2>
        {children}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" className="touch:min-h-touch" onClick={() => set(false)}>Cancel</Button>
          {/* If nobody knows whether it happened, that has to be read where the tap was. */}
          <DoneContext value={(how) => { if (how !== "unknown") set(false); }}>{act}</DoneContext>
        </div>
      </PopoverContent>
    </Popover>
  );
}

const capital = (words: string): string => words[0]!.toUpperCase() + words.slice(1);

/**
 * What a tap ends of the Lead that is there. `next` is who gets the owner's words that nobody answered, and `stays` that it is on the same
 * account. `keeps` says that the next Lead still gets the questions that only wait. `by` is that tap, where its button does not stand beside it.
 */
export function Ends({ lead, next, stays = false, keeps = stays, by = "this" }: { lead: Lead; next?: "the new Lead" | "it" | undefined; stays?: boolean; keeps?: boolean; by?: string }) {
  const back = " Questions that it was looking at come to you.";
  if (lead.status === "working") return !stays && <p>The Lead is at work, and {by} stops it now.{back}{next && ` A message of yours without an answer goes to ${next} with your next tap on Send.`}</p>;
  if (isGoingOn(lead.run)) return <p>You interrupted the Lead, and it is about to go on with your words. {capital(by)} keeps it from that.{back}{next && ` Your words go to ${next} with your next tap on Send.`}</p>;
  return !keeps && lead.waiting.length > 0 && <p>Questions that wait for the Lead come to you.</p>;
}

/** What `Ends` says, for a tap that rests on it. */
export function endsOf(lead: Lead | undefined) {
  const works = lead?.status === "working", goesOn = lead !== undefined && isGoingOn(lead.run);
  return { working: works ? lead.run?.generation : undefined, goesOn, waits: lead !== undefined && !works && !goesOn && lead.waiting.length > 0 };
}
export const ENDS = { working: "whether the Lead is at work", goesOn: "whether the Lead goes on", waits: "whether questions wait for the Lead" };

const FRESH = "Start fresh";

/** Another Lead takes over, who remembers nothing of what was said. */
export function Fresh({ project, lead, talk }: { project: string; lead: Lead; talk: LeadMessage[] }) {
  const [asking, ask] = useState(false);
  const last = talk.at(-1);
  const off = !last ? "Nothing was said yet." : last.marks.some(({ what }) => what === "refreshed") && "Nothing was said since the last time.";
  const works = lead.status === "working";
  // Once open it stays, so that whoever reads it sees what changed meanwhile.
  const closes = off !== false && !works && !asking;
  return (
    <LeadQuestion open={asking} set={ask} title="Start fresh with a new Lead?" act={<Begin {...{ project, lead, talk, off, works }} />}
      trigger={<Button variant="outline" size="sm" className="shrink-0 touch:min-h-touch" focusableWhenDisabled disabled={closes} title={closes ? off : "Begin with a new Lead. It asks first."}><Again />{FRESH}</Button>}>
      <p>It reads the project again. What was said here stays for you to read, but the new Lead does not remember it.</p>
      <Ends lead={lead} next="the new Lead" keeps />
    </LeadQuestion>
  );
}

function Begin({ project, lead: { run }, talk, off, works }: { project: string; lead: Lead; talk: LeadMessage[]; off: string | false; works: boolean }) {
  const change = useChange();
  const silent = () => undefined;
  const shown = useShown({ generation: run?.generation ?? 0, working: works, newest: talk.at(-1)?.n ?? 0, mark: markBelow(talk) }, {
    // What was said stands beside it, and so does another line.
    generation: works ? "which run of the Lead this is" : silent, newest: silent, mark: silent, working: "whether the Lead is at work",
  });
  return (
    <Act change={change} shown={shown} off={!works && off} look={works ? "stop" : "go"} className="touch:min-h-touch" onAct={({ mark, ...was }) =>
      void change.send<LeadMessage[], RefreshLead>(`${paths.project(project)}/lead/refresh`, { ...was, ...(mark !== undefined && { mark }) }, {
        say: "A new Lead begins with your next message", shows: paths.read.leadTalk(project), focus: TO_LEAD,
      })}>{FRESH}</Act>
  );
}

/** What the owner took from the list. Null is nobody. */
export interface Asked { next: Agent | null }

/** Another account, nobody, or a model that changes more than the model. `on` is the button of the list, and `wakes` says that a worker's question can start the Lead again with another model. */
export function ChangeLead({ project, lead, accounts, asked, close, on, wakes: again }: { project: Project; lead: Lead; accounts: Account[]; asked: Asked | undefined; close: () => void; on: string; wakes: boolean }) {
  const rights = useRights(asked && project, lead);
  // The answer to the tap can be lost and the change is there all the same. Then nothing is left to ask.
  const done = asked !== undefined && same(asked.next, { accountId: lead.accountId, ...sentAsks(lead) });
  useEffect(() => { if (done) close(); }, [done]);
  // While it fades out it still says what it said, and nothing of what came of the tap.
  const live = asked && !done ? { of: asked, was: lead, rights, again } : undefined;
  const [last, keep] = useState(live);
  if (live && !same(live, last)) keep(live);
  const { of, was, rights: had, again: wakesAgain } = live ?? last ?? {};
  if (!of || !was) return null;
  const account = accounts.find(({ id }) => id === of.next?.accountId);
  const stays = of.next?.accountId === was.accountId, wasAsked = was.asks ?? {}, asks = of.next?.asks ?? {};
  const wakes = stays && wakesAgain === true;
  const what = !of.next ? "Remove the Lead" : !stays ? "Change the Lead" : asks.model === wasAsked.model ? "Change the effort" : "Change the model";
  const title = !of.next ? "Go on without a Lead?" : stays ? `${what} of the Lead?` : `Make ${plain(account?.name ?? of.next.accountId)} the Lead?`;
  return (
    <LeadQuestion key={JSON.stringify(of)} open={asked !== undefined} set={(open) => { if (!open) close(); }} title={title} on={on}
      act={<Change {...{ project, lead: was, rights: had, accounts, account, stays, wakes, what }} next={of.next} />}>
      {!of.next ? <p>Every question then comes straight to you.</p>
        : account && <p><Shown account={account} of={nextAs(of.next.asks)} listed /> <span className="text-muted-foreground"><PaidBy account={account} /></span></p>}
      {account && !stays && <RunsAs account={account} />}
      {account && !stays && hasBill(account) && <Bill account={account} />}
      {account && wasAsked.effort !== undefined && asks.effort === undefined && (
        <p>The effort <Inert text={wasAsked.effort} /> does not go along. <Inert text={account.name} /> then chooses how much, and that can cost more.</p>
      )}
      {wakes && <p>A worker’s question can then start the Lead again without asking you.</p>}
      {/* That right was given for the other account, so it does not go along. */}
      {account && !stays && was.startsItself && <p>A worker’s question does not start this Lead{account.starts === "ask" && account.byUse === undefined ? "." : <> before you allow that in <a href={toSettings(project.id, "lead")}>the settings</a>.</>}</p>}
      <Ends lead={was} stays={stays} next={!of.next ? undefined : stays ? "it" : "the new Lead"} />
      {!stays && <EndsRights project={project.id} rights={had} />}
      {account && !stays && <Through account={account} who="Lead" />}
    </LeadQuestion>
  );
}

type Rights = { accepts: boolean; acts: boolean } | "unknown";

/** What the Lead may do without a tap of the owner, all of which ends with it. Nobody knows it until the answer is here. */
export function useRights(project: Project | undefined, lead: Lead | undefined): Rights | undefined {
  const { value, refusal } = useRead(project && paths.read.accepts(project.id));
  return value ? { accepts: standing(value.settings, lead).length > 0, acts: value.leadActs } : refusal && "unknown";
}

/** What `useRights` says, for a tap that rests on it. */
export const RIGHTS = "what the Lead may do without you";

export function EndsRights({ project, rights, by = "this" }: { project: string; rights: Rights | undefined; by?: string }) {
  if (rights === "unknown") return <p>Orchard could not say what the Lead may do without you. {capital(by)} ends whatever that is.</p>;
  return (
    <>
      {rights?.accepts && <p>{capital(by)} ends what the Lead may accept. Every result then comes to you, until you allow it again under <a href={href(["projects", project, "accepts"])}>Who accepts results</a>.</p>}
      {rights?.acts && <p>{capital(by)} ends what else you allowed this Lead to do without asking you.</p>}
    </>
  );
}

function Change({ project, lead, rights, accounts, account, next, wakes, stays, what }: Asked & { project: Project; lead: Lead; rights: Rights | undefined; accounts: Account[]; account: Account | undefined; stays: boolean; wakes: boolean; what: string }) {
  const host = useHost();
  const change = useChange();
  const takes = useTakes(next, accounts);
  const works = lead.status === "working";
  const shown = useShown(!stays && rights === undefined ? undefined : {
    lead: { accountId: lead.accountId, startsItself: lead.startsItself, ...(lead.asks && { asks: lead.asks }) },
    ...endsOf(lead), rights: !stays && rights, wakes,
    accounts: accounts.map(terms), takes,
  }, {
    lead: "the Lead of this project", ...ENDS, waits: () => (stays ? undefined : ENDS.waits), rights: RIGHTS, wakes: "what starts the Lead",
    takes: takesChanged, accounts: (was, now) => accountsChanged(was, now, next?.accountId ?? ""),
  });
  return (
    <Act change={change} shown={shown} off={next !== null && (account ? notReady(account) : "This account is gone.")} look={!next || works && !stays ? "stop" : "go"} className="touch:min-h-touch" onAct={(was) =>
      void change.send<Project, SetLead>(`${paths.project(project.id)}/lead`, {
        // The right to start by itself was given for one account, and only the settings give it for another one.
        ...(next && { accountId: next.accountId }), startsItself: stays && was.lead.startsItself, ...(next && sentAsks(next)), was: was.lead,
        ...(was.working !== undefined && { working: was.working }),
      }, {
        say: next ? "Lead saved" : "Lead removed",
        // The list beside it is there again at once, and would still take the one before for the one that is there.
        done: (answer) => host.renew(paths.read.projects, (all) => all.map((one) => (one.id === answer.id ? answer : one))),
      })}>{what}</Act>
  );
}

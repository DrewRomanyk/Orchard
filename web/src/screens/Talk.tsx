import { useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "cn";
import { LONGEST_MESSAGE } from "../api/generated.ts";
import type { Read } from "../api/host.ts";
import type { Account, LeadMessage, LogLine, Paused, Run, ThreadMessage, WriteInThread, WriteToLead } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Tick } from "../components/choice.tsx";
import { Textarea } from "../components/textarea.tsx";
import { Inert, Said } from "../text/Text.tsx";
import { Act, More, When } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useConfirmed, useShown } from "../ui/shown.ts";
import { useDraft, useHost, useSeenEnd, VoiceContext, type Change } from "../ui/use.ts";
import { accountName, howItEnded, tooLong } from "../ui/words.ts";
import { COPYING } from "./Folder.tsx";
import { AskAgain, askingFirst, Kept, RunsAs } from "./AskAgain.tsx";
import { chosenAccount, notReady, pauseChanged, type Terms } from "./facts.ts";
import { Commit } from "./Folder.tsx";
import { Limit } from "./Limit.tsx";
import { Log, logOf } from "./Log.tsx";
import { Through } from "./Plugins.tsx";
import { atBeginning, joinMessages, MOST, overlaps, prepend } from "./talkHistory.ts";

// Where the owner writes with an agent and what they confirm before a tap of theirs starts it. The Lead of a project
// and the agent of a thread go by the same rules, so there is one piece of code for both.

export type Line = LeadMessage | ThreadMessage;

/** With whom the owner writes. */
export interface Partner {
  is: "Lead" | "agent";
  /** Where what they wrote is read, and where the owner's words go. */
  talk: Read<Line[]>;
  /** What the Host answers with to those. */
  answers: Read<unknown>;
  log: Read<LogLine[]>;
  atWork: boolean;
  run: Run | undefined;
  needsReview: boolean;
}

/** At the beginning of a sentence. */
const They = ({ is }: Partner) => `The ${is}`;

/** The newest message and the field are what one comes for. After that only the owner moves the page. */
export function End({ ready }: { ready: boolean }) {
  const end = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { whatScrolls(end.current!).scrollTo(0, 1e9); }, [ready]);
  return <div ref={end} />;
}

/** The messages stand on a page of their own, or in a column beside it that scrolls by itself. */
function whatScrolls(row: Element): Element | Window {
  for (let one = row.parentElement; one && one !== document.body; one = one.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(one).overflowY)) return one;
  }
  return window;
}

export function Messages({ to, talk, accounts }: { to: Partner; talk: Line[]; accounts: Account[] | undefined }) {
  const host = useHost();
  const [history, setHistory] = useState(talk);
  const [status, setStatus] = useState<"idle" | "loading" | "beginning">("idle");
  const [failed, setFailed] = useState(false);
  const older = useRef<HTMLDivElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const beginning = useRef<HTMLParagraphElement>(null);
  const anchor = useRef<{ row: Element; top: number; focus: boolean } | null>(null);
  const live = useRef(talk);
  const generation = useRef(0);
  // Keep messages that a new arrival pushes out of the live window.
  useLayoutEffect(() => {
    if (!overlaps(live.current, talk)) {
      generation.current++;
      setStatus("idle");
      setFailed(false);
      anchor.current = null;
    }
    live.current = talk;
    setHistory(previous => joinMessages(previous, talk));
  }, [talk]);
  useLayoutEffect(() => {
    const saved = anchor.current;
    if (!saved) return;
    anchor.current = null;
    if (saved.focus) beginning.current?.focus({ preventScroll: true });
    whatScrolls(saved.row).scrollBy(0, saved.row.getBoundingClientRect().top - saved.top);
  }, [status]);

  async function load(button: HTMLButtonElement) {
    const first = history[0];
    if (!first || status === "loading") return;
    // What stands above the messages changes its height with each step, and they stay where they are.
    const hold = (focus: boolean) => {
      const row = older.current?.firstElementChild ?? log.current;
      if (row) anchor.current = { row, top: row.getBoundingClientRect().top, focus };
    };
    hold(false);
    setFailed(false);
    setStatus("loading");
    const started = generation.current;
    const page = await host.before(to.talk, first.n);
    // A disjoint refresh invalidates the cursor of an outstanding request.
    if (started !== generation.current) return;
    hold(page !== undefined && document.activeElement === button);
    if (!page) {
      setFailed(true);
      setStatus("idle");
      return;
    }
    setHistory(previous => prepend(previous, page));
    setStatus(atBeginning(page) ? "beginning" : "idle");
  }

  // Only the live messages are refreshed. Of the others, no more is known than an answer, which stays.
  const render = (one: Line, current: boolean) => one.from !== "owner" ? (
        <Said key={one.n} lead={to.is === "Lead" ? "says" : undefined} by={to.is === "Lead" ? `The Lead, with ${accountName(accounts, one.by)}` : accountName(accounts, one.by)}>
          <p><Inert text={one.text} /></p>
          <p className="text-sm text-muted-foreground"><When at={one.at} />{"read" in one && one.read && <>. It had read <Commit at={one.read} />.</>}</p>
        </Said>
      ) : (
        <div key={one.n} role="group" aria-label="You" className="grid max-w-[85%] gap-1.5 justify-self-end rounded-lg border border-border bg-hover px-3.5 py-2.5">
          <p><Inert text={one.text} /></p>
          {"thread" in one && one.thread && <p className="text-sm">With the thread <a className="text-primary" href={href(["threads", one.thread.threadId])}><Inert text={one.thread.begins} /></a></p>}
          <p className="text-sm text-muted-foreground"><When at={one.at} />{(current || one.state === "answered") && stateOf(one, to)}</p>
        </div>);

  const past = history.slice(0, -talk.length);
  return <>
    {status === "beginning" ? (
      <p ref={beginning} tabIndex={-1}>This is the beginning of the conversation.</p>
    ) : history.length >= MOST && (
      <div>
        <Button type="button" variant="outline" size="sm" focusableWhenDisabled disabled={status === "loading"}
          onClick={event => void load(event.currentTarget)}>{status === "loading" ? "Loading older messages…" : "Load older messages"}</Button>
        {failed && <p role="alert">Could not load older messages.</p>}
      </div>
    )}
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {past.length > 0 && (
        <div ref={older} role="group" aria-label="Older messages" className="grid grid-cols-[minmax(0,1fr)] gap-4">
          {past.map((one) => render(one, false))}
        </div>
      )}
      <div ref={log} role="log" aria-label={`What you and the ${to.is} wrote`} className="grid grid-cols-[minmax(0,1fr)] gap-4">
        {talk.map((one) => render(one, true))}
      </div>
    </div>
  </>;
}

function stateOf({ state }: Line, to: Partner): string {
  if (state === "with_lead") return `. ${They(to)} has read it.`;
  if (state === "waits") return to.atWork ? `. ${They(to)} has not read it yet.` : to.is === "Lead" ? ". It waits until you start the Lead." : ". It waits until you start an agent.";
  return state === "answered" ? ". Answered." : "";
}

/** The owner's messages that no run has. The next one gets them all. */
export const waiting = (talk: Line[]) => talk.filter((one) => one.state === "waits");

type Body = WriteToLead & WriteInThread;
/** What was sent. */
export type Told = Omit<Body, "requestId">;

/** What the owner writes, and what became of it. */
export function useWritten(key: string) {
  const [text = "", set] = useDraft<string>(key);
  const [told, tell] = useDraft<Told>(`${key} sent`);
  return { key, text, set, told, tell };
}

/** What the owner wants of the Lead of whichever project they pick. `open` is the tap that nobody knows the end of, and to which project it went. */
export function useWish(key: string) {
  const [text = "", set] = useDraft<string>(key);
  const [open, keep] = useDraft<{ project: string; told: Told }>(`${key} sent`);
  const to = (project: string) => {
    const told = open?.project === project ? open.told : undefined;
    return { key, text: told?.text ?? text, set, told, tell: (told: Told | undefined) => keep(told && { project, told }) };
  };
  return { text, set, open, to };
}

/** What the owner wrote, and the key of its draft. */
export interface Written {
  text: string;
  key: string;
  /** The tap that nobody knows the end of. Only the very same one is safe to repeat: with other facts it would be a second message. */
  told: Told | undefined;
  tell: (told: Told | undefined) => void;
}

/** A thread that goes along with a message to the Lead, as far as the page shows it. `says` is the ID of what tells the owner so. */
export interface HandedOver { id: string; newest: number; says: string }

/** The field for the owner's words. `apart` means that the page only links to what was written before. What stands in `children` says what becomes of them. What stands `beside` its name makes it a page of its own. `done` puts away what else belonged to a message that arrived. A `box` holds all of it in one frame and calls itself by its placeholder. */
export function Write({ to, talk, apart, written, change, id, label, look, beside, done, children }: {
  to: Partner; talk: Line[]; apart?: string; written: ReturnType<typeof useWritten>; change: Change; id: string; label: string; look?: "page" | "box"; beside?: ReactNode; done?: (() => void) | undefined; children: ReactNode;
}) {
  const box = look === "box";
  const { text, set, told, tell } = written;
  const { troubles } = useContext(VoiceContext);
  const field = useRef<HTMLTextAreaElement>(null);
  // The answer to a tap can be lost. What it wrote is then in the conversation, and nothing is left to send.
  const arrived = told !== undefined && !change.busy && talk.some(({ n, from, text }) => from === "owner" && n > told.newest && text === told.text);
  useEffect(() => {
    if (!arrived) return;
    set(undefined);
    tell(undefined);
    troubles.set(undefined);
    done?.();
  }, [arrived, set, tell, troubles, done]);
  // A message that comes in above does not push away what the owner is writing.
  useLayoutEffect(() => {
    const at = field.current;
    if (!at || document.activeElement !== at) return;
    const box = whatScrolls(at);
    if (box instanceof Window) at.scrollIntoView({ block: "nearest" });
    else {
      // The page behind a panel stays where it is.
      const [around, inside] = [box.getBoundingClientRect(), at.getBoundingClientRect()];
      box.scrollBy(0, Math.max(inside.bottom + parseFloat(getComputedStyle(at).scrollMarginBottom) - around.bottom, Math.min(0, inside.top - around.top)));
    }
  }, [talk]);
  const waits = to.atWork ? 0 : waiting(talk).length;
  return (
    <section aria-label={`Write to the ${to.is}`} className={cn("grid grid-cols-[minmax(0,1fr)] justify-items-start gap-2", !beside && !box && "border-t border-border pt-4", box && "gap-1 rounded-lg border border-input bg-popover px-2 pb-2 focus-within:border-primary has-[textarea:focus]:ring-1 has-[textarea:focus]:ring-primary")}>
      {box ? <label htmlFor={id} className="sr-only">{label}</label> : beside ? <div className="flex w-full flex-wrap items-center justify-between gap-2"><label htmlFor={id} className="font-semibold">{label}</label>{beside}</div> : <label htmlFor={id} className="font-semibold">{label}</label>}
      <Textarea ref={field} id={id} rows={box ? 1 : 3} {...(box && { placeholder: label })} className={cn("scroll-mb-32", box ? "min-h-11 resize-none border-0 bg-transparent px-2 pt-3 pb-1 text-lg outline-none" : beside && "min-h-28")} disabled={change.busy || told !== undefined} value={text} onChange={(event) => set(event.target.value || undefined)} />
      {told !== undefined && !change.busy && <p>It is not known whether this arrived. If you send it again, it does not arrive twice.</p>}
      {waits > 0 && !told && apart && (!box || text) && <p>The Lead also gets what you wrote to it before and what has no answer yet. It stands on <a className="text-primary" href={href(["projects", apart, "lead"])}>its page</a>.</p>}
      {waits > 0 && !told && !apart && <p>{waits === 1 ? "Your message above has" : `${waits} of your messages above have`} no answer yet. {to.is === "Lead" ? "The Lead gets" : "An agent gets"} {waits === 1 ? "it" : "them"} as soon as you start {to.is === "Lead" ? "it" : "one"}, also without more words.</p>}
      {box && beside}
      {children}
    </section>
  );
}

/** Which run a confirmation is about. */
export const ranAs = (run: Run | undefined) =>
  run && { generation: run.generation, startedAt: run.startedAt, endedAt: run.endedAt, ending: run.ending, detail: run.detail };

/** So that nobody takes another start for the first one. */
export function LastRun({ to: { is, run } }: { to: Pick<Partner, "is" | "run"> }) {
  return run && <p>{is === "Lead" ? "The Lead’s last run" : "The last run"} {howItEnded(run)}{run.endedAt && <> at <When at={run.endedAt} /></>}.{run.ending !== "finished" && run.detail && <> <Inert text={run.detail} /></>}</p>;
}

export const lookFirst = ({ is }: Pick<Partner, "is">) => `First confirm that you looked at the ${is}’s log.`;

/** How the last run ended and its log, with the owner's word that they looked at it. */
export function LookedAt({ to, checked, changed, onTick }: {
  to: Pick<Partner, "is" | "log" | "run">; checked: boolean; changed: boolean; onTick: (on: boolean) => void;
}) {
  const { log, run } = to;
  const seen = useSeenEnd(run && logOf(log, run));
  return (
    <>
      <LastRun to={to} />
      <p>
        It may have used your own logins, and Orchard cannot see everything it did there. Read its log before you ask again.
      </p>
      <More title="The log of its last run">{() => <Log path={log} run={run} />}</More>
      <Tick checked={checked} disabled={!seen || changed} onTick={onTick}>I looked at what the {to.is} did</Tick>
      {!seen && <p className="text-sm text-muted-foreground">Open its log and go to the end first.</p>}
    </>
  );
}

/** Which account gets the owner's words, and what they read about it. */
export interface Payer {
  account: Account | undefined;
  facts: {
    accounts: Terms[];
    /** The account of the last run, if the owner can choose another one for the next. */
    last?: string | undefined;
    /** The account of the agent at work, if the owner could have chosen another one. */
    reader?: string | undefined;
  };
  /** What to call a change of these, for a tap that starts an agent or not. */
  changed: (was: Payer["facts"], now: Payer["facts"], starts: boolean) => string | undefined;
  /** The account to send, of what the owner read. */
  of: (was: Payer["facts"]) => Terms | undefined;
  /** Why it cannot be this one now. */
  off?: string | undefined;
  /** What the owner chose for it besides. */
  more?: Pick<WriteInThread, "asks">;
}

/** Until then the Host refuses another run. */
export const CLEANS_UP = "Orchard still cleans up after the last run. That takes a moment. If it takes longer than a minute, the end of its log says what may still run.";

/**
 * Sends the owner's message, and starts an agent with the same tap unless one is at work. Without a text it only starts one,
 * for the messages that have no answer. What stands in `children` says who pays, and is only there if something starts.
 * `calm` closes who pays and the like under "Details". In front stays what costs money for each use, what the owner has to read
 * before a start, and what is in the way. `reads` is the ID of what says which files go out with it, if the agent gets any. `next` is where the owner goes afterwards.
 */
export function Send({ to, talk, payer, paused, written, focus, change, off: not, reads, thread, calm = false, done, next, children }: {
  to: Partner; talk: Line[]; payer: Payer; calm?: boolean; paused?: Paused | undefined; written?: Written; focus: string; change: Change; off?: string | undefined; reads?: string | undefined; thread?: HandedOver; done?: () => void; next?: () => void; children: ReactNode;
}) {
  const { account } = payer;
  const { run, needsReview, atWork } = to;
  const lead = to.is === "Lead";
  // Without a field this only starts it. The inbox can be ahead of what is read here, which still says that it is at work: nothing to decide on yet.
  const starts = !written || !atWork;
  const text = written?.text.trim() ?? "";
  // Until there is something to send, nobody decides about anything, so nothing can change under them.
  const idle = !text && (thread !== undefined || !(starts && waiting(talk).length > 0));
  const named = <T,>(name: (was: T, now: T) => string | undefined) => (was: T, now: T) => (idle ? undefined : name(was, now));
  const shown = useShown(account && (written || !atWork) ? {
    payer: payer.facts, needsReview, run: { working: !starts, ...ranAs(run) }, talk: talk.map(({ n, from }) => ({ n, from })), pause: paused && { pause: paused.number }, thread: thread && { newest: written?.told?.thread?.newest ?? thread.newest },
  } : undefined, {
    payer: named((was, now) => payer.changed(was, now, starts)),
    // A new need is never silent, because a confirmation counts for one run only. That it is met takes nothing from anybody.
    needsReview: (_, now) => (now ? `whether you have to look at the ${to.is}’s log` : undefined),
    // Once it is at work, a message starts nothing any more. That takes nothing from what the owner read.
    run: (was, now) => {
      // Without words there was nothing to tap while it was at work. And the Host writes down the rest of an ordinary end a
      // moment after it, which is no news for whoever saw it at rest.
      const nothingNew = was.working ? !text : was.generation === now.generation && was.ending === now.ending;
      return now.working || !needsReview && (idle || nothingNew) ? undefined : `that the ${to.is} is not at work any more`;
    },
    // One at work gets it, whatever is paused.
    pause: named((was, now) => (starts ? pauseChanged(was, now) : undefined)),
    // What was sent goes out again as it was, and the page names what is newer beside it. If the Host refuses that, the newer
    // one is a change like any other.
    thread: named((was, now) => (was?.newest === now?.newest ? undefined : "the thread, which has a new message")),
    // Where the owner writes, they know their own words.
    talk: named((was, now) => (now.some(({ n, from }) => (from !== "owner" || !written) && n > (was.at(-1)?.n ?? 0)) ? `what you and the ${to.is} wrote` : undefined)),
  });
  const [reviewed, setReviewed] = useConfirmed(shown);
  const off = tooLong("The message", text, LONGEST_MESSAGE) ?? (idle ? calm ? "Write what you want first." : "Write your message first."
    : !starts ? undefined
    : account && notReady(account) ? notReady(account)
    : payer.off ? payer.off
    : not ? not
    : needsReview && !reviewed ? lookFirst(to)
    : undefined);
  const lastRun = !atWork && (lead || run?.ending !== "finished") && <LastRun to={to} />;
  return (
    <>
      {starts ? !calm && children
        : <p className="text-muted-foreground">{They(to)} is at work and reads this before it ends.{!calm && " Nothing else starts."}</p>}
      {starts && paused && <p className="text-muted-foreground">The project is paused. Only the Lead starts with this tap.</p>}
      {starts && account && <RunsAs account={account} />}
      {calm && starts && account?.byUse && <p>Each use costs money. <Inert text={account.pays} /></p>}
      {starts && (needsReview ? <LookedAt to={to} checked={reviewed} changed={shown.changed.length > 0} onTick={setReviewed} /> : !calm && lastRun)}
      {starts && account && <Through account={account} who={to.is === "Lead" ? "Lead" : "thread"} />}
      {starts && account && <Limit account={account} />}
      {starts && account && !calm && <Kept account={account} />}
      {starts && account && <AskAgain key={account.id} account={account} useful={Boolean(account.asking) && !account.needsRestart} />}
      <Act change={change} shown={shown} off={off} look={written ? "go" : "plain"} {...(starts && askingFirst(account))} {...(starts && reads !== undefined && { ...COPYING, about: reads })} {...(thread && { about: thread.says })} onAct={(was) => {
        const by = payer.of(was.payer);
        if (!by) return;
        const told = written?.told ?? {
          ...(text && { text }), ...chosenAccount(by), ...(starts && payer.more), generation: was.run.generation ?? 0, working: was.run.working, newest: was.talk.at(-1)?.n ?? 0, reviewed, ...was.pause,
          ...(thread && was.thread && { thread: { threadId: thread.id, newest: was.thread.newest } }),
        };
        const over = () => written?.tell(undefined);
        if (text) written?.tell(told);
        void change.send<unknown, Body>(to.talk, told, {
          say: starts ? `${They(to)} has started and gets your message` : `Sent. ${They(to)} reads it before it ends`, shows: to.answers, focus, done: () => { over(); done?.(); }, refused: over, copies: starts && reads !== undefined, ...(next && { next }), ...(text && written && { sent: written.key }),
        });
      }}>
        {calm && !account?.limit ? "Send" : !starts ? thread ? "Hand it over" : "Send" : account?.limit ? <>Try anyway with <Inert text={account.name} /></>
          : thread ? "Hand it over and start the Lead"
          : lead ? text ? "Send and start the Lead" : "Start the Lead"
          : text || idle ? "Send and start" : "Start an agent"}
      </Act>
      {calm && starts && account && <More title="Details">{() => <>{children}{!needsReview && lastRun}<Kept account={account} /></>}</More>}
    </>
  );
}

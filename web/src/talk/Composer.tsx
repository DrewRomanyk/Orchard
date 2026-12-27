import { createContext, useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { LONGEST_MESSAGE } from "../api/generated.ts";
import type { Read } from "../api/host.ts";
import type { About, Account, Paused, Run, WriteInThread, WriteToLead } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "../components/dialog.tsx";
import { ArrowUp, ChevronDown, Close, Square } from "../components/icons.tsx";
import { Textarea } from "../components/textarea.tsx";
import { AskAgain, askingFirst, Kept, RunsAs } from "../screens/AskAgain.tsx";
import { chosenAccount, notReady, type Terms } from "../screens/facts.ts";
import { COPYING } from "../screens/Folder.tsx";
import { Limit } from "../screens/Limit.tsx";
import { Through } from "../screens/Plugins.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, When } from "../ui/parts.tsx";
import { useShown } from "../ui/shown.ts";
import { focusOn, useChange, useDraft, useHost, useSending, useUnsure, VoiceContext, type Change } from "../ui/use.ts";
import { tooLong } from "../ui/words.ts";
import { isWaiting } from "./steps.ts";
import { Agent } from "./Agent.tsx";
import type { Knows } from "./models.ts";
import type { Line, Partner } from "./Conversation.tsx";

// Where the owner writes to an agent. The Lead of a project and the agent of a thread go by the same rules, so there is
// one piece of code for both.

/** Whom one can write to. */
export interface Answers extends Partner {
  is: "Lead" | "agent";
  talk: Read<Line[]>;
  /** What the Host answers with to the owner's words. */
  answers: Read<unknown>;
  /** Where to end the run, and what the Host answers with. */
  stop: { path: string; shows?: Read<unknown> };
}

type Body = WriteToLead & WriteInThread;
/** What was sent. */
export type Told = Omit<Body, "requestId">;

/** What the owner writes, and what became of it. */
export interface Written {
  text: string;
  /** Of its draft. */
  key: string;
  set: (text: string | undefined) => void;
  /** The tap that nobody knows the end of. Only the very same one is safe to repeat: with other facts it would be a second message. */
  told: Told | undefined;
  tell: (told: Told | undefined) => void;
}

export function useWritten(key: string): Written {
  const [text = "", set] = useDraft<string>(key);
  const [told, tell] = useDraft<Told>(`${key} sent`);
  return { key, text, set, told, tell };
}

/** What the owner wants of the Lead of whichever project they pick. `open` is the tap that nobody knows the end of, and to which project it went. */
export function useWish(key: string) {
  const [text = "", set] = useDraft<string>(key);
  const [open, keep] = useDraft<{ project: string; told: Told }>(`${key} sent`);
  const to = (project: string): Written => {
    const told = open?.project === project ? open.told : undefined;
    return { key, text: told?.text ?? text, set, told, tell: (told) => keep(told && { project, told }) };
  };
  return { text, set, open, to };
}

/** What a message to the Lead is about, above the field. `says` is absent until its words are here, and while it is `gone`. `take` takes it away. */
export interface IsAbout { of: Omit<About, "says">; says: string | undefined; gone: boolean; take: () => void }

/** A thread that goes along with a message to the Lead, as far as the page shows it. `says` is the ID of what tells the owner so. */
export interface HandedOver { id: string; newest: number; says: string }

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

/** The last line across the conversation below its last message. It says what the Lead still gets. */
export const markBelow = (talk: Line[]): number | undefined => {
  const last = talk.at(-1);
  return last && "marks" in last ? last.marks.at(-1)?.n : undefined;
};

/** Which run a decision is about. */
export const ranAs = (run: Run | undefined) =>
  run && { generation: run.generation, startedAt: run.startedAt, endedAt: run.endedAt, ending: run.ending, detail: run.detail };

/** Until then the Host refuses another run. */
export const CLEANS_UP = "Orchard still cleans up after the last run. That takes a moment.";

/** What a message does while an agent works. The Host lets none finish that has not read it. */
export const READS = <span className="px-2">It gets to this before it ends.</span>;

/** The field that `Note` and `Tool` stand in, and whether a tap would send something. */
const In = createContext({ id: "", ready: false });
/** What the owner should know before a tap, such as what it costs. The button names those that `notesOf` finds. */
export const Note = ({ of, children }: { of: "cost" | "limit" | "pause"; children: ReactNode }) => <span id={`${useContext(In).id}-${of}`}>{children}</span>;
export const notesOf = (id: string, account: Account | undefined, paused?: Paused) =>
  [account?.byUse !== undefined && "cost", account?.limit && "limit", paused && "pause"].filter(Boolean).map((of) => `${id}-${of}`).join(" ");

/** The field with what stands in its frame. A key sends like the button at `tap`, but not where a finger types. `undo` lets go of what was sent. `waits` says that a tap sends something also without words. */
export function Field({ id, label, placeholder, written: { text, set, told }, busy, tap, tools, above, undo, waits = false, children }: {
  above?: ReactNode; undo?: () => void; waits?: boolean; id: string; label: string; placeholder: string; written: Pick<Written, "text" | "told"> & { set: (text: string | undefined) => void }; busy: boolean; tap: RefObject<HTMLButtonElement | null>; tools: ReactNode; children: ReactNode;
}) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1 rounded-lg border border-input bg-popover p-1.5 focus-within:border-primary focus-within:ring-1 focus-within:ring-primary">
      {above}
      <Textarea id={id} rows={1} aria-label={label} placeholder={placeholder} disabled={busy || told !== undefined} value={text} onChange={(event) => set(event.target.value || undefined)}
        className="max-h-[40dvh] min-h-9 touch:min-h-touch resize-none border-0 bg-transparent px-2 py-1.5 text-lg outline-none"
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || matchMedia("(pointer: coarse)").matches) return;
          event.preventDefault();
          if (text.trim() && !event.repeat) tap.current?.click();
        }} />
      {told !== undefined && !busy && <p className="px-2 text-sm">It is not known whether this arrived. If you send it again, it does not arrive twice. <button type="button" className="link" onClick={undo}>Change it</button></p>}
      <div className="flex flex-wrap items-end gap-2 [&_.act]:ml-auto [&_.act]:justify-items-end">
        <div className="flex min-w-0 flex-1 basis-40 flex-wrap items-center gap-x-2 text-sm text-muted-foreground"><In value={{ id, ready: waits || told !== undefined || text.trim() !== "" }}>{tools}</In></div>
        {children}
      </div>
    </div>
  );
}

/** The one button beside the owner's words. It always says what a tap does, though it shows only a sign. */
export const ROUND = "size-8.5 p-0 aria-disabled:border-transparent aria-disabled:bg-muted touch:min-w-touch";
export const SEND = <><ArrowUp /><span className="sr-only">Send</span></>;

/**
 * The field and its button, below a conversation. `tools` says who answers. `done` puts away what else belonged to a
 * message that arrived. `back` brings back what a message was about that did not arrive, because its words are there again.
 */
export function Composer({ to, talk, written, id, label, placeholder, tools, done, back, change, ...send }: {
  to: Answers; /** Absent until it is here. */ talk: Line[] | undefined; written: Written; id: string; label: string; placeholder: string; tools: ReactNode; back?: (about: IsAbout["of"]) => void;
} & Omit<Sending, "tap" | "focus">) {
  const { set, told, tell, text } = written;
  const { troubles } = useContext(VoiceContext);
  const host = useHost();
  const unsure = useUnsure(to.talk);
  const sending = useSending(to.talk);
  const tap = useRef<HTMLButtonElement>(null);
  // The answer to a tap can be lost. What it wrote is then in the conversation, and nothing is left to send.
  const arrived = told !== undefined && !change.busy && talk?.some(({ n, from, text }) => from === "owner" && n > told.newest && text === told.text);
  const { next } = send;
  useEffect(() => {
    if (!arrived) return;
    set(undefined);
    tell(undefined);
    troubles.set(undefined);
    done?.(told.about);
    next?.();
  }, [arrived, told, set, tell, troubles, done, next]);
  // Another session cannot repeat the very same tap, so it promises nothing. What did not arrive is the owner's to change again.
  const over = told !== undefined && !change.busy && !arrived && talk !== undefined && !unsure && !sending;
  useEffect(() => { if (over) tell(undefined); }, [over, tell]);
  const before = useRef(told);
  useEffect(() => {
    const was = before.current;
    before.current = told;
    if (was?.about && !told && text) back?.(was.about);
  }, [told, text, back]);
  // What was sent goes out again as it was, whatever was opened since.
  const about = told ? told.about && { ...told.about, sent: true } : send.about && !send.about.gone && { ...send.about.of, says: send.about.says, sent: false };
  // Beside the prompt for something else the owner would not see what they stop.
  const below = send.without === undefined && send.thread === undefined;
  return (
    <section aria-label={`Write to the ${to.is}`}>
      <Field id={id} label={label} placeholder={placeholder} written={written} busy={change.busy} tap={tap} above={about && <Chip id={`${id}-about`} says={about.says} {...(!about.sent && !change.busy && { take: send.about!.take })} />} tools={below && to.atWork ? <>{tools}{READS}</> : tools} undo={() => { host.forget(to.talk); focusOn(id); }} waits={below && !to.atWork && Boolean(talk?.some(isWaiting))}>
        {/* What was on screen belongs to one conversation. In the prompt for a new task the owner picks another. */}
        {below && to.atWork && !text.trim() && !told ? <Stop key={`${to.stop.path} ${to.run?.generation}`} to={to} focus={id} />
          : <Send key={to.stop.path} to={to} talk={talk ?? []} written={written} change={change} tap={tap} focus={id} {...(done && { done })} {...send} />}
      </Field>
    </section>
  );
}

/** What the message is about. The Lead gets the very same words. */
function Chip({ id, says, take }: { id: string; says: string | undefined; take?: () => void }) {
  return (
    <p className="flex max-w-full items-center gap-1 justify-self-start rounded-md bg-muted pl-2.5 text-sm">
      <span id={id} className="my-1 line-clamp-2 min-w-0"><span className="text-muted-foreground">About</span> {says === undefined ? "…" : <Inert text={says} />}</span>
      {take ? <Button variant="ghost" size="icon" className="size-7 shrink-0 touch:size-touch" aria-label="Do not send what it is about" title="Do not send what it is about" onClick={take}><Close /></Button> : <span className="w-1.5" />}
    </p>
  );
}

/** Is only there while this run is at work, so the first tap always stops it: no earlier run is left to have changed. */
function Stop({ to: { is, run, stop }, focus }: { to: Answers; focus: string }) {
  const change = useChange(undefined, true);
  const shown = useShown(run && { generation: run.generation }, { generation: "which run this is" });
  return (
    <Act look="go" className={ROUND} change={change} shown={shown} onAct={(was) =>
      void change.send(stop.path, was, { say: `The ${is} was stopped`, focus, ...(stop.shows && { shows: stop.shows }) })}><Square className="fill-current" /><span className="sr-only">Stop</span></Act>
  );
}

interface Sending {
  payer: Payer;
  paused?: Paused | undefined;
  focus: string;
  change: Change;
  tap: RefObject<HTMLButtonElement | null>;
  off?: string | undefined;
  /** The ID of what says which files go out with it, if the agent gets any. */
  reads?: string | undefined;
  thread?: HandedOver;
  about?: IsAbout | undefined;
  /** In which initiative the owner wants what they ask of a Lead. */
  initiative?: { id: string; name: string; off?: string | undefined } | undefined;
  /** Why nothing goes out without words, also if older messages wait. */
  without?: string;
  done?: (about: IsAbout["of"] | undefined) => void;
  /** Where the owner goes afterwards, if they are still here. */
  next?: () => void;
}

/**
 * Sends the owner's message, and starts an agent with the same tap unless one is at work. Without words it only starts
 * one, for the messages that wait. Of all that can change meanwhile only another payer or reader stops a tap.
 */
export function Send({ to, talk, payer, paused, written, focus, change, tap, off: not, reads, thread, about, initiative, without, done, next }: { to: Answers; talk: Line[]; written: Written } & Sending) {
  const { account } = payer;
  const { run, atWork } = to;
  // The inbox can be ahead of what is read here, which still says that it is at work: nothing to decide on yet.
  const starts = !atWork;
  const text = written.text.trim();
  // Until there is something to send, nobody decides about anything, so nothing can change under them.
  const idle = !text && (without !== undefined || thread !== undefined || !(starts && talk.some(isWaiting)));
  const silent = () => undefined;
  const shown = useShown(account ? {
    payer: payer.facts, run: { working: !starts, ...ranAs(run) }, newest: talk.at(-1)?.n ?? 0, pause: paused && { pause: paused.number }, thread: thread && { newest: written.told?.thread?.newest ?? thread.newest },
    about: about && { ...about.of, says: about.says }, mark: markBelow(talk),
    initiative: initiative && { id: initiative.id, name: initiative.name },
  } : undefined, {
    payer: (was, now) => (idle ? undefined : payer.changed(was, now, starts)),
    // How the last run ended stands in the conversation.
    run: silent, newest: silent,
    // A line across the conversation says it too.
    mark: silent,
    // To open another thing or to take it away is the owner's own tap. That its words come is no change, but that it is gone is one.
    about: (was, now) => (idle || written.told || !was?.says || !now || was.says === now.says || was.taskId !== now.taskId || was.id !== now.id ? undefined : "what your message is about"),
    // A tap here starts only this one.
    pause: silent,
    // What was sent goes out again as it was, and the page names what is newer beside it. If the Host refuses that, the newer
    // one is a change like any other.
    thread: (was, now) => (idle || was?.newest === now?.newest ? undefined : "the thread, which has a new message"),
    // Which one it is they choose themselves, right here.
    initiative: (was, now) => (idle || was?.id !== now?.id || was?.name === now?.name ? undefined : "the name of the initiative"),
  });
  const off = tooLong("The message", text, LONGEST_MESSAGE) ?? (idle ? without ?? "Write your message first."
    : !written.told && about && !about.gone && about.says === undefined ? "Off until what it is about has loaded."
    : initiative?.off !== undefined ? initiative.off
    : !starts ? undefined
    : (account && notReady(account)) ?? payer.off ?? not);
  // An empty field shows no words that would go out, so the button says it.
  const says = idle ? undefined : starts && account?.limit ? "Try anyway" : text ? undefined : "Send it now";
  return (
    <Act change={change} shown={shown} off={off} hush={idle} look="go" button={tap} {...(says ? { size: "sm" as const } : { className: ROUND })} {...(starts && askingFirst(account))} {...(starts && reads !== undefined && COPYING)}
      about={[(written.told ? written.told.about : about && !about.gone) && `${focus}-about`, starts && notesOf(focus, account, paused), starts && reads, thread?.says].filter(Boolean).join(" ")} onAct={(was) => {
      const by = payer.of(was.payer);
      if (!by) return;
      const told = written.told ?? {
        ...(text && { text }), ...chosenAccount(by), ...(starts && payer.more), generation: was.run.generation ?? 0, working: was.run.working, newest: was.newest, ...(was.mark !== undefined && { mark: was.mark }), ...was.pause,
        ...(text && was.about?.says !== undefined && { about: { ...was.about, says: was.about.says } }),
        ...(thread && was.thread && { thread: { threadId: thread.id, newest: was.thread.newest } }),
        ...(was.initiative && { initiative: was.initiative.id }),
      };
      const over = () => written.tell(undefined);
      if (text) written.tell(told);
      void change.send<unknown, Body>(to.talk, told, {
        say: starts ? `The ${to.is} has started and gets your message` : `Sent. The ${to.is} reads it before it ends`, shows: to.answers, focus, done: () => { over(); done?.(told.about); }, refused: over, copies: starts && reads !== undefined, ...(next && { next }), ...(text && { sent: written.key }),
      });
    }}>{says ?? SEND}</Act>
  );
}

/** Who answers, in one line below the field. A tap shows what there is to know of it, and in `children` what else one can choose. `form` takes the place of all that once the owner wants another one there. */
export function Tool({ account, of, who, disabled = false, form, children }: { account: Account | undefined; of?: Knows | undefined; who: "Lead" | "thread"; disabled?: boolean; form?: { name: string; draw: (close: () => void) => ReactNode }; children: ReactNode }) {
  const { ready } = useContext(In);
  const [filling, fill] = useState(false);
  return (
    <>
      <Dialog onOpenChange={() => fill(false)}>
        <DialogTrigger render={<Button variant="ghost" size="sm" className="font-normal text-muted-foreground data-disabled:border-transparent" focusableWhenDisabled disabled={disabled} />}>
          <span className="min-w-0 truncate">{account ? <Agent account={account} of={of ?? {}} /> : "Choose who answers"}</span>
          <ChevronDown />
        </DialogTrigger>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>{form && filling ? form.name : "Who answers"}</DialogTitle></DialogHeader>
          {form && filling ? form.draw(() => fill(false)) : (
            <>
              {children}
              {account && <RunsAs account={account} />}
              {account && <Through account={account} who={who} />}
              {account && <Limit account={account} />}
              {account && <Kept account={account} />}
              {account && <AskAgain key={account.id} account={account} useful={Boolean(account.asking) && !account.needsRestart} />}
              {form && <Button id={form.name} variant="outline" className="justify-self-start touch:min-h-touch" onClick={() => fill(true)}>{form.name}</Button>}
            </>
          )}
        </DialogContent>
      </Dialog>
      {account?.byUse !== undefined && <Note of="cost">Costs money: <Inert text={account.pays} /></Note>}
      {ready && account?.runsAs !== undefined && <span><Inert text={account.runsAs} /></span>}
      {account?.limit && <Note of="limit">Used up, probably until <When at={account.limit.until} />.</Note>}
    </>
  );
}

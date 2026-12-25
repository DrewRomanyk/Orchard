import { cn } from "cn";
import { useEffect, useRef, useState } from "react";
import { LONGEST_MESSAGE } from "../api/generated.ts";
import { together } from "../api/host.ts";
import * as paths from "../api/paths.ts";
import type { Account, PutAway, SeeThread, StartThread, Stop, Thread, ThreadMessage } from "../api/types.ts";
import { buttonVariants } from "../components/button.tsx";
import { Plus } from "../components/icons.tsx";
import { Textarea } from "../components/textarea.tsx";
import { ThreadGlyph } from "../frame/Glyph.tsx";
import { Inert, OneLine } from "../text/Text.tsx";
import { Act, More, Title, Unsure, Wait, WaitPage, When } from "../ui/parts.tsx";
import { go, href } from "../ui/route.ts";
import { useConfirmed, useShown } from "../ui/shown.ts";
import { useChange, useDemo, useDraft, useHost, useRead, useSending, useStatus, useUnsure } from "../ui/use.ts";
import { accountName, modelWord, threadWord, tooLong } from "../ui/words.ts";
import { AskAgain, askingFirst, Kept, RunsAs } from "./AskAgain.tsx";
import { chosenAccount, notReady } from "./facts.ts";
import { COPYING, FOLDER_SAYS, FolderField, folderChanged, Goes, notFound, Reads, useFolder } from "./Folder.tsx";
import { Became } from "./HandOver.tsx";
import { Limit, useAccounts } from "./Limit.tsx";
import { Log } from "./Log.tsx";
import { Pays, usePayer } from "./Payer.tsx";
import { Through } from "./Plugins.tsx";
import { End, Messages, Send, useWritten, Write, type Partner } from "./Talk.tsx";

// Where the owner thinks something over with an agent, before it is a task. See docs/decisions/017-threads.md.

const PAGE = "grid max-w-3xl grid-cols-[minmax(0,1fr)] content-start gap-5 px-4 pt-5 pb-16 font-sans text-base sm:px-6";
const HEADING = "font-sans text-xl font-bold tracking-normal";

export function ThreadsPage() {
  return (
    <div className={PAGE}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <Title name="Threads" className={HEADING}>Threads</Title>
        <a href={href(["threads", "new"])} className={cn(buttonVariants({ variant: "outline" }), "text-foreground no-underline")}><Plus />New thread</a>
      </div>
      <Wait of={useRead(paths.read.threads)} what="the threads">
        {(threads) => threads.length === 0 ? <p>None yet. In a thread you think something over with an agent, before it is a task.</p> : (
          <>
            {threads.some(isHere) ? <List threads={threads.filter(isHere)} /> : <p>You put all of them away.</p>}
            {!threads.every(isHere) && <More title={`Put away (${threads.filter((one) => !isHere(one)).length})`}>{() => <List threads={threads.filter((one) => !isHere(one))} />}</More>}
          </>
        )}
      </Wait>
    </div>
  );
}

const isHere = ({ away }: Thread) => away === undefined;

const List = ({ threads }: { threads: Thread[] }) => (
  <ul className="w-full list-none divide-y divide-border border-y border-border">
    {threads.map((one) => (
      <li key={one.id}>
        <a href={href(["threads", one.id])} className="flex min-h-11 flex-wrap items-center gap-x-2.5 px-1 py-2 text-foreground no-underline hover:bg-hover">
          <span className="flex min-w-0 grow basis-40 items-center gap-2.5">
            <ThreadGlyph thread={one} />
            <OneLine text={one.begins} className={cn("flex-1", one.unread && "font-bold")} />
          </span>
          <span className="ml-auto shrink-0 text-right text-sm text-muted-foreground">{threadWord(one) !== undefined && <span className="max-sm:sr-only">{threadWord(one)}, </span>}<When at={one.at} /></span>
        </a>
      </li>
    ))}
  </ul>
);

/** What the owner began to write, on which account it shall start and what it may read. */
interface Draft { text: string; account?: string | undefined; folder?: string }

export function NewThreadPage() {
  const threads = useRead(paths.read.threads);
  return (
    <div className={PAGE}>
      <div className="grid gap-1">
        <p className="text-sm"><a className="text-primary" href={href(["threads"])}>Threads</a></p>
        <Title name="New thread" className={HEADING}>New thread</Title>
        <p className="text-muted-foreground">Think something over with an agent. It sees none of your projects, and only files that you give it. No task comes of it by itself.</p>
      </div>
      <Wait of={threads} what="your last thread">{([last]) => <Begin last={last} />}</Wait>
    </div>
  );
}

function Begin({ last }: { last: Thread | undefined }) {
  const [draft = { text: "" }, keep] = useDraft<Draft>("new-thread");
  const accounts = useAccounts().value;
  const change = useChange(undefined, true);
  const unsure = useUnsure(paths.threads);
  const sending = useSending(paths.threads);
  // What was sent, as long as nobody knows what became of it. Only the very same is safe to repeat: anything else would be a second thread.
  const [told, tell] = useDraft<Omit<StartThread, "requestId">>("new-thread sent");
  const over = told !== undefined && !unsure && !sending;
  useEffect(() => { if (over) tell(undefined); }, [over, tell]);
  const set = (more: Partial<Draft>) => {
    const next = { ...draft, ...more };
    keep(next.text || next.account !== undefined || next.folder ? next : undefined);
  };
  const demo = useDemo();
  const folder = useFolder(draft.folder ?? "");
  // Whoever began a thread before goes on with the same account. The first time, the owner has to choose. It is the thread that
  // was the last one when they came here: one that is newer by now changes nothing under them.
  const [first] = useState(() => last && { accountId: last.run.accountId, asks: last.run.asks });
  const before = told ? { accountId: told.accountId, asks: told.asks } : first;
  const paying = usePayer({ about: "new-thread", accounts, picked: told?.accountId ?? draft.account, before });
  const { payer, choosing } = paying;
  const { account } = payer;
  const text = draft.text.trim();
  // While nobody knows what became of a tap, it is about the commit that was sent.
  const reads = !told ? folder.shown : told.folder === undefined ? undefined : { ...folder.shown, path: told.folder, ...(told.git !== undefined && { git: told.git }), ...(told.commit !== undefined && { commit: told.commit }) };
  const shown = useShown(accounts && { payer: payer.facts, folder: reads }, {
    payer: (was, now) => (text ? payer.changed(was, now, true) : undefined),
    // What was sent goes out again as it was, and the page names what is newer beside it. If the Host refuses that, the newer
    // one is a change like any other.
    folder: (was, now) => (told ? undefined : folderChanged(was, now)),
  });
  // A yes is for one repository only, wherever the owner points it next.
  const [sure, setSure] = useConfirmed(shown);
  const [leadsTo, confirm] = useState<string>();
  const { git } = folder.found.value ?? {};
  const confirmed = sure && leadsTo === git;
  const off = tooLong("The message", text, LONGEST_MESSAGE) ?? (!text ? "Write your message first."
    : !account ? "Choose an account first."
    : notReady(account) ?? payer.off
    // What was sent once is asked for again as it was, wherever the folder stands by now.
    ?? (told ? undefined : notFound(folder, confirmed)));
  return (
    <section aria-label="Your first message" className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-3">
      <fieldset disabled={change.busy || unsure} className="grid w-full grid-cols-[minmax(0,1fr)] justify-items-start gap-3">
        <label htmlFor="new-thread" className="font-semibold">What do you want to think over?</label>
        <Textarea id="new-thread" rows={5} value={draft.text} onChange={(event) => set({ text: event.target.value })} />
        {!demo && <FolderField typed={told ? told.folder ?? "" : draft.folder ?? ""} told={told} unsure={unsure} account={account} folder={folder} onType={(folder) => set({ folder })} confirmed={confirmed} mayConfirm={!shown.changed.length}
          onConfirm={(yes) => { setSure(yes); confirm(git); }} />}
        <Pays group="new-thread" accounts={accounts} payer={paying} pick={(id) => set({ account: id !== before?.accountId ? id : undefined })} />
      </fieldset>
      {account && <RunsAs account={account} />}
      {account && <Through account={account} who="thread" />}
      {account && <Limit account={account} />}
      {account && <Kept account={account} />}
      {account && <AskAgain key={account.id} account={account} useful={Boolean(account.asking) && !account.needsRestart} />}
      {unsure && <Unsure at={paths.threads} what="thread" where="the threads" />}
      <Act look="go" change={change} shown={shown} off={off} {...askingFirst(account)} {...((told ? told.folder : folder.path) && { ...COPYING, about: FOLDER_SAYS })} onAct={(was) => {
        const by = payer.of(was.payer);
        if (!by) return;
        const { path, git, commit } = was.folder ?? {};
        const reads = path !== undefined && git !== undefined && commit !== undefined && { folder: path, git, commit };
        const now = told ?? { text, ...chosenAccount(by), ...payer.more, ...reads };
        tell(now);
        void change.send<Thread, StartThread>(paths.threads, now, {
          say: "The agent has started and gets your message", sent: "new-thread", copies: now.folder !== undefined, done: () => { tell(undefined); choosing.drop(); }, refused: () => tell(undefined), next: ({ id }) => go(href(["threads", id])),
        });
      }}>{account?.limit ? <>Try anyway with <Inert text={account.name} /></> : "Send and start"}</Act>
    </section>
  );
}

export const theAgent = ({ id, status, run, needsReview }: Thread): Partner =>
  ({ is: "agent", talk: paths.read.threadTalk(id), answers: paths.read.thread(id), log: paths.read.threadLog(id), atWork: status === "working", run, needsReview });

export function ThreadPage({ id }: { id: string }) {
  const [thread, talk] = [useRead(paths.read.thread(id)), useRead(paths.read.threadTalk(id))];
  const accounts = useAccounts().value;
  return (
    <WaitPage of={together({ thread, talk })} name="thread">
      {({ thread, talk }) => (
        <div className={PAGE}>
          <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-1">
            <p className="text-sm"><a className="text-primary" href={href(["threads"])}>Threads</a></p>
            <Title name={thread.begins} className={HEADING}><span className="line-clamp-3"><Inert text={thread.begins} /></span></Title>
            <Now thread={thread} accounts={accounts} />
          </div>
          <Messages key={id} to={theAgent(thread)} talk={talk} accounts={accounts} />
          <Seen key={`seen ${id}`} thread={thread} talk={talk} />
          <Reply thread={thread} talk={talk} accounts={accounts} />
          <End ready={accounts !== undefined} />
        </div>
      )}
    </WaitPage>
  );
}

function Now({ thread, accounts }: { thread: Thread; accounts: Account[] | undefined }) {
  const { id, status, run, reads } = thread;
  const model = modelWord(run);
  return (
    <>
      <p className="text-muted-foreground">
        {status === "working" ? <><span className="font-semibold text-working">At work</span> on</> : "Not at work. Last on"} <Inert text={accountName(accounts, run.accountId)} />.{model && <> <Inert text={model} />.</>}
      </p>
      {reads && <Reads reads={reads} />}
      <Became thread={thread} />
      {status === "working" && <StopIt key={run.generation} id={id} generation={run.generation} />}
      {status !== "working" && <Away thread={thread} />}
      <More title="The log of its runs">{() => <Log path={paths.read.threadLog(id)} run={run} />}</More>
    </>
  );
}

/** Not while an agent is at work: its answer would only bring the thread back. */
function Away({ thread: { id, newest, away } }: { thread: Thread }) {
  const change = useChange();
  const shown = useShown({ tap: { newest, away: away === undefined } }, {
    // Only the owner puts it away or takes it back, so that is no news to them, and an answer at the end of the page asks for
    // no word up here: this starts nothing, and one tap undoes it. But a message that brings the thread back turns the button around.
    tap: (was, now) => (!was.away && now.away && was.newest !== now.newest ? "the thread, which has a new message and is back" : undefined),
  });
  return (
    <>
      {away !== undefined && <p>You put this thread away at <When at={away} />. It asks for nothing, and the next message brings it back.</p>}
      <Act look="plain" change={change} shown={shown} onAct={(was) =>
        void change.send<Thread, PutAway>(`${paths.thread(id)}/away`, was.tap, { say: was.tap.away ? "Put away. You find it at the end of all threads" : "The thread is back", shows: paths.read.thread(id), focus: "title" })}>{away === undefined ? "Put away" : "Take it back"}</Act>
    </>
  );
}

/** Is only there while this run is at work, so the first tap always stops it: no earlier run is left to have changed. */
function StopIt({ id, generation }: { id: string; generation: number }) {
  const change = useChange();
  const shown = useShown({ generation }, { generation: "which run this is" });
  return (
    <Act look="stop" change={change} shown={shown} onAct={(was) =>
      void change.send<Thread, Stop>(`${paths.thread(id)}/stop`, was, { say: "The agent was stopped", shows: paths.read.thread(id), focus: "title" })}>Stop the agent</Act>
  );
}

/**
 * Stands below the last message. Once that is on screen, the owner has had it in front of them, and the Host keeps that
 * for all their devices. A page in the background shows nothing. What comes later is not on screen yet, so it does not count.
 * It says so once for each message, because the Host tells every open page, and also if the Host refuses. One that comes
 * while the last word is on its way waits for that to end.
 */
function Seen({ thread: { id, unread }, talk }: { thread: Thread; talk: ThreadMessage[] }) {
  const host = useHost();
  const { online } = useStatus();
  const mark = useRef<HTMLDivElement>(null);
  const said = useRef(0);
  const at = `${paths.thread(id)}/seen`;
  const sending = useSending(at);
  const newest = talk.at(-1)?.n;
  useEffect(() => {
    if (!unread || !online || sending || newest === undefined || newest <= said.current) return undefined;
    const look = new IntersectionObserver((all) => {
      if (document.hidden || !all.some((one) => one.isIntersecting)) return;
      stop();
      const before = said.current;
      said.current = newest;
      void host.change<Thread, SeeThread>(at, { newest }, paths.read.thread(id)).then(({ kind }) => {
        // Orchard never heard it, or nobody knows. It is said again once Orchard is back.
        if (kind === "ignored" || kind === "unknown") said.current = before;
      });
    });
    // It looks again when the owner comes back to this tab.
    const again = () => { look.disconnect(); if (!document.hidden) look.observe(mark.current!); };
    const stop = () => { look.disconnect(); document.removeEventListener("visibilitychange", again); };
    document.addEventListener("visibilitychange", again);
    again();
    return stop;
  }, [host, id, at, unread, online, sending, newest]);
  return <div ref={mark} className="h-px" />;
}

const FIELD = "in-thread";

function Reply({ thread, talk, accounts }: { thread: Thread; talk: ThreadMessage[]; accounts: Account[] | undefined }) {
  const { id, run, status, isEnding } = thread;
  const key = `thread ${id}`;
  const written = useWritten(key);
  const [picked, pick] = useDraft<string>(`${key} account`);
  const change = useChange(undefined, true);
  const to = theAgent(thread);
  const paying = usePayer({
    about: `${key} ${run.generation}`, accounts, picked: written.told?.accountId ?? picked, before: run, reader: status === "working" ? run.accountId : undefined,
  });
  const done = () => { pick(undefined); paying.choosing.drop(); };
  return (
    <Write to={to} talk={talk} written={written} change={change} id={FIELD} label="Write back" done={done}>
      <Send to={to} talk={talk} payer={paying.payer} written={written} focus={FIELD} change={change}
        off={isEnding ? "Orchard still cleans up after the last run. That takes a moment." : undefined}
        reads={thread.reads && FOLDER_SAYS} done={done}>
        <fieldset disabled={change.busy || written.told !== undefined} className="grid w-full grid-cols-[minmax(0,1fr)] justify-items-start gap-3">
          {thread.reads && <p id={FOLDER_SAYS}>It reads <code className="wrap-anywhere"><Inert text={thread.reads.folder} /></code> again: the last commit of whichever branch is checked out there by then. <Goes account={paying.payer.account} /></p>}
          <Pays group={key} accounts={accounts} payer={paying} pick={(account) => pick(account === run.accountId ? undefined : account)} />
        </fieldset>
      </Send>
    </Write>
  );
}

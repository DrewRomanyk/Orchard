import { cn } from "cn";
import { useEffect, useRef, useState } from "react";
import { LONGEST_MESSAGE } from "../api/generated.ts";
import { together } from "../api/host.ts";
import * as paths from "../api/paths.ts";
import type { Account, PutAway, SeeThread, StartThread, Thread, ThreadMessage } from "../api/types.ts";
import { Button, buttonVariants } from "../components/button.tsx";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "../components/dialog.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLink, DropdownMenuTrigger } from "../components/dropdown-menu.tsx";
import { Dots, Outside, Plus } from "../components/icons.tsx";
import { BarEnd } from "../frame/Bar.tsx";
import { ThreadGlyph } from "../frame/Glyph.tsx";
import { PanelTitle } from "../frame/SidePanel.tsx";
import { CLEANS_UP, Composer, Field, Known, notesOf, ROUND, SEND, Tool, useWritten, type Answers } from "../talk/Composer.tsx";
import { Conversation } from "../talk/Conversation.tsx";
import { Inert, OneLine } from "../text/Text.tsx";
import { arrive } from "../ui/focus.ts";
import { Act, More, Place, Title, Unsure, Wait, WaitPage, When } from "../ui/parts.tsx";
import { go, href } from "../ui/route.ts";
import { useConfirmed, useShown } from "../ui/shown.ts";
import { useChange, useDemo, useDraft, useHost, useRead, useSending, useStatus, useUnsure } from "../ui/use.ts";
import { threadWord, tooLong } from "../ui/words.ts";
import { NotListed } from "./AgentLine.tsx";
import { askingFirst } from "./AskAgain.tsx";
import { chosenAccount, notReady } from "./facts.ts";
import { COPYING, FOLDER_SAYS, FolderField, folderChanged, Goes, notFound, Reads, useFolder } from "./Folder.tsx";
import { Became } from "./HandOver.tsx";
import { useAccounts } from "./Limit.tsx";
import { ModelPicker } from "./ModelPicker.tsx";
import { type Paying, Pays, usePayer } from "./Payer.tsx";

// Where the owner thinks something over with an agent, before it is a task. See docs/decisions/017-threads.md.

const PAGE = "mx-auto grid w-full max-w-[calc(var(--col-reading)+2*var(--gutter))] grid-cols-[minmax(0,1fr)] content-start gap-5 px-(--gutter) pt-4 pb-16 font-sans text-base sm:pt-7";
const HEADING = "font-sans text-xl font-bold tracking-normal";
/** As high as the window, so that the field stands at its end. */
export const TALK = "mx-auto flex w-full grow max-w-[calc(var(--col-reading)+2*var(--gutter))] flex-col bg-background px-(--gutter) pt-4 font-sans text-base sm:pt-7";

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

/** What the owner began to write, and what the agent may read. */
interface Draft { text: string; folder?: string }

export function NewThreadPage() {
  const threads = useRead(paths.read.threads);
  return (
    <div className={PAGE}>
      <Title name="New thread" focus={false} className="sr-only">New thread</Title>
      <Wait of={threads} what="your last thread">{([last]) => <Begin last={last} />}</Wait>
    </div>
  );
}

function Begin({ last }: { last: Thread | undefined }) {
  const [draft = { text: "" }, keep] = useDraft<Draft>("new-thread");
  const accounts = useAccounts().value;
  const change = useChange(undefined, true);
  const tap = useRef<HTMLButtonElement>(null);
  const unsure = useUnsure(paths.threads);
  const sending = useSending(paths.threads);
  // What was sent, as long as nobody knows what became of it. Only the very same is safe to repeat: anything else would be a second thread.
  const [told, tell] = useDraft<Omit<StartThread, "requestId">>("new-thread sent");
  const over = told !== undefined && !unsure && !sending;
  useEffect(() => { if (over) tell(undefined); }, [over, tell]);
  useEffect(() => { arrive(document.getElementById("new-thread")); }, []);
  const set = (more: Partial<Draft>) => {
    const next = { ...draft, ...more };
    keep(next.text || next.folder ? next : undefined);
  };
  const demo = useDemo();
  const folder = useFolder(draft.folder ?? "");
  // Whoever began a thread before goes on with the same account. The first time, the owner has to choose. It is the thread that
  // was the last one when they came here: one that is newer by now changes nothing under them.
  const [first] = useState(() => last && { accountId: last.run.accountId, asks: last.run.asks });
  const paying = usePayer({ about: "new-thread", accounts, before: first, told });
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
    : !account ? "Choose who answers first."
    : notReady(account) ?? payer.off
    // What was sent once is asked for again as it was, wherever the folder stands by now.
    ?? (told ? undefined : notFound(folder, confirmed)));
  const closed = change.busy || unsure;
  const tries = Boolean(text && account?.limit);
  const reading = (told ?? draft).folder ?? "";
  return (
    <section aria-label="Your first message" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <Field id="new-thread" label="What do you want to think over?" placeholder="Think something over with an agent…" busy={closed} tap={tap} written={{ text: draft.text, told: undefined, set: (text = "") => set({ text }) }}
        tools={<ThreadTool accounts={accounts} of={paying} sent={told !== undefined} disabled={closed} />}>
        <Act look="go" {...(tries ? { size: "sm" as const } : { className: ROUND })} button={tap} hush={!text} change={change} shown={shown} off={off} {...askingFirst(account)} {...((told ? told.folder : folder.path) && COPYING)} about={[notesOf("new-thread", account), reading && FOLDER_SAYS].filter(Boolean).join(" ")} onAct={(was) => {
          const by = payer.of(was.payer);
          if (!by) return;
          const { path, git, commit } = was.folder ?? {};
          const reads = path !== undefined && git !== undefined && commit !== undefined && { folder: path, git, commit };
          const now = told ?? { text, ...chosenAccount(by), ...payer.more?.(was.payer), ...reads };
          tell(now);
          void change.send<Thread, StartThread>(paths.threads, now, {
            say: "The agent has started and gets your message", sent: "new-thread", copies: now.folder !== undefined, done: () => { tell(undefined); choosing.drop(); }, refused: () => tell(undefined), next: ({ id }) => go(href(["threads", id])),
          });
        }}>{tries ? "Try anyway" : SEND}</Act>
      </Field>
      {unsure && <Unsure at={paths.threads} what="thread" where="the threads" />}
      {!demo && (
        <fieldset disabled={closed}>
          <FolderField typed={reading} told={told} unsure={unsure} account={account} folder={folder} onType={(folder) => set({ folder })} confirmed={confirmed} mayConfirm={!shown.changed.length}
            onConfirm={(yes) => { setSure(yes); confirm(git); }} />
        </fieldset>
      )}
    </section>
  );
}

/** Who answers in a thread. The owner can choose another account, model or effort for each message. */
function ThreadTool({ accounts, of: { payer: { account }, choosing, agent }, sent, disabled }: { accounts: Account[] | undefined; of: Paying; /** It is out already, or goes out again as it was. So the tap adds no model. */ sent: boolean; disabled: boolean }) {
  if (!accounts) return <span>The accounts have not loaded.</span>;
  if (!accounts.length) return <span>No agent tool was found. Look at <a className="text-primary" href={href(["accounts"])}>Agents and plans</a>.</span>;
  return (
    <Tool account={account}>
      <ModelPicker quiet setting={sent} called="Who answers" none="Choose who answers" accounts={accounts} chosen={agent} onPick={choosing.pick} whyNot={notReady} disabled={disabled}>
        {account && <><Pays account={account} /><Known account={account} who="thread" /></>}
      </ModelPicker>
      {account && <NotListed brief account={account} asks={agent?.asks} />}
    </Tool>
  );
}

export const theAgent = ({ id, status, run }: Thread): Answers => ({
  is: "agent", talk: paths.read.threadTalk(id), answers: paths.read.thread(id), log: paths.read.threadLog(id), atWork: status === "working", run,
  stop: { path: `${paths.thread(id)}/stop`, shows: paths.read.thread(id) },
});

export function ThreadPage({ id }: { id: string }) {
  const [thread, talk] = [useRead(paths.read.thread(id)), useRead(paths.read.threadTalk(id))];
  const accounts = useAccounts().value;
  return (
    <WaitPage of={together({ thread, talk })} name="thread">
      {({ thread, talk }) => (
        <div className={TALK}>
          <Title name={thread.begins} focus={false} className="sr-only"><Inert text={thread.begins} /></Title>
          <Menu thread={thread} accounts={accounts} />
          <Place id="thread-menu" />
          <Became thread={thread} />
          <Conversation to={theAgent(thread)} talk={talk} accounts={accounts} foot={<Reply thread={thread} talk={talk} accounts={accounts} />} />
          <Seen key={`seen ${id}`} thread={thread} talk={talk} />
        </div>
      )}
    </WaitPage>
  );
}

/** The same conversation beside another page, such as the task that came out of it. */
export function ThreadPanel({ id }: { id: string }) {
  const [thread, talk] = [useRead(paths.read.thread(id)), useRead(paths.read.threadTalk(id))];
  const accounts = useAccounts().value;
  return (
    <WaitPage of={together({ thread, talk })} name="thread">
      {({ thread, talk }) => (
        <div className="flex grow flex-col">
          <PanelTitle name={thread.begins} end={<a href={href(["threads", id])} aria-label="Open thread" title="Open thread" className="-my-2 grid size-8 shrink-0 place-items-center rounded-md text-foreground hover:bg-hover touch:size-touch"><Outside className="size-4" /></a>}><Inert text={thread.begins} /></PanelTitle>
          <div className="mx-auto flex w-full max-w-[calc(var(--col-reading)+2rem)] flex-1 flex-col px-4 pt-3">
            <Conversation to={theAgent(thread)} talk={talk} accounts={accounts} foot={<Reply thread={thread} talk={talk} accounts={accounts} />} />
            <Seen key={`seen ${id}`} thread={thread} talk={talk} />
          </div>
        </div>
      )}
    </WaitPage>
  );
}

/** What one does often stands beside the menu, and what one needs now and then in it. */
function Menu({ thread, accounts }: { thread: Thread; accounts: Account[] | undefined }) {
  const { id, newest, away, status, reads } = thread;
  const [log, open] = useState(false);
  const toTask = href(["threads", id, "task"]);
  const change = useChange("thread-menu");
  const shown = useShown({ tap: { newest, away: away === undefined } }, {
    // Only the owner puts it away or takes it back, so that is no news to them, and this starts nothing. But a message that brings
    // the thread back turns the row around.
    tap: (was, now) => (!was.away && now.away && was.newest !== now.newest ? "the thread, which has a new message and is back" : undefined),
  });
  const put = () => {
    if (!shown.facts || shown.changed.length) return;
    const { tap } = shown.facts;
    void change.send<Thread, PutAway>(`${paths.thread(id)}/away`, tap, { say: tap.away ? "Put away. You find it at the end of all threads" : "The thread is back", shows: paths.read.thread(id), focus: FIELD });
  };
  return (
    <>
      <BarEnd>
        <a href={toTask} className={cn(buttonVariants({ variant: "outline" }), "min-h-7.5 border-border text-foreground no-underline max-sm:hidden")}>Turn into a task</a>
        <DropdownMenu onOpenChange={(open) => { if (open) shown.read(shown.round); }}>
          <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label="More about this thread" />}><Dots /></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {/* A phone has no room for the button. */}
            <DropdownMenuLink className="hidden max-sm:flex" href={toTask}>Turn into a task</DropdownMenuLink>
            {/* Not while an agent is at work: its answer would only bring the thread back. */}
            {status !== "working" && <DropdownMenuItem disabled={change.busy} onClick={put}>{away === undefined ? "Put away" : "Take it back"}</DropdownMenuItem>}
            <DropdownMenuItem onClick={() => open(true)}>The log of its runs</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </BarEnd>
      <Dialog open={log} onOpenChange={open}>
        <DialogContent className="max-w-3xl">
          <DialogHeader><DialogTitle>The log of its runs</DialogTitle></DialogHeader>
          {reads && <Reads reads={reads} />}
          <Conversation to={{ is: "worker", log: paths.read.threadLog(id), atWork: status === "working", run: thread.run }} accounts={accounts} opened />
        </DialogContent>
      </Dialog>
    </>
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
  const { id, run, status, isEnding, reads, away } = thread;
  const key = `thread ${id}`;
  const written = useWritten(key);
  const change = useChange(undefined, true);
  const works = status === "working";
  const paying = usePayer({
    about: key, accounts, before: run, reader: works ? run.accountId : undefined, told: written.told?.accountId === undefined ? undefined : { accountId: written.told.accountId, ...(written.told.asks && { asks: written.told.asks }) },
  });
  // An agent at work gets the words without the choice, which stays for the next one.
  const starts = written.told ? !written.told.working : !works;
  useEffect(() => { arrive(document.getElementById(FIELD)); }, [id]);
  return (
    <Composer to={theAgent(thread)} talk={talk} written={written} id={FIELD} label="Write back" placeholder="Write to the agent…" change={change} payer={paying.payer}
      off={isEnding ? CLEANS_UP : undefined} reads={reads && FOLDER_SAYS} {...(starts && { done: paying.choosing.drop })}
      tools={<>
        <ThreadTool accounts={accounts} of={paying} sent={works || written.told !== undefined} disabled={works || change.busy || written.told !== undefined} />
        {reads && <span id={FOLDER_SAYS} title="The last commit of whichever branch is checked out there">Reads <code className="wrap-anywhere"><Inert text={reads.folder} /></code><span className="sr-only">. <Goes account={paying.payer.account} /></span></span>}
        {away !== undefined && <span>Put away. A message brings it back.</span>}
      </>} />
  );
}

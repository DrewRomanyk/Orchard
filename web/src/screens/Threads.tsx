import { cn } from "cn";
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { LONGEST_MESSAGE } from "../api/generated.ts";
import { together } from "../api/host.ts";
import * as paths from "../api/paths.ts";
import type { Account, PutAway, SeeThread, StartThread, Thread, ThreadMessage } from "../api/types.ts";
import { Button, buttonVariants } from "../components/button.tsx";
import { Calendar } from "../components/calendar.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "../components/dropdown-menu.tsx";
import { Again, ChevronDown, ChevronRight, Dots, Outside, Settled, Snoozed, ToTask } from "../components/icons.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../components/popover.tsx";
import { BarEnd } from "../frame/Bar.tsx";
import { afterMenu, PanelLink, PanelTitle } from "../frame/SidePanel.tsx";
import { CLEANS_UP, Composer, Field, Known, notesOf, ROUND, SEND, Tool, useWritten, type Answers } from "../talk/Composer.tsx";
import { Conversation } from "../talk/Conversation.tsx";
import { Inert } from "../text/Text.tsx";
import { arriveToWrite, onTab } from "../ui/focus.ts";
import { beganBefore, beganOn, SETTLES } from "../ui/moved.ts";
import { Act, Place, Title, Unsure, Wait, WaitPage, When } from "../ui/parts.tsx";
import { go, href } from "../ui/route.ts";
import { useClock, useSettings } from "../ui/settings.ts";
import { useConfirmed, useShown } from "../ui/shown.ts";
import { lastDay, laterFrom, MORNING, timeOn, TIMES } from "../ui/snooze.ts";
import { VoiceContext, useChange, useDemo, useDraft, useHost, useRead, useSending, useStatus, useUnsure } from "../ui/use.ts";
import { accountName, clockOnly, isGoingOn, tooLong } from "../ui/words.ts";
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
/** As high as the window, so that the field stands at its end. */
const TALK = "mx-auto flex w-full grow max-w-[calc(var(--col-reading)+2*var(--gutter))] flex-col bg-background px-(--gutter) pt-4 font-sans text-base sm:pt-7";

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
  useEffect(() => arriveToWrite("new-thread"), []);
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
  stop: { path: `${paths.thread(id)}/stop`, shows: paths.read.thread(id) }, rewords: { path: `${paths.read.threadTalk(id)}/change`, shows: paths.read.thread(id), longest: LONGEST_MESSAGE },
});

export function ThreadPage({ id }: { id: string }) {
  const [thread, talk] = [useRead(paths.read.thread(id)), useRead(paths.read.threadTalk(id))];
  const accounts = useAccounts().value;
  return (
    <WaitPage of={together({ thread, talk })} name="thread">
      {({ thread, talk }) => (
        <div className={TALK}>
          <Title name={thread.begins} focus={false} className="sr-only"><Inert text={thread.begins} /></Title>
          <Tools thread={thread} newest={talk.at(-1)?.n ?? thread.newest} />
          <Place id="thread-tools" />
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

/** Every line of what its agent did, beside the thread. */
export function LogPanel({ id }: { id: string }) {
  const accounts = useAccounts().value;
  return (
    <WaitPage of={useRead(paths.read.thread(id))} name="thread">
      {({ status, run, reads, begins }) => (
        <>
          <PanelTitle name={`The log of its runs: ${begins}`}>The log of its runs</PanelTitle>
          <div className="mx-auto grid w-full max-w-232 grid-cols-[minmax(0,1fr)] gap-4 px-4 pt-4 pb-10">
            {reads && <Reads reads={reads} />}
            <Conversation to={{ is: "worker", log: paths.read.threadLog(id), atWork: status === "working", run }} accounts={accounts} opened />
          </div>
        </>
      )}
    </WaitPage>
  );
}

/** On a small screen, and beside a panel, only its sign. */
const WORDS = "@max-3xl/bar:sr-only";
const SIZE = "min-h-8 no-underline @max-3xl/bar:w-8 @max-3xl/bar:px-0 touch:min-w-touch";
const IN_BAR = `${SIZE} border-border text-foreground`;
/** While its panel is open, it is not what comes next any more. */
const TURN = "aria-[current]:border-border aria-[current]:bg-hover aria-[current]:text-foreground";
/** With very large letters the title needs the room of these signs, and the menu has them. */
const ROOM = "max-[20rem]:hidden";
const IN_MENU = "hidden max-[20rem]:flex";
const RESTS_NOT = "threads-at-work";
export const AT_WORK = "Not while an agent is at work";

/** What the owner does with the thread as a whole. */
function Tools({ thread, newest }: { thread: Thread; newest: number }) {
  const { id, status, place } = thread;
  const [snoozing, snooze] = useState(false);
  const [sign, menu] = [useRef<HTMLButtonElement>(null), useRef<HTMLButtonElement>(null)];
  const { busy, put } = usePutAway(thread, newest, "thread-tools");
  // Its answer would only bring the thread back.
  const works = status === "working" || isGoingOn(thread.run);
  const settled = place === "settled";
  const settle = settled ? "Take it back" : "Settle";
  const snoozes = place === "snoozed" ? "Snoozed" : "Snooze";
  const why = works ? { "aria-describedby": RESTS_NOT, title: AT_WORK } : {};
  const turn = `turn.${id}`;
  return (
    <>
      <BarEnd>
        {works && <span id={RESTS_NOT} hidden>Not while an agent is at work: its answer would bring the thread back.</span>}
        <Popover open={snoozing} onOpenChange={(open) => snooze(open)}>
          <PopoverTrigger ref={sign} render={<Button variant="outline" className={cn(IN_BAR, ROOM)} disabled={works || busy} focusableWhenDisabled {...why} />}><Snoozed /><span className={WORDS}>{snoozes}</span></PopoverTrigger>
          <PopoverContent align="end" anchor={() => (sign.current?.checkVisibility() ? sign : menu).current} finalFocus={() => (sign.current?.checkVisibility() ? sign : menu).current} aria-label="Snooze" className="w-72 p-1.5">
            <Until thread={id} place={place} until={thread.until} put={(on, until) => { if (put(on, until !== undefined, until)) snooze(false); }} />
          </PopoverContent>
        </Popover>
        <Button variant="outline" className={cn(IN_BAR, ROOM)} disabled={works || busy} focusableWhenDisabled {...why} onKeyDown={notHeld} onClick={({ currentTarget }) => put(currentTarget, !settled)}>{settled ? <Again /> : <Settled />}<span className={WORDS}>{settle}</span></Button>
        <PanelLink panel={turn} className={cn(buttonVariants(), SIZE, TURN, ROOM)}><ToTask /><span className={WORDS}>Turn into a task</span></PanelLink>
        <DropdownMenu>
          <DropdownMenuTrigger ref={menu} id="more-thread" render={<Button variant="ghost" size="icon" aria-label="More about this thread" />}><Dots /></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem className={IN_MENU} disabled={works || busy} onClick={() => snooze(true)}>{snoozes}…</DropdownMenuItem>
            <DropdownMenuItem className={IN_MENU} disabled={works || busy} onClick={() => put(undefined, !settled)}>{settle}</DropdownMenuItem>
            <DropdownMenuItem className={IN_MENU} onClick={() => afterMenu(turn)}>Turn into a task</DropdownMenuItem>
            <DropdownMenuItem onClick={() => afterMenu(`log.${id}`)}>The log of its runs</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </BarEnd>
    </>
  );
}

/** Enter that is still held down was meant for whatever had the focus before, or for what this button did before. */
const notHeld = (event: KeyboardEvent) => { if (event.repeat && event.key === "Enter") event.preventDefault(); };

/** So long something has to stand on the page before a tap can be meant for it too. */
const STOOD = 1000;

/**
 * Settles the thread, snoozes it until a time, or takes it back. "Settle" becomes "Take it back" at the same place, also under a
 * finger, if that happened elsewhere, and between the two taps of a double tap. So a tap does nothing that began before the
 * thread stood as it does now, right after it, or on another button. `near` is where a refusal belongs, and `now` is where the
 * page shows that the thread is, and until when.
 */
export function usePutAway({ id, status, run: { generation }, ...thread }: Thread, newest: number, near?: string, { place, until: ends }: Pick<Thread, "place" | "until"> = thread) {
  const change = useChange(near);
  const at = `${paths.thread(id)}/away`;
  // The menu and the page of a thread can both send, and the Host's client drops the second one without a word.
  const sending = useSending(at);
  const { troubles } = useContext(VoiceContext);
  const clock = useClock();
  const working = status === "working";
  // The Host refuses an older one, so nothing that has just come in goes out of sight with a tap that was meant before it. A
  // run can also end without a message, and that is news too.
  const [stood, stands] = useState({ newest, generation, working });
  useEffect(() => {
    const timer = setTimeout(() => stands({ newest, generation, working }), STOOD);
    return () => clearTimeout(timer);
  }, [newest, generation, working]);
  const from = useRef<number>(undefined);
  const said = useRef(false);
  useLayoutEffect(() => {
    // Nobody aims at anything else where nothing was before.
    from.current = performance.now() + (from.current === undefined ? 0 : SETTLES);
    said.current = false;
  }, [id, place, ends, newest, generation, working]);
  /** Whether it was sent. A row of the menu names no button, because the menu asks where the tap began, and lets a mouse slide there from its own button. */
  const put = (on: Element | undefined, away: boolean, until?: Date) => {
    if (beganBefore(from.current!) || on && !beganOn(on)) {
      // In a choice of a time that stands above its button the words move the rows as they come.
      if (!said.current && on?.closest("[data-slot=popover-content]")) {
        said.current = true;
        from.current = performance.now() + SETTLES;
      }
      troubles.set({ text: "The thread had just changed, so nothing was sent.", places: [untilPlace(id), ...(near !== undefined ? [near] : [])], focus: false, at: paths.thread(id) });
      return false;
    }
    const say = !away ? "The thread is back" : until ? `Snoozed. It comes back at ${clock(until)}, or with the next answer` : "Settled. It comes back with the next message";
    void change.send<Thread, PutAway>(at, { ...stood, away, ...(until && { until: until.getTime() }) }, { say, shows: paths.read.thread(id) });
    return true;
  };
  return { busy: change.busy || sending, put };
}

/** Opens a long menu where its choice is, and not at midnight. */
function showIt(row: HTMLElement | null) {
  requestAnimationFrame(() => {
    const menu = row?.closest("[role=menu]");
    if (row && menu) menu.scrollTop += row.getBoundingClientRect().top - menu.getBoundingClientRect().top - (menu.clientHeight - row.offsetHeight) / 2;
  });
}

/** Two threads can each say something, and a choice shows only what is about its own. */
const untilPlace = (thread: string) => `thread-until.${thread}`;

/** Until when. Without a time it is back now. */
export function Until({ thread, place, until, put }: { thread: string; place: Thread["place"]; until: string | undefined; put: (on: Element, until?: Date) => void }) {
  const host = useHost();
  const clock = useClock();
  const { hours } = useSettings();
  const timeName = (at: Date) => clockOnly(at, hours);
  // What the Host takes for now, in the time zone of this device.
  const now = () => new Date(host.time() ?? Date.now());
  const [later] = useState(() => laterFrom(now()));
  const [other, choose] = useState(false);
  const [day, setDay] = useState(later[later.length - 2]!.at);
  const [minutes, setMinutes] = useState(MORNING * 60);
  const [tried, setTried] = useState(false);
  const chosen = timeOn(day, minutes);
  const over = chosen <= now();
  const id = useId();
  return (
    // The words of a refusal stay in sight also where the choice has no room to grow.
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1 [&>.trouble]:sticky [&>.trouble]:bottom-0 [&>.trouble]:z-1" onKeyDown={notHeld}>
      {place === "snoozed" && until !== undefined && <p className="px-2 pt-1 text-sm text-muted-foreground">Snoozed until <When at={until} />.</p>}
      {place !== "yours" && <Button variant="ghost" className={ONE} onClick={({ currentTarget }) => put(currentTarget)}>Take it back now</Button>}
      {later.map(({ name, at }) => <Button key={name} variant="ghost" className={ONE} onClick={({ currentTarget }) => put(currentTarget, at)}>{name}<span className="ml-auto text-sm text-muted-foreground"><span className="sr-only">, </span>{clock(at)}</span></Button>)}
      <Button variant="ghost" className={ONE} aria-expanded={other} aria-controls={other ? id : undefined} onClick={() => choose(!other)}>Another day or time<ChevronRight className={cn("ml-auto size-4 text-muted-foreground", other && "rotate-90")} /></Button>
      {other && (
        <div id={id} className="grid grid-cols-[minmax(0,1fr)] gap-2 border-t border-border px-2 pt-2 pb-1">
          <Calendar value={day} first={now()} last={lastDay(now())} onChange={setDay} />
          <div className="flex items-center gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger aria-label={`Time: ${timeName(chosen)}`} render={<Button variant="outline" className="flex-1 justify-between border-input font-normal" />}>{timeName(chosen)}<ChevronDown /></DropdownMenuTrigger>
              <DropdownMenuContent className="max-h-60">
                <DropdownMenuRadioGroup value={minutes} onValueChange={(next: number) => setMinutes(next)}>
                  {TIMES.map((one) => <DropdownMenuRadioItem key={one} value={one} ref={one === minutes ? showIt : undefined}>{timeName(timeOn(day, one))}</DropdownMenuRadioItem>)}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button aria-describedby={tried && over ? `${id}-wrong` : undefined} onClick={({ currentTarget }) => { setTried(true); if (!over) put(currentTarget, chosen); }}>Snooze</Button>
          </div>
          {tried && over && <p id={`${id}-wrong`} role="alert" className="text-sm text-destructive">This time is over already.</p>}
        </div>
      )}
      <Place id={untilPlace(thread)} />
    </div>
  );
}
const ONE = "min-h-8.5 w-full justify-start px-2 text-base font-normal";

/**
 * Stands below the last message. Once that is on screen, the owner has had it in front of them, and the Host keeps that
 * for all their devices, also that it is back from a snooze. It names the end of that snooze, because the word can arrive after
 * the owner set another one. A page in the background shows nothing. What comes later is not on screen yet, so it does not count.
 * It says so once for each message, because the Host tells every open page, and also if the Host refuses. One that comes
 * while the last word is on its way waits for that to end.
 */
function Seen({ thread: { id, unread, back }, talk }: { thread: Thread; talk: ThreadMessage[] }) {
  const host = useHost();
  const { online } = useStatus();
  const mark = useRef<HTMLDivElement>(null);
  const said = useRef<{ newest: number; back: string | undefined }>({ newest: 0, back: undefined });
  const at = `${paths.thread(id)}/seen`;
  const sending = useSending(at);
  const newest = talk.at(-1)?.n;
  useEffect(() => {
    if (!unread && back === undefined || !online || sending || newest === undefined || newest <= said.current.newest && back === said.current.back) return undefined;
    const look = new IntersectionObserver((all) => {
      if (document.hidden || !all.some((one) => one.isIntersecting)) return;
      stop();
      const before = said.current;
      said.current = { newest, back };
      void host.change<Thread, SeeThread>(at, { newest, ...(back !== undefined && { back }) }, paths.read.thread(id)).then(({ kind }) => {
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
  }, [host, id, at, unread, back, online, sending, newest]);
  return <div ref={mark} className="h-px" />;
}

/** Two threads can stand beside each other. */
const fieldOf = (thread: string) => `in-thread-${thread}`;

function Reply({ thread, talk, accounts }: { thread: Thread; talk: ThreadMessage[]; accounts: Account[] | undefined }) {
  const { id, run, status, isEnding, reads, place, until } = thread;
  const key = `thread ${id}`;
  const written = useWritten(key);
  const change = useChange(undefined, true);
  const works = status === "working";
  const paying = usePayer({
    about: key, accounts, before: run, reader: works ? run.accountId : undefined, told: written.told?.accountId === undefined ? undefined : { accountId: written.told.accountId, ...(written.told.asks && { asks: written.told.asks }) },
  });
  // An agent at work gets the words without the choice, which stays for the next one.
  const starts = written.told ? !written.told.working : !works;
  useEffect(() => { if (!onTab()) arriveToWrite(fieldOf(id)); }, [id]);
  return (
    <Composer to={theAgent(thread)} talk={talk} written={written} id={fieldOf(id)} label="Write back" placeholder="Write to the agent…" change={change} payer={paying.payer}
      off={isEnding ? CLEANS_UP : undefined} reads={reads && FOLDER_SAYS} {...(starts && { done: paying.choosing.drop })}
      tools={<>
        <ThreadTool accounts={accounts} of={paying} sent={works || written.told !== undefined} disabled={works || change.busy || written.told !== undefined} />
        {reads && <span id={FOLDER_SAYS} title="The last commit of whichever branch is checked out there">Reads <code className="wrap-anywhere"><Inert text={reads.folder} /></code><span className="sr-only">. <Goes account={paying.payer.account} /></span></span>}
        {!works && paying.payer.account && paying.payer.account.id !== run.accountId && <span>Until now: <Inert text={accountName(accounts, run.accountId)} />.</span>}
        {place === "settled" && <span>Settled. A message brings it back.</span>}
        {place === "snoozed" && until !== undefined && <span>Snoozed until <When at={until} />. A message brings it back before that.</span>}
      </>} />
  );
}

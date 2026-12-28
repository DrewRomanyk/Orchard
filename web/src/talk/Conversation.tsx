import { cn } from "cn";
import { Component, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import type { Read } from "../api/host.ts";
import * as paths from "../api/paths.ts";
import type { Account, Agent as Chosen, LeadMark, LeadMessage, LogLine, Run, ThreadMessage } from "../api/types.ts";
import { Button, buttonVariants } from "../components/button.tsx";
import { ArrowDown, ArrowRight, Terminal } from "../components/icons.tsx";
import { Glyph } from "../frame/Glyph.tsx";
import { statesOf } from "../frame/state.ts";
import { Commit } from "../screens/Folder.tsx";
import { Inert, LeadFace, OneLine } from "../text/Text.tsx";
import { When } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useHost, useRead } from "../ui/use.ts";
import { accountName, afterInterrupt, count, howItEnded, took } from "../ui/words.ts";
import { Fold } from "./Fold.tsx";
import { useFollow, whatScrolls } from "./follow.ts";
import { atBeginning, historyOf, prepend, withNewest } from "./history.ts";
import { aboutPlace } from "../screens/about.ts";
import { Agent } from "./Agent.tsx";
import { beside, inShort, isWaiting, named, reaches, read, rows, tally, within, type Did as Done, type Row } from "./steps.ts";
import { Became, LateWording, OUTDATED, Reword, type Rewords } from "./Own.tsx";
import { Chunks, Message, Opened, titleOf, Work } from "./Steps.tsx";
import { Time } from "./Time.tsx";

// What an agent and the owner wrote, with what the agent did in between: in a thread, with a project's Lead, and without a
// field as the log of a task's phase. See docs/decisions/017-threads.md.

/** A note to the worker of a task has an ID and no number. */
export type Line = (LeadMessage | ThreadMessage) & { id?: string; first?: string; outdated?: boolean };

/** With whom the owner writes, or whose log this is. */
export interface Partner {
  is: "Lead" | "agent" | "worker";
  /** Absent for a project without a Lead. */
  log?: Read<LogLine[]> | undefined;
  /** Absent for a worker, who answers with its work. */
  talk?: Read<Line[]>;
  /** Where the owner changes a message that nobody got yet. */
  rewords?: Rewords;
  atWork: boolean;
  run: Run | undefined;
  /** The runs before it, if the Host names them. */
  before?: Run[];
  /** `Run.generation` of the one that the page names somewhere else already, so that no agent stands there twice. After an earlier one it is named all the same. */
  namedElsewhere?: number | undefined;
  /** What comes after a run of a worker that ended without a result, in one sentence. */
  next?: string | undefined;
}

const NOTHING: LogLine[] = [];
const SILENT: Line[] = [];
/** So many lines are read without a tap. */
const BY_ITSELF = 5000;

/** The messages that are here, with a way to older ones. Those stay as they were read. */
function useHistory(path: Read<Line[]> | undefined, live: Line[]) {
  const host = useHost();
  // Both at once, or an older page that comes too late would still say that nothing stands before it.
  const [had, keep] = useState(() => historyOf(live));
  const { kept: all, begins } = useMemo(() => withNewest(had, live), [had, live]);
  useEffect(() => keep((before) => withNewest(before, live)), [live]);
  const older = async () => {
    const [first] = all;
    const page = path && first && await host.before(path, first.n);
    if (!page) return false;
    keep((before) => (before.kept[0]?.n === first.n ? { ...before, kept: prepend(before.kept, page), begins: atBeginning(page) } : before));
    return true;
  };
  // Only the newest messages say how they stand now. What an older one said may be over, so the page claims nothing about it.
  const said = useMemo(() => {
    const now = new Set(live);
    return all.map((one): Line => {
      if (now.has(one) || one.state === undefined) return one;
      const { fate, ...rest } = one;
      return { ...rest, state: "answered", ...(fate && ["read", "taken_back"].includes(fate.state) && { fate }) };
    });
  }, [all, live]);
  // Notes to a worker have no older ones, and one that is gone was taken back.
  return { all: path === undefined ? live : said, begins: begins || path === undefined, older };
}

/** `foot` is where the owner writes. `opened` shows at once what the newest run did. `fromTop` begins there and not at the end. */
export function Conversation({ to, talk = SILENT, accounts, project, opened = false, fromTop = opened, foot }: {
  to: Partner; talk?: Line[] | undefined; accounts: Account[] | undefined; project?: string | undefined; opened?: boolean; fromTop?: boolean; foot?: ReactNode;
}) {
  const host = useHost();
  const { log, run, atWork } = to;
  const loaded = useRead(log);
  // Without its log there is still the talk.
  const lines = loaded.value ?? NOTHING;
  const said = useHistory(to.talk, talk);
  const allLines = (lines[0]?.n ?? 1) === 1;
  const from = reaches(said.all, said.begins, lines, allLines);
  const { all, room } = useMemo(() => read(lines), [lines]);
  const names = useRef(new Map<string, string>());
  const list = useMemo(() => {
    const here = <T extends { at: string }>(some: T[]) => (from === undefined ? some : some.filter(({ at }) => at >= from));
    const marks = said.all.flatMap((one) => ("marks" in one ? one.marks : []));
    return named(rows(here(said.all), here(all), run, atWork, here(marks)), names.current);
  }, [said.all, all, from, run, atWork]);
  const turned = useMemo(() => turnsIn(list), [list]);
  const waiting = said.all.filter(isWaiting);
  // The very first message of a talk is what the agent works on, although it has not said so yet. Whatever else waits stands at
  // the end, right above the field, and at its own time once the agent has it.
  const [first] = waiting;
  const begins = to.is !== "worker" && first !== undefined && first === said.all[0] && !(list[0] && atOf(list[0]) < first.at) ? 1 : 0;
  const inLine = (some: Line[]) => some.map((one) => <Owner key={one.id ?? one.n} message={one} to={to} />);
  const last = list.at(-1);
  const held = all.some((one) => one.kind === "held" && one.run === run?.generation);
  const firstWho = list.find(({ kind }) => kind === "who");
  const lastWho = list.findLast(({ kind }) => kind === "who");

  const box = useRef<HTMLDivElement>(null);
  const under = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const { away, down } = useFollow(box, under, end, !fromTop);
  const older = async () => {
    const done = await Promise.all([
      // Only what stops the other one from being shown, or both at once at the very beginning.
      log !== undefined && !allLines && (said.begins || lines[0]!.at >= (said.all[0]?.at ?? "")) && host.older(log),
      !said.begins && (allLines || said.all[0]!.at >= lines[0]!.at) && said.older(),
    ]);
    return done.includes(true);
  };
  return (
    <>
      <div ref={box} className="flex-1 [overflow-anchor:none]">
        {!log || loaded.value || loaded.refusal ? (
          <>
            {from !== undefined && <Older key={`${lines[0]?.n} ${said.all[0]?.n}`} load={older} byItself={lines.length < BY_ITSELF} />}
            {loaded.refusal && <p className="note"><Inert text={loaded.refusal.message} /></p>}
            <div role="log" aria-label={to.is === "worker" ? "What the worker did" : `What you and the ${to.is} wrote`}>
              {inLine(waiting.slice(0, begins))}
              <Stays begins={`${lines[0]?.n} ${said.all[0]?.n}`} box={box} opensAt={fromTop && !to.talk ? "beginning" : "end"}>
                <Chunks all={list} keyOf={keyOf} tall="h-[150rem]">
                  {(row) => <OneRow row={row} to={to} accounts={accounts} project={project} opened={opened} newest={row === lastWho} before={turned.get(row.key)} alone={row === firstWho} held={held} />}
                </Chunks>
              </Stays>
              {atWork && <p aria-live="off" className="flex items-center gap-2 py-1.5 text-sm text-muted-foreground"><span className="text-working"><Glyph state="working" /></span><span className="truncate"><Working run={run} all={last?.kind === "work" && last.live ? last.all : undefined} /></span></p>}
              {!list.length && !atWork && !waiting.length && <p className="text-muted-foreground">Nothing yet.</p>}
              {inLine(waiting.slice(begins))}
              {to.rewords && <LateWording to={to.rewords} here={said.all.flatMap((one) => (one.fate && one.fate.state !== "taken_back" ? [one.first ?? one.id ?? `${one.n}`] : []))} />}
            </div>
            {room.length > 0 && (
              <Fold open={run?.ending === "failed" || run?.ending === "lost"} title={`What the program in the closed room printed (${allLines ? "" : "the last "}${count(room.length, "line")})`}>
                {() => <pre className="overflow-x-auto text-xs"><Inert text={room.map(({ text }) => text).join("\n")} /></pre>}
              </Fold>
            )}
          </>
        ) : <p className="quiet" aria-busy="true">Loading what was said…</p>}
      </div>
      <div ref={under} data-writes={foot ? true : undefined} className={foot ? "sticky bottom-0 z-1 -mx-1 grid grid-cols-[minmax(0,1fr)] gap-1 bg-background px-1 pt-2 pb-4" : "sticky bottom-[calc(var(--dock,0px)+1rem)] z-1 h-0"}>
        {away && <Button variant="outline" size="sm" className="absolute -top-9 left-1/2 -translate-x-1/2 rounded-lg bg-popover shadow-pop" onClick={down}><ArrowDown />Latest</Button>}
        {foot && <Beside all={all} to={to} />}
        {foot}
      </div>
      <div ref={end} className="scroll-mb-(--dock,0px)" />
    </>
  );
}

/** Where another account answers than before. */
function turnsIn(list: Row<Line>[]): Map<string, string> {
  const out = new Map<string, string>();
  let last: string | undefined;
  for (const row of list) {
    if (row.kind !== "who" || row.by === undefined) continue;
    if (last !== undefined && last !== row.by) out.set(row.key, last);
    last = row.by;
  }
  return out;
}

const keyOf = ({ key }: Row<Line>) => key;
const atOf = (row: Row<Line>): string => (row.kind === "owner" || row.kind === "answer" ? row.message.at : row.kind === "mark" ? row.mark.at : row.kind === "work" ? row.all[0]!.at : row.kind === "ended" ? "" : row.at);

/** What the owner looks at keeps its place when older rows come in above it. Only whoever is at the beginning of a log stays there. */
class Stays extends Component<{ begins: string; box: RefObject<HTMLElement | null>; opensAt: "beginning" | "end"; children: ReactNode }> {
  override getSnapshotBeforeUpdate(before: { begins: string }) {
    const { box, begins, opensAt } = this.props;
    if (before.begins === begins || opensAt === "beginning" && box.current!.getBoundingClientRect().top > 0) return null;
    const seen = [...box.current!.querySelectorAll("[data-row]")].map((one) => ({ one, key: one.getAttribute("data-row")!, top: one.getBoundingClientRect().top, bottom: one.getBoundingClientRect().bottom }))
      .filter(({ top, bottom }) => bottom > 0 && top < innerHeight);
    // What is older can come into an open row, between its title and what one reads there. So the innermost rows count first.
    const holds = ({ one }: { one: Element }) => seen.some((other) => other.one !== one && one.contains(other.one));
    // One that began above the window can grow there, so it counts only if no other one stays.
    const inOrder = (some: typeof seen) => [...some.filter(({ top }) => top >= 0), ...some.filter(({ top }) => top < 0).reverse()];
    return [...inOrder(seen.filter((row) => !holds(row))), ...inOrder(seen.filter(holds))];
  }
  override componentDidUpdate(_: unknown, __: unknown, seen: { key: string; top: number }[] | null) {
    for (const { key, top } of seen ?? []) {
      const row = this.props.box.current!.querySelector(`[data-row="${CSS.escape(key)}"]`);
      if (row) return whatScrolls(row).scrollBy(0, row.getBoundingClientRect().top - top);
    }
  }
  override render() { return this.props.children; }
}

/** Loads what is older as soon as the owner comes near it. It is there anew for each part. */
function Older({ load, byItself }: { load: () => Promise<boolean>; byItself: boolean }) {
  const [state, set] = useState<"idle" | "loading" | "failed">("idle");
  const mark = useRef<HTMLDivElement>(null);
  const loads = useRef(load);
  loads.current = load;
  const start = useCallback(() => {
    set("loading");
    void loads.current().then((done) => set(done ? "idle" : "failed"));
  }, []);
  useEffect(() => {
    if (!byItself) return undefined;
    const look = new IntersectionObserver((seen) => {
      if (!seen.some((one) => one.isIntersecting)) return;
      look.disconnect();
      start();
    }, { rootMargin: "600px" });
    look.observe(mark.current!);
    return () => look.disconnect();
  }, [byItself, start]);
  return (
    <div ref={mark} className="grid min-h-9 justify-items-center gap-1 text-sm text-muted-foreground">
      {state === "failed" && <p role="alert">Could not load what is older.</p>}
      {state === "loading" || (byItself && state === "idle") ? <p>Loading what is older…</p>
        : <Button variant="outline" size="sm" onClick={start}>Load what is older</Button>}
    </div>
  );
}

function OneRow({ row, to, accounts, project, opened, newest, before, alone, held }: { row: Row<Line>; to: Partner; accounts: Account[] | undefined; project: string | undefined; opened: boolean; newest: boolean; before: string | undefined; alone: boolean; held: boolean }) {
  const { run } = to;
  switch (row.kind) {
    case "owner": return <Owner message={row.message} to={to} />;
    // In a thread the model stands once, at the field. Only where another account goes on, the talk says so.
    case "who":
      if (to.is === "agent" && before === undefined) return <p className="sr-only">The agent</p>;
      // Below another worker it stays, or its words would look like theirs.
      return alone && row.run !== undefined && row.run === to.namedElsewhere ? run?.generation === row.run && run.agent ? <p className="pt-2 pb-0.5 text-sm text-muted-foreground">{run.agent}</p> : null : <Who row={row} to={to} accounts={accounts} newest={newest} before={before} />;
    case "said": return <Message text={row.text} at={row.at} />;
    case "problem": return <div className="grid gap-0.5 py-1.5"><p className="text-sm text-destructive"><Inert text={row.text} /></p><Time at={row.at} /></div>;
    case "held": return <div className="grid gap-0.5 py-1.5"><p className="text-sm text-muted-foreground"><Inert text={row.text} /></p><Time at={row.at} /></div>;
    case "answer": return (
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
        <Message text={row.message.text} at={row.message.at} />
        {"read" in row.message && row.message.read && <p className="text-sm text-muted-foreground">It had read <Commit at={row.message.read} />.</p>}
        {to.is === "Lead" && <Mentioned text={row.message.text} project={project} />}
      </div>
    );
    case "mark": return <Mark mark={row.mark} accounts={accounts} />;
    case "work": return <Did row={row} to={to} opened={opened && row.run === run?.generation} />;
    case "ended": return run && (
      <div className="grid gap-1 py-1.5 text-sm">
        <p className={run.ending === "stopped" ? "text-muted-foreground" : "text-destructive"}>
          It {howItEnded(run)}{run.endedAt && <> at <When at={run.endedAt} /></>}.{run.detail && <> <Inert text={run.detail} /></>}{run.interrupted && <> <Inert text={afterInterrupt(run)!} /></>}
        </p>
        {held && run.ending === "failed" && !run.interrupted && <p><Inert text={to.next ?? "Your message stays, and the next agent gets it with your next tap on Send."} /></p>}
      </div>
    );
  }
}

/** Says between two messages when and why it is another conversation for the Lead from there on, or another Lead. */
function Mark({ mark: { what, at, was, now }, accounts }: { mark: LeadMark; accounts: Account[] | undefined }) {
  // Another account is named. What its tool took by itself then, nobody can say any more.
  const same = was?.accountId === now?.accountId;
  const who = ({ accountId, asks }: Chosen) => {
    const account = accounts?.find(({ id }) => id === accountId);
    return account ? <Agent account={account} of={asks || same ? { ...(asks && { asks }) } : undefined} /> : <Inert text={accountId} />;
  };
  return (
    <div role="group" aria-label={what === "refreshed" ? "A new Lead began" : "The Lead was changed"} className="flex items-center gap-3 py-3 text-sm text-muted-foreground before:h-px before:min-w-4 before:flex-1 before:bg-border after:h-px after:min-w-4 after:flex-1 after:bg-border">
      <p className="max-w-3/4 text-center">
        {what === "refreshed" ? <>You started fresh at <When at={at} />. The new Lead does not remember what stands above.</>
          : !now ? <>You turned the Lead off at <When at={at} />.</>
          : was ? <>You changed the Lead at <When at={at} />, from {who(was)} to {who(now)}.</>
          : <>You chose a Lead at <When at={at} />: {who(now)}.</>}
      </p>
    </div>
  );
}

type DidRow = Extract<Row<Line>, { kind: "work" }>;

/** What an agent did between its words. While that goes on, the newest steps are in sight. Then it folds, unless the owner is in it. */
function Did({ row, to: { run, atWork, log }, opened }: { row: DidRow; to: Partner; opened: boolean }) {
  const [open, turn] = useState(opened);
  // One line needs no other one above it.
  const bare = row.live || row.all.length < 20 && inShort(within(row.all).top).length === 1;
  return (
    <Fold bare={bare} open={open} turn={turn} title={<span className="truncate"><Worked row={row} /></span>}>
      {/* A screen reader follows the words of the agent, and not each command. */}
      {() => log && <div aria-live="off"><Work all={row.all} log={log} live={atWork && row.run === run?.generation} bare={bare} newest={row.live} hold={() => turn(true)} /></div>}
    </Fold>
  );
}

function Owner({ message, to: { atWork, run, rewords } }: { message: Line; to: Partner }) {
  const { fate } = message;
  const waits = isWaiting(message);
  if (fate?.state === "taken_back") return <p role="group" aria-label="You" className="justify-self-end pt-5 pb-3 text-right text-sm text-muted-foreground">You took a message back · <Time at={message.at} /></p>;
  return (
    <div role="group" aria-label="You" className="grid justify-items-end gap-0.5 pt-5 pb-3">
      <div className={`grid max-w-4/5 gap-1 rounded-lg rounded-br-sm px-4 py-2.5 text-lg leading-relaxed ${waits ? "border border-dashed border-input" : "bg-muted"}`}>
        {"about" in message && message.about && <p className="text-sm text-muted-foreground">About <a className="text-primary" href={href(...aboutPlace(message.about))}><Inert text={message.about.says} /></a></p>}
        <p><Inert text={message.text} /></p>
        {message.outdated && <p className="text-sm">{OUTDATED}</p>}
        {"thread" in message && message.thread && <p className="text-sm">With the thread <a className="text-primary" href={href(["threads", message.thread.threadId])}><Inert text={message.thread.begins} /></a></p>}
        {"draft" in message && message.draft && <p className="text-sm">With the draft <a className="text-primary" href={href(["drafts", String(message.draft.number)])}><Inert text={message.draft.title} /></a> of <Inert text={message.draft.tool} /></p>}
        {"initiative" in message && message.initiative && <p className="text-sm">For the initiative <a className="text-primary" href={href(["initiatives", message.initiative.initiativeId])}><Inert text={message.initiative.name} /></a></p>}
      </div>
      <p className="text-sm text-muted-foreground">{waits && <>{fate ? <Became fate={fate} written={message.at} run={run} atWork={atWork} over={rewords?.over} /> : atWork ? "Waits in line" : "Not read yet"} · </>}<Time at={message.at} />{!waits && fate && <> · <Became fate={fate} written={message.at} run={run} atWork={atWork} over={rewords?.over} /></>}</p>
      {fate && rewords && <Reword message={message.id ?? `${message.n}`} first={message.first} text={message.text} fate={fate} to={rewords} />}
    </div>
  );
}

/** `newest` is the last one in the conversation. What an earlier agent was says the Host with its run, or a Lead’s answer. */
function Who({ row: { run: generation, by, ran }, to, accounts, newest, before }: { row: Extract<Row<Line>, { kind: "who" }>; to: Partner; accounts: Account[] | undefined; newest: boolean; before: string | undefined }) {
  const run = generation === undefined ? newest ? to.run : undefined : [to.run, ...to.before ?? []].find((one) => one?.generation === generation);
  const id = by ?? run?.accountId;
  const account = accounts?.find((one) => one.id === id);
  return (
    <div className={cn("pt-2 pb-0.5 text-sm wrap-anywhere text-muted-foreground", to.is === "agent" && "mb-2 border-t border-border")}><p className="flex min-w-0 flex-wrap items-center gap-x-1.5">
      {to.is === "agent" && <span>From here on:</span>}
      {to.is === "Lead" && <><LeadFace asks={false} /><b className="font-semibold text-foreground">The Lead</b>{id !== undefined && <span aria-hidden="true">·</span>}</>}
      {account ? <Agent account={account} of={run?.accountId === id ? run : ran} /> : id !== undefined ? <Inert text={id} /> : to.is !== "Lead" && "An agent"}
      {before !== undefined && to.is === "agent" && <span>· Before that: <Inert text={accountName(accounts, before)} /></span>}
      {to.is === "worker" && generation !== undefined && generation > 1 && <span>· Worker {generation}</span>}
    </p>{run?.agent && <p>{run.agent}</p>}</div>
  );
}

const summary = (all: Done[]) => {
  const { commands, files, other, failed } = tally(all);
  return [
    ...(commands ? [count(commands, "command")] : []), ...(files ? [count(files, "file")] : []),
    ...(!commands && !files && other ? [count(other, "step")] : []), ...(failed ? [`${failed} failed`] : []),
  ].map((one) => ` · ${one}`).join("");
};

function Worked({ row: { all, lasted } }: { row: DidRow }) {
  return `Worked${lasted >= 1000 ? ` for ${took(lasted)}` : ""}${summary(all)}`;
}

/** How long it is since then, second by second. */
function Since({ at }: { at: string }) {
  const host = useHost();
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  const now = host.time();
  return now !== undefined && took(now - Date.parse(at));
}

function Working({ run, all = [] }: { run: Run | undefined; all?: Done[] | undefined }) {
  return <>Working{run && <> for <Since at={run.startedAt} /></>}{summary(all)}</>;
}

/** Helpers and commands in the background, for as long as they run. Not every tool tells of them. */
function Beside({ all, to: { run, atWork, log } }: { all: Done[]; to: Partner }) {
  const now = atWork ? beside(all, run?.generation) : [];
  const { of } = useMemo(() => within(all), [all]);
  const [chosen, choose] = useState<string>();
  const about = useId();
  const open = now.find(({ key }) => key === chosen);
  return now.length > 0 && (
    <div role="group" aria-label="At work beside it" className="grid grid-cols-[minmax(0,1fr)] gap-1.5 pb-1">
      {open && log && <div id={about} className="grid max-h-[40dvh] grid-cols-[minmax(0,1fr)] gap-2 overflow-y-auto rounded-lg border border-border bg-popover p-3"><Opened key={open.key} did={open} log={log} live of={of} /></div>}
      <ul className="flex list-none gap-1.5 overflow-x-auto p-0.5 [scrollbar-width:none]">
        {now.map((did) => (
          <li key={did.key} className="max-w-72 min-w-36 shrink">
            <Button variant="outline" size="sm" className="min-h-8 w-full justify-start gap-2 px-2 font-normal" aria-expanded={did === open} {...(did === open && { "aria-controls": about })} onClick={() => choose(did === open ? undefined : did.key)}>
              {did.step.does === "helper" ? <span className="text-working"><Glyph state="working" /></span> : <Terminal className="text-working" />}
              {titleOf(did, true)}
              <span className="ml-auto whitespace-nowrap text-muted-foreground"><Since at={did.at} /></span>
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The tasks that an answer of the Lead names by their ID or their whole title. */
function Mentioned({ text, project }: { text: string; project: string | undefined }) {
  const tasks = useRead(paths.read.allTasks).value;
  const inbox = useRead(paths.read.inbox).value;
  const named = (tasks ?? []).filter((one) => one.projectId === project && (hasWord(text, one.id) || one.title.length > 7 && text.includes(one.title)));
  const states = useMemo(() => statesOf(tasks ?? [], inbox?.items ?? []), [tasks, inbox]);
  return named.length > 0 && (
    <ul className="grid list-none gap-1.5">
      {named.map((one) => (
        <li key={one.id}>
          <a href={href(["tasks", one.id])} className={buttonVariants({ variant: "outline" }) + " w-full justify-start font-medium text-foreground no-underline"}>
            <Glyph state={states.get(one.id) ?? "waiting"} /><OneLine text={one.title} className="flex-1" /><ArrowRight className="text-muted-foreground" />
          </a>
        </li>
      ))}
    </ul>
  );
}

const hasWord = (text: string, word: string) => text.split(/[^\p{L}\p{N}-]+/u).includes(word);

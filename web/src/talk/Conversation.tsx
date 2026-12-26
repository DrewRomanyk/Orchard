import { Component, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import type { Read } from "../api/host.ts";
import * as paths from "../api/paths.ts";
import type { Account, LeadMessage, LogLine, Run, ThreadMessage } from "../api/types.ts";
import { Button, buttonVariants } from "../components/button.tsx";
import { ArrowDown, ArrowRight, Terminal } from "../components/icons.tsx";
import { Glyph } from "../frame/Glyph.tsx";
import { statesOf } from "../frame/state.ts";
import { Commit } from "../screens/Folder.tsx";
import { Inert, LeadFace, OneLine } from "../text/Text.tsx";
import { When } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useHost, useRead } from "../ui/use.ts";
import { accountName, count, howItEnded, isOver, took } from "../ui/words.ts";
import { Fold } from "./Fold.tsx";
import { useFollow, whatScrolls } from "./follow.ts";
import { atBeginning, joinMessages, overlaps, prepend } from "./history.ts";
import { ToolSign } from "./ToolSign.tsx";
import { beside, isWaiting, named, reaches, read, rows, tally, within, type Did, type Row } from "./steps.ts";
import { Chunks, Opened, titleOf, Words, Work } from "./Steps.tsx";

// What an agent and the owner wrote, with what the agent did in between: in a thread, with a project's Lead, and without a
// field as the log of a task's phase. See docs/decisions/017-threads.md.

export type Line = LeadMessage | ThreadMessage;

/** With whom the owner writes, or whose log this is. */
export interface Partner {
  is: "Lead" | "agent" | "worker";
  log: Read<LogLine[]>;
  /** Absent for a worker, who does not talk with the owner. */
  talk?: Read<Line[]>;
  atWork: boolean;
  run: Run | undefined;
}

/** Names one run, so that having read its log counts for no other. */
export const logOf = (path: Read<LogLine[]>, run: Run) => `${path} ${run.generation}`;

const NOTHING: LogLine[] = [];
const SILENT: Line[] = [];
/** So many lines are read without a tap. */
const BY_ITSELF = 5000;

/** The messages that are here, with a way to older ones. Those stay as they were read. */
function useHistory(path: Read<Line[]> | undefined, live: Line[]) {
  const host = useHost();
  const [kept, keep] = useState(live);
  const [begins, setBegins] = useState(() => atBeginning(live));
  const all = useMemo(() => (kept === live ? kept : joinMessages(kept, live)), [kept, live]);
  useEffect(() => {
    if (!overlaps(kept, live)) setBegins(atBeginning(live));
    keep((before) => joinMessages(before, live));
  }, [live]);
  const older = async () => {
    const [first] = all;
    const page = path && first && await host.before(path, first.n);
    if (!page) return false;
    setBegins(atBeginning(page));
    keep((before) => (before[0]?.n === first.n ? prepend(before, page) : before));
    return true;
  };
  // Only the newest messages say how they stand now. What an older one said may be over.
  const said = useMemo(() => {
    const now = new Set(live);
    return all.map((one): Line => (now.has(one) || one.state === undefined ? one : { ...one, state: "answered" }));
  }, [all, live]);
  return { all: said, begins: begins || path === undefined, older };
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
    return named(rows(here(said.all), here(all), run, atWork), names.current);
  }, [said.all, all, from, run, atWork]);
  const waiting = said.all.filter(isWaiting);
  const last = list.at(-1);

  const box = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const { away, down } = useFollow(box, end, !fromTop);
  const older = async () => {
    const done = await Promise.all([
      // Only what stops the other one from being shown, or both at once at the very beginning.
      !allLines && (said.begins || lines[0]!.at >= (said.all[0]?.at ?? "")) && host.older(log),
      !said.begins && (allLines || said.all[0]!.at >= lines[0]!.at) && said.older(),
    ]);
    return done.includes(true);
  };
  const ready = loaded.value !== undefined && !loaded.behind;
  return (
    <>
      <div ref={box} className="flex-1 [overflow-anchor:none]">
        {loaded.value || loaded.refusal ? (
          <>
            {from !== undefined && <Older key={`${lines[0]?.n} ${said.all[0]?.n}`} load={older} byItself={lines.length < BY_ITSELF} />}
            {loaded.refusal && <p className="note"><Inert text={loaded.refusal.message} /></p>}
            <div role="log" aria-label={to.is === "worker" ? "What the worker did" : `What you and the ${to.is} wrote`}>
              <Stays begins={`${lines[0]?.n} ${said.all[0]?.n}`} box={box} opensAt={fromTop && !to.talk ? "beginning" : "end"}>
                <Chunks all={list} keyOf={keyOf} tall="h-[150rem]">
                  {(row) => <OneRow row={row} to={to} accounts={accounts} project={project} opened={opened} />}
                </Chunks>
              </Stays>
              {atWork && !(last?.kind === "work" && last.live) && <p aria-live="off" className="flex items-center gap-2 py-1.5 text-sm text-muted-foreground"><span className="text-working"><Glyph state="working" /></span><Working run={run} /></p>}
              {!list.length && !atWork && !waiting.length && <p className="text-muted-foreground">Nothing yet.</p>}
              {waiting.map((one) => <Owner key={one.n} message={one} waits={atWork ? "Waits in line" : "Not read yet"} />)}
            </div>
            {room.length > 0 && (
              <Fold open={run?.ending === "failed" || run?.ending === "lost"} title={`What the program in the closed room printed (${allLines ? "" : "the last "}${count(room.length, "line")})`}>
                {() => <pre className="overflow-x-auto text-xs"><Inert text={room.map(({ text }) => text).join("\n")} /></pre>}
              </Fold>
            )}
          </>
        ) : <p className="quiet" aria-busy="true">Loading what was said…</p>}
        {run && isOver(run) && ready && <Seen key={logOf(log, run)} run={logOf(log, run)} />}
      </div>
      <div className={foot ? "sticky bottom-0 z-1 -mx-1 grid grid-cols-[minmax(0,1fr)] gap-1 bg-background px-1 pt-2 pb-4" : "sticky bottom-4 z-1 h-0"}>
        {away && <Button variant="outline" size="sm" className="absolute -top-9 left-1/2 -translate-x-1/2 rounded-lg bg-popover shadow-pop" onClick={down}><ArrowDown />Latest</Button>}
        {foot && <Beside all={all} to={to} />}
        {foot}
      </div>
      <div ref={end} />
    </>
  );
}

const keyOf = ({ key }: Row<Line>) => key;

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

/** Stands below the last line. Once it is on screen, the owner has had the end of the log in front of them. */
function Seen({ run }: { run: string }) {
  const host = useHost();
  const mark = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const look = new IntersectionObserver((all) => { if (all.some((one) => one.isIntersecting)) host.sawEnd(run); });
    look.observe(mark.current!);
    return () => look.disconnect();
  }, [host, run]);
  return <span ref={mark} className="block h-px" />;
}

function OneRow({ row, to, accounts, project, opened }: { row: Row<Line>; to: Partner; accounts: Account[] | undefined; project: string | undefined; opened: boolean }) {
  const { run, atWork, log } = to;
  switch (row.kind) {
    case "owner": return <Owner message={row.message} />;
    case "who": return <Who row={row} to={to} accounts={accounts} />;
    case "said": return <div className="py-1.5"><Words text={row.text} /></div>;
    case "answer": return (
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2 py-1.5">
        <Words text={row.message.text} />
        {"read" in row.message && row.message.read && <p className="text-sm text-muted-foreground">It had read <Commit at={row.message.read} />.</p>}
        {to.is === "Lead" && <Mentioned text={row.message.text} project={project} />}
      </div>
    );
    case "work": {
      const now = atWork && row.run === run?.generation;
      return (
        <Fold open={opened && row.run === run?.generation} title={<>{row.live && <span className="shrink-0 text-working"><Glyph state="working" /></span>}<span aria-live="off" className="truncate">{row.live ? <Working run={run} all={row.all} /> : <Worked all={row.all} />}</span></>}>
          {() => <Work all={row.all} log={log} live={now} />}
        </Fold>
      );
    }
    case "ended": return run && (
      <p className={`py-1.5 text-sm ${run.ending === "stopped" ? "text-muted-foreground" : "text-destructive"}`}>
        It {howItEnded(run)}{run.endedAt && <> at <When at={run.endedAt} /></>}.{run.detail && <> <Inert text={run.detail} /></>}
      </p>
    );
  }
}

function Owner({ message, waits }: { message: Line; waits?: string }) {
  return (
    <div role="group" aria-label="You" className="flex justify-end pt-5 pb-3">
      <div className={`grid max-w-4/5 gap-1 rounded-[14px] rounded-br-sm px-4 py-2.5 text-lg leading-relaxed ${waits ? "border border-dashed border-input" : "bg-muted"}`}>
        <p><Inert text={message.text} /></p>
        {"thread" in message && message.thread && <p className="text-sm">With the thread <a className="text-primary" href={href(["threads", message.thread.threadId])}><Inert text={message.thread.begins} /></a></p>}
        {waits !== undefined && <p className="text-sm text-muted-foreground">{waits}</p>}
        {waits === undefined && <span className="sr-only"><When at={message.at} /></span>}
      </div>
    </div>
  );
}

/** The model is known of the newest run only. */
function Who({ row: { run: generation, by, at }, to, accounts }: { row: Extract<Row<Line>, { kind: "who" }>; to: Partner; accounts: Account[] | undefined }) {
  const newest = generation === undefined || generation === to.run?.generation;
  const account = accounts?.find(({ id }) => id === by);
  const answered = to.run?.models?.filter((one) => one.answered).at(-1)?.name ?? to.run?.asks?.model;
  const more = [
    ...(to.is === "Lead" ? by === undefined ? [] : [accountName(accounts, by)] : to.is === "worker" && generation !== undefined ? [`Worker ${generation}`] : []),
    ...(newest && answered !== undefined ? [answered] : []),
  ];
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 pt-2 pb-0.5 text-sm text-muted-foreground">
      {to.is === "Lead" ? <LeadFace asks={false} /> : <ToolSign kind={account?.kind} />}
      <b className="font-semibold text-foreground">{to.is === "Lead" ? "The Lead" : by === undefined ? "An agent" : <Inert text={accountName(accounts, by)} />}</b>
      {more.map((one) => <span key={one}>· <Inert text={one} /></span>)}
      <span>· <When at={at} /></span>
    </p>
  );
}

const summary = (all: Did[]) => {
  const { commands, files, other, failed } = tally(all);
  return [
    ...(commands ? [count(commands, "command")] : []), ...(files ? [count(files, "file")] : []),
    ...(!commands && !files && other ? [count(other, "step")] : []), ...(failed ? [`${failed} failed`] : []),
  ].map((one) => ` · ${one}`).join("");
};

function Worked({ all }: { all: Did[] }) {
  const lasted = Math.max(...all.slice(-50).map(({ until }) => Date.parse(until))) - Date.parse(all[0]!.at);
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

function Working({ run, all = [] }: { run: Run | undefined; all?: Did[] }) {
  const last = all.findLast((one) => one.kind === "step" && one.step.state === "running");
  return <>Working{run && <> for <Since at={run.startedAt} /></>}{summary(all)}{last?.kind === "step" && <> · {titleOf(last, true)}</>}</>;
}

/** Helpers and commands in the background, for as long as they run. Not every tool tells of them. */
function Beside({ all, to: { run, atWork, log } }: { all: Did[]; to: Partner }) {
  const now = atWork ? beside(all, run?.generation) : [];
  const { of } = useMemo(() => within(all), [all]);
  const [chosen, choose] = useState<string>();
  const about = useId();
  const open = now.find(({ key }) => key === chosen);
  return now.length > 0 && (
    <div role="group" aria-label="At work beside it" className="grid grid-cols-[minmax(0,1fr)] gap-1.5 pb-1">
      {open && <div id={about} className="grid max-h-[40dvh] grid-cols-[minmax(0,1fr)] gap-2 overflow-y-auto rounded-lg border border-border bg-popover p-3"><Opened key={open.key} did={open} log={log} live of={of} /></div>}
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

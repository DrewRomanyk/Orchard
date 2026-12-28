import { cn } from "cn";
import { useEffect, useId, useLayoutEffect, useReducer, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import type { Loaded } from "../api/host.ts";
import * as paths from "../api/paths.ts";
import type { Account, Agent, Asks, Favorite, Models, SetFavorite, WhatIsLeft } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { ChevronDown, Star } from "../components/icons.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../components/popover.tsx";
import { heading } from "../components/popup.ts";
import { Segmented } from "../components/segmented.tsx";
import { Agent as Is } from "../talk/Agent.tsx";
import { defaultOf, inFull, isGone, listed, modelName, nextAs, realName } from "../talk/models.ts";
import { ToolSign } from "../talk/ToolSign.tsx";
import { Inert } from "../text/Text.tsx";
import { Place, When } from "../ui/parts.tsx";
import { useFocusBack } from "../ui/focus.ts";
import { useChange, useHost, useRead, useReads, useStatus } from "../ui/use.ts";
import { list } from "../ui/words.ts";
import { AskAgain } from "./AskAgain.tsx";
import { favoriteRow, effortsFor, isChosen, isModelName, rowsOf, search, shareOf, taken, type Row, type Share } from "./picking.ts";
import { hasLimits } from "./whatIsLeft.ts";

/** Another answer to the same question, such as "Ask me first". */
export interface Other { title: string; says?: string; chosen: boolean; onPick: () => void }

interface Picking {
  accounts: Account[];
  chosen: Agent | undefined;
  /** `effort` if the owner tapped on that and not on a model. */
  onPick: (next: Agent, effort?: true) => void;
  /** Why nothing can start on this account here, in full. */
  whyNot: (account: Account) => string | undefined;
  /** It starts while nobody looks on. A wrong name would fail then, so the owner can only write one if the tool has no full list. */
  alone?: boolean;
  /** The agent that goes on keeps its model, and nobody knows which one that is. */
  keeps?: boolean;
  /** What the owner chose here before, or what somebody suggests. */
  before?: { title: string; agents: Agent[] } | undefined;
  others?: Other[];
  /** What else there is to know of the chosen one. */
  children?: ReactNode;
}

/**
 * The one place to choose a model, with its account and its effort. It opens at its button, over the page. The Host asks the
 * tools only once it is open, and nothing here starts anything or gives a right.
 */
export function ModelPicker({ id, called = "Agent and model", none = "Choose a model", setting = false, saves, disabled = false, quiet = false, ...picking }: Picking & {
  id?: string;
  /** What is chosen here, for a screen reader, where a page has several of these. */
  called?: string;
  /** What stands on the button while nothing is chosen, or another answer. */
  none?: string;
  /** The tap sends the choice as it is. So without a model it stays one where the tool chooses at each start. */
  setting?: boolean;
  /** A tap is saved at once, on an effort too, and this says for what. So the list closes, and nothing is tapped while that is on its way. */
  saves?: string;
  disabled?: boolean;
  /** Without a frame, for the line below a field. */
  quiet?: boolean;
}) {
  const [open, setOpen] = useState(false);
  // Only the Host is asked for these, so they are there once it opens.
  useRead(paths.read.favorites);
  const { accounts, chosen, onPick, others, keeps } = picking;
  const account = accounts.find((one) => one.id === chosen?.accountId);
  const field = useRef<HTMLInputElement>(null);
  const [button, closed] = useFocusBack();
  const closing = <T extends unknown[]>(then: (...all: T) => void) => (...all: T) => { setOpen(false); then(...all); };
  return (
    <Popover open={open} onOpenChange={setOpen} onOpenChangeComplete={closed}>
      <PopoverTrigger ref={button} render={<Button id={id} variant={quiet ? "ghost" : "outline"} size="sm" className={quiet ? "min-w-0 font-normal text-muted-foreground data-disabled:border-transparent" : "min-w-0"} focusableWhenDisabled disabled={disabled} />}>
        <span className="sr-only">{called}: </span>
        <span className="min-w-0 truncate">{account ? <Is account={account} of={{ ...nextAs(chosen?.asks), ...(keeps && { keeps }) }} listed exact={!setting} /> : others?.find((one) => one.chosen)?.title ?? none}</span>
        <ChevronDown />
      </PopoverTrigger>
      <PopoverContent aria-label={called} // Above its button it would grow upward with each answer, and move what is under a finger.
        className="flex w-[calc(100vw-1rem)] flex-col overflow-hidden data-[side=top]:has-[[data-tall]]:h-130 sm:w-104"
        // A finger that opens it wants to see the list, and the keyboard of a phone would cover it.
        first={(by) => (by === "touch" ? null : field.current)}>
        <h2 className="sr-only">{called}</h2>
        <Inside {...picking} field={field} onPick={closing(onPick)} onEffort={saves !== undefined ? closing(onPick) : onPick} saves={saves} {...(others && { others: others.map((one) => ({ ...one, onPick: closing(one.onPick) })) })} />
      </PopoverContent>
    </Popover>
  );
}

/** Whose lists have come, in the order in which they did. So one that comes late moves nothing that the owner looks at. */
function useArrived(accounts: Account[], lists: Loaded<Models>[]): Account[] {
  const [came, setCame] = useState<string[]>([]);
  const isHere = (one: Account, i: number) => one.kind === "stand_in" || lists[i]?.value !== undefined || lists[i]?.refusal !== undefined;
  const news = accounts.filter((one, i) => isHere(one, i) && !came.includes(one.id)).map((one) => one.id);
  if (news.length) setCame([...came, ...news]);
  const place = ({ id }: Account) => { const at = [...came, ...news].indexOf(id); return at < 0 ? accounts.length : at; };
  return [...accounts].sort((a, b) => place(a) - place(b));
}

const LOOK = 30_000;
/** A tool that takes longer than this may hang, so the page does not say any more that its answer is about to come. */
const LATE = 5_000;

/** What everything here goes by: what each tool says it has and what is left. One that hangs holds up only its own lines. */
function useSaid(accounts: Account[]) {
  const host = useHost();
  const { online } = useStatus();
  // One that cannot start anything is not asked, because its tool could not answer.
  const can = accounts.filter((one) => one.available || one.limit !== undefined);
  const real = can.filter(hasLimits), limited = real.filter((one) => one.byUse === undefined);
  const [lists, shares] = [useReads(real.map((one) => paths.read.models(one.id))), useReads(limited.map((one) => paths.read.left(one.id)))];
  const [, look] = useReducer((times: number) => times + 1, 0);
  // Nothing says that a limit starts again while somebody looks at it.
  useEffect(() => {
    if (!online) return undefined;
    const timer = setInterval(look, LOOK);
    return () => clearInterval(timer);
  }, [online]);
  const list = ({ id }: Account): Loaded<Models> => lists[real.findIndex((one) => one.id === id)] ?? {};
  const left = ({ id }: Account): Loaded<WhatIsLeft> => shares[limited.findIndex((one) => one.id === id)] ?? {};
  return {
    list, left,
    isAsking: (one: Account) => real.includes(one) && list(one).value === undefined && list(one).refusal === undefined,
    share: (one: Row): Share => shareOf(one, left(one.account).value, left(one.account).refusal !== undefined, host.time()),
  };
}

function Inside({ accounts, chosen, onPick, onEffort, whyNot, alone = false, keeps = false, before, others = [], children, field, saves }: Picking & { onEffort: (next: Agent, effort: true) => void; saves: string | undefined; field: React.RefObject<HTMLInputElement | null> }) {
  const favorites = useRead(paths.read.favorites).value;
  const said = useSaid(accounts);
  const arrived = useArrived(accounts, accounts.map((one) => said.list(one)));
  const [query, setQuery] = useState("");
  // If the favorites come after it opened, the list does not unfold under a finger any more.
  const [late] = useState(favorites === undefined);
  const [folded, fold] = useState(late ? true : undefined);
  const scroller = useRef<HTMLDivElement>(null);
  const [all, tells] = [useId(), useId()];
  const off = (account: Account) => (whyNot(account) === undefined ? undefined : "Not ready");
  const ready = (one: Row): Row => { const why = off(one.account); return why === undefined ? one : { ...one, off: why }; };
  const rows = arrived.flatMap((one) => (said.isAsking(one) ? [] : rowsOf(one, said.list(one).value).map(ready)));
  const marked = (favorites ?? []).flatMap((one) => { const account = accounts.find(({ id }) => id === one.accountId); return account ? [ready(favoriteRow(one, account, said.list(account).value, said.isAsking(account)))] : []; });
  const earlier = (before?.agents ?? []).flatMap((agent) => {
    const account = accounts.find(({ id }) => id === agent.accountId);
    return account ? [{ agent, row: ready({ ...earlierRow(agent, account, said.list(account).value), id: `before ${account.id} ${agent.asks?.model ?? ""} ${agent.asks?.effort ?? ""}` }) }] : [];
  });
  const text = query.trim();
  const found = text ? search(text, rows) : [];
  // Without a favorite there would be nothing to see.
  const shut = folded ?? (favorites?.length !== 0);
  const full = Boolean(text) || !shut;
  const hold = useHold(scroller, favorites);
  const unfolds = useRef<HTMLElement>(null);
  // On a phone the favorites would leave no room for what the owner just asked for.
  useLayoutEffect(() => { if (unfolds.current && scroller.current) scroller.current.scrollTop += unfolds.current.getBoundingClientRect().top - scroller.current.getBoundingClientRect().top; unfolds.current = null; }, [folded]);
  const draw = (one: Row, group: string, agent = taken(one, chosen?.asks)) => (
    <Line key={one.id} row={one} group={group} chosen={!keeps && isChosen(one, chosen)} share={said.share(one)} twin={accounts.some((other) => other.id !== one.account.id && other.kind === one.account.kind)}
      favorite={one.mark !== undefined && Boolean(favorites?.some(({ accountId, model }) => accountId === one.account.id && model === one.mark))} hold={hold}
      onStar={() => fold(shut)} onPick={() => onPick(agent)} />
  );
  const pending = arrived.filter(said.isAsking);
  // Whoever was there stays, with what came of asking its tool again.
  const [there, add] = useState<string[]>([]);
  const come = arrived.filter((one) => !said.isAsking(one) && !there.includes(one.id)).map((one) => one.id);
  if (come.length) add([...there, ...come]);
  const slow = useLate(pending.length > 0);
  const waits = (one: Account) => <p key={one.id} aria-busy="true" className="px-2 py-1.5 text-sm text-muted-foreground"><ToolSign kind={one.kind} /> {slow ? <><Inert text={one.name} /> has not answered yet, so nobody knows which models it has. The others do not wait for it.</> : <>Asking <Inert text={one.name} /> which models it has…</>}</p>;
  return (
    <div className="contents" data-tall={full || late || undefined} onKeyDown={moves}>
      <div className="grid shrink-0 grid-cols-[minmax(0,1fr)] gap-2 border-b border-border p-2.5">
        {saves !== undefined && <p id={tells} className="text-sm text-muted-foreground">{saves}</p>}
        <input ref={field} type="search" aria-label="Find a model" aria-describedby={saves === undefined ? undefined : tells} placeholder="Find a model or tool" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={query}
          className="min-h-8 w-full rounded-md border border-input bg-background px-2.5 text-sm outline-none focus:border-primary touch:min-h-touch touch:text-field"
          onChange={(event) => { setQuery(event.target.value); scroller.current?.scrollTo({ top: 0 }); }}
          onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); const [first] = found.filter((one) => one.off === undefined); if (first) onPick(taken(first, chosen?.asks)); } }} />
        <Effort chosen={chosen} accounts={accounts} list={said.list} asking={said.isAsking} onEffort={onEffort} saves={saves !== undefined} />
      </div>
      <div ref={scroller} data-scroller className={cn("relative min-h-0 overflow-y-auto [overflow-anchor:none] overscroll-contain px-1.5 pb-1.5", full && "max-h-88 in-data-[side=top]:max-h-none in-data-[side=top]:grow")}>
        {text ? (
          <>
            <p role="status" className="sr-only">{found.length === 1 ? "1 model fits" : `${found.length} models fit`}</p>
            <Group name="Models" side={found.length ? "Plan left" : undefined}>{found.map((one) => draw(one, "found"))}</Group>
            {found.length === 0 && <p className="px-2 py-2 text-sm text-muted-foreground">No model of the lists fits “<Inert text={text} />”.</p>}
            <Written key={text} text={text} near={found} accounts={accounts.filter((one) => one.kind !== "stand_in" && off(one) === undefined && !said.isAsking(one) && canWrite(alone, said.list(one).value))} chosen={chosen} onPick={onPick} />
          </>
        ) : (
          <>
            {marked.length > 0 && <Group name="Favorites" side="Plan left">{marked.map((one) => draw({ ...one, id: `favorite ${one.id}` }, "favorites"))}</Group>}
            {favorites?.length === 0 && <p className="px-2 pt-2 text-sm text-muted-foreground">No favorites yet. A star keeps a model here.</p>}
            {earlier.length > 0 && <Group name={before!.title}>{earlier.map(({ agent, row }) => draw(row, "before", agent))}</Group>}
            {/* Above the lists, because one that comes late would push it away under a finger. */}
            {others.length > 0 && <Group name="Or">{others.map((one) => (
              <li key={one.title}>
                <button type="button" data-row aria-current={one.chosen || undefined} className={cn(ROW, "w-full flex-wrap px-2")} onClick={one.onPick}>
                  <span>{one.title}</span>{one.says !== undefined && <span className="text-sm font-normal text-muted-foreground">{one.says}</span>}
                </button>
              </li>
            ))}</Group>}
            <h3 className="mt-1.5 flex">
              <button type="button" aria-expanded={!shut} aria-controls={shut ? undefined : all} className={cn(heading, "flex min-h-7.5 w-full cursor-pointer items-center justify-between rounded-sm py-1 hover:bg-hover touch:min-h-touch")} onClick={(event) => { fold(!shut); if (shut) unfolds.current = event.currentTarget; }}>
                <span>All models{pending.length === 0 ? ` (${rows.filter((one) => one.model !== undefined).length})` : <> · {!slow && "asking "}<Inert text={list(pending.map((one) => one.name))} />{slow ? pending.length === 1 ? " has not answered yet" : " have not answered yet" : "…"}</>}</span>
                <span className="flex items-center gap-1">{shut ? "Show" : "Hide"}<ChevronDown className={cn("size-3.5", !shut && "rotate-180")} /></span>
              </button>
            </h3>
            {!shut && <div id={all}>{arrived.filter((one) => there.includes(one.id)).map((one) => <Of key={one.id} account={one} why={whyNot(one)} list={said.list(one)} asking={said.isAsking(one) && waits(one)}>{rows.filter((row) => row.account.id === one.id).map((row) => draw(row, "all"))}</Of>)}</div>}
          </>
        )}
        {full && pending.filter((one) => text !== "" || !there.includes(one.id)).map(waits)}
        <Place id="picker" />
        {!text && children && <div className="mt-1.5 grid grid-cols-[minmax(0,1fr)] gap-2 border-t border-border px-2 pt-2.5 text-sm">{children}</div>}
        {/* Whether there is more below. */}
        <div aria-hidden="true" className="pointer-events-none sticky -bottom-1.5 -mt-4 h-4 bg-linear-to-t from-popover" />
      </div>
    </div>
  );
}

function useLate(waits: boolean): boolean {
  const [late, set] = useState(false);
  useEffect(() => {
    if (!waits) return undefined;
    const timer = setTimeout(() => set(true), LATE);
    return () => { clearTimeout(timer); set(false); };
  }, [waits]);
  return late;
}

/** A name that is in no list: only where the owner looks on, or where nobody knows them all. */
const canWrite = (alone: boolean, offered: Models | undefined) => !alone || !offered?.models.length || offered.cutBy !== undefined;

function earlierRow({ asks }: Agent, account: Account, offered: Models | undefined): Omit<Row, "id"> {
  const one = asks?.model === undefined ? defaultOf(offered?.models) : listed(asks.model, offered?.models);
  const gone = isGone(asks?.model, offered);
  const says = one ? realName(one, offered!.models) : asks?.model !== undefined ? modelName(asks.model) : account.kind === "stand_in" ? account.name : `${account.name} chooses the model`;
  return { account, says: [says, ...(asks?.effort === undefined ? [] : [asks.effort])].join(" · "), effort: asks?.effort ?? null, ...(asks?.model !== undefined && { model: asks.model }), ...(one && { mark: one.name }), ...(gone && { off: "Not listed now" }) };
}

/** A star can add a line above the one that was tapped. What is under the finger stays there. */
function useHold(scroller: React.RefObject<HTMLDivElement | null>, favorites: Favorite[] | undefined) {
  const held = useRef<{ el: HTMLElement; top: number }>(undefined);
  useLayoutEffect(() => {
    const was = held.current;
    held.current = undefined;
    if (!was || !scroller.current) return;
    if (was.el.isConnected) scroller.current.scrollTop += was.el.getBoundingClientRect().top - was.top;
    // The line went with its mark, and nothing would have the focus.
    else if (document.activeElement === document.body) (scroller.current.querySelector<HTMLElement>("[data-star]") ?? scroller.current.querySelector<HTMLElement>("[data-row]"))?.focus({ preventScroll: true });
  }, [scroller, favorites]);
  return (el: HTMLElement) => { held.current = { el, top: el.getBoundingClientRect().top }; };
}

/** Up and down go through the lines, left to the star of a line and right back from it. The search and the effort have keys of their own. */
function moves(event: KeyboardEvent<HTMLElement>): void {
  const at = event.target as HTMLElement;
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-row]")];
  const line = at.closest("li"), now = line ? rows.findIndex((one) => line.contains(one)) : -1;
  const search = at instanceof HTMLInputElement && at.type === "search";
  if (event.altKey || event.ctrlKey || event.metaKey || (!search && now < 0)) return;
  const to = event.key === "ArrowDown" ? rows[now + 1]
    : event.key === "ArrowUp" ? now === 0 ? event.currentTarget.querySelector<HTMLElement>("input[type=search]") : rows[now - 1]
    : search ? undefined
    : event.key === "Home" ? rows[0] : event.key === "End" ? rows.at(-1)
    : event.key === "ArrowLeft" ? line!.querySelector<HTMLElement>("[data-star]") : event.key === "ArrowRight" ? rows[now] : undefined;
  if (!to) return;
  event.preventDefault();
  to.focus();
}

const ROW = "flex min-h-8.5 min-w-0 cursor-pointer items-center gap-x-2 rounded-sm py-1 text-left text-base aria-[current]:font-semibold aria-disabled:cursor-not-allowed aria-disabled:text-muted-foreground touch:min-h-touch focus-visible:-outline-offset-2 forced-colors:aria-[current]:outline-2 forced-colors:aria-[current]:-outline-offset-2";

const Group = ({ name, side, children }: { name: string; side?: string | undefined; children: ReactNode }) => {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <h3 className={cn(heading, "flex justify-between")}><span id={id}>{name}</span>{side !== undefined && <span aria-hidden="true">{side}</span>}</h3>
      <ul className="list-none">{children}</ul>
    </section>
  );
};

/** All that one tool has, who pays for it, and why it does not work if so. */
function Of({ account, why, list, asking, children }: { account: Account; why: string | undefined; list: Loaded<Models>; asking: ReactNode; children: ReactNode }) {
  const id = useId();
  const host = useHost();
  const { value, refusal } = list;
  const note = refusal ? refusal.message : value?.why;
  return (
    <section aria-labelledby={id} className="pt-1">
      <h4 id={id} className="px-2 pt-1 text-sm font-semibold"><Inert text={account.name} /></h4>
      {why !== undefined ? <p className="px-2 text-sm text-muted-foreground"><Inert text={why} /></p>
        : account.pays && <p className="px-2 text-xs text-muted-foreground">Who pays: <Inert text={account.pays} /></p>}
      <div className="px-2"><AskAgain account={account} useful={!account.needsRestart && (Boolean(account.asking) || account.kept !== undefined || (!account.available && !account.limit))} /></div>
      {note !== undefined && <p className="px-2 pt-0.5 text-sm text-muted-foreground"><Inert text={note} />{refusal && <> <button type="button" className="link touch:min-h-touch" onClick={() => void host.again(paths.read.models(account.id))}>Ask again</button></>}</p>}
      {value?.cutBy !== undefined && <p className="px-2 pt-0.5 text-sm text-muted-foreground"><Inert text={value.cutBy} /> does not list all models. Search for the name of another one.</p>}
      {asking}
      <ul className="list-none">{children}</ul>
    </section>
  );
}

function Line({ row, group, chosen, share, twin, favorite, hold, onStar, onPick }: {
  row: Row; group: string; chosen: boolean; share: Share; twin: boolean; favorite: boolean; hold: (el: HTMLElement) => void; onStar: () => void; onPick: () => void;
}) {
  const { account, says, mark, off, usual } = row;
  const id = useId();
  const change = useChange("picker");
  const star = useRef<HTMLButtonElement>(null);
  return (
    <li className={cn("flex items-center rounded-sm hover:bg-hover", chosen && "bg-accent")}>
      {mark === undefined ? <span className="w-8 shrink-0 touch:w-touch" /> : (
        <Button ref={star} variant="ghost" size="icon" data-star aria-label={`Favorite: ${account.name}, ${says}`} aria-pressed={favorite} disabled={change.busy} focusableWhenDisabled className={cn("shrink-0", favorite ? "text-primary [&_path]:fill-current" : "text-muted-foreground")} onClick={() => {
          onStar();
          void change.send<Favorite[], SetFavorite>(`${paths.account(account.id)}/favorite`, { model: mark, isFavorite: !favorite }, {
            say: favorite ? `${says} is no favorite any more` : `${says} is a favorite`, shows: paths.read.favorites, at: `favorite ${account.id} ${mark}`,
          });
          if (star.current) hold(star.current);
        }}><Star /></Button>
      )}
      {/* It stays in the list, so that its reason can be read. */}
      <button type="button" data-row data-group={group} aria-current={chosen || undefined} aria-disabled={off !== undefined || undefined} aria-describedby={id} className={cn(ROW, "flex-1 pl-0.5")} onClick={() => { if (off === undefined) onPick(); }}>
        <ToolSign kind={account.kind} />
        <span className="min-w-0 flex-1 wrap-anywhere">
          {account.kind !== "stand_in" && !says.startsWith(account.name) && <span className="sr-only"><Inert text={account.name} />, </span>}<Inert text={says} />
          {twin && !says.startsWith(account.name) && <span className="font-normal text-muted-foreground"> · <Inert text={account.name} /></span>}
          {usual && <span className="text-sm font-normal text-muted-foreground"> · <span className="whitespace-nowrap">usual for <Inert text={account.name} /></span></span>}
        </span>
      </button>
      <span id={id} className="max-w-1/2 shrink-0 sm:max-w-3/5 py-1 pr-2 pl-2 text-right text-sm text-muted-foreground tabular-nums">{off ?? <Left share={share} />}</span>
    </li>
  );
}

function Left({ share }: { share: Share }): ReactNode {
  switch (share.is) {
    case "free": return "Costs nothing";
    case "by_use": return "Paid by use";
    case "asking": return "Asking…";
    case "unknown": return <>Nobody knows<span className="sr-only"> what is left</span></>;
    case "left": return <>{share.left}% left{share.of !== undefined && <> of <Inert text={share.of} /></>}</>;
    case "used_up": return <span className="font-semibold text-destructive">Used up{share.until !== undefined && <> until {share.probably && "about "}<When at={share.until} /></>}</span>;
  }
}

const EFFORT = "grid min-h-20 grid-cols-[minmax(0,1fr)] content-start justify-items-start gap-1 touch:min-h-24";

/** How hard the chosen one thinks. Only what that model has, or what every tool has if nobody told Orchard. */
function Effort({ chosen, accounts, list, asking, onEffort, saves }: { saves: boolean; chosen: Agent | undefined; accounts: Account[]; list: (account: Account) => Loaded<Models>; asking: (account: Account) => boolean; onEffort: (next: Agent, effort: true) => void }) {
  const account = accounts.find((one) => one.id === chosen?.accountId);
  const id = useId();
  const none = useRef<HTMLParagraphElement>(null);
  // The arrow keys go through every choice on the way. Where one is saved at once, they only move.
  const byArrow = useRef(false);
  const [at, move] = useState<string>();
  // The choice went with the tap on it, and nothing would have the focus.
  useEffect(() => { if (document.activeElement === document.body) none.current?.focus({ preventScroll: true }); }, [chosen]);
  if (!account || account.kind === "stand_in") return null;
  const asks: Asks = chosen?.asks ?? {};
  const offered = list(account).value;
  // As high as with a usual answer, so that the rows below stay under a finger.
  if (asking(account)) return <p aria-busy="true" className={cn(EFFORT, "text-sm text-muted-foreground")}>Asking <Inert text={account.name} /> how much effort there is…</p>;
  const { efforts, sure } = effortsFor(asks, offered);
  const gone = isGone(asks.model, offered);
  const lost = asks.effort !== undefined && !efforts.includes(asks.effort);
  const rest = { ...(asks.model !== undefined && { model: asks.model }) };
  const set = (effort: string | undefined) => {
    const next = { ...rest, ...(effort !== undefined && { effort }) };
    onEffort({ accountId: account.id, ...(Object.keys(next).length && { asks: next }) }, true);
  };
  const word = (said: string) => (said === " " ? undefined : said);
  return (
    <section aria-labelledby={id} className={EFFORT} onKeyDown={(event) => {
      if (!saves) return;
      byArrow.current = event.key.startsWith("Arrow");
      if (at === undefined || event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      set(word(at));
    }} onPointerDown={() => { byArrow.current = false; move(undefined); }}
      // Else it would stand there as chosen, while a tap on a model goes with the one that is saved.
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) move(undefined); }}>
      <h3 id={id} className="text-xs font-semibold text-muted-foreground">Effort</h3>
      {gone && <p className="text-sm"><Inert text={account.name} /> does not list <Inert text={inFull(asks.model!, undefined)} /> now.</p>}
      {lost && !gone && <p className="text-sm"><Inert text={account.name} /> does not list the effort <Inert text={asks.effort!} /> for it now.</p>}
      {efforts.length === 0 && !lost ? <p ref={none} tabIndex={-1} className="text-sm text-muted-foreground outline-none">This model has no choice of effort.</p> : (
        <Segmented aria-label="Effort" className="w-full [&_label]:flex-auto [&_label]:justify-center [&_label]:px-1.5 [&_label]:whitespace-nowrap"
          // The first one is no word of a tool, because those have no space.
          options={Object.fromEntries([[" ", "Auto"], ...efforts.map((word) => [word, <Inert text={word} />])])} value={at ?? asks.effort ?? " "} onValueChange={(next) => { if (byArrow.current) move(next); else set(word(next)); }} />
      )}
      {at !== undefined && <p role="status" className="text-xs text-muted-foreground">Press Enter to take it.</p>}
      {at === undefined && efforts.length > 0 && asks.effort === undefined && <p className="text-xs text-muted-foreground">Auto: <Inert text={account.name} /> chooses how much.</p>}
      {!sure && efforts.length > 0 && <p className="text-xs text-muted-foreground">Nobody told Orchard which of these this model has.</p>}
    </section>
  );
}

/** A name exactly as the owner wrote it. It stands open only if no list has something like it. */
function Written({ text, near, accounts, chosen, onPick }: { text: string; near: Row[]; accounts: Account[]; chosen: Agent | undefined; onPick: (next: Agent) => void }) {
  const [open, setOpen] = useState(false);
  if (!accounts.length || near.some((one) => one.model === text || one.mark === text)) return null;
  if (!isModelName(text)) return near.length === 0 && <p className="px-2 text-sm text-muted-foreground">The name of a model has no spaces and no special letters.</p>;
  if (!open && near.length > 0) return <button type="button" className="link px-2 py-1 text-sm touch:min-h-touch" onClick={() => setOpen(true)}>Not in a list? Ask a tool for “<Inert text={text} />”</button>;
  return (
    <Group name="As it is written">
      {accounts.map((one) => {
        const next = taken({ id: "", account: one, says: text, model: text, ...(chosen?.accountId === one.id && chosen.asks?.effort !== undefined && { efforts: [chosen.asks.effort] }) }, chosen?.asks);
        return (
          <li key={one.id}>
            <button type="button" data-row className={cn(ROW, "w-full px-2 hover:bg-hover")} onClick={() => onPick(next)}>
              <ToolSign kind={one.kind} /><span className="min-w-0 wrap-anywhere">Ask <Inert text={one.name} /> for “<Inert text={text} />”</span>
            </button>
          </li>
        );
      })}
      <li className="px-2 text-sm text-muted-foreground">The name goes to the tool as you write it, and it can refuse it.</li>
    </Group>
  );
}

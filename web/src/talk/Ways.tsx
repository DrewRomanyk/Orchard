import { useEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import { cn } from "cn";
import type { Account, Run } from "../api/types.ts";
import { buttonVariants } from "../components/button.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLink, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "../components/dropdown-menu.tsx";
import { ArrowUp, Bolt, Check, ChevronDown, List } from "../components/icons.tsx";
import { Inert } from "../text/Text.tsx";
import { ENTER, isHeld, WITH_CLICK, WITH_ENTER } from "../ui/keys.ts";
import { href } from "../ui/route.ts";
import { useSettings } from "../ui/settings.ts";
import { otherWay, usualWay, type Way } from "./way.ts";

// What happens with the owner's words while an agent works: one button in two halves for a thread, the Lead and the agent of
// a task. The left one sends in the owner's usual way, and the menu of the right one, a key or a click with that key sends this
// one message in another way. Nothing stays switched, so nobody ends a run because of an earlier choice.

export const NAMES: Record<Way, string> = { queue: "Queue", steer: "Steer", interrupt: "Interrupt" };
/** Whether a button that says this sends words to an agent at work. */
export const isWay = (says: string | null | undefined): boolean => Object.values(NAMES).some((name) => name === says);
const DOES: Record<Way, string> = {
  queue: "It gets this when it has finished.",
  steer: "It reads this and works on.",
  interrupt: "It stops and goes on with this.",
};
const SIGNS: Record<Way, ReactNode> = { queue: <List />, steer: <ArrowUp className="rotate-45" />, interrupt: <Bolt /> };
/** What stops work looks like what stops work. */
const LOOKS = { queue: "go", steer: "go", interrupt: "stop" } as const;

export interface Ways {
  /** What the left half does. Without an agent at work there is no choice, because the words start one. */
  usual: Way | undefined;
  /** What the owner chose for it, also where that is off. */
  chosen: Way;
  /** What the longer key does. */
  other: Way;
  /** Why this way is off now. */
  off: (way: Way) => string | undefined;
  /** The way of the tap that is happening, or nothing if it must not send. Then `says` why. */
  take: () => Way | undefined;
  /** Sends what is written in this way, only this once. */
  send: (way: Way) => void;
  /** The key that belongs to a shortcut is held as well. */
  sendOther: () => void;
  /** Around the button, so that a click with that key held does the same. */
  clicks: { onClickCapture: (event: MouseEvent) => void; onClick?: () => void };
  says: ReactNode;
  /** For words that go out again as they went in this way. The longer key and a click with it mean another one, and then nothing goes out. */
  again: (was: Way | undefined) => Pick<Ways, "sendOther" | "clicks" | "says">;
  run: string | undefined;
  empty: boolean;
}

/**
 * The run that the owner saw as they began to write the words of a field, or that the page named to them since. A field can go
 * away and come back with its words, and another run can have begun meanwhile. Nobody knows it for words from elsewhere.
 */
const seen = new Map<string, string | undefined>();
/** For words that go from one field to another. Beside others that stand there, nobody knows it unless it is the same for both. */
export function seenWith(from: string, to: string, alone: boolean): void {
  if (seen.has(from) && (alone || seen.has(to) && seen.get(to) === seen.get(from))) seen.set(to, seen.get(from));
  else seen.delete(to);
}

/** The run at work, by a name that no other one has. */
export const atWorkIn = (where: string, run: Run | undefined) => ({ name: `${where} ${run?.generation}`, hears: run?.hears });
type AtWork = ReturnType<typeof atWorkIn>;

/** What this agent cannot do with the owner's words. What holds for its tool comes first, and then what holds for the run at work, if any is. */
function cannot(way: Way, account: Account | undefined, atWork: AtWork | undefined): string | undefined {
  if (way === "queue") return undefined;
  if (!account) return "Off until it is known what this agent can do.";
  if (account.cannot[way] !== undefined || way === "interrupt") return account.cannot[way];
  if (!atWork) return undefined;
  return atWork.hears ? atWork.hears.whyNot : "Orchard cannot tell this agent anything while it works.";
}

/**
 * For the keys in the same field once no agent works there. Whoever pressed one meant the agent that was at work as they wrote, so
 * the first press only says that it ended. A tap means what the button says by then. While another one is `coming`, words are for that one.
 */
export function useEnded(key: string, tap: RefObject<HTMLButtonElement | null>, text: string, coming: boolean): Pick<Ways, "sendOther" | "clicks" | "says"> & { sendUsual: () => void } {
  const [said, say] = useState<{ text: string; at: number }>();
  const empty = text.trim() === "";
  useEffect(() => { if (empty && !coming) seen.set(key, undefined); }, [empty, coming, key]);
  const press = () => {
    const knows = seen.has(key) && seen.get(key) === undefined;
    if (knows && !(said?.text === text && performance.now() - said.at < 500)) return tap.current?.click();
    seen.set(key, undefined);
    if (!knows) say({ text, at: performance.now() });
  };
  return { sendUsual: press, sendOther: press, clicks: { onClickCapture: () => say(undefined) }, says: said?.text === text ? "No agent is at work here now, so nothing was sent." : undefined };
}

/** `key` is that of the words, `atWork` is the run at work, if any is. `text` is what the owner wrote, and `empty` says that there is nothing to send. */
export function useWays(key: string, tap: RefObject<HTMLButtonElement | null>, account: Account | undefined, atWork: AtWork | undefined, text: string, empty = text.trim() === ""): Ways {
  const run = atWork?.name;
  const { sends = "steer" } = useSettings();
  const [said, say] = useState<{ text: string; says: ReactNode; again?: boolean }>();
  // A draft can go out without a word of the owner's.
  const wordless = text.trim() === "";
  useEffect(() => { if (empty || wordless && !seen.has(key)) seen.set(key, run); }, [empty, wordless, key, run]);
  const once = useRef<Way>(undefined);
  // Whoever does the same twice in a hurry has not read yet why nothing happened.
  const refused = useRef<{ chosen: Way | undefined; at: number }>(undefined);
  const off = (way: Way) => cannot(way, account, atWork);
  const usual = usualWay(sends, (way) => off(way) === undefined);
  const refuse = (says: ReactNode) => { say({ text, says }); refused.current = { chosen: once.current, at: performance.now() }; return undefined; };
  const take = () => {
    const chosen = once.current;
    const last = refused.current;
    if (last !== undefined && last.chosen === chosen && performance.now() - last.at < 500) return undefined;
    // The button says "Send" then. Only words that were to stop somebody ask first whether they shall start somebody.
    const way = chosen ?? (run === undefined && usual === "steer" ? "queue" : usual);
    // Only what tells the owner of the run makes it one that they know.
    const tell = (says: ReactNode) => { seen.set(key, run); return refuse(says); };
    if (run === undefined && way !== "queue" && !(seen.has(key) && seen.get(key) === undefined)) return tell(<>No agent is at work here now, so nothing was sent. Send it as a new message if you want to.</>);
    const goes = (way: Way) => { say(undefined); refused.current = undefined; return way; };
    if (run === undefined) return goes("queue");
    const why = off(way);
    if (why !== undefined) return refuse(<><b>{NAMES[way]} is not possible now,</b> so nothing was sent. <Inert text={why} /></>);
    if (way === "interrupt" && !seen.has(key)) return tell(<>Orchard does not know which run you wrote this for, so nothing was stopped. Interrupt once more if you mean the one at work now.</>);
    if (way === "interrupt" && seen.get(key) !== run) return tell(<>This is another run than the one that was at work when you wrote this, so nothing was stopped. Interrupt once more if you mean it.</>);
    return goes(way);
  };
  // A tap that the button does not take leaves nothing behind for the next one.
  const send = (way: Way) => {
    once.current = way;
    tap.current?.click();
    once.current = undefined;
  };
  const isOther = (event: MouseEvent) => event.detail > 0 && isHeld(event) && event.target instanceof Node && Boolean(tap.current?.contains(event.target));
  const again = (was: Way | undefined) => {
    const isAnother = was !== undefined && was !== otherWay(sends);
    const stay = () => say({ text, again: true, says: <>It is not known whether this arrived, so it only goes out again as it was: <b>{was && NAMES[was]}</b>. Nothing was sent now. To send it in another way, change it first.</> });
    return {
      sendOther: () => { if (isAnother) stay(); else tap.current?.click(); },
      clicks: { onClickCapture: (event: MouseEvent) => { if (isAnother && isOther(event)) { event.stopPropagation(); stay(); } else say(undefined); } },
      says: said?.again && said.text === text ? said.says : undefined,
    };
  };
  return {
    again, usual: run === undefined ? undefined : usual, chosen: sends, other: otherWay(sends), off, take, send, sendOther: () => send(otherWay(sends)), run, empty,
    clicks: {
      onClickCapture: (event) => { if (isOther(event)) once.current = otherWay(sends); },
      onClick: () => { once.current = undefined; },
    },
    says: !said?.again && said?.text === text ? said.says : undefined,
  };
}

const named = (way: Way) => ({ look: LOOKS[way], children: <>{SIGNS[way]}{NAMES[way]}</> });
/** For `Act`, while an agent works. */
export const halfOf = (ways: Ways) => ways.usual && {
  ...named(ways.usual), means: ways.other, title: `${NAMES[ways.usual]}: ${ENTER}. ${NAMES[ways.other]}: ${WITH_ENTER} or ${WITH_CLICK}`, beside: <Others key={ways.run} ways={ways} />,
};
/** What the longer key does while an agent works. The button does not show it, and another usual way changes it. */
export const keyOf = ({ run, other }: Ways): Way | undefined => (run === undefined ? undefined : other);
/** The way of a tap that went out, if an agent was at work then. */
export const wayOf = ({ interrupt, steer, working }: { interrupt?: boolean; steer?: boolean; working: boolean }): Way | undefined => (interrupt ? "interrupt" : steer ? "steer" : working ? "queue" : undefined);
/** For a tap that goes out again as it was. It is named after what it does, whatever would be usual now, and there is nothing to choose. */
export const againOf = (way: Way, ways: Ways) => ({ ...named(way), means: ways.other });
/** For the Host, which takes words that name no way as Queue. */
export const asksFor = (way: Way | undefined) => (way === "interrupt" ? { interrupt: true } : way === "steer" ? { steer: true } : {});

/** The right half. It goes with its run, so nobody chooses for one what they read about another. */
function Others({ ways }: { ways: Ways }) {
  const { usual, chosen, other, off, send, empty } = ways;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label="Other ways to send" title="Other ways to send"
        className={cn(buttonVariants({ variant: usual === "interrupt" ? "destructive" : "default", size: "icon" }), "h-auto w-8 shrink-0 self-stretch rounded-l-none", usual !== "interrupt" && empty && "bg-muted text-foreground hover:bg-hover")}><ChevronDown /></DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="top" className="w-80 max-w-[calc(100vw-1rem)]">
        {empty && <p className="px-2 pt-1 pb-1.5 text-sm text-muted-foreground">Write your message first.</p>}
        {(["steer", "interrupt", "queue"] as const).map((way) => {
          const why = off(way);
          const keys = way === usual ? ENTER : way === other ? WITH_ENTER : undefined;
          return (
            <DropdownMenuItem key={way} disabled={empty || why !== undefined} onClick={() => send(way)} variant={way === "interrupt" ? "destructive" : "default"} className="items-start py-1.5 data-disabled:opacity-100">
              <span className="mt-0.5">{SIGNS[way]}</span>
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span className="flex items-center gap-1.5 font-semibold">{NAMES[way]}{(way === chosen || way === usual) && <span className="flex items-center gap-0.5 text-xs font-normal text-muted-foreground">{way === usual && <Check className="size-3!" />}{way === chosen ? "Usual" : `Instead of ${NAMES[chosen]}`}</span>}{keys && <DropdownMenuShortcut className="touch:hidden">{keys}</DropdownMenuShortcut>}</span>
                <span className="text-sm text-muted-foreground">{DOES[way]}</span>
                {why !== undefined && <span className="text-sm text-foreground"><b>Not possible now.</b> <Inert text={why} /></span>}
              </span>
            </DropdownMenuItem>
          );
        })}
        <DropdownMenuSeparator />
        <DropdownMenuLink href={href(["accounts"])}>Choose the usual way…</DropdownMenuLink>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

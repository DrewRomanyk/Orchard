import type { ReactNode } from "react";
import { cn } from "cn";
import type { Pace, Thread } from "../api/types.ts";
import { Settled, Snoozed, Talk } from "../components/icons.tsx";
import { threadGroup, type LeadIs, type State } from "./state.ts";

// Drawn for Orchard on a field of 16 by 16. The filled amber one needs the owner, whatever for. A ring does not.
// The shape says the same as the color, and whoever uses one also writes the word.

const ring = (more: Record<string, string> = {}): ReactNode => <circle cx="8" cy="8" r="6" strokeWidth="1.6" {...more} />;

const RING: Partial<Record<State | "complete", [color: string, shape: ReactNode]>> = {
  working: ["text-working", <>{ring({ opacity: ".3" })}<path d="M8 2a6 6 0 0 1 6 6" strokeWidth="2" /></>],
  on_its_way: ["text-done", <>{ring({ opacity: ".35" })}<path d="M8 2a6 6 0 1 1-6 6" strokeWidth="2" /></>],
  waiting: ["text-input", ring({ strokeDasharray: "2.4 2.3" })],
  done: ["text-done", <>{ring()}<path d="m5.4 8.2 1.8 1.8 3.5-3.8" strokeWidth="1.7" /></>],
  dropped: ["text-muted-foreground", <>{ring()}<path d="M5.4 8h5.2" strokeWidth="1.7" /></>],
};

/** `complete` is an initiative that asks whether it is. */
export function Glyph({ state }: { state: State | "complete" }) {
  const [color, shape] = RING[state] ?? ["text-needs", (
    <>
      <circle cx="8" cy="8" r="6.9" className="fill-needs-fill" strokeWidth="1" />
      <path d="M8 4.3v4.5M8 11.4v.1" className="stroke-needs-foreground" strokeWidth="1.8" />
    </>
  )];
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`size-4 shrink-0 ${color}`}>
      {shape}
    </svg>
  );
}

/** What something is at, in words beside its sign. */
export const Sign = ({ state, children }: { state: State | "complete"; children: ReactNode }) => (
  <span className={`flex gap-1.5 leading-5 font-semibold ${state in RING ? "" : "text-needs"}`}>
    <span className="flex h-5 items-center"><Glyph state={state} /></span><span>{children}</span>
  </span>
);

/** What waits, what works, and a dot for a new answer or what is back from a snooze. The names of the others stay in line. */
export function ThreadGlyph({ thread, needs }: { thread: Pick<Thread, "id" | "place" | "status" | "waits" | "isEnding" | "unread" | "back"> & { run?: Pick<Thread["run"], "closing" | "ending"> }; needs?: readonly string[] | undefined }) {
  const group = threadGroup(thread, needs);
  if (thread.waits !== undefined || needs?.includes(thread.id)) return <Glyph state="start" />;
  if (group === "working") return <Glyph state="working" />;
  if (group === "waiting") return <Glyph state="waiting" />;
  if (thread.unread || thread.back !== undefined) return <NewAnswer />;
  const Rests = { yours: Talk, snoozed: Snoozed, settled: Settled }[group];
  return <Rests className="size-4 shrink-0 text-muted-foreground" />;
}
export const NewAnswer = () => <span data-unread="" className="m-1 size-2 shrink-0 rounded-full bg-primary" />;

const LEAD = { needs: ["start", "needs you"], working: ["working", "working"] } as const;

/** What the Lead of a project is at, behind its name. Nothing if it rests. */
export const LeadSign = ({ is }: { is: LeadIs }) => is && <><Glyph state={LEAD[is][0]} /><span className="sr-only">, {LEAD[is][1]}</span></>;
export const leadTitle = (is: LeadIs) => (is === "needs" ? "The Lead needs you" : is === "working" ? "The Lead is working" : "Ask the Lead");

/** How many things need the owner. */
export const NeedsNumber = ({ n, className }: { n: number; className?: string }) => <span className={cn("min-w-4.5 rounded-full border border-needs bg-needs-fill px-1 text-center text-xs leading-4 font-bold text-needs-foreground", className)}>{n}</span>;

export const paceWords = { under: "Under pace", on: "On pace", over: "Over pace" } as const;
const PACE = { under: ["↓", "bg-done-soft text-done"], on: ["≈", "bg-muted text-muted-foreground"], over: ["↑", "bg-needs-soft text-needs"] } as const;

/** How a limit is used beside its time. The owner chose amber for over pace, although nothing waits for them there. */
export const PaceSign = ({ is }: { is: Pace["is"] }) => (
  <span className={cn("shrink-0 rounded-full border border-transparent px-1.5 text-xs font-semibold whitespace-nowrap", PACE[is][1])}><span aria-hidden="true">{PACE[is][0]} </span>{paceWords[is]}</span>
);

const LEAF = "M45 6C26 6 9 16 9 31C9 40 15 45 23 45C36 45 44 28 45 6Z";

/** Orchard's own sign, in its own colors with every theme. `large` has the thread through the leaves, which is too fine below 48 pixels. */
export function Logo({ large = false }: { large?: boolean }) {
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" className={`shrink-0 ${large ? "size-16" : "size-6"}`}>
      <g className="fill-[light-dark(#10593d,#dbfae4)]"><path d={LEAF} /><path d={LEAF} transform="rotate(180 50 50)" /></g>
      <path d={LEAF} transform="rotate(270 50 50)" className="fill-[light-dark(#1a8056,#8ee3b3)]" />
      <circle cx="73" cy="27" r="17" className="fill-[light-dark(#40a26b,#55c987)]" />
      {large && <g fill="none" strokeLinecap="round">
        <path d="M34 17C-1 45 16 82 49 82Q82 82 80 42" strokeWidth="3" className="stroke-[light-dark(#1a8056,#8ee3b3)]" />
        <path d="M35 16C25 23 20 33 18 44M18 60Q22 76 41 81M59 81Q77 76 80 57" strokeWidth="2.6" className="stroke-background" />
      </g>}
    </svg>
  );
}

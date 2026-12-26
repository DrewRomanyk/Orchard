import type { ReactNode } from "react";
import type { Thread } from "../api/types.ts";
import type { State } from "./state.ts";

// Drawn for Orchard on a field of 16 by 16. Filled and amber needs the owner. A ring does not. The shape
// says the same as the color, and whoever uses one also writes the word.

const MARK: Partial<Record<State | "complete", string>> = {
  complete: "m5.2 8.2 2 2 3.7-4.1",
  question: "M6 6.3a2 2 0 1 1 2.7 1.9c-.5.2-.7.5-.7 1M8 11.6v.1",
  result: "M8 4.6v4.6M5.8 7.4 8 9.6l2.2-2.2M5.6 11.6h4.8",
  approve_design: "M5.5 6h5M5.5 8.2h5M5.5 10.4h3",
  stopped: "M8 4.3v4.5M8 11.4v.1",
  unseen: "M8 4.3v4.5M8 11.4v.1",
  branch: "M8 4.3v4.5M8 11.4v.1",
  pull_request: "M8 4.3v4.5M8 11.4v.1",
  wish: "M5 8.2h5.4M8.2 5.8l2.4 2.4-2.4 2.4",
  action: "M5 8.2h5.4M8.2 5.8l2.4 2.4-2.4 2.4",
  news: "M5 5.4h6v4.4H8.2L6.4 11.4V9.8H5z",
  continue: "M6.5 5.8v4.4M9.5 5.8v4.4",
  start: "M6.8 5.4 10.4 8l-3.6 2.6z",
};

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
  const [color, shape] = RING[state] ?? ["text-needs-mark", (
    <>
      <circle cx="8" cy="8" r="7" fill="currentColor" stroke="none" />
      <path d={MARK[state]} className="stroke-background" strokeWidth="1.7" />
    </>
  )];
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`size-4 shrink-0 ${color}`}>
      {shape}
    </svg>
  );
}

/** What waits, what is at work, and a dot for a new answer. The names of the others stay in line. */
export function ThreadGlyph({ thread: { waits, status, unread } }: { thread: Pick<Thread, "status" | "waits" | "unread"> }) {
  return waits ? <Glyph state="start" /> : status === "working" ? <Glyph state="working" />
    : <span className="grid size-4 shrink-0 place-items-center">{unread && <span data-unread="" className="size-2 rounded-full bg-primary" />}</span>;
}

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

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

/** Only what waits or is at work has a sign. The names of the others stay in line. */
export function ThreadGlyph({ thread: { waits, status } }: { thread: Pick<Thread, "status" | "waits"> }) {
  return waits ? <Glyph state="start" /> : status === "working" ? <Glyph state="working" /> : <span className="size-4 shrink-0" />;
}

/** Orchard's own sign, as in the tab. */
export function Logo() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className="size-6 shrink-0">
      <rect width="32" height="32" rx="8" fill="#116645" />
      <path d="M16 27V6M16 21C11 21 8 18 8 13M16 16c5 0 8-3 8-8" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="8" cy="11" r="2.6" fill="#ffcb88" /><circle cx="24" cy="7" r="2.6" fill="#ffcb88" />
    </svg>
  );
}

import type { ReactNode } from "react";
import { cn } from "cn";
import type { Workflow } from "../api/types.ts";
import { plain } from "../text/inert.ts";
import { Inert } from "../text/Text.tsx";
import { phasesOfFlow } from "../ui/phases.ts";
import { NEW_AGENT } from "../ui/words.ts";

/** So many phases stand side by side. More of them would leave no room for the words, so they wrap. */
const ABREAST = 4;

/** Phases side by side where there is room for them. It stands in a `@container`. */
export function PhaseCards({ label, count, children }: { label: string; count: number; children: ReactNode }) {
  return <ol aria-label={label} className={cn("grid w-full list-none grid-cols-[minmax(0,1fr)] gap-3", count > ABREAST ? "@2xl:grid-cols-3" : "@2xl:auto-cols-fr @2xl:grid-flow-col @2xl:grid-cols-none")}>{children}</ol>;
}

/** One phase with its steps. `head` is its name and what stands beside it, `children` what follows the steps. */
export function PhaseCard({ word, edge = "border-border", head, steps, children }: { word: string; edge?: string | undefined; head: ReactNode; steps: ReactNode; children?: ReactNode }) {
  return (
    <li className={cn("flex min-w-0 flex-col gap-1.5 rounded-lg border bg-background px-3.5 pt-2.5 pb-3", edge)}>
      <div className="flex items-center justify-between gap-2">{head}</div>
      <ol aria-label={`Steps of ${plain(word)}`} className="flex list-none flex-wrap gap-x-4 gap-y-0.5 text-sm @2xl:grid @2xl:grid-cols-[minmax(0,1fr)]">{steps}</ol>
      {children}
    </li>
  );
}

/** One step. Without a `mark` it is one that did not begin. */
export function StepLine({ word, mark, now = false, later = false, end, urgent, children }: { word: string; mark?: ReactNode; now?: boolean; later?: boolean; end?: string | undefined; urgent?: string | false | undefined; children?: ReactNode }) {
  return (
    <li aria-current={now ? "step" : undefined} className={cn("flex min-h-6 max-w-full items-center gap-2", later && "text-muted-foreground")}>
      {mark || <span aria-hidden="true" className="m-0.25 size-3.5 shrink-0 rounded-full border-[1.5px] border-border" />}
      <span className={cn("min-w-0 flex-1 truncate", now && "font-semibold")}><Inert text={word} /></span>
      {end !== undefined && <span className={cn("max-w-3/5 shrink-0 truncate", urgent ? cn("font-semibold", urgent) : "text-muted-foreground")}><Inert text={end} /></span>}
      {children}
    </li>
  );
}

/** What a task of this workflow goes through, as its own page shows it later. */
export function PhasesOfFlow({ flow }: { flow: Workflow }) {
  const phases = phasesOfFlow(flow);
  return (
    <div className="@container w-full">
      <PhaseCards label={`Phases of ${plain(flow.name)}`} count={phases.length}>
        {phases.map(({ word, off, steps }, i) => (
          <PhaseCard key={i} word={word} head={<p className="min-w-0 text-base font-semibold"><Inert text={word} />{off && <span className="text-sm font-normal text-muted-foreground"> optional</span>}</p>}
            steps={steps.map(({ step, begins, off }) => <StepLine key={step.name} word={step.name} end={[off && "Optional", begins && NEW_AGENT].filter(Boolean).join(" · ") || undefined} />)} />
        ))}
      </PhaseCards>
    </div>
  );
}

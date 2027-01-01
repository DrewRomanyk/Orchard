import type { ReactNode } from "react";
import type { Account, Asks, Task } from "../api/types.ts";
import { Agent as Is } from "../talk/Agent.tsx";
import { nextAs } from "../talk/models.ts";
import { Inert } from "../text/Text.tsx";
import { everyStep } from "../ui/optional.ts";
import { More } from "../ui/parts.tsx";
import { byPhase, wayInShort, type StepAhead } from "../ui/phases.ts";
import { UNNAMED } from "../ui/words.ts";

export const stepsAhead = (task: Pick<Task, "phaseDetails" | "offSteps">): StepAhead[] => everyStep(task).map((step) => ({ ...step, off: "after" in step ? "optional" : undefined }));

/** Who does the steps. With `any` nobody knows here which model it is. */
export interface Doer { account: Account; asks: Asks | undefined; any?: boolean; mixed?: boolean }

const OFF = { optional: ". Off until you switch it on", "left out": ". Left out" };

/**
 * All that a yes is about, before the tap: the workflow with every phase and step in one line, and unfolded what each step may do and
 * who does it. Without an `agent` the owner chooses one at each start.
 */
export function WholeWay({ workflow, steps, agent, runs = 1, children }: {
  workflow: string; steps: StepAhead[]; agent?: Doer | undefined; /** How many this yes allows at most, with every try. */ runs?: number | undefined; children?: ReactNode;
}) {
  const who = (inSentence: boolean) => agent && <Is account={agent.account} {...(!agent.any && { of: nextAs(agent.asks) })} listed exact inSentence={inSentence} />;
  return (
    <More title={<><Inert text={wayInShort(workflow, steps)} />{agent && <span className="font-normal text-muted-foreground"> · {agent.mixed ? "Different agents" : who(false)}{runs > 1 && ` · up to ${runs} runs`}</span>}</>}>{() => (
      <>
        <ol aria-label="Phases" className="grid list-none gap-2">
          {byPhase(steps).map((group, i) => (
            <li key={i}>
              <p className="font-semibold"><Inert text={group[0]!.partOf ?? UNNAMED} /></p>
              <ul className="grid list-none gap-0.5">
                {group.map(({ name, readOnly, off }) => <li key={name}><Inert text={name} />{readOnly ? " reads only, changes no files" : " may change files"}{off ? OFF[off] : agent && !agent.mixed && <>, with {who(true)}</>}</li>)}
              </ul>
            </li>
          ))}
        </ol>
        {agent && steps.some(({ designs }) => designs) && <p className="text-muted-foreground">You approve the design before anything is built.</p>}
        {children}
      </>
    )}</More>
  );
}

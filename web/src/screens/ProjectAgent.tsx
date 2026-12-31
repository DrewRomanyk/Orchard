import { usePreference } from "./Preference.tsx";
import type { Agent, Project } from "../api/types.ts";
import { Fold } from "../components/setting.tsx";
import { Agent as Shown } from "../talk/Agent.tsx";
import { nextAs } from "../talk/models.ts";
import { Inert } from "../text/Text.tsx";
import { NotListed } from "./AgentLine.tsx";
import { useAccounts } from "./Limit.tsx";
import { ModelPicker } from "./ModelPicker.tsx";
import { PaidBy } from "./Paid.tsx";

/** Who does new work in a project, so that nobody chooses at every start. It permits nothing. */
export function ProjectAgentPart({ project }: { project: Project }) {
  const accounts = useAccounts().value;
  const { agent } = project;
  const choice = usePreference<Agent | null>(project, "agent", {
    path: "agent", read: (one) => one.agent ?? null,
    apply: ({ agent: _, ...one }, next) => next ? { ...one, agent: next } : one,
    body: (agent, was) => ({ ...(agent && { agent }), ...(was && { was }) }),
    describe: (one) => one ? [accounts?.find((account) => account.id === one.accountId)?.name ?? one.accountId, one.asks?.model, one.asks?.effort].filter(Boolean).join(" · ") : "Ask me each time",
  });
  // A setting without a model stays one until the owner takes a line: at each start they see which one it is then.
  const next = choice.value ?? undefined;
  const account = accounts?.find((a) => a.id === next?.accountId);
  const now = accounts?.find((a) => a.id === agent?.accountId);
  return (
    <Fold id="agent" name={<>Agent for new tasks (default){choice.progress}</>} called="the agent for new tasks" written={choice.written}
      says={agent ? now ? <Shown account={now} of={nextAs(agent.asks)} /> : <Inert text={agent.accountId} /> : "You choose at each start"}>{() => (
      <>
        <p>You can choose another when you approve a task.</p>
        {!accounts ? <p className="text-muted-foreground">The accounts have not loaded.</p> : (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <ModelPicker setting called="Agent for new tasks" accounts={accounts} chosen={next} onPick={(next) => choice.edit(next)} whyNot={() => undefined}
              others={[{ title: "Ask me each time", chosen: next === undefined, onPick: () => choice.edit(null) }]} />
            {account && <PaidBy account={account} className="text-sm text-muted-foreground" />}
          </div>
        )}
        {account && <NotListed account={account} asks={next?.asks} />}
        {choice.status}
      </>
    )}</Fold>
  );
}

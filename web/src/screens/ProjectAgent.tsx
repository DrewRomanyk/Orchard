import { useState } from "react";
import * as paths from "../api/paths.ts";
import type { Agent, Project, SetAgent } from "../api/types.ts";
import { Fold } from "../components/setting.tsx";
import { Agent as Shown } from "../talk/Agent.tsx";
import { nextAs } from "../talk/models.ts";
import { Inert } from "../text/Text.tsx";
import { Act } from "../ui/parts.tsx";
import { same, useShown } from "../ui/shown.ts";
import { useChange, useHost } from "../ui/use.ts";
import { NotListed } from "./AgentLine.tsx";
import { useChosen } from "./Asks.tsx";
import { useAccounts } from "./Limit.tsx";
import { ModelPicker } from "./ModelPicker.tsx";
import { PaidBy } from "./Paid.tsx";

export const agentDraft = (project: string) => `agent of ${project}`;

/** Who does new work in a project, so that nobody chooses at every start. It permits nothing. */
export function ProjectAgentPart({ project }: { project: Project }) {
  const [saved, setSaved] = useState(0);
  // Only a successful receipt ends this decision. A refresh from another window must still warn.
  return <AgentSetting key={saved} project={project} saved={() => setSaved(saved + 1)} />;
}

function AgentSetting({ project, saved }: { project: Project; saved: () => void }) {
  const accounts = useAccounts().value;
  const host = useHost();
  const change = useChange();
  const { agent } = project;
  const { agent: chosen, pick, draft } = useChosen<Agent | null>(`of ${project.id}`, agent ?? null);
  // A setting without a model stays one until the owner takes a line: at each start they see which one it is then.
  const next = chosen ?? undefined;
  const account = accounts?.find((a) => a.id === next?.accountId);
  const shown = useShown(accounts && { agent }, { agent: "the agent of this project" });
  const now = accounts?.find((a) => a.id === agent?.accountId);
  return (
    <Fold id="agent" name="Agent for new tasks (default)" called="the agent for new tasks" written={accounts !== undefined && !same(next, agent)}
      says={agent ? now ? <Shown account={now} of={nextAs(agent.asks)} /> : <Inert text={agent.accountId} /> : "You choose at each start"}>{() => (
      <>
        <p>You can choose another when you approve a task.</p>
        {!accounts ? <p className="text-muted-foreground">The accounts have not loaded.</p> : (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <ModelPicker disabled={change.busy} setting called="Agent for new tasks" accounts={accounts} chosen={next} onPick={pick} whyNot={() => undefined}
              others={[{ title: "Ask me each time", chosen: next === undefined, onPick: () => pick(null) }]} />
            {account && <PaidBy account={account} className="text-sm text-muted-foreground" />}
          </div>
        )}
        {account && <NotListed account={account} asks={next?.asks} />}
        <Act change={change} shown={shown} off={same(next, agent) ? "Nothing is changed." : false} onAct={(was) =>
          void change.send<Project, SetAgent>(paths.project(project.id) + "/agent", { ...(next && { agent: next }), ...(was.agent && { was: was.agent }) }, {
            say: next ? "Saved. Nothing has started." : "Saved. Each start asks you.", sent: draft, focus: "agent",
            done: (answer) => { host.renew(paths.read.projects, (all) => all.map((p) => (p.id === answer.id ? answer : p))); saved(); },
          })}>Save this agent</Act>
      </>
    )}</Fold>
  );
}

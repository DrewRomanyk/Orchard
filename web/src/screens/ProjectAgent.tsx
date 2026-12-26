import { useState } from "react";
import * as paths from "../api/paths.ts";
import type { Id, Project, SetAgent } from "../api/types.ts";
import { Choice, Choices } from "../components/choice.tsx";
import { Inert } from "../text/Text.tsx";
import { Act } from "../ui/parts.tsx";
import { same, useShown } from "../ui/shown.ts";
import { useChange, useHost } from "../ui/use.ts";
import { ChooseAsks, notNamed, sentAsks, useAsks } from "./Asks.tsx";
import { useAccounts } from "./Limit.tsx";

/** Who does new work in a project, so that nobody chooses at every start. It permits nothing. */
export function ProjectAgentPart({ project, className }: { project: Project; className: string }) {
  const accounts = useAccounts().value;
  const host = useHost();
  const change = useChange();
  const { agent } = project;
  const [picked, pick] = useState<Id | null>();
  const id = picked === undefined ? agent?.accountId : picked ?? undefined;
  const choosing = useAsks(`agent ${project.id}`, (one) => (one === agent?.accountId ? agent.asks : undefined));
  const account = accounts?.find((a) => a.id === id);
  const next = id === undefined ? undefined : { accountId: id, ...sentAsks(choosing.of(id)) };
  const shown = useShown(accounts && { agent }, { agent: "the agent of this project" });
  return (
    <section aria-labelledby="agent" className={className}>
      <h2 id="agent" tabIndex={-1} className="text-lg font-semibold">Agent for new work</h2>
      <p className="text-muted-foreground">It is chosen already wherever you start something here. You can take another one there.</p>
      {!accounts ? <p className="text-muted-foreground">The accounts have not loaded.</p> : (
        <Choices>
          {accounts.map((a) => (
            <Choice key={a.id} group="agent" checked={a.id === id} onChoose={() => pick(a.id)} title={<Inert text={a.name} />}>Who pays: <Inert text={a.pays} /></Choice>
          ))}
          <Choice group="agent" checked={id === undefined} onChoose={() => pick(null)} title="Ask me each time" />
        </Choices>
      )}
      {account && <ChooseAsks group={`agent ${project.id}`} account={account} asking={choosing.of(account.id)} onAsk={(asked) => choosing.ask(account.id, asked)} />}
      <Act change={change} shown={shown} off={same(next, agent) ? "Nothing is changed." : id !== undefined && notNamed(choosing.of(id))} onAct={(was) =>
        void change.send<Project, SetAgent>(paths.project(project.id) + "/agent", { ...(next && { agent: next }), ...(was.agent && { was: was.agent }) }, {
          say: next ? "Saved. Nothing has started." : "Saved. Each start asks you.", sent: choosing.draft, focus: "agent",
          done: (answer) => { pick(undefined); host.renew(paths.read.projects, (all) => all.map((p) => (p.id === answer.id ? answer : p))); },
        })}>Save this agent</Act>
    </section>
  );
}

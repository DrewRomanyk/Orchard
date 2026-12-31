import { useMemo, useRef, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { LeftRun, Looked } from "../api/types.ts";
import { cardVariants } from "../components/card.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, Facts, Wait, When } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { useChange, useHandsOver, useRead } from "../ui/use.ts";

// Runs that a plugin started, before Orchard started agents only by itself. Nobody can ask any more how they
// are, so only the owner can say that one is over. Nothing here says it before.

const HEADING = "left-runs";

/** Stands on the page “Agents and plans” as long as there is one. */
export function LeftRuns() {
  const left = useRead(paths.read.leftRuns);
  // Most owners have none, so nothing is said about them before that is known.
  return (left.value !== undefined || left.refusal !== undefined) && (
    <Wait of={left} what="runs of a plugin">
      {(all) => all.length > 0 && (
        <section aria-labelledby={HEADING} className="grid grid-cols-[minmax(0,1fr)] gap-3 pb-6 font-sans text-base">
          <h2 id={HEADING} tabIndex={-1} className="text-lg font-semibold">Agents that may still work</h2>
          <p className="text-muted-foreground">Orchard starts agents only by itself now, and plugins are gone. Until you looked for {all.length === 1 ? "this agent, nothing else starts in its place" : "one of these agents, nothing else starts in its place"}.</p>
          {all.map((one) => <One key={one.phaseId} run={one} />)}
        </section>
      )}
    </Wait>
  );
}

const lines = (name: string, path: string | undefined): [string, ReactNode][] => (path === undefined ? [] : [[name, <Path>{path}</Path>]]);
const Path = ({ children }: { children: string }) => <span className="font-mono text-sm wrap-anywhere"><Inert text={children} /></span>;

function One({ run: { phaseId, generation, says, since, folder, account, plugin, notes } }: { run: LeftRun }) {
  const change = useChange();
  const box = useRef<HTMLElement>(null);
  const after = useMemo(() => [HEADING, "accounts"], []);
  useHandsOver(box, after);
  const shown = useShown({ phaseId, generation, says, folder, account, plugin, notes }, {
    phaseId: "the run", generation: "the run", says: "where to look", folder: "its folder", account: "its account", plugin: "its plugin", notes: "where its notes are",
  });
  return (
    <article ref={box} className={cardVariants({ tone: "needs" })}>
      <p><Inert text={says} /></p>
      <Facts rows={[
        ["Started", <When at={since} />], ["Account", <Inert text={account} />], ["Its folder", <Path>{folder}</Path>],
        ...lines("The plugin", plugin), ...lines("The plugin’s notes", notes),
      ]} />
      <Act look="go" change={change} shown={shown} onAct={(was) => void change.send<LeftRun[], Looked>(`${paths.leftRun(was.phaseId)}/looked`, { generation: was.generation }, {
        say: "That run is over. The next agent may start", focus: after,
      })}>I looked, and it does not work any more</Act>
    </article>
  );
}

/** Under “Needs you”. */
export const LeftRunsWait = ({ many }: { many: number }) => many > 0 && (
  <section aria-label="Agents that may still work" className={cardVariants({ tone: "needs" })}>
    <p><b>{many === 1 ? "An agent of a plugin" : `${many} agents of plugins`} may still work.</b> Orchard cannot ask any more. Look for {many === 1 ? "it" : "them"}, and then say so on <a href={href(["accounts"])}>Agents and plans</a>.</p>
  </section>
);

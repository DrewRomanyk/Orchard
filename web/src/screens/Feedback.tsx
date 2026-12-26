import { useState } from "react";
import * as paths from "../api/paths.ts";
import type { Feedback, Id } from "../api/types.ts";
import { Inert, Said } from "../text/Text.tsx";
import { More, Wait, When } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useRead } from "../ui/use.ts";
import { count } from "../ui/words.ts";

const FEW = 5;

/** What got in the way of the project's workers, newest first. */
export function FeedbackArea({ project }: { project: Id }) {
  const [all, setAll] = useState(false);
  return (
    <section aria-labelledby="feedback">
      <h2 id="feedback">What workers reported</h2>
      <Wait of={useRead(paths.read.feedback(project))} what="what workers reported">
        {(given) => (
          <>
            {!given.length && <p>Nothing yet. Workers can report here what got in their way.</p>}
            <ul className="plain rows">{(all ? given : given.slice(0, FEW)).map((one) => <li key={one.id} className="item"><One given={one} /></li>)}</ul>
            {!all && given.length > FEW && (
              <button type="button" className="btn plain" onClick={() => setAll(true)}>Show {count(given.length - FEW, "older report")}</button>
            )}
          </>
        )}
      </Wait>
    </section>
  );
}

function One({ given: g }: { given: Feedback }) {
  return (
    <>
      <p>
        {g.taskId
          ? <a href={href(["tasks", g.taskId], { phase: g.phaseId })}><Inert text={g.phaseName ?? "Phase"} />: <Inert text={g.taskTitle ?? "Task"} /></a>
          : <b>The Lead</b>}
      </p>
      <p className="src">
        <span><Inert text={g.account} /></span>
        <When at={g.at} />
      </p>
      <Said lead={g.taskId ? undefined : "says"} by={g.taskId ? "The worker reports" : "The Lead reports"}>
        <p><b>Expected:</b> <Inert text={g.expected} /></p>
        <p><b>Saw:</b> <Inert text={g.observed} /></p>
        <p><b>It cost:</b> <Inert text={g.impact} /></p>
      </Said>
      {(g.reproduction ?? g.hypothesis) !== undefined && (
        <More title="How to see it, and why it may happen">{() => (
          <Said by={g.taskId ? "The worker reports" : "The Lead reports"}>
            {g.reproduction && <p><b>To see it:</b> <Inert text={g.reproduction} /></p>}
            {g.hypothesis && <p><b>Its guess:</b> <Inert text={g.hypothesis} /></p>}
          </Said>
        )}</More>
      )}
    </>
  );
}

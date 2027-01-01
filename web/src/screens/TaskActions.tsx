import type { ActionComparison, ActionRow } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";

function Pair({ rows }: { rows: ActionRow[] }) {
  return (
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      {(["workflow", "task"] as const).map((side) => (
        <div key={side} className="min-w-0">
          <h4 className="font-semibold">{side === "workflow" ? "Workflow" : "This task"}</h4>
          {rows.map((row) => (
            <p key={JSON.stringify([row.step, row.action])} className="wrap-anywhere">
              {row.step !== "This task" && <><Inert text={row.step} /> · </>}
              {row.title} · {row[side]}{side === "task" && row.source && <> · {row.source}</>}
            </p>
          ))}
        </div>
      ))}
    </div>
  );
}

export function TaskActions({ limits }: { limits: ActionComparison | undefined }) {
  if (!limits) return null;
  const different = limits.rows.filter((row) => row.source && row.source !== "Workflow");
  return (
    <section className="grid gap-2" aria-label="Actions for this task">
      {limits.changed && <p role="alert">{limits.changed} Review what changed.</p>}
      {different.length > 0 && <Pair rows={different} />}
      <details>
        <summary className="cursor-pointer font-medium">All steps and actions</summary>
        <Pair rows={limits.rows} />
      </details>
    </section>
  );
}

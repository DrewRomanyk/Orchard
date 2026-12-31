import { useId, useState } from "react";
import { cn } from "cn";
import type { Project, Workflow } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { cardVariants } from "../components/card.tsx";
import { ArrowDown, ArrowRight, ArrowUp, Plus } from "../components/icons.tsx";
import { Textarea } from "../components/textarea.tsx";
import { useRoomForPanel } from "../frame/SidePanel.tsx";
import { plain } from "../text/inert.ts";
import { Inert } from "../text/Text.tsx";
import { compare, condense } from "../ui/lines.ts";
import { More } from "../ui/parts.tsx";
import { ProjectName } from "../ui/project.tsx";
import { useDraft } from "../ui/use.ts";
import { Compared } from "./DesignView.tsx";
import { changesIn, copyOf, edit, type Draft, type DraftStep, type Edit, type Lane } from "./workflowDraft.ts";

export function WorkflowCopy({ flow, project }: { flow: Workflow; project?: Project }) {
  const [kept, keep] = useDraft<Draft>(JSON.stringify(["workflow copy", project?.id, flow.id, flow.fingerprint]));
  const draft = kept ?? copyOf(flow);
  const [selected, select] = useState<string>();
  const beside = useRoomForPanel();
  const panel = useId();
  const changes = changesIn(draft);
  const chosen = draft.lanes.find((lane) => lane.steps.some(({ key }) => key === selected));
  const one = chosen?.steps.find(({ key }) => key === selected);
  function reveal() {
    if (!beside) requestAnimationFrame(() => document.getElementById(panel)?.parentElement?.scrollIntoView({ block: "nearest" }));
  }
  function change(action: Edit) {
    const next = edit(draft, action);
    keep(next);
    if ("add" in action) select(next.lanes.find(({ name }) => name === action.add)?.steps.at(-1)?.key);
    if ("remove" in action) select(undefined);
    if ("add" in action || "move" in action) reveal();
  }
  const inspector = chosen && one && <Inspector id={panel} lane={chosen} one={one} change={change} />;
  return (
    <section aria-label="Edit a copy" className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <header>
        <h2 className="text-lg font-semibold">Edit a copy</h2>
        <p className="text-sm text-muted-foreground">{project ? <ProjectName of={project} /> : "All projects"} · Current tasks stay as they are.</p>
      </header>
      <div className={cn("grid grid-cols-[minmax(0,1fr)] items-start gap-6", beside && inspector && "grid-cols-[minmax(0,3fr)_minmax(20rem,2fr)]")}>
        <ol aria-label="Phases" className={cn("grid list-none grid-cols-[minmax(0,1fr)] items-start gap-6", beside && "grid-cols-2")}>
          {draft.lanes.map(({ name, steps }, i) => (
            <li key={name} className="relative grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 rounded-lg border border-border bg-muted p-2.5">
              {i > 0 && <ArrowRight className={cn("absolute size-4 text-muted-foreground", beside ? "top-3 -left-5" : "-top-5 left-1/2 -translate-x-1/2 rotate-90")} />}
              <h3 className="flex min-h-8 items-center px-1 text-base font-semibold"><Inert text={name} /></h3>
              <ol aria-label={`Steps of ${plain(name)}`} className="grid list-none grid-cols-[minmax(0,1fr)] gap-2">
                {steps.map(({ key, source, step }) => {
                  const open = selected === key;
                  const status = !source ? "Added" : step.purpose !== source.purpose || step.proof !== source.proof ? "Edited" : undefined;
                  return (
                    <li key={key} className="grid min-w-0 scroll-mt-16 grid-cols-[minmax(0,1fr)] gap-1.5">
                      <button type="button" aria-expanded={open} aria-controls={open ? panel : undefined} onClick={() => { select(open ? undefined : key); if (!open) reveal(); }}
                        className="grid gap-0.5 rounded-md border border-border bg-background px-3 py-2.5 text-left hover:bg-hover aria-expanded:border-primary aria-expanded:bg-accent">
                        <span className="font-semibold"><Inert text={step.name} />{status && <span className="text-sm font-normal text-primary"> · {status}</span>}</span>
                        <span className="text-xs text-muted-foreground">{step.review && "Independent review · "}{step.readOnly ? "Reads only" : "May change files"}</span>
                      </button>
                      {!beside && open && inspector}
                    </li>
                  );
                })}
              </ol>
              <Button variant="ghost" aria-label={`Add a read-only step to ${plain(name)}`} onClick={() => change({ add: name })}><Plus />Add a read-only step</Button>
            </li>
          ))}
        </ol>
        {beside && inspector}
      </div>
      {changes.length > 0 && (
        <More title="Compare with the original">{() => changes.map(({ name, was, now }) => (
          <div key={name} className="grid w-full grid-cols-[minmax(0,1fr)] gap-1">
            <h3 className="text-sm font-semibold"><Inert text={name} /></h3>
            <Compared rows={was === undefined ? now.split("\n").map((text) => ({ kind: "line", line: { kind: "added", text } })) : condense(compare(was, now), 1)} />
          </div>
        ))}</More>
      )}
    </section>
  );
}

function Inspector({ id, lane, one, change }: { id: string; lane: Lane; one: DraftStep; change: (action: Edit) => void }) {
  const { step, key, source } = one;
  return (
    <section id={id} aria-labelledby={id + "-name"} className={cardVariants()}>
      <h3 id={id + "-name"} className="font-semibold"><Inert text={step.name} /></h3>
      {(["purpose", "proof"] as const).map((field) => (
        <label key={field} className="grid gap-1 text-sm font-medium">
          {field === "purpose" ? "Instruction" : "Done when"}
          <Textarea className="font-normal" value={step[field]} onChange={(event) => change({ key, field, text: event.target.value })} />
        </label>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" disabled={lane.steps[0] === one} onClick={() => change({ key, move: -1 })}><ArrowUp />Move up</Button>
        <Button variant="outline" size="sm" disabled={lane.steps.at(-1) === one} onClick={() => change({ key, move: 1 })}><ArrowDown />Move down</Button>
        {!source && <Button variant="ghost" size="sm" onClick={() => change({ key, remove: true })}>Remove</Button>}
      </div>
    </section>
  );
}

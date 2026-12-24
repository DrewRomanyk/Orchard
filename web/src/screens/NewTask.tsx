import { useEffect, useRef, useState } from "react";
import { LONGEST_DESIGN, LONGEST_TITLE } from "../api/generated.ts";
import * as paths from "../api/paths.ts";
import type { NewTask, Pack, Project, Task, Workflow } from "../api/types.ts";
import { plain } from "../text/inert.ts";
import { Inert } from "../text/Text.tsx";
import { Act, Field, Missing, Title, Unsure, Wait, WaitPage } from "../ui/parts.tsx";
import { go, href } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { useChange, useDraft, useHost, useRead, useUnsure } from "../ui/use.ts";
import { ONLY_YOU, tooLong } from "../ui/words.ts";
import { hintOf, holdsOutcome, withOutcome } from "./taskDraft.ts";

interface Draft {
  title: string;
  outcome: string;
  workflow?: string;
  /** Absent until the owner changes the template. */
  design?: string;
  /**
   * What stands in the design's section "Outcome" while the field is empty, from the template that the design came from.
   * As long as this is here, that section follows the field. It goes for good once the owner writes there.
   */
  hint?: string;
}

export function NewTaskPage({ projectId }: { projectId: string }) {
  const packs = useRead(paths.read.packs);
  // The one just picked in the form. The focus then stays there. Any other way here is a new page.
  const picked = useRef<string>(undefined);
  useEffect(() => { if (picked.current !== projectId) picked.current = undefined; }, [projectId]);
  return (
    <WaitPage of={useRead(paths.read.projects)} name="project">
      {(projects) => {
        const project = projects.find((p) => p.id === projectId);
        if (!project) return <Missing title="This project does not exist" />;
        return (
          <div className="page form">
            <p className="crumb"><a href={href(["projects", projectId])}><Inert text={project.name} /></a></p>
            <Title key={projectId} focus={picked.current !== projectId} name="New task">Write a task</Title>
            <p className="lede">Say what should be true at the end. No agent sees it until you approve the design and start the work.</p>
            <Wait of={packs} what="workflows">
              {(all) => <Form projectId={projectId} projects={projects} packs={all} onPick={(to) => (picked.current = to)} />}
            </Wait>
          </div>
        );
      }}
    </WaitPage>
  );
}

/** Whether the owner wrote anything that would be a loss. */
const hasWords = (draft: Draft | undefined) => !!draft && (draft.title !== "" || draft.outcome !== "" || draft.design !== undefined);

function Form({ projectId, projects, packs, onPick }: { projectId: string; projects: Project[]; packs: Pack[]; onPick: (project: string) => void }) {
  const [draft = { title: "", outcome: "" }, keep] = useDraft<Draft>(`new-task ${projectId}`);
  const set = (next: Draft) => keep(hasWords(next) || next.workflow !== undefined ? next : undefined);
  /** The project for which the owner asked to create it. */
  const [asked, setAsked] = useState<string>();
  const path = paths.project(projectId) + "/tasks";
  const host = useHost();
  const change = useChange(undefined, true);
  const unsure = useUnsure(path);
  const workflows = packs.flatMap((pack) => pack.workflows);
  const chosen = workflows.find((w) => w.id === draft.workflow) ?? (workflows.length === 1 ? workflows[0] : undefined);
  const template = chosen?.designTemplate ?? "";
  const untouched = withOutcome(template, "", draft.outcome, hintOf(template));
  const design = draft.design ?? untouched;
  const write = (text: string) => {
    const { design: was, hint: _, ...rest } = draft;
    const hint = was === undefined ? hintOf(template) : draft.hint;
    const follows = hint !== undefined && holdsOutcome(text, draft.outcome, hint);
    set({ ...rest, design: text, ...(follows && { hint }) });
  };
  const missing =
    !chosen ? "Choose a workflow."
    : !draft.title.trim() ? "Give the task a title."
    : !draft.outcome.trim() ? "Write the outcome."
    : !design.trim() ? "Write a design, even a short one."
    : undefined;
  const long = tooLong("The title", draft.title.trim(), LONGEST_TITLE) ?? tooLong("The design", design, LONGEST_DESIGN);
  const shown = useShown({ workflows }, { workflows: "the workflows you can choose from" });
  const save = (was: { workflows: Workflow[] }) => {
    setAsked(projectId);
    if (missing || !chosen) return;
    void change.send<Task, NewTask>(path, {
      title: draft.title.trim(), outcome: draft.outcome.trim(), workflow: chosen.id, design,
      fingerprint: was.workflows.find((w) => w.id === chosen.id)?.fingerprint ?? "",
    }, {
      say: "Task created. Nothing has started.", sent: `new-task ${projectId}`,
      next: (task) => go(href(["tasks", task.id], { show: "design" })),
    });
  };
  /** What is written goes along, unless something else is already written there. */
  const move = (to: string) => {
    const there = `new-task ${to}`;
    if (!hasWords(host.draft<Draft>(there)) && host.draft(`new-task ${projectId}`) !== undefined) {
      host.setDraft(there, draft);
      keep(undefined);
    }
    onPick(to);
    go(href(["projects", to, "new"]), { replace: true });
  };
  if (!workflows.length) return <p>No workflow is installed, so a task has no phases to follow. Look at <a href={href(["packs"])}>Packs</a>.</p>;
  return (
    <>
      <fieldset className="whole" disabled={change.busy || unsure}>
      {projects.length > 1 && projects.some((p) => p.id === projectId) && (
        <Field label="Project">
          {(ids) => (
            <select {...ids} value={projectId} onChange={(e) => move(e.target.value)}>
              {projects.map((p) => <option key={p.id} value={p.id}>{plain(p.name)}</option>)}
            </select>
          )}
        </Field>
      )}
      <Field label="Title">
        {(ids) => <input {...ids} value={draft.title} onChange={(e) => set({ ...draft, title: e.target.value })} />}
      </Field>
      <Field label="Outcome" hint="What a person can do or see when this is done.">
        {(ids) => <textarea {...ids} rows={3} value={draft.outcome} onChange={(e) => {
          const outcome = e.target.value;
          set({ ...draft, outcome, ...(draft.design !== undefined && { design: withOutcome(draft.design, draft.outcome, outcome, draft.hint) }) });
        }} />}
      </Field>
      <fieldset>
        <legend>Workflow</legend>
        <ul className="plain options">
          {packs.flatMap((pack) => pack.workflows.map((flow) => (
            <li key={flow.id}>
              <label>
                <input type="radio" name="workflow" checked={chosen?.id === flow.id} onChange={() => set({ ...draft, workflow: flow.id })} />
                <span>
                  <b><Inert text={flow.name} /></b>
                  <small><Inert text={flow.description} /></small>
                  <small>Phases: <Inert text={flow.phases.map((p) => p.name).join(", then ")} /></small>
                  <small>Pack: <Inert text={pack.name} />{pack.from !== "orchard" && ", not Orchard’s own"}</small>
                </span>
              </label>
            </li>
          )))}
        </ul>
      </fieldset>
      {chosen && (
        <>
          <Field label="Design" hint={`Starts from the workflow’s template, with your outcome in it. Changes to sections such as Acceptance and Scope are pointed out later. ${ONLY_YOU}`}>
            {(ids) => <textarea {...ids} className="design-text" rows={18} value={design} onChange={(e) => write(e.target.value)} />}
          </Field>
          {draft.design !== undefined && draft.design !== untouched && (
            <button type="button" className="link" onClick={() => {
              const { design: _, hint: __, ...rest } = draft;
              set(rest);
            }}>Replace my text with this workflow’s template</button>
          )}
        </>
      )}
      </fieldset>
      {asked === projectId && missing && <p className="note bad" role="alert">{missing}</p>}
      {unsure && <Unsure path={path} what="task" where="the project" />}
      <Act look="go" change={change} shown={shown} off={long} onAct={save}>Create task</Act>
      <p className="quiet">This starts nothing. You approve the design next.</p>
    </>
  );
}

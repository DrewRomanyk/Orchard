import { useState } from "react";
import * as paths from "../api/paths.ts";
import type { NewTask, Project, Task, Workflow } from "../api/types.ts";
import { plain } from "../text/inert.ts";
import { Inert } from "../text/Text.tsx";
import { Act, Field, Missing, Title, Unsure, Wait, WaitPage } from "../ui/parts.tsx";
import { go, href } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { useChange, useDraft, useHost, useRead, useUnsure } from "../ui/use.ts";

interface Draft {
  title: string;
  outcome: string;
  workflow?: string;
  /** Absent until the owner changes the template. */
  design?: string;
}

export function NewTaskPage({ projectId }: { projectId: string }) {
  const packs = useRead(paths.read.packs);
  return (
    <WaitPage of={useRead(paths.read.projects)} name="project">
      {(projects) => {
        const project = projects.find((p) => p.id === projectId);
        if (!project) return <Missing title="This project does not exist" />;
        return (
          <div className="page form">
            <p className="crumb"><a href={href(["projects", projectId])}><Inert text={project.name} /></a></p>
            <Title name="New task">Write a task</Title>
            <p className="lede">Say what should be true at the end. No agent sees it until you approve the design and start the work.</p>
            <Wait of={packs} what="workflows">
              {(all) => <Form projectId={projectId} projects={projects} workflows={all.flatMap((p) => p.workflows)} />}
            </Wait>
          </div>
        );
      }}
    </WaitPage>
  );
}

function Form({ projectId, projects, workflows }: { projectId: string; projects: Project[]; workflows: Workflow[] }) {
  const [draft = { title: "", outcome: "" }, set] = useDraft<Draft>(`new-task ${projectId}`);
  const [asked, setAsked] = useState(false);
  const path = paths.project(projectId) + "/tasks";
  const host = useHost();
  const change = useChange(undefined, true);
  const unsure = useUnsure(path);
  const chosen = workflows.find((w) => w.id === draft.workflow) ?? (workflows.length === 1 ? workflows[0] : undefined);
  const design = draft.design ?? chosen?.designTemplate ?? "";
  const missing =
    !chosen ? "Choose a workflow."
    : !draft.title.trim() ? "Give the task a title."
    : !draft.outcome.trim() ? "Write the outcome."
    : !design.trim() ? "Write a design, even a short one."
    : undefined;
  const shown = useShown({ workflows }, { workflows: "the workflows you can choose from" });
  const save = (was: { workflows: Workflow[] }) => {
    setAsked(true);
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
    if (host.draft(there) === undefined && host.draft(`new-task ${projectId}`) !== undefined) {
      host.setDraft(there, draft);
      set(undefined);
    }
    go(href(["projects", to, "new"]), { replace: true });
  };
  if (!workflows.length) return <p>No workflow is installed, so a task has no phases to follow. Look at <a href={href(["packs"])}>Packs</a>.</p>;
  return (
    <>
      <fieldset className="whole" disabled={unsure}>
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
        {(ids) => <textarea {...ids} rows={3} value={draft.outcome} onChange={(e) => set({ ...draft, outcome: e.target.value })} />}
      </Field>
      <fieldset>
        <legend>Workflow</legend>
        <ul className="plain options">
          {workflows.map((flow) => (
            <li key={flow.id}>
              <label>
                <input type="radio" name="workflow" checked={chosen?.id === flow.id} onChange={() => set({ ...draft, workflow: flow.id })} />
                <span>
                  <b><Inert text={flow.name} /></b>
                  <small><Inert text={flow.description} /></small>
                  <small>Phases: <Inert text={flow.phases.map((p) => p.name).join(", then ")} /></small>
                </span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      {chosen && (
        <>
          <Field label="Design" hint="Starts from the workflow’s template. Changes to sections such as Acceptance and Scope are pointed out later.">
            {(ids) => <textarea {...ids} className="design-text" rows={18} value={design} onChange={(e) => set({ ...draft, design: e.target.value })} />}
          </Field>
          {draft.design !== undefined && draft.design !== chosen.designTemplate && (
            <button type="button" className="link" onClick={() => {
              const { design: _, ...rest } = draft;
              set(rest);
            }}>Replace my text with this workflow’s template</button>
          )}
        </>
      )}
      </fieldset>
      {asked && missing && <p className="note bad" role="alert">{missing}</p>}
      {unsure && <Unsure path={path} what="task" where="the project" />}
      <Act look="go" change={change} shown={shown} onAct={save}>Create task</Act>
      <p className="quiet">This starts nothing. You approve the design next.</p>
    </>
  );
}

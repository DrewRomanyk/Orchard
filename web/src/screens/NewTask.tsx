import { useContext, useEffect, useRef, useState } from "react";
import { LONGEST_DESIGN, LONGEST_TITLE } from "../api/generated.ts";
import { together } from "../api/host.ts";
import * as paths from "../api/paths.ts";
import type { Draft, NewTask, Pack, Project, Task, Workflow } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Choice, Choices } from "../components/choice.tsx";
import { Inert } from "../text/Text.tsx";
import { arrive, isUnheard, writesElsewhere } from "../ui/focus.ts";
import { Create, Field, Missing, Title, Unsure, Wait, WaitPage } from "../ui/parts.tsx";
import { phasesInShort } from "../ui/phases.ts";
import { ProjectName } from "../ui/project.tsx";
import { go, href, NEEDS_YOU } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { focusOn, useChange, useDraft, useHost, useRead, useSending, useSent, useUnsure, VoiceContext } from "../ui/use.ts";
import { ONLY_YOU, tooLong } from "../ui/words.ts";
import { ProjectChoice } from "./Choices.tsx";
import { AboutDraft, AsksFirst, ThrowAway, useLeft } from "./Drafts.tsx";
import { PhasesOfFlow } from "./PhaseCards.tsx";
import { hintOf, holdsOutcome, withOutcome } from "./taskDraft.ts";

interface Words {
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

/** The name of a form. What the owner changes of a draft belongs to that draft, whatever project they pick for it. */
const formOf = (projectId: string, draft?: number, thread?: string) => draft === undefined ? `new-task ${projectId}${thread === undefined ? "" : ` ${thread}`}` : `draft ${draft}`;

const tasksOf = (projectId: string) => `${paths.project(projectId)}/tasks`;

/** What an unknown answer to "Create task" is known by. Each form that sends to a project has its own. */
const sentFrom = (projectId: string, draft?: number, thread?: string) => `${tasksOf(projectId)} ${formOf(projectId, draft, thread)}`;

/** Takes along what the owner wrote elsewhere for a task, unless something is already written in the form. */
export function beginForm(host: ReturnType<typeof useHost>, projectId: string, outcome: string): boolean {
  const key = formOf(projectId);
  if (host.draft(key) !== undefined) return false;
  host.setDraft(key, { title: "", outcome });
  return true;
}

/**
 * The form for whoever writes the task and its design themselves. `draft` is the number of what a connected tool wrote down. The form then begins with its words.
 */
export function WriteTaskPage({ projectId, draft }: { projectId: string; draft: string | null }) {
  return draft === null ? <Empty projectId={projectId} /> : <Drafted projectId={projectId} number={Number(draft)} />;
}

function Drafted({ projectId, number }: { projectId: string; number: number }) {
  const { drafts, draft, gone } = useLeft(number);
  const [projects, packs] = [useRead(paths.read.projects), useRead(paths.read.packs)];
  return (
    <Wait of={together({ drafts, projects })} what="the draft">
      {({ projects }) => !draft ? <Gone projectId={projectId} number={number} project={projects.find((p) => p.id === projectId)} /> : (
        <div className="page form">
          <Title name="Draft of a task">Draft of a task</Title>
          <AboutDraft draft={draft} project={projects.find((p) => p.id === projectId)} others={projects.some((p) => p.id !== projectId)} />
          <Wait of={packs} what="workflows">
            {(all) => <Form projectId={projectId} projects={projects} packs={all} begun={{ draft, gone }} onPick={() => {}} />}
          </Wait>
        </div>
      )}
    </Wait>
  );
}

/** The page of a draft that went before the owner came here. What they had written about it is still theirs. */
function Gone({ projectId, number, project }: { projectId: string; number: number; project: Project | undefined }) {
  const host = useHost();
  const [kept, keep] = useDraft<Words>(formOf(projectId, number));
  const at = sentFrom(projectId, number);
  const lost = useUnsure(at);
  const texts = kept ? [["Title", kept.title], ["Outcome", kept.outcome], ["Brief", kept.design ?? ""]].filter(([, text]) => text) : [];
  return (
    <Missing title="This draft is not here any more" why={lost ? undefined : "You used it or threw it away, you disconnected its tool, or nobody opened it for 30 days."}>
      {lost && <Lost at={at} projectId={projectId} project={project} />}
      {texts.length > 0 && (
        <section aria-labelledby="kept" className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-3">
          <h2 id="kept">What stood in your form</h2>
          <p>It is only on this page. No other page and no list has it.</p>
          {texts.map(([name, text]) => (
            <div key={name} className="grid w-full grid-cols-[minmax(0,1fr)] gap-1">
              <h3>{name}</h3>
              <blockquote className="border-l-3 border-input pl-3.5 whitespace-pre-wrap wrap-anywhere"><Inert text={text!} /></blockquote>
            </div>
          ))}
          <Button variant="outline" onClick={() => { host.forget(at); keep(undefined); focusOn("title"); }}>Discard changes</Button>
        </section>
      )}
    </Missing>
  );
}

/** The answer to "Create task" never came, and the draft went meanwhile. That says enough, so what that tap itself said goes. */
function Lost({ at, projectId, project }: { at: string; projectId: string; project: Project | undefined }) {
  const { say, troubles } = useContext(VoiceContext);
  const box = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const quiet = () => troubles.drop(at);
    quiet();
    if (!writesElsewhere()) arrive(box.current);
    if (isUnheard(box.current)) say("The answer got lost, and the draft is gone.");
    return troubles.subscribe(quiet);
  }, [say, troubles, at]);
  return (
    <p className="note" role="status" tabIndex={-1} ref={box}>
      The answer got lost, and the draft is gone. Your task was probably created. Look in <a href={href(["projects", projectId])}>{project ? <ProjectName of={project} /> : "the project"}</a>.
    </p>
  );
}

function Empty({ projectId }: { projectId: string }) {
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
            <Title key={projectId} focus={picked.current !== projectId} name="New task">Write a task</Title>
            <p className="lede">{UNSEEN}</p>
            <Wait of={packs} what="workflows">
              {(all) => <Form projectId={projectId} projects={projects} packs={all} onPick={(to) => (picked.current = to)} />}
            </Wait>
          </div>
        );
      }}
    </WaitPage>
  );
}

const UNSEEN = "Say what should be true at the end. No agent sees it before you say yes to the brief and start one.";

/** Beside a thread that the owner makes a task of. They chose the project and the initiative there. Nothing of the thread goes into the task by itself. */
export function TaskOfThread({ thread, project, initiative, off }: { thread: string; project: Project; initiative: string | undefined; off?: string | undefined }) {
  return (
    <div className="form grid grid-cols-[minmax(0,1fr)] gap-4">
      <p>{UNSEEN}</p>
      <Wait of={useRead(paths.read.packs)} what="workflows">
        {(all) => <Form key={project.id} projectId={project.id} projects={[project]} packs={all} thread={thread} initiative={initiative} off={off} onPick={() => {}} />}
      </Wait>
    </div>
  );
}

/** Whether nobody knows yet what became of such a task. Until then it has to stay what it was. */
export function useTaskSent(projectId: string, thread: string): boolean {
  const at = sentFrom(projectId, undefined, thread);
  const [unsure, sending] = [useUnsure(at), useSending(at)];
  return unsure || sending;
}

/** What is written for one project goes along to another one, unless something else is already written there. */
export function moveWords(host: ReturnType<typeof useHost>, from: string, to: string, thread?: string): void {
  const [here, there] = [formOf(from, undefined, thread), formOf(to, undefined, thread)];
  const words = host.draft<Words>(here);
  if (words === undefined || hasWords(host.draft<Words>(there))) return;
  host.setDraft(there, words);
  host.setDraft(here, undefined);
}

/** Whether the owner wrote anything that would be a loss. */
const hasWords = (draft: Words | undefined) => !!draft && (draft.title !== "" || draft.outcome !== "" || draft.design !== undefined);

const written = ({ title, outcome, design }: Draft): Words => ({ title, outcome, ...(design !== undefined && { design }) });

/** Lines enough for all of a text, also on a phone, in a browser that cannot fit a field to its text. */
const linesOf = (text: string) => text.split("\n").reduce((sum, line) => sum + 1 + Math.floor(line.length / 30), 0);

function Form({ projectId, projects, packs, begun, thread, initiative, off, onPick }: {
  projectId: string; projects: Project[]; packs: Pack[]; begun?: { draft: Draft; gone: boolean }; thread?: string | undefined; initiative?: string | undefined; off?: string | undefined; onPick: (project: string) => void;
}) {
  const key = formOf(projectId, begun?.draft.number, thread);
  const [kept, keep] = useDraft<Words>(key);
  const draft = kept ?? (begun ? written(begun.draft) : { title: "", outcome: "" });
  const set = (next: Words) => keep(begun || hasWords(next) || next.workflow !== undefined ? next : undefined);
  const here = projects.some((p) => p.id === projectId);
  /** The project for which the owner asked to create it. */
  const [asked, setAsked] = useState<string>();
  const at = sentFrom(projectId, begun?.draft.number, thread);
  const host = useHost();
  const sent = useChange(undefined, true);
  // It can also be on its way from before the owner left and came back.
  const change = { ...sent, busy: useSending(at) || sent.busy };
  const unsure = useUnsure(at);
  // The workflow can have other steps and another template by now, or be gone. What was sent stays on the page and goes out again.
  const last = useSent<NewTask>(at);
  const workflows = packs.flatMap((pack) => pack.workflows);
  const chosen = workflows.find((w) => w.id === (last?.workflow ?? draft.workflow)) ?? (workflows.length === 1 && !last ? workflows[0] : undefined);
  /** Steps that are other ones now are not what was sent. */
  const asSent = !last || last.fingerprint === chosen?.fingerprint;
  // Where an agent designs, the owner writes only the brief.
  const isDesigned = chosen?.briefTemplate !== undefined;
  const template = chosen?.briefTemplate ?? chosen?.designTemplate ?? "";
  const untouched = withOutcome(template, "", draft.outcome, hintOf(template));
  const design = last?.design ?? draft.design ?? untouched;
  const fields = { title: useRef<HTMLTextAreaElement>(null), outcome: useRef<HTMLTextAreaElement>(null), design: useRef<HTMLTextAreaElement>(null) };
  const tools = begun && written(begun.draft);
  /** What the owner changed of the tool's words, from the top. */
  const changed = tools ? (["title", "outcome", "design"] as const).filter((field) => draft[field] !== tools[field]) : [];
  const lost = unsure && begun?.gone;
  const write = (text: string) => {
    const { design: was, hint: _, ...rest } = draft;
    const hint = was === undefined ? hintOf(template) : draft.hint;
    const follows = hint !== undefined && holdsOutcome(text, draft.outcome, hint);
    set({ ...rest, design: text, ...(follows && { hint }) });
  };
  const missing =
    !here ? "Pick a project."
    : !chosen ? "Choose a workflow."
    : !draft.title.trim() ? "Give the task a title."
    : !draft.outcome.trim() ? "Write the outcome."
    : !design.trim() ? "Write a brief, even a short one."
    : undefined;
  const long = tooLong("The title", draft.title.trim(), LONGEST_TITLE) ?? tooLong("The brief", design, LONGEST_DESIGN);
  const shown = useShown({ workflows }, { workflows: "the workflows you can choose from" });
  const make = (was: { workflows: Workflow[] }) => {
    setAsked(projectId);
    if (missing || !chosen) return undefined;
    return {
      title: draft.title.trim(), outcome: draft.outcome.trim(), workflow: chosen.id, design,
      fingerprint: was.workflows.find((w) => w.id === chosen.id)?.fingerprint ?? "",
      ...(begun && { draft: begun.draft.number }), ...(thread !== undefined && { thread }), ...(initiative !== undefined && { initiative }),
    };
  };
  const send = (body: Omit<NewTask, "requestId">) => void change.send<Task, NewTask>(tasksOf(projectId), body, {
    say: "Task created. Nothing has started.", sent: key, at,
    next: (task) => go(href(["tasks", task.id], { show: task.designing ? "brief" : "design" })),
  });
  const move = (to: string) => {
    if (begun) return go(href(["projects", to, "new"], { draft: String(begun.draft.number) }), { replace: true });
    moveWords(host, projectId, to);
    onPick(to);
    go(href(["projects", to, "write"]), { replace: true });
  };
  if (!workflows.length && !last) return <p>No workflow is installed, so a task has no phases to follow. Look at <a href={href(["packs"])}>Packs</a>.</p>;
  // Whatever a tool wrote is all in sight, so nothing of it waits below the edge of a field.
  const whole = begun && "grows";
  return (
    <>
      <fieldset className="whole" disabled={change.busy || unsure}>
      {(here ? projects.length > 1 : begun) && (
        <Field label="Project">
          {(ids) => <ProjectChoice {...ids} projects={projects} value={here ? projects.find((one) => one.id === projectId) : undefined} onChange={move} className="justify-between border border-input text-foreground touch:min-h-touch" />}
        </Field>
      )}
      <Field label="Title">
        {(ids) => begun
          ? <textarea {...ids} ref={fields.title} className={whole} rows={linesOf(draft.title)} value={draft.title} onChange={(e) => set({ ...draft, title: e.target.value.replace(/\s*\n\s*/g, " ") })} />
          : <input {...ids} value={draft.title} onChange={(e) => set({ ...draft, title: e.target.value })} />}
      </Field>
      <Field label="Outcome" hint="What a person can do or see when this is done.">
        {(ids) => <textarea {...ids} ref={fields.outcome} className={whole} rows={begun ? linesOf(draft.outcome) : 3} value={draft.outcome} onChange={(e) => {
          const outcome = e.target.value;
          set({ ...draft, outcome, ...(draft.design !== undefined && { design: withOutcome(draft.design, draft.outcome, outcome, draft.hint) }) });
        }} />}
      </Field>
      <fieldset>
        <legend>Workflow</legend>
        <Choices>
          {packs.flatMap((pack) => pack.workflows.map((flow) => (
            <Choice key={flow.id} group="workflow" checked={chosen?.id === flow.id} onChoose={() => set({ ...draft, workflow: flow.id })} title={<Inert text={flow.name} />}>
              <span className="block"><Inert text={flow.description} /></span>
              {(chosen?.id !== flow.id || asSent) && <span className="block">Phases: <Inert text={phasesInShort(flow)} /></span>}
              <span className="block">Pack: <Inert text={pack.name} />{pack.from !== "orchard" && ", not Orchard’s own"}</span>
            </Choice>
          )))}
        </Choices>
        {/* Below all of them, so that none moves away under a finger when another one is chosen. */}
        {chosen && asSent && <div className="mt-3"><PhasesOfFlow flow={chosen} /></div>}
      </fieldset>
      {(chosen || last || draft.design !== undefined && begun) && (
        <>
          <Field label="Brief" hint={`${tools?.design === undefined || draft.design === undefined ? "Starts from the workflow’s template, with your outcome in it. " : changed.includes("design") ? "" : "The tool wrote this. "}${isDesigned ? "Say what you want and why. An agent asks you what is not clear, and then writes the design." : `Changes to sections such as Acceptance and Scope are pointed out later. ${ONLY_YOU}`}`}>
            {(ids) => <textarea {...ids} ref={fields.design} className={begun ? "design-text grows" : "design-text"} rows={begun ? linesOf(design) : 18} value={design} onChange={(e) => write(e.target.value)} />}
          </Field>
          {tools && changed.length > 0 && !begun.gone && (
            <AsksFirst asks what="Go back to what the tool wrote" says="Then your changes of the title, the outcome and the brief are gone. The workflow stays.">
              <Button variant="outline" onClick={() => {
                keep(draft.workflow === undefined ? undefined : { ...tools, workflow: draft.workflow });
                fields[changed[0]!].current?.focus();
              }}>Discard changes</Button>
            </AsksFirst>
          )}
          {chosen && draft.design !== undefined && draft.design !== untouched && (
            <button type="button" className="link" onClick={() => {
              const { design: _, hint: __, ...rest } = draft;
              set(rest);
              fields.design.current?.focus();
            }}>{begun ? "Replace the brief with this workflow’s template" : "Replace my text with this workflow’s template"}</button>
          )}
        </>
      )}
      </fieldset>
      {asked === projectId && missing && !last && <p className="note bad" role="alert">{missing}</p>}
      {lost ? <Lost at={at} projectId={projectId} project={projects.find((p) => p.id === projectId)} /> : (
        <>
          {unsure && <Unsure at={at} what="task" where="the project" />}
          {begun?.gone && !change.busy && <p className="note" role="status">This draft is not here any more, so no task can be made of it. What you see is only on this page. You used it or threw it away somewhere else, or you disconnected its tool.</p>}
          <Create<{ workflows: Workflow[] }, NewTask> at={at} change={change} shown={shown} off={begun?.gone ? "The draft is not here any more." : off ?? long} make={make} send={send}>Create task</Create>
          <p className="quiet">This starts nothing. You {isDesigned ? "accept" : "approve"} the brief next.</p>
        </>
      )}
      {begun?.gone && kept && !change.busy && <Button variant="outline" onClick={() => { host.forget(at); keep(undefined); go(NEEDS_YOU); }}>Discard changes</Button>}
      {begun && !begun.gone && (
        <AsksFirst asks={changed.length > 0} what="Throw away" says="Then your changes are gone too, and nothing is created.">
          <ThrowAway draft={begun.draft} words={key} />
        </AsksFirst>
      )}
    </>
  );
}

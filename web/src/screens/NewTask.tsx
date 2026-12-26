import { useContext, useEffect, useRef, useState } from "react";
import { LONGEST_DESIGN, LONGEST_TITLE } from "../api/generated.ts";
import { together } from "../api/host.ts";
import * as paths from "../api/paths.ts";
import type { Draft, NewTask, Pack, Project, Task, Workflow } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { plain } from "../text/inert.ts";
import { Inert } from "../text/Text.tsx";
import { arrive, isUnheard, writesElsewhere } from "../ui/focus.ts";
import { Act, Field, Missing, More, Title, Unsure, Wait, WaitPage } from "../ui/parts.tsx";
import { go, href, NEEDS_YOU } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { focusOn, useChange, useDraft, useHost, useRead, useSending, useUnsure, useWide, VoiceContext } from "../ui/use.ts";
import { ONLY_YOU, tooLong } from "../ui/words.ts";
import { AboutDraft, AsksFirst, ThrowAway, useLeft } from "./Drafts.tsx";
import { useAccounts } from "./Limit.tsx";
import { Messages } from "./Talk.tsx";
import { theAgent } from "./Threads.tsx";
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
 * The form for whoever writes the task and its design themselves. `draft` is the number of what a connected tool wrote down. The form then begins with its words. A `thread` stands beside
 * the form, and nothing of it goes into the task by itself.
 */
export function WriteTaskPage({ projectId, draft, thread }: { projectId: string; draft: string | null; thread?: string | undefined }) {
  return draft === null ? <Empty projectId={projectId} thread={thread} /> : <Drafted projectId={projectId} number={Number(draft)} />;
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
  const texts = kept ? [["Title", kept.title], ["Outcome", kept.outcome], ["Design", kept.design ?? ""]].filter(([, text]) => text) : [];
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
          <Button variant="outline" onClick={() => { host.forget(at); keep(undefined); focusOn("title"); }}>Discard my text</Button>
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
      The answer got lost, and the draft is gone. Your task was probably created. Look in <a href={href(["projects", projectId])}>{project ? <Inert text={project.name} /> : "the project"}</a>.
    </p>
  );
}

function Empty({ projectId, thread }: { projectId: string; thread: string | undefined }) {
  // In the size of the letters, as the column is, so that large ones never leave the form without room.
  const wide = useWide("(min-width: 67.5rem)");
  const packs = useRead(paths.read.packs);
  // The one just picked in the form. The focus then stays there. Any other way here is a new page.
  const picked = useRef<string>(undefined);
  useEffect(() => { if (picked.current !== projectId) picked.current = undefined; }, [projectId]);
  return (
    <WaitPage of={useRead(paths.read.projects)} name="project">
      {(projects) => {
        const project = projects.find((p) => p.id === projectId);
        if (!project) return <Missing title="This project does not exist" />;
        const form = (
          <div className="page form">
            <p className="crumb"><a href={href(["projects", projectId])}><Inert text={project.name} /></a></p>
            <Title key={projectId} focus={picked.current !== projectId} name="New task">Write a task</Title>
            <p className="lede">Say what should be true at the end. No agent sees it until you approve the design and start the work.</p>
            {thread !== undefined && !wide && <More title="The thread that it comes from">{() => <Beside id={thread} />}</More>}
            <Wait of={packs} what="workflows">
              {(all) => <Form projectId={projectId} projects={projects} packs={all} thread={thread} onPick={(to) => (picked.current = to)} />}
            </Wait>
          </div>
        );
        // The same element on every screen, so that a turned phone loses nothing.
        return (
          <div className={thread !== undefined && wide ? "grid grid-cols-[minmax(24rem,1fr)_clamp(20rem,40%,26rem)]" : undefined}>
            {form}
            {thread !== undefined && wide && (
              <aside aria-labelledby="beside" className="sticky top-(--over,0px) h-[calc(100dvh-var(--over,0px))] min-w-0 overflow-y-auto border-l border-border bg-popover px-5 pt-7 pb-16 font-sans text-base">
                <h2 id="beside" className="mb-3 text-lg font-semibold">The thread that it comes from</h2>
                <Beside id={thread} />
              </aside>
            )}
          </div>
        );
      }}
    </WaitPage>
  );
}

/** What the owner thought over before, to read while they write. */
function Beside({ id }: { id: string }) {
  const [thread, talk] = [useRead(paths.read.thread(id)), useRead(paths.read.threadTalk(id))];
  const accounts = useAccounts().value;
  return <Wait of={together({ thread, talk })} what="the thread">{({ thread, talk }) => <div className="grid grid-cols-[minmax(0,1fr)] gap-4"><Messages to={theAgent(thread)} talk={talk} accounts={accounts} /></div>}</Wait>;
}

/** Whether the owner wrote anything that would be a loss. */
const hasWords = (draft: Words | undefined) => !!draft && (draft.title !== "" || draft.outcome !== "" || draft.design !== undefined);

const written = ({ title, outcome, design }: Draft): Words => ({ title, outcome, ...(design !== undefined && { design }) });

/** Lines enough for all of a text, also on a phone, in a browser that cannot fit a field to its text. */
const linesOf = (text: string) => text.split("\n").reduce((sum, line) => sum + 1 + Math.floor(line.length / 30), 0);

function Form({ projectId, projects, packs, begun, thread, onPick }: {
  projectId: string; projects: Project[]; packs: Pack[]; begun?: { draft: Draft; gone: boolean }; thread?: string | undefined; onPick: (project: string) => void;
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
  const workflows = packs.flatMap((pack) => pack.workflows);
  const chosen = workflows.find((w) => w.id === draft.workflow) ?? (workflows.length === 1 ? workflows[0] : undefined);
  const template = chosen?.designTemplate ?? "";
  const untouched = withOutcome(template, "", draft.outcome, hintOf(template));
  const design = draft.design ?? untouched;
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
    : !design.trim() ? "Write a design, even a short one."
    : undefined;
  const long = tooLong("The title", draft.title.trim(), LONGEST_TITLE) ?? tooLong("The design", design, LONGEST_DESIGN);
  const shown = useShown({ workflows }, { workflows: "the workflows you can choose from" });
  const save = (was: { workflows: Workflow[] }) => {
    setAsked(projectId);
    if (missing || !chosen) return;
    void change.send<Task, NewTask>(tasksOf(projectId), {
      title: draft.title.trim(), outcome: draft.outcome.trim(), workflow: chosen.id, design,
      fingerprint: was.workflows.find((w) => w.id === chosen.id)?.fingerprint ?? "",
      ...(begun && { draft: begun.draft.number }), ...(thread !== undefined && { thread }),
    }, {
      say: "Task created. Nothing has started.", sent: key, at,
      next: (task) => go(href(["tasks", task.id], { show: "design" })),
    });
  };
  /** What is written goes along, unless something else is already written there. */
  const move = (to: string) => {
    if (begun) return go(href(["projects", to, "new"], { draft: String(begun.draft.number) }), { replace: true });
    const there = formOf(to, undefined, thread);
    if (!hasWords(host.draft<Words>(there)) && host.draft(key) !== undefined) {
      host.setDraft(there, draft);
      keep(undefined);
    }
    onPick(to);
    go(thread === undefined ? href(["projects", to, "write"]) : href(["projects", to, "new"], { thread }), { replace: true });
  };
  if (!workflows.length) return <p>No workflow is installed, so a task has no phases to follow. Look at <a href={href(["packs"])}>Packs</a>.</p>;
  // Whatever a tool wrote is all in sight, so nothing of it waits below the edge of a field.
  const whole = begun && "grows";
  return (
    <>
      <fieldset className="whole" disabled={change.busy || unsure}>
      {(here ? projects.length > 1 : begun) && (
        <Field label="Project">
          {(ids) => (
            <select {...ids} value={here ? projectId : ""} onChange={(e) => move(e.target.value)}>
              {!here && <option value="" disabled>Pick a project</option>}
              {projects.map((p) => <option key={p.id} value={p.id}>{plain(p.name)}</option>)}
            </select>
          )}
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
      {(chosen || draft.design !== undefined && begun) && (
        <>
          <Field label="Design" hint={`${tools?.design === undefined || draft.design === undefined ? "Starts from the workflow’s template, with your outcome in it. " : changed.includes("design") ? "" : "The tool wrote this. "}Changes to sections such as Acceptance and Scope are pointed out later. ${ONLY_YOU}`}>
            {(ids) => <textarea {...ids} ref={fields.design} className={begun ? "design-text grows" : "design-text"} rows={begun ? linesOf(design) : 18} value={design} onChange={(e) => write(e.target.value)} />}
          </Field>
          {tools && changed.length > 0 && !begun.gone && (
            <AsksFirst asks what="Go back to what the tool wrote" says="Then your changes of the title, the outcome and the design are gone. The workflow stays.">
              <Button variant="outline" onClick={() => {
                keep(draft.workflow === undefined ? undefined : { ...tools, workflow: draft.workflow });
                fields[changed[0]!].current?.focus();
              }}>Drop my changes</Button>
            </AsksFirst>
          )}
          {chosen && draft.design !== undefined && draft.design !== untouched && (
            <button type="button" className="link" onClick={() => {
              const { design: _, hint: __, ...rest } = draft;
              set(rest);
              fields.design.current?.focus();
            }}>{begun ? "Replace the design with this workflow’s template" : "Replace my text with this workflow’s template"}</button>
          )}
        </>
      )}
      </fieldset>
      {asked === projectId && missing && <p className="note bad" role="alert">{missing}</p>}
      {lost ? <Lost at={at} projectId={projectId} project={projects.find((p) => p.id === projectId)} /> : (
        <>
          {unsure && <Unsure at={at} what="task" where="the project" />}
          {begun?.gone && !change.busy && <p className="note" role="status">This draft is not here any more, so no task can be made of it. What you see is only on this page. You used it or threw it away somewhere else, or you disconnected its tool.</p>}
          <Act look="go" change={change} shown={shown} off={begun?.gone ? "The draft is not here any more." : long} onAct={save}>Create task</Act>
          <p className="quiet">This starts nothing. You approve the design next.</p>
        </>
      )}
      {begun?.gone && kept && !change.busy && <Button variant="outline" onClick={() => { host.forget(at); keep(undefined); go(NEEDS_YOU); }}>Discard my text</Button>}
      {begun && !begun.gone && (
        <AsksFirst asks={changed.length > 0} what="Throw away" says="Then your changes are gone too, and nothing is created.">
          <ThrowAway draft={begun.draft} words={key} />
        </AsksFirst>
      )}
    </>
  );
}

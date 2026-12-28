import { useId, type ReactNode } from "react";
import { cn } from "cn";
import { together } from "../api/host.ts";
import * as paths from "../api/paths.ts";
import type { Bundles, Pack, Project, WhoAccepts, Workflow, WorkflowUse } from "../api/types.ts";
import { ArrowDown, ArrowLeft, ArrowRight } from "../components/icons.tsx";
import { PanelLink, PanelTitle, useRoomForPanel } from "../frame/SidePanel.tsx";
import { whatScrolls } from "../talk/follow.ts";
import { plain } from "../text/inert.ts";
import { Doc, Inert, Said } from "../text/Text.tsx";
import { acceptsPanel, flowPanel, goesAgainFor, goesOnFrom, isOfPullRequest, readFlowPanel, stepsOfFlow, type FlowPart, type FlowPhase, type FlowStep } from "../ui/flow.ts";
import { toSettings } from "../ui/groups.ts";
import { Facts, Missing, More, Title, Wait } from "../ui/parts.tsx";
import { phasesOfFlow } from "../ui/phases.ts";
import { ProjectName } from "../ui/project.tsx";
import { closePanel, href, openPanel, opensElsewhere, usePlace, withPanel } from "../ui/route.ts";
import { useRead, useReads } from "../ui/use.ts";
import { count, NEW_AGENT, suggestionWords } from "../ui/words.ts";
import { acceptWords, stateOf } from "./acceptDraft.ts";
import { Folder, Off, SkillText, Source, wordsOf } from "./Packs.tsx";
import { MOST } from "./Tries.tsx";

const QUIET = "text-sm text-muted-foreground";
const HEAD = "font-sans text-lg font-semibold tracking-normal";
const LINK = "inline-flex min-h-8 items-center text-primary touch:min-h-touch";
const DESIGN = "Approve the design";
const ALL = href(["packs"]);

interface Known {
  flow: Workflow;
  pack: Pack;
  /** Whose words it is made of. Absent if they are Orchard's own. */
  words: string | undefined;
}

function known(id: string, packs: Pack[], bundles: Bundles): Known | undefined {
  const pack = packs.find(({ workflows }) => workflows.some((flow) => flow.id === id));
  return pack && { flow: pack.workflows.find((flow) => flow.id === id)!, pack, words: wordsOf(pack, bundles) };
}

const usePacks = () => together({ packs: useRead(paths.read.packs), bundles: useRead(paths.read.bundles) });

/** What a stranger wrote stands in a frame that names them. */
const Framed = ({ by, children }: { by: string | undefined; children: ReactNode }) =>
  (by === undefined ? <div className="grid grid-cols-[minmax(0,1fr)] gap-4">{children}</div> : <Said by={by}><div className="grid grid-cols-[minmax(0,1fr)] gap-4">{children}</div></Said>);

/** One workflow: what a task of it goes through, from the left to the right. */
export function WorkflowPage({ id }: { id: string }) {
  return (
    <Wait of={usePacks()} what="the workflow">
      {({ packs, bundles }) => {
        const one = known(id, packs, bundles);
        return one ? <FlowDetail {...one} bundles={bundles} /> : (
          <Missing title="This workflow does not exist" why="No pack has it any more. A task that began with it keeps it.">
            <p><a href={ALL}>All workflows</a></p>
          </Missing>
        );
      }}
    </Wait>
  );
}

function FlowDetail({ flow, pack, bundles, words }: Known & { bundles: Bundles }) {
  return (
    <div className="mx-auto grid w-full max-w-[calc(var(--col-table)+2*var(--gutter))] grid-cols-[minmax(0,1fr)] content-start gap-7 px-(--gutter) pt-4 pb-16 font-sans text-base sm:pt-7">
      <header className="grid grid-cols-[minmax(0,1fr)] gap-1">
        <a href={ALL} className="inline-flex min-h-8 w-fit items-center gap-1 text-sm font-medium text-muted-foreground no-underline hover:text-foreground touch:min-h-touch"><ArrowLeft className="size-4" />All workflows</a>
        <Title name={plain(flow.name)} className="font-sans text-xl font-bold tracking-tight"><Inert text={flow.name} /></Title>
        <p className={QUIET}><Source {...{ pack, bundles }} /> · Version <Inert text={flow.version} /></p>
        <Uses id={flow.id} />
      </header>
      <Framed by={words}>
        <p className="max-w-(--col-reading)"><Inert text={flow.description} /></p>
        <Lanes flow={flow} pack={pack} />
      </Framed>
      <WhoAcceptsIt flow={flow} />
      <HowToChange pack={pack} />
    </div>
  );
}

/** Says nothing until the Host counted them. */
function Uses({ id }: { id: string }) {
  const { value } = useRead(paths.read.workflowUses);
  if (!value) return null;
  return <p>{usesSay(value.find(({ workflow }) => workflow === id))}</p>;
}

export function usesSay(use: WorkflowUse | undefined): string {
  if (!use) return "No open task uses it.";
  const { tasks, earlier } = use;
  const all = `${count(tasks, "open task")} ${tasks === 1 ? "uses" : "use"} it`;
  if (earlier === 0) return `${all}.`;
  return `${all}. ${earlier === tasks ? (tasks === 1 ? "It keeps" : "They keep") : `${earlier} of them ${earlier === 1 ? "keeps" : "keep"}`} an earlier text of it.`;
}

/** So many lanes stand side by side once there is room for them. More of them wrap, or no words would fit. */
const ABREAST: Record<number, [lanes: string, arrow: string]> = {
  1: ["", ""],
  2: ["@xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]", "@xl:top-3 @xl:-left-5 @xl:translate-x-0 @xl:rotate-0"],
  3: ["@min-[40rem]:grid-cols-3", "@min-[40rem]:top-3 @min-[40rem]:-left-5 @min-[40rem]:translate-x-0 @min-[40rem]:rotate-0"],
  4: ["@4xl:grid-cols-4", "@4xl:top-3 @4xl:-left-5 @4xl:translate-x-0 @4xl:rotate-0"],
};

function Lanes({ flow, pack }: { flow: Workflow; pack: Pack }) {
  const phases = phasesOfFlow(flow);
  const design = !isOfPullRequest(flow);
  const [lanes, arrow] = ABREAST[phases.length + Number(design)] ?? ABREAST[3]!;
  const lane = { flow, pack, arrow };
  return (
    <div className="@container grid grid-cols-[minmax(0,1fr)] gap-3">
      <Lost flow={flow} />
      <ol aria-label={`Phases of ${plain(flow.name)}`} className={cn("grid list-none grid-cols-[minmax(0,1fr)] items-start gap-6", lanes)}>
        {design && (
          <Lane {...lane} first off={false} head={<h2 className="flex min-h-8 items-center px-1 text-base font-semibold touch:min-h-touch">Design</h2>}>
            <ol aria-label="Steps of Design" className="grid list-none grid-cols-[minmax(0,1fr)] gap-2">
              <li>
                <Tap flow={flow} part={{ is: "design" }} className={CARD}><b className="font-semibold">{DESIGN}</b><span className={SMALL}>You</span></Tap>
                <Below {...lane} part={{ is: "design" }} name={DESIGN} />
              </li>
            </ol>
          </Lane>
        )}
        {phases.map((phase, i) => <PhaseLane key={i} {...lane} phase={phase} first={!design && i === 0} />)}
      </ol>
    </div>
  );
}

const CARD = "grid gap-0.5 rounded-md border border-border bg-background px-3 py-2.5";
const SMALL = "text-xs text-muted-foreground";

function Lane({ first, off, arrow, head, children }: { first: boolean; off: boolean; arrow: string; head: ReactNode; children: ReactNode }) {
  return (
    <li className={cn("relative grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-2 rounded-lg border bg-muted p-2.5", off ? "border-dashed border-input" : "border-border")}>
      {!first && <ArrowRight className={cn("absolute -top-5 left-1/2 size-4 -translate-x-1/2 rotate-90 text-muted-foreground", arrow)} />}
      {head}
      {children}
    </li>
  );
}

function PhaseLane({ flow, pack, arrow, phase, first }: { flow: Workflow; pack: Pack; arrow: string; phase: FlowPhase; first: boolean }) {
  const part: FlowPart = { is: "phase", name: phase.word };
  return (
    <Lane first={first} off={phase.off !== undefined} arrow={arrow} head={
      <div>
        <h2 className="text-base">
          <Tap flow={flow} part={part} className="flex min-h-8 items-center justify-between gap-2 rounded-md px-1 aria-expanded:bg-accent touch:min-h-touch">
            <span className="min-w-0 font-semibold"><Inert text={phase.word} /></span>{phase.off && <span className={cn(SMALL, "shrink-0 font-normal")}>Optional</span>}
          </Tap>
        </h2>
        <Below flow={flow} pack={pack} part={part} name={plain(phase.word)} />
      </div>
    }>
      <ol aria-label={`Steps of ${plain(phase.word)}`} className="grid list-none grid-cols-[minmax(0,1fr)] gap-2">
        {phase.steps.map((one) => <StepCard key={one.step.name} {...{ flow, pack, phase, one }} />)}
      </ol>
    </Lane>
  );
}

function StepCard({ flow, pack, phase, one }: { flow: Workflow; pack: Pack; phase: FlowPhase; one: FlowStep }) {
  const { step, off } = one;
  const part: FlowPart = { is: "step", name: step.name };
  const from = goesOnFrom(phase, one);
  // After a step with an agent of its own, "same" would name the wrong one.
  const agent = !from ? NEW_AGENT : from === phase.steps[phase.steps.indexOf(one) - 1] ? "Same agent" : `Agent of ${from.step.name}`;
  const about = [off && "Optional", agent, step.review && "Independent review", step.readOnly ? "Reads only" : "May change files"].filter(Boolean).join(" · ");
  return (
    <li className="min-w-0">
      <Tap flow={flow} part={part} className={cn(CARD, off && "border-dashed border-input")}>
        <span className="font-semibold"><Inert text={step.name} /></span>
        <span className={SMALL}><Inert text={about} /></span>
      </Tap>
      <Below flow={flow} pack={pack} part={part} name={plain(step.name)} />
      <p className={cn(SMALL, "flex items-center gap-1.5 pt-2 pl-3")}><ArrowDown className="size-3.5 shrink-0" />Then it waits for you</p>
    </li>
  );
}

/**
 * Opens its part beside the page. Where there is no room for that, the page unfolds it right below, and what was tapped stays
 * under the finger although another part above it may close.
 */
function Tap({ flow, part, className, children }: { flow: Workflow; part: FlowPart; className: string; children: ReactNode }) {
  const room = useRoomForPanel();
  const { hash, query } = usePlace();
  const at = flowPanel(flow.id, part);
  const open = query.get("panel") === at;
  return (
    <a href={withPanel(hash, open && !room ? undefined : at)} {...(room ? { "aria-current": open || undefined } : { "aria-expanded": open })}
      className={cn("text-foreground no-underline hover:bg-hover aria-expanded:border-primary aria-[current=true]:border-primary aria-[current=true]:bg-accent", className)}
      onClick={(event) => {
        if (opensElsewhere(event)) return;
        event.preventDefault();
        if (open && !room) return closePanel();
        const own = event.currentTarget;
        const { top } = own.getBoundingClientRect();
        openPanel(at);
        if (!room) requestAnimationFrame(() => whatScrolls(own).scrollBy(0, own.getBoundingClientRect().top - top));
      }}>{children}</a>
  );
}

function Below({ flow, pack, part, name }: { flow: Workflow; pack: Pack; part: FlowPart; name: string }) {
  const { query } = usePlace();
  if (useRoomForPanel() || query.get("panel") !== flowPanel(flow.id, part)) return null;
  return (
    <section aria-label={name} className="mt-1.5 grid grid-cols-[minmax(0,1fr)] gap-4 rounded-md border border-border bg-background p-3">
      {/* The page has the frame around all of it already. */}
      <PartBody flow={flow} pack={pack} words={undefined} part={part} />
    </section>
  );
}

/** Where there is no room for a panel, nobody else says that an address names something that is not there. */
function Lost({ flow }: { flow: Workflow }) {
  const { query } = usePlace();
  const at = readFlowPanel(query.get("panel")?.replace(/^flow\./, "") ?? "");
  const lost = !useRoomForPanel() && at?.id === flow.id && nameOf(flow, at.part) === undefined;
  return lost ? <p className="note">{GONE}</p> : null;
}

const GONE = "This workflow has no such part any more.";

/** What a part is called. Absent if the workflow does not have it. */
function nameOf(flow: Workflow, part: FlowPart): string | undefined {
  if (part.is === "design") return isOfPullRequest(flow) ? undefined : DESIGN;
  if (part.is === "phase") return phasesOfFlow(flow).find(({ word }) => word === part.name)?.word;
  return flow.phases.find(({ name }) => name === part.name)?.name;
}

/** One part of a workflow beside its page. */
export function FlowPanel({ of }: { of: string }) {
  const at = readFlowPanel(of);
  return (
    <Wait of={usePacks()} what="the workflow">
      {({ packs, bundles }) => {
        const one = at && known(at.id, packs, bundles);
        const name = one && nameOf(one.flow, at.part);
        if (!one || name === undefined) return <><PanelTitle name="Workflow">Workflow</PanelTitle><p className="p-4 text-muted-foreground">{GONE}</p></>;
        return <>
          <PanelTitle name={plain(name)}><Inert text={name} /></PanelTitle>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-5 px-4 py-4"><PartBody {...one} part={at.part} /></div>
        </>;
      }}
    </Wait>
  );
}

function PartBody({ flow, pack, words, part }: Known & { part: FlowPart }) {
  if (part.is === "design") return <DesignBody flow={flow} words={words} />;
  if (part.is === "phase") {
    const phase = phasesOfFlow(flow).find(({ word }) => word === part.name);
    return phase && <PhaseBody phase={phase} words={words} />;
  }
  const found = stepsOfFlow(flow).find(({ one }) => one.step.name === part.name);
  return found && <StepBody {...found} {...{ flow, pack, words }} />;
}

function Has({ name, children }: { name: string; children: ReactNode }) {
  const id = useId();
  return <section aria-labelledby={id} className="grid grid-cols-[minmax(0,1fr)] gap-1"><h3 id={id} className="text-sm font-semibold text-muted-foreground">{name}</h3>{children}</section>;
}

function DesignBody({ flow, words }: { flow: Workflow; words: string | undefined }) {
  return <>
    <p>No step begins before you approve the design. That is also where you choose the account and the model, and how often Orchard may try again by itself.</p>
    <Framed by={words}><Has name="A new design starts from this text"><Doc text={flow.designTemplate} top={4} /></Has></Framed>
  </>;
}

function PhaseBody({ phase: { word, off, steps }, words }: { phase: FlowPhase; words: string | undefined }) {
  const agents = steps.filter(({ begins }) => begins).length;
  return <>
    {off && <Framed by={words}><Off of={off} /></Framed>}
    <p>{steps.length === 1 ? "It has one step, and a new agent does it." : `Its ${steps.length} steps follow each other. ${agents === 1 ? "One agent does all of them." : agents === steps.length ? "Each has an agent of its own." : `${agents} agents share them.`}`} The result of each step needs a yes before the next one begins.</p>
    <ol aria-label={`What ${plain(word)} does`} className="grid list-decimal gap-1 pl-5">
      {steps.map(({ step, begins, off }) => <li key={step.name}><Inert text={step.name} /> <span className={QUIET}>{[off && "optional", begins ? "new agent" : "same agent"].filter(Boolean).join(", ")}</span></li>)}
    </ol>
  </>;
}

const WHEN = {
  check: "If a check fails, or its agent ends without a result, Orchard sends it back by itself.",
  check_unless_later: "If its agent ends without a result, Orchard sends it back by itself. A failed check does that too, unless you switch on a later step that changes files.",
  end: "Orchard sends it back by itself only if its agent ends without a result.",
};

function StepBody({ flow, pack, words, phase, one }: Known & { phase: FlowPhase; one: FlowStep }) {
  const { step, off } = one;
  const from = goesOnFrom(phase, one);
  return <>
    <Framed by={words}>
      {off && <Off of={off} />}
      {phase.off && !off && <p className={QUIET}>Its phase <Inert text={phase.word} /> is off until you switch it on for a task.</p>}
      <Has name="What it asks of the agent"><p><Inert text={step.purpose} /></p></Has>
      <Has name="Done when"><p><Inert text={step.proof} /></p></Has>
      {step.skills.length > 0 && (
        <Has name="Skills it gets">
          {step.skills.map((name) => (pack.skills.some((skill) => skill.name === name)
            ? <More key={name} title={<Inert text={name} />}>{() => <SkillText pack={pack.name} name={name} />}</More> : <p key={name}><Inert text={name} /></p>))}
        </Has>
      )}
    </Framed>
    <Facts rows={[
      ["Agent", from ? <>The agent of <Inert text={from.step.name} /> goes on.</> : "A new agent begins here."],
      ["Files", step.readOnly ? "It only reads and changes none." : "It may change them, on a branch of its own."],
      ...(step.review ? [["Review", "It reviews what others made, and ends with a word: clear, or what it found."] satisfies [string, string]] : []),
      ["Model", "You choose it for each task. A workflow cannot name one yet."],
      ["Tries", `${WHEN[goesAgainFor(flow, step.name)]} You choose how often, up to ${MOST} times for all steps together.`],
      ["Its result", isOfPullRequest(flow) ? "It always comes to you." : "It waits for you, unless you let the Lead of a project accept it."],
      ...(step.accept ? [["Suggestion", `The workflow suggests: ${suggestionWords(step.accept)} That counts only if you choose it.`] satisfies [string, string]] : []),
    ]} />
  </>;
}

function Section({ name, children }: { name: string; children: ReactNode }) {
  const id = useId();
  return <section aria-labelledby={id} className="grid max-w-(--col-reading) grid-cols-[minmax(0,1fr)] gap-2.5"><h2 id={id} className={HEAD}>{name}</h2>{children}</section>;
}

/** The only thing about a workflow that one can change so far. It is a choice for each project. */
function WhoAcceptsIt({ flow }: { flow: Workflow }) {
  const projects = useRead(paths.read.projects);
  const all = useReads(isOfPullRequest(flow) ? [] : (projects.value ?? []).map(({ id }) => paths.read.accepts(id)));
  return (
    <Section name="Who accepts results">
      {isOfPullRequest(flow) ? <p>You accept every result, because whoever wrote the pull request can steer what an agent says about it.</p> : (
        <Wait of={projects} what="projects">
          {(projects) => projects.length === 0 ? <p className={QUIET}>No projects yet.</p> : (
            <ul className="list-none divide-y divide-border overflow-hidden rounded-lg border border-border bg-background">
              {projects.map((project, i) => (
                <li key={project.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3">
                  <div className="grid min-w-0 flex-1 basis-60 gap-0.5">
                    <p className="font-semibold"><ProjectName of={project} /></p>
                    <Wait of={all[i] ?? {}} what="who accepts">{(accepts) => <p className={QUIET}><InProject {...{ project, accepts, flow }} /></p>}</Wait>
                  </div>
                  {project.lead
                    ? <PanelLink panel={acceptsPanel(project.id, flow.id)} aria-label={`Change who accepts results in ${plain(project.name)}`} className={LINK}>Change</PanelLink>
                    : <a href={toSettings(project.id, "lead")} aria-label={`Choose a Lead for ${plain(project.name)}`} className={LINK}>Choose a Lead</a>}
                </li>
              ))}
            </ul>
          )}
        </Wait>
      )}
    </Section>
  );
}

function InProject({ project, accepts, flow }: { project: Project; accepts: WhoAccepts; flow: Workflow }) {
  const setting = accepts.settings.find(({ workflow }) => workflow === flow.id);
  const state = stateOf(setting, project.lead);
  if (!project.lead) return "You accept every result, because it has no Lead.";
  if (state === "changed") return "The workflow has changed since you chose, so you accept every result of new tasks. Look at it and choose again.";
  if (state !== "counts") return acceptWords([]);
  return <><Inert text={acceptWords(setting!.phases)} />{accepts.onlyByTap && " But its Lead does not start by itself now, so every result comes to you."}</>;
}

function HowToChange({ pack }: { pack: Pack }) {
  return (
    <Section name="Change this workflow">
      <p>{pack.from === "orchard" ? "It comes with Orchard, and you cannot change its steps, models or what an agent may do here yet."
        : <>You cannot change its steps here yet. They are files in <Folder path={pack.folder} />, and Orchard reads them again each time.</>}</p>
      <p className={QUIET}>A task keeps the text that it began with. If the text changes, new tasks get the new one, and what you let a Lead accept needs your yes again.</p>
    </Section>
  );
}

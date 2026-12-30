import { useEffect, useRef, useState } from "react";
import * as paths from "../api/paths.ts";
import type { Account, Phase, Project, Task } from "../api/types.ts";
import { Covered, DockPlace, type Covers } from "../frame/Bar.tsx";
import { staysThere } from "../ui/focus.ts";
import { Place, WaitPage, When } from "../ui/parts.tsx";
import { namedBy } from "../talk/models.ts";
import { hasRollout, phasesOf } from "../ui/phases.ts";
import { cameBack, closePanel, go, href, openPanel, withPanel, type Params } from "../ui/route.ts";
import { artifactPanel, readOf } from "../ui/tabs.ts";
import { focusOn, useAnswered, useDraft, useRead, useStatus } from "../ui/use.ts";
import { placeIn } from "../ui/way.ts";
import { ArtifactsPart, type Opens } from "./Artifacts.tsx";
import { Asked, hasBar, useNamed } from "./Asked.tsx";
import { canChooseAgain } from "../ui/optional.ts";
import { AsksThere } from "./AsksThere.tsx";
import { Changes, CHANGES } from "./Changes.tsx";
import { useSwitched } from "./Approve.tsx";
import { DesignView } from "./DesignView.tsx";
import { Dropped } from "./Drop.tsx";
import { useAccounts } from "./Limit.tsx";
import { flagHeading } from "./MovedFlag.tsx";
import { arriveAt, leadTo, Part } from "./Part.tsx";
import { PausedTask } from "./Pause.tsx";
import { Rollout, ROLLOUT } from "./Rollout.tsx";
import { useNoneOver } from "./said.ts";
import { panelOf } from "./Shown.tsx";
import { TaskBar } from "./TaskBar.tsx";
import { Head } from "./TaskHead.tsx";
import { Timeline } from "./Timeline.tsx";

export interface TaskView {
  task: Task;
  project: Project | undefined;
  /** Orchard answered, but without the project. */
  projectUnread: boolean;
  accounts: Account[] | undefined;
  /** Shows the design, or an older revision of it. */
  design: (more?: { rev?: number; read?: "exact" }) => void;
  /** Goes to what the task is at now. */
  open: () => void;
  /** It stands beside another page, which stays there after a decision. */
  beside?: true;
}

export function TaskPage({ id, params }: { id: string; params: URLSearchParams }) {
  const loaded = useRead(paths.read.task(id));
  const { value: projects, refusal } = useRead(paths.read.projects);
  const accounts = useAccounts().value;
  const whole = useWhole(id);
  // An artifact had an address of its own before it was a tab. Whatever is open beside the task then stays in sight.
  const artifact = params.get("artifact");
  useEffect(() => {
    if (artifact === null) return;
    go(href(["tasks", id], { ...Object.fromEntries(params), artifact: undefined, panel: params.get("panel") ?? artifactPanel(id, artifact) }), { replace: true });
  }, [id, artifact, params]);
  return (
    <WaitPage of={whole || loaded.refusal ? loaded : {}} name="task">
      {(task) => (
        <Loaded task={task} project={projects?.find((p) => p.id === task.projectId)} projectUnread={refusal !== undefined && !projects} accounts={accounts} params={params} />
      )}
    </WaitPage>
  );
}

/** The address with a short name such as `RGW-14`, which opens the task at its own one. */
export function NamedTask({ name, params }: { name: string; params: URLSearchParams }) {
  const found = useRead(paths.read.taskNamed(name));
  const id = found.value?.taskId;
  useEffect(() => { if (id !== undefined) go(href(["tasks", id], Object.fromEntries(params)), { replace: true }); }, [id, params]);
  return <WaitPage of={id === undefined ? found : {}} name="task">{() => null}</WaitPage>;
}

/** Unseen behind a panel, the page itself reads nothing, and a task that nobody reads is forgotten with the next news. */
export function KeepsTask({ id }: { id: string }) {
  useRead(paths.read.task(id));
  return null;
}

/** What these say, and that a button cannot be used yet, moves the rest of a task. So it begins with them, unless they take longer than this. */
function useWhole(id: string): boolean {
  const answered = useAnswered((said) => {
    const task = said(paths.read.task(id));
    // Who worked and goes on after a tap stands there at once, with the model.
    const goOn = task && task.stage !== "dropped" ? task.phaseDetails.filter(({ status }) => status === "asks" || status === "stopped" || status === "continue") : [];
    const names = goOn.flatMap(({ run }) => (run ? namedBy(said(paths.read.accounts)?.find((one) => one.id === run.accountId), run.asks) : []));
    return [paths.read.inbox, paths.read.projects, paths.read.accounts, paths.read.task(id), ...names];
  });
  const { online } = useStatus();
  const [whole, begin] = useState(false);
  if (answered && online && !whole) begin(true);
  useEffect(() => {
    const timer = setTimeout(() => begin(true), 1_000);
    return () => clearTimeout(timer);
  }, []);
  return whole;
}

const DESIGN = "design";

/** One task on one page: where it stands, what is asked of the owner, and then all that it has. Only what has a bar of its own opens beside it. */
function Loaded({ task, project, projectUnread, accounts, params }: {
  task: Task; project: Project | undefined; projectUnread: boolean; accounts: Account[] | undefined; params: URLSearchParams;
}) {
  const [draft] = useDraft(`design ${task.id}`);
  const { switched } = useSwitched(task);
  const { latest, publication, edit } = task.design;
  const rev = Number(params.get("rev")) || undefined;
  // A newer revision is offered, never swapped in under a tap.
  const [reading, read] = useState(latest.number);
  const shown = rev ?? reading;
  const canSwitch = shown === latest.number && !draft && canChooseAgain(task);
  const switches = canSwitch && switched !== undefined;
  const { at, phase, named, leads, made } = placeIn(task, project, params, draft !== undefined || switches);
  const question = useNamed(task, params.get("question"), params.has("correct"));
  useNoneOver(task);
  const panel = params.get("panel") ?? undefined;
  const dropped = task.stage === "dropped";
  const exact = params.get("read") === "exact";

  // It is open while it needs the owner or they came for it. What they are reading never folds by itself.
  const wanted = !dropped && at === "design" || leads === "design";
  const [design, setDesign] = useState({ wanted, open: wanted });
  if (design.wanted !== wanted) setDesign({ wanted, open: wanted || design.open });
  if (!design.open && reading !== latest.number) read(latest.number);
  const unfold = (open: boolean) => setDesign((now) => ({ ...now, open }));

  /** `next` over what is open now. Whatever only belongs to another place goes. */
  const address = (next: Params = {}) => {
    const all: Params = { ...Object.fromEntries(params), beside: undefined, view: undefined, ...next };
    if (all.show !== ROLLOUT) delete all.flag;
    if (all.show !== "design") { delete all.rev; delete all.read; }
    return href(["tasks", task.id], all);
  };
  const toDesign = () => { unfold(true); setTimeout(() => leadTo(DESIGN)); };
  const view: TaskView = {
    task, project, projectUnread, accounts,
    design: (more = {}) => {
      go(address({ show: "design", rev: undefined, read: undefined, ...more }), params.get("show") === "design" ? { replace: true } : { opened: true });
      toDesign();
    },
    open: () => {
      unfold(false);
      go(href(["tasks", task.id], { panel }));
      focusOn("title");
    },
  };

  const beside = panel?.startsWith("artifact.") ? readOf(panel.slice("artifact.".length)) : undefined;
  const artifacts: Opens = {
    taskId: task.id,
    chosen: beside?.[0] === task.id ? beside[1] : undefined,
    open: (one) => openPanel(artifactPanel(task.id, one)),
    to: (one) => address({ panel: artifactPanel(task.id, one), full: undefined }),
  };

  // What had the place of the page once opens beside it.
  const moved = made && panelOf(made.what, made.phase, ...(made.what === "changes" ? [params.get("of") ?? undefined, params.get("since") ?? undefined] : []));
  useEffect(() => {
    if (moved) go(address({ panel: moved, show: undefined, phase: undefined, of: undefined, since: undefined }), { replace: true });
  }, [moved]);
  // An address leads to its part, also from a link on this page. Back has a place of its own.
  const flag = leads === ROLLOUT && params.get("flag");
  const place = JSON.stringify([leads, flag, named?.id, params.get("rev"), params.get("read")]);
  const last = useRef(place);
  useEffect(() => {
    // One that a panel had hidden comes back at the same place, and its title takes the focus by itself.
    const isNew = last.current !== place;
    last.current = place;
    if (cameBack() || moved) return;
    if (leads === "changes" && named) arriveAt(`r-${named.id}`, CHANGES);
    else if (flag) arriveAt(flagHeading(flag), ROLLOUT);
    else if (leads) arriveAt(leads);
    // This also runs when the page comes back from behind a panel, and then the owner can be writing in that.
    else if (isNew && !params.has("question") && !staysThere()) focusOn("title");
  }, [place]);

  const asks = at !== "design" && hasBar(question, task);
  const waits = typeof at === "string" ? at === "ok" : phase?.status === "result";
  const bar = !dropped && !asks && waits && phase?.result && !phase.result.decision ? phase : undefined;
  const covers = coversIn(panel, task, bar);
  const parts = {
    design: { to: address({ show: "design" }), lead: toDesign },
    build: { to: address({ show: "build" }), lead: () => leadTo(CHANGES) },
    rollout: { to: address({ show: "rollout" }), lead: () => leadTo(ROLLOUT) },
  };
  return (
    <div className="grid grow grid-cols-[minmax(0,1fr)] bg-background font-sans text-base">
      <div className="@container min-w-0">
        <div className="flex min-h-full flex-col [--gutter:1rem] @2xl:[--gutter:2rem]">
          <TaskBar task={task} view={view} phase={named ?? phase} design={{ exact, turn: () => view.design({ ...(rev !== undefined && { rev }), ...(!exact && { read: "exact" }) }) }} />
          <div className="mx-auto grid w-full max-w-232 grid-cols-[minmax(0,1fr)] gap-5 px-(--gutter) pt-4 pb-10 @2xl:pt-7">
            <Head task={task} accounts={accounts} />
            <Timeline task={task} phases={phasesOf(task, project)} accounts={accounts} parts={parts} />
            <Covered value={covers}>
              <Place id="task" />
              {dropped && <Dropped task={task} />}
              <PausedTask task={task} project={project} accounts={accounts} />
              <AsksThere task={task} free={!bar && !asks && at !== "design"} artifacts={artifacts} />
              <Asked view={view} at={at} phase={phase} named={question} looking={params.get("send") ?? undefined} look={(send) => go(address({ send }), send ? { opened: true } : { replace: true })} />
              {!task.review && (
                <Part id={DESIGN} title="Brief" folds={{ open: design.open, set: unfold }} says={!publication ? `r${latest.number}, not approved yet` : edit ? `r${latest.number} waits for your yes, r${publication.revision} counts` : <>r{publication.revision}, approved by you <When at={publication.at} /></>}>
                  <DesignView view={view} reading={{ revision: rev, shown, read, canSwitch }} exact={exact} bar={at === "design"} />
                </Part>
              )}
              <Changes view={view} artifacts={artifacts} bar={bar} merges={!dropped && at === "merged"} named={named} asked={typeof at === "string" && at !== "design" && at !== "ok" ? undefined : phase} />
              {hasRollout(task) && <Rollout task={task} artifacts={artifacts} />}
              <ArtifactsPart task={task} {...artifacts} />
            </Covered>
          </div>
          <DockPlace />
        </div>
      </div>
    </div>
  );
}

/**
 * Beside the page can stand something else than what the owner decides about: other changes or checks than those of the result that
 * waits, or older changes while anything else waits. Nobody says yes while they read those.
 */
function coversIn(panel: string | undefined, task: Task, bar: Phase | undefined): Covers | undefined {
  const [what, taskId, phaseId, ...rest] = panel?.split(".") ?? [];
  if (what !== "changes" && what !== "checks" || taskId !== task.id) return undefined;
  const phase = task.phaseDetails.find(({ id }) => id === phaseId);
  const newest = phase?.save?.commit ?? phase?.result?.commit;
  const shown = rest.join(".") || newest;
  if (!bar) return shown?.split("..").at(-1) === newest ? undefined : { back: `Close these older ${what}`, leave: closePanel };
  const { commit } = bar.result!;
  if (shown === commit && (what === "changes" || phaseId === bar.id)) return undefined;
  return { back: `See the ${what} of this result`, leave: () => go(withPanel(location.hash, panelOf(what, bar, commit)), { replace: true }) };
}

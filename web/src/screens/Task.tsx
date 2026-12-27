import { useEffect, useRef, useState, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { Account, HelpRequest, Phase, Project, Task } from "../api/types.ts";
import { ROWS } from "../components/row.tsx";
import { Covered, DockPlace, type Covers } from "../frame/Bar.tsx";
import { Inert } from "../text/Text.tsx";
import { arrive } from "../ui/focus.ts";
import { Place, Quote, Title, WaitPage } from "../ui/parts.tsx";
import { back, go, href, type Params } from "../ui/route.ts";
import { focusOn, useRead, useWide } from "../ui/use.ts";
import { isLast, keyOf, placeIn, wayOf, type At, type Tab } from "../ui/way.ts";
import { isRunning } from "../ui/words.ts";
import { ArtifactPage, PhaseWaits } from "./Artifact.tsx";
import { ArtifactsPart, BesideArtifact, type Opens } from "./Artifacts.tsx";
import { AsksThere } from "./AsksThere.tsx";
import { Begin, Waiting } from "./Begin.tsx";
import { DesignView } from "./DesignView.tsx";
import { Dropped } from "./Drop.tsx";
import { goesOnWithOlder } from "./facts.ts";
import { useAccounts } from "./Limit.tsx";
import { begins } from "./Next.tsx";
import { PausedTask } from "./Pause.tsx";
import { PullRequestPart } from "./PullRequest.tsx";
import { decides, Question } from "./Question.tsx";
import { Result } from "./Result.tsx";
import { Reviews } from "./Review.tsx";
import { ReviewTextPart } from "./ReviewText.tsx";
import { ChangesPage, ChecksPage } from "./Shown.tsx";
import { TaskBar } from "./TaskBar.tsx";
import { Details } from "./TaskFacts.tsx";
import { Head } from "./TaskHead.tsx";
import { Sent } from "./TaskSent.tsx";
import { DidSoFar, Works } from "./TaskWork.tsx";
import { Tried } from "./Tries.tsx";
import { TaskWaits } from "./Waits.tsx";
import { Wishes } from "./Wish.tsx";

export type Show = "design" | "changes" | "checks" | "log";

export interface TaskView {
  task: Task;
  project: Project | undefined;
  /** Orchard answered, but without the project. */
  projectUnread: boolean;
  accounts: Account[] | undefined;
  /** Opens something that a phase made. Back leads to where one was. */
  show: (what: Show, more?: Params) => void;
  /** Opens what the task is at now, or this phase. */
  open: (phase?: Phase) => void;
  /** It stands beside another page, which stays there after a decision. */
  beside?: true;
}

export function TaskPage({ id, params }: { id: string; params: URLSearchParams }) {
  const loaded = useRead(paths.read.task(id));
  const { value: projects, refusal } = useRead(paths.read.projects);
  const accounts = useAccounts().value;
  const artifact = params.get("artifact");
  // Without room beside the task it is a page of its own, at the same address.
  if (!useRoom() && artifact !== null) return <ArtifactPage key={artifact} taskId={id} id={artifact} />;
  return (
    <WaitPage of={loaded} name="task">
      {(task) => (
        <Loaded task={task} project={projects?.find((p) => p.id === task.projectId)} projectUnread={refusal !== undefined && !projects} accounts={accounts} params={params} />
      )}
    </WaitPage>
  );
}

const useRoom = () => useWide("(min-width: 67.5rem)");

const TITLES: Record<Tab, string> = { changes: "Changes", checks: "Checks" };

const addressIn = (task: Task, to: At | undefined, more: Params = {}): string =>
  href(["tasks", task.id], { ...(typeof to === "string" ? { show: to } : { phase: to?.phase }), ...more });

/** Every step with the address of what it made. */
export const stepsOf = (task: Task, project: Project | undefined, at: At, panel?: string) => wayOf(task, project).map((step) => {
  const its = typeof step.at === "string" ? undefined : task.phaseDetails.find(({ id }) => id === (step.at as { phase: string }).phase);
  // What the last phase made is under "Your OK", so its own step says how.
  const did = its?.run && (["done", "result"].includes(its.status) && isLast(task, its));
  return { ...step, to: step.is === "later" ? undefined : addressIn(task, step.is === "now" ? undefined : step.at, { panel, ...(step.is !== "now" && did && { show: "log" }) }), here: step.key === keyOf(at) };
});

/** One task: where it stands, its way, and one thing below that. Everything that is open stands in the address. */
function Loaded({ task, project, projectUnread, accounts, params }: {
  task: Task; project: Project | undefined; projectUnread: boolean; accounts: Account[] | undefined; params: URLSearchParams;
}) {
  const { at, tab, log, phase } = placeIn(task, project, params);
  // A panel of the frame takes the room beside the task. What stood there comes back when it closes.
  const panel = params.get("panel") ?? undefined;
  const wide = useRoom() && !panel;
  const artifact = panel ? undefined : params.get("artifact") ?? undefined;
  const opener = useRef<HTMLElement | null>(null);
  const exact = params.get("read") === "exact";
  const dropped = task.stage === "dropped";

  /** `next` over what is open now. Whatever only belongs to another place goes. */
  const address = (next: Params = {}) => {
    const all: Params = { ...Object.fromEntries(params), beside: undefined, view: undefined, ...next };
    if (all.show !== "design") { delete all.rev; delete all.read; }
    if (all.show !== "changes") { delete all.of; delete all.since; }
    return href(["tasks", task.id], all);
  };
  const place = (to: At | undefined, more: Params = {}) => addressIn(task, to, { panel, ...more });
  const show: TaskView["show"] = (what, more) => {
    if (!tab) opener.current = document.activeElement as HTMLElement | null;
    const its = what === "design" ? {} : { phase: phase?.id };
    go(address({ show: what, ...its, question: undefined, correct: undefined, of: undefined, since: undefined, rev: undefined, read: undefined, ...more }), tab || what === "design" && at === "design" ? { replace: true } : { opened: true });
    if (what === "changes" || what === "checks") scrollTo(0, 0);
    else focusOn(what === "log" ? "did" : "design");
  };
  const toArtifact = (one: string) => address({ artifact: one, panel: undefined });
  const openArtifact = (one: string) => {
    opener.current = document.activeElement as HTMLElement | null;
    go(toArtifact(one), { ...(wide ? { replace: artifact !== undefined } : { opened: true }), closes: true });
    if (wide) focusOn("beside");
  };
  const close = () => {
    go(address({ artifact: undefined }), { replace: true });
    if (opener.current?.checkVisibility()) opener.current.focus({ preventScroll: true });
    else focusOn("title");
  };
  const last = useRef(tab);
  useEffect(() => {
    // Back returns to what opened it, or after a reload to the line that does.
    if (last.current && !tab) arrive(opener.current?.checkVisibility() ? opener.current : document.getElementById(`opens-${last.current}`) ?? document.getElementById("title"));
    last.current = tab;
  }, [tab]);

  const view: TaskView = {
    task, project, projectUnread, accounts, show,
    open: (next) => { go(place(next && { phase: next.id })); focusOn("title"); },
  };
  const artifacts: Opens = { chosen: artifact, open: openArtifact, to: toArtifact };
  const key = keyOf(at);
  const above = typeof at !== "string" || at === "ok";
  const covers: Covers | undefined = tab && {
    // What one try changed is not all that a yes is about.
    commit: params.has("since") ? undefined : (tab === "changes" ? params.get("of") : undefined) ?? phase?.save?.commit,
    back: phase?.status === "result" ? "See the result" : "Back to the task",
    leave: () => back(address({ show: undefined, of: undefined, since: undefined })),
  };
  // The field for the worker is the last thing below what it writes, so while it works these stand above that. The facts are in the panel.
  const about = (works: boolean) => at !== "design" && (
    <>
      {task.review && <Reviews of={task.review} projectId={task.projectId} />}
      {at === "ok" && <ReviewTextPart task={task} />}
      <ArtifactsPart task={task} line={works} {...artifacts} />
      {phase && at !== "pull-request" && !works && <Details phase={phase} view={view} />}
    </>
  );
  return (
    <div className={`grid grow bg-background font-sans text-base ${artifact ? "grid-cols-[minmax(0,1fr)_minmax(0,clamp(25rem,45%,48rem))]" : "grid-cols-[minmax(0,1fr)]"}`}>
      <div className="@container min-w-0">
        <div className="flex min-h-full flex-col [--gutter:1rem] @2xl:[--gutter:2rem]">
          <TaskBar task={task} view={view} phase={phase} design={at === "design" ? { exact, turn: () => show("design", { rev: params.get("rev") ?? undefined, read: exact ? undefined : "exact" }) } : undefined} />
          <div className={`mx-auto w-full px-(--gutter) pt-4 pb-10 @2xl:pt-7 ${tab === "changes" ? "max-w-300" : "max-w-232"}`}>
            {tab && phase ? (
              <div key={phase.id} className="grid grid-cols-[minmax(0,1fr)] gap-4">
                <Title name={`${TITLES[tab]}: ${task.title}`} className="font-sans text-xl font-bold tracking-normal">{TITLES[tab]}</Title>
                {tab === "changes" ? <ChangesPage phase={phase} view={view} of={params.get("of") ?? undefined} since={params.get("since") ?? undefined} /> : <ChecksPage phase={phase} view={view} />}
              </div>
            ) : <Head task={task} accounts={accounts} steps={stepsOf(task, project, at, panel)} />}
            {/* It stays while its changes or its checks are open, so that nothing the owner chose is lost. */}
            <Covered value={covers}>
            <div hidden={tab !== undefined} className="grid grid-cols-[minmax(0,1fr)] gap-6 [&_details:not(details_*,[role=log]_*)]:-my-2">
              <Place id="task" />
              {dropped && <Dropped task={task} />}
              <PausedTask task={task} project={project} accounts={view.accounts} />
              <AsksThere task={task} free={typeof at !== "string" || at === "reviewers"} artifacts={artifacts} />
              {above && task.design.edit && !dropped && (
                <p className="note">{goesOnWithOlder(task)} <a href={place("design")}>Read it</a></p>
              )}
              {above && !dropped && task.pullRequest?.beforeYes && <PullRequestPart task={task} project={project} looking={undefined} look={() => {}} next={null} />}
              <div key={key} className="grid grid-cols-[minmax(0,1fr)] gap-6">
                {at === "design" ? <DesignView view={view} revision={Number(params.get("rev")) || undefined} exact={exact} />
                  : at === "ok" ? phase?.result && <><Tried phase={phase} view={view} /><Result result={phase.result} phase={phase} view={view} /></>
                  : typeof at === "string" ? <Sent at={at} view={view} artifacts={artifacts} looking={params.get("send") ?? undefined} look={(send) => go(address({ send }), send ? { opened: true } : { replace: true })} />
                  : phase && <PhaseBody key={phase.id} phase={phase} view={view} log={log === true} question={params.get("question")} correct={params.has("correct")} about={about} />}
              </div>
              {above && <Wishes task={task} />}
              {at === "ok" && phase && <Others of={task.requests.filter((one) => one.phaseId === phase.id && one.state === "open")} task={task} />}
              {typeof at === "string" && about(false)}
            </div>
            </Covered>
          </div>
          <DockPlace />
        </div>
      </div>
      {artifact && wide && <BesideArtifact task={task} id={artifact} close={close} />}
    </div>
  );
}

/** Everything about one phase until its result is accepted: what it asks, what it does, or what it waits for. */
export function PhaseBody({ phase, view, log, question, correct, about: rest }: { phase: Phase; view: TaskView; log: boolean; question: string | null; correct: boolean; about?: (works: boolean) => ReactNode }) {
  const { task } = view;
  const mine = task.requests.filter((r) => r.phaseId === phase.id);
  const dropped = task.stage === "dropped";
  const open = mine.filter((r) => r.state === "open");
  const named = mine.find((r) => r.id === question);
  const own = phase.result;
  // One at a time, because one bar at the bottom decides. The others stand below it, each as a line.
  const first = named ?? (own && phase.status === "result" ? undefined : open.find((r) => r.with === "owner") ?? open[0]);
  const others = mine.filter((r) => r !== first);
  // Each question starts as its address says.
  const [{ about, correcting }, set] = useState({ about: first?.id, correcting: correct });
  if (about !== first?.id) set({ about: first?.id, correcting: correct });
  // The question has the bar then, and what the phase waits for comes back after it.
  const asks = first !== undefined && decides(first, phase, task, correcting);
  const result = named || isLast(task, phase) ? undefined : own;
  const starts = !dropped && !asks && begins(phase);
  const working = isRunning(phase) && !dropped && !asks;
  const quiet = !working && phase.run !== undefined;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6" id="phase">
      <h2 className="sr-only"><Inert text={phase.name} /></h2>
      <Place id={`phase ${phase.id}`} />
      {first && <Question key={first.id} request={first} phase={phase} view={view} focus={named !== undefined} correcting={correcting} correct={(yes) => set({ about: first.id, correcting: yes })} />}
      {!dropped && <PhaseWaits phase={phase} />}
      {phase.status === "blocked" && !dropped && <TaskWaits task={task} phase={phase} accounts={view.accounts} />}
      <Tried phase={phase} view={view} />
      {result && <Result result={result} phase={phase} view={view} />}
      {starts && <Begin phase={phase} view={view} />}
      {working && rest?.(true)}
      {working && <Works phase={phase} view={view} />}
      {!dropped && !begins(phase) && <Waiting phase={phase} title={isRunning(phase) ? "On its way to the worker"
        : phase.status === "done" ? "Only if you reopen this phase, its next worker gets this"
        : phase.status === "left_out" ? "Only if this phase comes back, its next worker gets this" : "Waiting for the next worker"} />}
      <Others of={others} task={task} result={named && own && phase} />
      {quiet && <DidSoFar phase={phase} open={log} alone={!first && !result && !starts} />}
      {!working && rest?.(false)}
    </div>
  );
}

const LINE = "flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-1.5 py-2 touch:py-0";
const LINK = "text-foreground no-underline hover:underline touch:flex touch:min-h-touch touch:items-center";

/** What else there is about a phase. Each opens in the place of what stands above. */
function Others({ of, task, result }: { of: HelpRequest[]; task: Task; result?: Phase | undefined }) {
  if (of.length === 0 && !result) return null;
  return (
    <section aria-label="What else there is">
      <ul className={ROWS}>
        {result && (
          <li className={LINE}>
            <a className={LINK} href={href(["tasks", task.id], { phase: result.id })}>The result of <Inert text={result.name} /></a>
            <span className="text-sm text-muted-foreground">{result.status === "result" ? "Waits for you" : "Decided"}</span>
          </li>
        )}
        {of.map((r) => (
          <li key={r.id} className={LINE}>
            <a className={LINK} href={href(["tasks", task.id], { phase: r.phaseId, question: r.id })}><Quote text={r.ask} /></a>
            <span className="text-sm text-muted-foreground">{r.state === "open" ? r.with === "lead" ? "With the Lead" : "Also open" : r.state === "closed" ? "Closed" : "Answered"}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}


import { useState, type ReactNode } from "react";
import type { HelpRequest, Phase, PhaseResult, Task } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { cardVariants } from "../components/card.tsx";
import { Check } from "../components/icons.tsx";
import { ROWS } from "../components/row.tsx";
import { Inert } from "../text/Text.tsx";
import { Place, Quote } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useDraft } from "../ui/use.ts";
import type { At } from "../ui/way.ts";
import { isRunning, short } from "../ui/words.ts";
import { canAskAbout } from "./about.ts";
import { PhaseWaits } from "./Artifact.tsx";
import { TalkAbout } from "./Ask.tsx";
import { useAsksThere } from "./AsksThere.tsx";
import { Begin, Waiting } from "./Begin.tsx";
import { goesOnWithOlder } from "./facts.ts";
import { begins } from "./Next.tsx";
import { FlagsAsk } from "./MovedFlag.tsx";
import { leadTo } from "./Part.tsx";
import { decides, Question } from "./Question.tsx";
import { ReviewTextPart } from "./ReviewText.tsx";
import type { TaskView } from "./Task.tsx";
import { useStanding } from "./TaskHead.tsx";
import { Sent } from "./TaskSent.tsx";
import { AtWork } from "./TaskWork.tsx";
import { Tried } from "./Tries.tsx";
import { TaskWaits } from "./Waits.tsx";
import { Wishes } from "./Wish.tsx";

/** Gets the focus once the owner decided something. */
export const ASKED = "asked";

/** A question that somebody came for, and whether the owner is replacing the Lead's answer to it. */
export interface Named { request: HelpRequest; phase: Phase; correcting: boolean; correct: (yes: boolean) => void }

/** Each question starts as its address says. */
export function useNamed(task: Task, id: string | null | undefined, begins: boolean): Named | undefined {
  const [{ about, correcting }, set] = useState({ about: id, correcting: begins });
  if (about !== id) set({ about: id, correcting: begins });
  const request = task.requests.find((one) => one.id === id);
  const phase = request && task.phaseDetails.find((one) => one.id === request.phaseId);
  return phase && { request, phase, correcting, correct: (yes) => set({ about: id, correcting: yes }) };
}

/** Whether that question has the bar. What the task is at comes back after it. */
export const hasBar = (named: Named | undefined, task: Task): boolean => named !== undefined && decides(named.request, named.phase, task, named.correcting);

const LINK = "text-foreground no-underline hover:underline touch:flex touch:min-h-touch touch:items-center";
const LINE = "flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-1.5 py-2 touch:py-0";

/**
 * The one thing that is asked of the owner, or a calm line that nothing is. A design and a result stand in their own part below, so
 * for those it says which exact one waits. It keeps its place from the first question of a task to its end.
 */
export function Asked({ view, at, phase, named, looking, look }: {
  view: TaskView; at: At; phase: Phase | undefined; named: Named | undefined; looking: string | undefined; look: (at: string | undefined) => void;
}) {
  const { task } = view;
  const there = useAsksThere(task).there.length > 0;
  const standing = useStanding(task);
  const needs = standing?.about.some(({ section, artifactId }) => section === "needs_you" && artifactId === undefined);
  const dropped = task.stage === "dropped";
  const above = typeof at !== "string" || at === "ok";
  const alone = at !== "design" && hasBar(named, task);
  // Nobody decides them any more, but what stayed open is said.
  const left = dropped ? task.requests.filter((one) => one.state === "open" && one !== named?.request) : [];
  if (dropped && !named && left.length === 0) return null;
  return (
    <section aria-labelledby={ASKED} className={`${cardVariants({ tone: needs ? "needs" : "calm" })} relative min-h-13.5 scroll-mt-16 gap-5 has-[>h2:only-child]:hidden`}>
      <h2 id={ASKED} tabIndex={-1} className="sr-only">What is asked of you</h2>
      {standing && !needs && !there && !dropped && <p className="flex items-center gap-2"><Check className="size-4 shrink-0 text-done" />{at === "pull-request" && !task.pullRequest && view.project?.upstream ? "It is accepted. You can open its pull request whenever you like." : "Nothing needs you now."}</p>}
      {!dropped && <FlagsAsk task={task} lead={() => leadTo("rollout")} />}
      {named && at !== "design" && <Question key={named.request.id} request={named.request} phase={named.phase} view={view} focus correcting={named.correcting} correct={named.correct} />}
      {left.map((one) => {
        const its = task.phaseDetails.find(({ id }) => id === one.phaseId);
        return its && <Question key={one.id} request={one} phase={its} view={view} correcting={false} correct={() => undefined} />;
      })}
      {!alone && !dropped && (at === "design" ? <DesignAsks view={view} phase={phase} />
        : phase && (typeof at !== "string" || at === "ok") ? <PhaseBody key={phase.id} phase={phase} view={view} except={named?.request} result={<ResultAsks phase={phase} view={view} />} />
        : typeof at === "string" && at !== "ok" && <Sent at={at} view={view} looking={looking} look={look} />)}
      {at === "ok" && !alone && <ReviewTextPart task={task} />}
      {above && task.design.edit && !dropped && <p className="note">{goesOnWithOlder(task)} <button type="button" className="link" onClick={() => view.design()}>Read it</button></p>}
      {above && !dropped && <Wishes task={task} />}
    </section>
  );
}

function DesignAsks({ view, phase }: { view: TaskView; phase: Phase | undefined }) {
  const { task } = view;
  const { latest, publication } = task.design;
  const [draft] = useDraft<{ after: number }>(`design ${task.id}`);
  // It has the bar only because the owner went there, and this waits all the same.
  const waits = publication && phase && ["asks", "result", "stopped"].includes(phase.status) ? phase : undefined;
  return (
    <>
      <div>
        <p className="font-semibold">{draft ? `Your edit of r${draft.after} is not saved yet` : `r${latest.number} of the design waits for your yes`}</p>
        <p className="text-muted-foreground">{publication ? `The work goes on with r${publication.revision} until then.` : "No work starts before that."} <Button variant="link" className="h-auto px-0" onClick={() => leadTo("design")}>Read it below</Button></p>
      </div>
      {waits && <ul className={ROWS}><li className={LINE}><a className={LINK} href={href(["tasks", task.id], { phase: waits.id })}><Inert text={waits.name} /></a><span className="text-sm text-muted-foreground">Waits for you too</span></li></ul>}
    </>
  );
}

/** Which exact result waits. What it says stands with the changes below, and the bar at the bottom decides about it. */
function ResultAsks({ phase, view }: { phase: Phase; view: TaskView }) {
  const { result } = phase;
  if (!result || result.decision) return null;
  const lead = result.offer?.with === "lead";
  const next = phase.tries?.next;
  // While its checks run, and once one failed, Orchard has it. The owner may step in at the bottom, but nobody asks them to.
  const goesBack = next?.is === "later" || next?.is === "again" ? next : undefined;
  return (
    <div>
      <p className="font-semibold">{goesBack ? <Inert text={goesBack.says} /> : lead ? <>The Lead is looking at the result of <Inert text={phase.name} /></> : <>The result of <Inert text={phase.name} /> waits for your decision</>}</p>
      <p className="text-muted-foreground">Commit <code>{short(result.commit)}</code>. <Button variant="link" className="h-auto px-0" onClick={() => leadTo(`r-${phase.id}`)}>Read it below</Button></p>
      <TalkAboutResult result={result} view={view} />
    </div>
  );
}

/** From a result that waits to the Lead of its project, on the page of its task and beside Home. */
export const TalkAboutResult = ({ result, view: { task, project, beside } }: { result: PhaseResult; view: TaskView }) =>
  !result.decision && project?.lead && canAskAbout(task, "result") && <TalkAbout project={task.projectId} about={{ kind: "result", taskId: task.id, id: result.id }} beside={beside} />;

/** What one phase asks, does or waits for, until its result is accepted. `result` stands there while that one waits, and `except` stands above already. */
export function PhaseBody({ phase, view, except, result }: { phase: Phase; view: TaskView; except?: HelpRequest | undefined; result: ReactNode }) {
  const { task } = view;
  const mine = task.requests.filter((one) => one.phaseId === phase.id && one !== except);
  const open = mine.filter((one) => one.state === "open");
  const decided = phase.status === "result" || phase.status === "done";
  // One at a time, because one bar at the bottom decides. The others stand below it, each as a line.
  const first = decided ? undefined : open.find((one) => one.with === "owner") ?? open[0];
  const asks = first !== undefined && decides(first, phase, task, false);
  const dropped = task.stage === "dropped";
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 empty:hidden">
      <Place id={`phase ${phase.id}`} />
      {first && <Question key={first.id} request={first} phase={phase} view={view} correcting={false} correct={() => undefined} />}
      {!dropped && <PhaseWaits phase={phase} />}
      {phase.status === "blocked" && !dropped && <TaskWaits task={task} phase={phase} accounts={view.accounts} />}
      {!decided && phase.status !== "left_out" && <Tried phase={phase} view={view} />}
      {phase.status === "result" && result}
      {!dropped && !asks && begins(phase) && <Begin phase={phase} view={view} />}
      {isRunning(phase) && !dropped && <AtWork phase={phase} view={view} />}
      {!dropped && !begins(phase) && <Notes phase={phase} />}
      <Others of={mine.filter((one) => one !== first && (!decided || one.state === "open"))} task={task} />
    </div>
  );
}

/** What the owner wrote for a worker, for as long as no worker has it. */
export const Notes = ({ phase }: { phase: Phase }) => <Waiting phase={phase} title={isRunning(phase) ? "On its way to the worker"
  : phase.status === "done" ? "Only if you reopen this phase, its next worker gets this"
  : phase.status === "left_out" ? "Only if this phase comes back, its next worker gets this" : "Waiting for the next worker"} />;

/** Other questions about a phase. Each opens above, in the place of what is asked. */
export function Others({ of, task }: { of: HelpRequest[]; task: Task }) {
  if (of.length === 0) return null;
  return (
    <section aria-label="Other questions">
      <ul className={ROWS}>
        {of.map((one) => (
          <li key={one.id} className={LINE}>
            <a className={LINK} href={href(["tasks", task.id], { phase: one.phaseId, question: one.id })}><Quote text={one.ask} /></a>
            <span className="text-sm text-muted-foreground">{one.state === "open" ? one.with === "lead" ? "With the Lead" : "Also open" : one.state === "closed" ? "Closed" : "Answered"}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

import { Commit } from "../ui/comparison.tsx";
import { useState, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { HelpRequest, Phase, PhaseResult, Task } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { cardVariants, goesIfEmpty } from "../components/card.tsx";
import { Check } from "../components/icons.tsx";
import { ROWS } from "../components/row.tsx";
import { Inert } from "../text/Text.tsx";
import { Place, Quote } from "../ui/parts.tsx";
import { lastOfAgent } from "../ui/phases.ts";
import type { OneChange } from "../ui/changes.ts";
import { href } from "../ui/route.ts";
import { answersIn, isUnreviewed, nameOf, newerIn, reviewOf, textAt, type TextAt } from "../ui/design.ts";
import { ASKED_THERE, isText, type At } from "../ui/way.ts";
import { accountName, isGoingOn, isRunning, list } from "../ui/words.ts";
import { canAskAbout } from "./about.ts";
import { PhaseWaits } from "./Artifact.tsx";
import { TalkAbout } from "./Ask.tsx";
import { useAsksThere } from "./AsksThere.tsx";
import { acceptedByChecks, AcceptedSteps } from "./ChecksAccept.tsx";
import { Begin, Waiting } from "./Begin.tsx";
import { WaitingReviewers } from "./ChangeReview.tsx";
import { OtherChanges } from "./ChangeLines.tsx";
import { goesOnWithOlder, isHeld } from "./facts.ts";
import { begins } from "./Next.tsx";
import { FlagsAsk } from "./MovedFlag.tsx";
import { leadTo } from "./Part.tsx";
import { askedWith, goesOn } from "./answer.ts";
import { decides, decidesAny, Question, Questions } from "./Question.tsx";
import { ReviewTextPart } from "./ReviewText.tsx";
import { RestingRules } from "./RulesRest.tsx";
import type { TaskView } from "./Task.tsx";
import { useTextDraft } from "./textDraft.ts";
import { useStanding } from "./TaskHead.tsx";
import { Sent } from "./TaskSent.tsx";
import { AtWork } from "./TaskWork.tsx";
import { failsOf, Tried } from "./Tries.tsx";
import { TaskWaits } from "./Waits.tsx";
import { Wishes } from "./Wish.tsx";

/** Gets the focus once the owner decided something. */
export const ASKED = "asked";

/** A question that somebody came for, and which answers of the Lead the owner is replacing. */
export interface Named { request: HelpRequest; phase: Phase; correcting: readonly string[]; correct: (id: string, yes: boolean) => void }

const corrects = (all: readonly string[], id: string, yes: boolean) => (yes ? [...all, id] : all.filter((one) => one !== id));

/** Each question starts as its address says. */
export function useNamed(task: Task, id: string | null | undefined, begins: boolean): Named | undefined {
  const anew = { about: id, correcting: begins && id ? [id] : [] };
  const [{ about, correcting }, set] = useState<{ about: string | null | undefined; correcting: readonly string[] }>(anew);
  if (about !== id) set(anew);
  const request = task.requests.find((one) => one.id === id);
  const phase = request && task.phaseDetails.find((one) => one.id === request.phaseId);
  return phase && { request, phase, correcting, correct: (one, yes) => set((was) => ({ about: id, correcting: corrects(was.correcting, one, yes) })) };
}

/** Whether that question has the bar. What the task is at comes back after it. */
export const hasBar = (named: Named | undefined, task: Task): boolean => named !== undefined && decidesAny(named.request, named.phase, task, named.correcting);

const LINK = "text-foreground no-underline hover:underline touch:flex touch:min-h-touch touch:items-center";
const LINE = "flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-1.5 py-2 touch:py-0";

/**
 * The one thing that is asked of the owner, or a calm line that nothing is. A brief, a design and a result stand in their own part below, so
 * for those it says which exact one waits. It keeps its place from the first question of a task to its end.
 */
export function Asked({ view, at, phase, named, looking, look }: {
  view: TaskView; at: At; phase: Phase | undefined; named: Named | undefined; looking: string | undefined; look: (at: string | undefined) => void;
}) {
  const task: OneChange = view.task;
  const there = useAsksThere(task).there.length > 0;
  const standing = useStanding(task);
  const needs = standing?.about.some(({ section, artifactId }) => section === "needs_you" && artifactId === undefined);
  const dropped = task.stage === "dropped";
  const above = typeof at !== "string" || at === "ok";
  // What comes after the owner's yes stands here in the Host's words, so that Home and this page say the same.
  const after = at === "pull-request" || at === "reviewers" || at === "merged" ? standing?.about.filter(({ phaseId }) => phaseId === undefined) : undefined;
  const asks = after?.find(({ section, kind }) => section === "needs_you" && (kind === "to_open" || kind === "to_merge" || kind === "to_settle"));
  const rests = after?.find(({ section, kind }) => section === "waiting" && kind === "waiting");
  const mayOpen = rests && at === "pull-request" && !task.pullRequest && view.project?.upstream;
  const alone = !isText(at) && hasBar(named, task);
  // Nobody decides them any more, but what stayed open is said.
  const left = dropped ? task.requests.filter((one) => one.state === "open" && !(named && askedWith(named.request, task).includes(one))) : [];
  // Nothing else is asked about a dropped task than a flag that nobody watches.
  if (dropped && !named && left.length === 0 && !needs) return null;
  return (
    <section aria-labelledby={ASKED} className={`${cardVariants({ tone: needs ? "needs" : "calm" })} relative min-h-13.5 scroll-mt-16 gap-5 ${goesIfEmpty}`}>
      <h2 id={ASKED} tabIndex={-1} className="sr-only">What is asked of you</h2>
      {standing && !needs && !there && !dropped && <p className="flex items-center gap-2"><Check className="size-4 shrink-0 text-done" /><span>{rests ? <Inert text={rests.detail} /> : task.merging ?? "Nothing needs you now."}{mayOpen && !task.merging && " You can open its pull request whenever you like."}</span></p>}
      <FlagsAsk task={task} lead={() => leadTo("rollout")} />
      {asks && <p className="font-semibold"><Inert text={asks.detail} /></p>}
      {named && !isText(at) && <Questions key={named.request.id} request={named.request} phase={named.phase} view={view} focus correcting={named.correcting} correct={named.correct} />}
      {left.map((one) => {
        const its = task.phaseDetails.find(({ id }) => id === one.phaseId);
        return its && <Question key={one.id} request={one} phase={its} view={view} />;
      })}
      {!alone && !dropped && (isText(at) ? <DesignAsks at={at} view={view} phase={phase} />
        : phase && (typeof at !== "string" || at === "ok") ? <PhaseBody key={phase.id} phase={phase} view={view} except={named?.request} result={<ResultAsks phase={phase} view={view} />} />
        : typeof at === "string" && at !== "ok" && !task.change?.out && <Sent at={at} view={view} looking={looking} look={look} />)}
      {at === "ok" && !alone && <ReviewTextPart task={task} />}
      {above && newerIn(task) && !dropped && <p className="note">{goesOnWithOlder(task)} <button type="button" className="link" onClick={() => view.design()}>Read it</button></p>}
      {above && !dropped && <Wishes task={task} />}
      {!dropped && !isText(at) && <OtherChanges task={task} />}
      {!dropped && task.rulesRest && <RestingRules rests={[task.rulesRest]} path={paths.task(task.id)} focus={ASKED} />}
    </section>
  );
}

/** What the review found and nobody answered, in the words of the owner's list. */
function openIn(task: Task, revision: number): string {
  const found = reviewOf(task, revision);
  const open = found ? answersIn(found.review).open.map(({ number }) => String(number)) : [];
  return open.length === 0 ? "" : ` ${open.length === 1 ? "Finding" : "Findings"} ${list(open)} of its review ${open.length === 1 ? "is" : "are"} open.`;
}

function DesignAsks({ at, view, phase }: { at: TextAt; view: TaskView; phase: Phase | undefined }) {
  const { task } = view;
  const { word, newest, yes } = textAt(task, at);
  const [draft] = useTextDraft(task, at);
  const switches = newest !== undefined && yes?.revision === newest.number && !draft;
  const until = at === "brief" ? yes ? `The design goes on with ${nameOf(task, yes.revision)} until then.` : "No agent designs before that."
    : yes ? `The work goes on with ${nameOf(task, yes.revision)} until then.` : task.designing ? "Nothing is built before that." : "No work starts before that.";
  // It has the bar only because the owner went there, and this waits all the same.
  // Whoever wrote the design themselves waits for no agent, unless they told it something since.
  const own = at === "design" && !yes ? task.designing?.versions.findLast(({ forBrief }) => forBrief) : undefined;
  const without = phase?.designs && own && !own.wrote && phase.status !== "asks" && !isGoingOn(phase.run) && !(task.startsItself?.holds && task.startsItself.phaseIds.includes(phase.id)) && !phase.goesOn?.holds && !phase.waiting.some((one) => one.at > own.at);
  const waits = !without && (yes || task.designing) && phase && ![task.designing?.reviewAgain, task.designing?.needsReview].includes(phase.id) && ["asks", "result", "stopped", ...(task.designing && !yes ? ["ready", "continue"] : [])].includes(phase.status) ? phase : undefined;
  return (
    <>
      <div>
        <p className="font-semibold">{draft ? draft.after === 0 ? "Your own design is not saved yet" : `Your edit of ${nameOf(task, draft.after)} is not saved yet` : switches ? "You are changing the optional parts of this task" : `${newest ? nameOf(task, newest.number) : "Nothing"} of the ${word} waits for your yes`}</p>
        <p className="text-muted-foreground">{switches ? "Nothing changes until you approve it." : until}{at === "design" && newest && (task.designing?.needsReview ? " No review of it is complete." : `${isUnreviewed(task, newest.number) ? " It changed since its review." : ""}${openIn(task, newest.number)}`)} <Button variant="link" className="h-auto px-0" onClick={() => leadTo(at)}>{switches ? "See it below" : "Read it below"}</Button></p>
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
  const first = !goesBack && result.checksFirst;
  const usedUp = !lead && !first && next?.is === "owner" ? next : undefined;
  const says = (goesBack ?? usedUp)?.says;
  return (
    <div>
      <p className="font-semibold">{says !== undefined ? <Inert text={says} /> : first ? <>Orchard looks at the checks of <Inert text={phase.name} /> first</> : lead ? <>The Lead is looking at the result of <Inert text={phase.name} /></> : <>The result of <Inert text={phase.name} /> waits for your decision</>}</p>
      <p className="text-muted-foreground">{usedUp && "It is yours to decide. "}{first && "If every one passes and nothing gives a reason for doubt, Orchard accepts it. You can decide it yourself. "}Commit <Commit task={view.task} phase={phase} commit={result.commit} />. <Button variant="link" className="h-auto px-0" onClick={() => leadTo(`r-${phase.id}`)}>Read it below</Button></p>
      {!first && !lead && !goesBack && <AcceptedSteps {...acceptedByChecks(view.task)} />}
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
  const [correcting, correct] = useState<readonly string[]>([]);
  const above = except ? askedWith(except, task) : [];
  const mine = task.requests.filter((one) => one.phaseId === phase.id && !above.includes(one));
  const open = mine.filter((one) => one.state === "open");
  const decided = phase.status === "result" || phase.status === "done";
  // What one worker asked at once, because one bar at the bottom decides. The others stand below it, each as a line.
  // It also stays while the owner corrects the Lead there, if the last open one is answered meanwhile.
  const first = decided ? undefined : open.find((one) => one.with === "owner") ?? open[0] ?? mine.find((one) => correcting.includes(one.id) && decides(one, phase, task, true));
  const together = first ? askedWith(first, task) : [];
  const asks = first !== undefined && decidesAny(first, phase, task, correcting);
  const dropped = task.stage === "dropped";
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 empty:hidden">
      <Place id={`phase ${phase.id}`} />
      <WaitingReviewers phase={phase} view={view} />
      {first && <Questions key={`${first.generation}`} request={first} phase={phase} view={view} correcting={correcting} correct={(id, yes) => correct((was) => corrects(was, id, yes))} />}
      {!dropped && <PhaseWaits phase={phase} kept={task.kept} />}
      {phase.status === "blocked" && !dropped && <TaskWaits task={task} phase={phase} accounts={view.accounts} />}
      {!decided && phase.status !== "left_out" && <Tried phase={phase} view={view} />}
      {phase.status === "result" && result}
      {!dropped && !asks && begins(phase) && <Begin phase={phase} view={view} />}
      {isRunning(phase) && !isGoingOn(phase.run) && !dropped && <AtWork phase={phase} view={view} />}
      {!dropped && !begins(phase) && <Notes phase={phase} view={view} />}
      <Others of={mine.filter((one) => !together.includes(one) && (!decided || one.state === "open"))} task={task} />
    </div>
  );
}

/** What nobody read yet that is for a worker. What failed and stands with the result already is not said again. */
export function Notes({ phase, view: { task, project, accounts } }: { phase: Phase; view: TaskView }) {
  const { status, tries, result, waiting } = phase;
  const open = task.requests.filter((one) => one.phaseId === phase.id && one.state === "open");
  const there = new Set(failsOf(phase).map(({ name }) => name));
  const messages = waiting.filter(({ check }) => !(check?.state === "fail" && check.commit === result?.commit && there.has(check.name)));
  const next = lastOfAgent(task, phase);
  const who = next ? <Inert text={accountName(accounts, next.accountId)} /> : "An agent";
  // Only here another one comes for sure, so only here somebody waits for it.
  const all = open.length > 1 ? "all questions are" : "the question is";
  const itself = phase.run && goesOn(phase.run.generation, phase, accounts?.find(({ id }) => id === phase.run!.accountId), accounts !== undefined) !== "asks";
  const comes: ReactNode = status === "asks" ? !itself ? <>You continue <Inert text={phase.name} /> once {all} answered.</> : <>{who} goes on once {all} answered.{open.some((one) => one.with === "lead") && " If the last answer is the Lead’s, you continue yourself."}</>
    : status === "waits" ? <>{who} goes on once there is news of what it waits for.</>
    : status === "blocked" ? <>{who} begins <Inert text={phase.name} /> once nothing is in its way any more.</>
    : status === "result" && tries?.next?.is === "again" ? <>{who} goes on by itself{isHeld(task, project) && " once the project goes on"}, because a check failed.</>
    : undefined;
  const title = comes ? "Waiting for the next worker"
    : isRunning(phase) ? "On its way to the worker"
    : status === "done" ? "Only if you reopen this phase, its next worker gets this"
    : status === "left_out" ? "Only if this phase comes back, its next worker gets this" : "Only if this result goes back, the next worker gets this";
  return <Waiting phase={phase} task={task} title={title} messages={messages}>{comes && <p className="text-muted-foreground">{comes}</p>}</Waiting>;
}

/** Other questions about a phase. Each opens above, in the place of what is asked. With a `title` they stand beside the design that came of them. */
export function Others({ of, task, title }: { of: HelpRequest[]; task: Task; title?: string }) {
  if (of.length === 0) return null;
  return (
    <section aria-label={title ?? "Other questions"}>
      {title && <h3 className="font-semibold">{title}</h3>}
      <ul className={ROWS}>
        {of.map((one) => (
          <li key={one.id} className={LINE}>
            <a className={LINK} href={href(["tasks", task.id], { phase: one.phaseId, question: one.id, show: title && ASKED_THERE })}><Quote text={one.ask} /></a>
            <span className="text-sm text-muted-foreground">{one.state === "open" ? one.with === "lead" ? "With the Lead" : "Also open" : one.state === "closed" ? "Closed" : "Answered"}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

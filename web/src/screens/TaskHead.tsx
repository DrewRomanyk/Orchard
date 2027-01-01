import * as paths from "../api/paths.ts";
import type { Account, InboxItem, Phase, Run, Task } from "../api/types.ts";
import { Sign } from "../frame/Glyph.tsx";
import { inWords, isQuiet, statesOf, type State } from "../frame/state.ts";
import { Agent } from "../talk/Agent.tsx";
import { Inert } from "../text/Text.tsx";
import { mergedSay, type OneChange } from "../ui/changes.ts";
import { Title } from "../ui/parts.tsx";
import { TaskName } from "../ui/project.tsx";
import { useRead } from "../ui/use.ts";
import { count, itemWord, stateWord } from "../ui/words.ts";
import { newerIn, type TextAt } from "../ui/design.ts";
import { type At, nextIn, wayOf } from "../ui/way.ts";
import { goesOnWithOlder } from "./facts.ts";
import { Following } from "./FollowReview.tsx";
import { begins, nextOf } from "./Next.tsx";
import { decides } from "./Question.tsx";
import type { TaskView } from "./Task.tsx";
import { useHeldBy } from "./Waits.tsx";

/** What the inbox says about this task. Nothing until it is here, because only it knows whether something needs the owner. */
export function useStanding(task: OneChange): { about: NonNullable<ReturnType<typeof aboutOf>>; state: State } | undefined {
  const about = aboutOf(task, useRead(paths.read.inbox).value?.items);
  return about && { about, state: statesOf([task], about).get(task.id)! };
}
const aboutOf = (task: OneChange, items: InboxItem[] | undefined) => items?.filter((item) => item.taskId === task.id && (task.change === undefined || item.changeId === undefined || item.changeId === task.change.id));

/** The step below says which phase that is about, unless there is more than one. */
const wordOf = (task: Task, state: State, about: Parameters<typeof inWords>[2]) =>
  (state === "approve_design" && task.designing ? itemWord({ kind: state, isDesign: true }) : state === "working" || !isQuiet(state) && state !== "to_open" && task.phaseDetails.length > 0 ? stateWord[state] : inWords(task, state, about));

/** The worker that the top of the page names: the last one, unless what stands below names it, as the field does while it works, or whoever goes on. */
function namedOnTop(task: Task): Run | undefined {
  // Nobody works on a phase before its first worker starts, also if it waits or starts by itself.
  const next = nextOf(task);
  if (next && !next.run) return undefined;
  const last = task.phaseDetails.filter(({ run }) => run).reduce<Phase | undefined>((a, b) => (a && a.run!.startedAt > b.run!.startedAt ? a : b), undefined);
  if (last?.run?.endedAt === undefined || begins(last)) return undefined;
  // Beside the owner's answer stands who goes on with it. While the Lead looks at the question, nobody else is named.
  return task.requests.some((request) => request.phaseId === last.id && decides(request, last, task, false)) ? undefined : last.run;
}

/** What a task is at, who works on it and what it is about. */
export function Head({ task, accounts, beside = false }: { task: Task; accounts: Account[] | undefined; beside?: boolean }) {
  const now = useStanding(task);
  const held = useHeldBy(task);
  const by = namedOnTop(task);
  const account = accounts?.find(({ id }) => id === by?.accountId);
  return (
    <header className="grid grid-cols-[minmax(0,1fr)] justify-items-start text-base">
      {/* The line keeps its place while the inbox loads, so that nothing jumps. */}
      <p className="mb-1.5 flex min-h-5 w-full flex-wrap items-start gap-x-2 text-sm leading-5">
        <TaskName of={task} className="text-sm leading-5" />
        {" "}
        <span data-slot="standing" className="contents">
          {now && <span className={now.state === "working" ? "text-working" : isQuiet(now.state) && now.state !== "waiting" && now.state !== "dropped" ? "text-done" : ""}><Sign state={now.state}><Inert text={wordOf(task, now.state, now.about)} /></Sign></span>}
          {task.changesMerged && <span className="text-muted-foreground">{mergedSay(task.changesMerged)}</span>}
          {held > 0 && <span className="text-muted-foreground">Blocks {count(held, "task")}</span>}
          {/* On its own page the timeline says it. */}
          {beside && by && accounts && <span className="ml-auto text-muted-foreground">{account ? <Agent account={account} of={by} /> : <Inert text={by.accountId} />}</span>}
        </span>
      </p>
      {beside ? <h2 id="title-beside" tabIndex={-1} className="text-xl font-semibold text-balance outline-none"><Inert text={task.title} /></h2>
        : <Title name={task.title} className="font-sans text-2xl font-semibold tracking-normal text-balance"><Inert text={task.title} /></Title>}
      {task.review?.follow && <div className="mt-2"><Following task={task} follow={task.review.follow} /></div>}
    </header>
  );
}

/** What comes by itself after each step that is no phase. */
const THEN: Record<Exclude<At, object>, string> = {
  brief: "you send a brief", design: "you approve a design", ok: "you decide", "pull-request": "it goes out as a pull request", reviewers: "it is checked and reviewed there", merged: "it is merged",
};

const thenOf = (at: Exclude<At, object>, task: Task) => (at === "design" && !task.designing ? "you approve a brief" : THEN[at]);

/** Beside an edit, because saving it starts nothing. */
export const YesFollows = ({ task, to }: { task: Task; to: TextAt }) => <>Then {thenOf(to, task)}</>;

/**
 * The step after the one that the owner decides about now. The rest of the way stands on top of the page. A yes can
 * begin at another step than the one after that, also at one that it switches on, and `begins` is the name of that step.
 */
export function Follows({ view: { task, project }, begins }: { view: Pick<TaskView, "task" | "project">; begins?: string | undefined }) {
  if (begins !== undefined) return <>Then <Inert text={begins} /></>;
  const next = nextIn(wayOf(task, project))[0];
  return next && <>Then {typeof next.at === "string" ? thenOf(next.at, task) : <Inert text={next.word} />}</>;
}

/** Beside a start in the side panel. The page of the task says it at its top. */
export const DesignWaits = ({ view: { task, beside } }: { view: TaskView }) => beside && newerIn(task) && <p className="note">{goesOnWithOlder(task)}</p>;

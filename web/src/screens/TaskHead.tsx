import * as paths from "../api/paths.ts";
import type { Account, InboxItem, Phase, Run, Task } from "../api/types.ts";
import { cn } from "cn";
import { Glyph, Sign } from "../frame/Glyph.tsx";
import { inWords, isQuiet, statesOf, stepColor, unseenIn, type State } from "../frame/state.ts";
import { Agent } from "../talk/Agent.tsx";
import { Inert } from "../text/Text.tsx";
import { Title } from "../ui/parts.tsx";
import { useRead } from "../ui/use.ts";
import { count, stateWord } from "../ui/words.ts";
import { type At, nextIn, wayOf, type WayStep } from "../ui/way.ts";
import { goesOnWithOlder } from "./facts.ts";
import { begins, nextOf } from "./Next.tsx";
import { decides } from "./Question.tsx";
import { CannotSee } from "./OutOfSight.tsx";
import type { TaskView } from "./Task.tsx";
import { useHeldBy } from "./Waits.tsx";

/** What the inbox says about this task. Nothing until it is here, because only it knows whether something needs the owner. */
function useStanding(task: Task): { about: NonNullable<ReturnType<typeof aboutOf>>; state: State } | undefined {
  const about = aboutOf(task, useRead(paths.read.inbox).value?.items);
  return about && { about, state: statesOf([task], about).get(task.id)! };
}
const aboutOf = (task: Task, items: InboxItem[] | undefined) => items?.filter((item) => item.taskId === task.id);

/** The step below says which phase that is about, unless there is more than one. */
const wordOf = (task: Task, state: State, about: Parameters<typeof inWords>[2]) =>
  (state === "working" || !isQuiet(state) && task.phaseDetails.length > 0 ? stateWord[state] : inWords(task, state, about));

type Linked = WayStep & { to: string | undefined; here: boolean };

/** The worker that the top of the page names: the last one, unless what stands below names it, as the field does while it works, or whoever goes on. */
export function namedOnTop(task: Task): Run | undefined {
  // Nobody works on a phase before its first worker starts, also if it waits or starts by itself.
  const next = nextOf(task);
  if (next && !next.run) return undefined;
  const last = task.phaseDetails.filter(({ run }) => run).reduce<Phase | undefined>((a, b) => (a && a.run!.startedAt > b.run!.startedAt ? a : b), undefined);
  if (last?.run?.endedAt === undefined || begins(last)) return undefined;
  // Beside the owner's answer stands who goes on with it. While the Lead looks at the question, nobody else is named.
  return task.requests.some((request) => request.phaseId === last.id && decides(request, last, task, false)) ? undefined : last.run;
}

/** What a task is at, who works on it, what it is about, and its way. */
export function Head({ task, accounts, steps, beside = false }: { task: Task; accounts: Account[] | undefined; steps: Linked[]; beside?: boolean }) {
  const now = useStanding(task);
  const held = useHeldBy(task);
  const by = namedOnTop(task);
  const account = accounts?.find(({ id }) => id === by?.accountId);
  const unseen = now ? unseenIn(task, now.state, now.about).unseen.map((phase) => phase.unseen!.since).sort()[0] : undefined;
  return (
    <header className="grid grid-cols-[minmax(0,1fr)] justify-items-start text-base">
      {/* The line keeps its place while the inbox loads, so that nothing jumps. */}
      <p className="mb-1.5 flex min-h-5 w-full flex-wrap items-start gap-x-2 text-sm leading-5">
        {now && <span className={now.state === "working" ? "text-working" : isQuiet(now.state) && now.state !== "waiting" && now.state !== "dropped" ? "text-done" : ""}><Sign state={now.state}><Inert text={wordOf(task, now.state, now.about)} />{unseen !== undefined && <CannotSee since={unseen} />}</Sign></span>}
        {held > 0 && <span className="text-muted-foreground">Blocks {count(held, "task")}</span>}
        {by && accounts && <span className="ml-auto text-muted-foreground">{account ? <Agent account={account} of={by} /> : <Inert text={by.accountId} />}</span>}
      </p>
      {beside ? <h2 id="title-beside" tabIndex={-1} className="text-xl font-semibold text-balance outline-none"><Inert text={task.title} /></h2>
        : <Title name={task.title} className="font-sans text-2xl font-semibold tracking-normal text-balance"><Inert text={task.title} /></Title>}
      <Way steps={steps} state={now?.state} />
    </header>
  );
}

const PILL = "gap-1.5 rounded-full py-0 pr-2.5 pl-1.75 font-semibold";

/** The steps of the task's own workflow and what follows it. What is done leads to what it made. */
function Way({ steps, state }: { steps: Linked[]; state: State | undefined }) {
  return (
    <ol aria-label="The way of this task" className="mt-5 mb-6.5 flex w-full list-none items-center text-sm font-medium text-muted-foreground">
      {steps.map(({ at, key, word, is, to, here }, i) => {
        const now = is === "now";
        const inside = (
          <span className={cn("flex min-h-7 min-w-0 items-center gap-1.5", now ? `${PILL} ${stepColor(state)}` : here && `${PILL} inset-ring inset-ring-input`)}>
            {is === "later" ? <span aria-hidden="true" className="m-0.25 size-3.5 rounded-full border-[1.5px] border-border" /> : <Glyph state={now ? state ?? "waiting" : is === "left" ? "dropped" : "done"} />}
            <span className={cn("whitespace-nowrap", !now && !here && "@max-[43rem]:sr-only")}><Inert text={word} /></span>
            <span className="sr-only">{is === "past" ? ", done" : now ? ", now" : is === "left" ? ", left out" : ", later"}</span>
          </span>
        );
        const looks = "flex min-w-0 items-center text-inherit no-underline touch:-my-2 touch:min-h-touch";
        return (
          <li key={key} className={cn("contents", is === "past" && "text-done")}>
            {i > 0 && <span aria-hidden="true" className={cn("mx-2 h-px min-w-1.5 flex-1 @max-[43rem]:mx-1", ["past", "left"].includes(steps[i - 1]!.is) ? "bg-done/45" : "bg-border")} />}
            {to === undefined ? <span aria-current={here ? "page" : undefined} className={looks}>{inside}</span>
              : <a id={typeof at === "string" ? `step-${at}` : key} href={to} aria-current={here ? "page" : now ? "step" : undefined} className={cn(looks, "hover:underline", is === "past" && "text-done")}>{inside}</a>}
          </li>
        );
      })}
    </ol>
  );
}

/** What comes by itself after each step that is no phase. */
const THEN: Record<Exclude<At, object>, string> = {
  design: "you approve a design", ok: "you decide", "pull-request": "it goes out as a pull request", reviewers: "it is checked and reviewed there", merged: "it is merged",
};

/** The step after the one that the owner decides about now. The rest of the way stands on top of the page. */
export function Follows({ view: { task, project } }: { view: Pick<TaskView, "task" | "project"> }) {
  const [next] = nextIn(wayOf(task, project));
  return next && <>Then {typeof next.at === "string" ? THEN[next.at] : <Inert text={next.word} />}</>;
}

/** Beside a start in the side panel. The page of the task says it at its top. */
export const DesignWaits = ({ view: { task, beside } }: { view: TaskView }) => beside && task.design.edit && <p className="note">{goesOnWithOlder(task)}</p>;

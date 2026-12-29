import { read } from "../api/paths.ts";
import type { ArtifactSummary, InboxItem, ListWaits, TaskSummary } from "../api/types.ts";
import type { Waiting } from "../frame/lines.ts";
import type { State } from "../frame/state.ts";
import { Inert } from "../text/Text.tsx";
import { updateWords } from "../ui/kinds.ts";
import { Quote } from "../ui/parts.tsx";
import { useClock } from "../ui/settings.ts";
import { useMinute, useRead } from "../ui/use.ts";
import { count, howLong, stateWord, withoutOf } from "../ui/words.ts";
import { onItsWay } from "./pullRequestView.ts";
import { Wrong } from "./Wrong.tsx";
import type { ReactNode } from "react";

// What a task, or something else that waits for the owner, is at in one line. Home and every list of work say it with these.

/** A link that covers its whole row or card. What is around it needs `relative`. */
export const COVERS = "font-semibold text-foreground no-underline outline-none after:absolute after:inset-0 focus-visible:after:rounded-sm focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring focus-visible:after:outline-solid";

/** What the owner is asked for, in one word, and the words of the row. `standalone` means `about` already names the kind. */
export interface Says { kind: string; state: State | "complete"; title: ReactNode; about?: ReactNode; standalone?: boolean }

const KIND: Partial<Record<InboxItem["kind"], string>> = {
  question: "Question", result: "Result", accept_brief: "Brief", approve_design: "Approval", start: "Start", continue: "Continue", stopped: "Stopped", unseen: "Not seen", branch: "Branch", pull_request: "Pull request", wish: "Pull request", to_open: "Pull request", to_settle: "Pull request", rollout: "Flag", action: "To send", news: "Updates",
};

const STANDALONE = new Set<InboxItem["kind"]>(["accept_brief", "approve_design", "branch", "unseen", "stopped", "continue", "start"]);

export function saysOf({ line, item, list: waits, thread, draft, initiative }: Waiting, tasks: TaskSummary[] | undefined): Says {
  if (item) {
    const task = tasks?.find((one) => one.id === item.taskId);
    const phase = task?.phases.find((one) => one.id === item.phaseId)?.name;
    const name = phase === undefined ? "the next phase" : phase;
    // Until its task is here, the Host's own line stands there.
    const title = <Inert text={task?.title ?? (item.kind === "question" ? item.detail : item.kind === "news" ? updateWords(item.title) : item.title)} />;
    const about = item.kind === "question" || item.kind === "action" ? <>{item.questions !== undefined && `${count(item.questions, "question")}: `}<Inert text={item.title} /></>
      : item.kind === "news" ? <News item={item} />
      : item.kind === "result" || item.kind === "to_open" || item.kind === "to_settle" ? <Inert text={item.detail} />
      : item.kind === "accept_brief" || item.kind === "approve_design" ? stateWord[item.kind]
      : item.kind === "branch" ? <>The result of <Inert text={name} /> is not in your repository</>
      : item.kind === "pull_request" ? "It stopped halfway"
      : item.kind === "rollout" ? <Inert text={item.detail} />
      : item.kind === "wish" ? "Decide whether it is opened"
      : item.kind === "unseen" ? <>Orchard cannot see the worker of <Inert text={name} /></>
      : item.kind === "stopped" ? <><Inert text={name} /> stopped{item.detail && <>. <Inert text={item.detail} /></>}</>
      : item.kind === "continue" ? <>Continue <Inert text={name} /></> : <>Start <Inert text={name} /></>;
    // Only a yes that merged nothing has no action of its own, and nothing is to send there.
    const merge = item.kind === "action" && item.actionId === undefined;
    return { kind: merge ? "Merge" : KIND[item.kind] ?? "Task", state: item.kind as State, title, about, ...((merge || STANDALONE.has(item.kind)) && { standalone: true }) };
  }
  if (line.of === "initiative") return { kind: "Initiative", state: "complete", title: <Inert text={initiative?.name ?? "An initiative"} />, about: "Is it complete?" };
  if (waits) return { kind: "Lead", state: "approve_design", title: <HowMany of={waits} />, about: <TheirTitles of={waits} /> };
  if (line.of === "lead") return { kind: "Lead", state: "start", title: "Your message to the Lead waits", about: "It needs your tap to start" };
  if (line.of === "thread") return { kind: "Thread", state: "start", title: <Inert text={thread?.begins ?? "A thread"} />, about: "Your message waits for an agent" };
  return { kind: "Draft", state: "approve_design", title: <Inert text={draft?.title ?? "A draft of a task"} />, about: draft && <>Written by <Inert text={draft.tool} /></> };
}

/** The list that a line is about, once it is read. A row that the owner just decided still says which one it was. */
export function useList(projectId: string, message: number | undefined) {
  const all = useRead(read.proposals(projectId)).value?.filter((one) => one.message?.n === message);
  return all?.find(({ state }) => state === "open") ?? all?.toSorted((a, b) => b.number - a.number)[0];
}

function HowMany({ of }: { of: ListWaits }) {
  const list = useList(of.projectId, of.message);
  return list ? count(list.tasks.length, "new task") : "New tasks";
}

function TheirTitles({ of }: { of: ListWaits }) {
  const [first, ...more] = useList(of.projectId, of.message)?.tasks ?? [];
  return first ? <><Quote text={first.title} />{more.length > 0 && ` and ${count(more.length, "more task")}`}</> : "It proposes new tasks";
}

/**
 * What came from outside, in one line and in the words of the artifact's own page. The inbox only counts it, so its task is
 * read. `kind` stands before it where the row does not name it already, and alone until the news is known.
 * `others` is what else the same row stands for.
 */
export function News({ item, kind, others = 0 }: { item: InboxItem; kind?: string; others?: number }) {
  const held = useRead(read.task(item.taskId)).value?.artifacts.find(({ artifact }) => artifact.id === item.artifactId)?.held;
  const last = held?.at(-1);
  const more = (held?.length ?? 1) - 1 + others;
  if (!last) return others > 0 ? `${kind} and ${count(others, "more thing")}` : kind;
  return (
    <span className="flex min-w-0">
      <span className="line-clamp-1 min-w-0 wrap-anywhere">{kind && `${kind}: `}{last.entry ? <>{last.entry.by && <><Inert text={last.entry.by} />: </>}<Quote text={last.entry.text} /></> : <Inert text={last.says} />}</span>
      {more > 0 && <span className="shrink-0 whitespace-pre"> and {count(more, others > 0 ? "more thing" : "more update")}</span>}
    </span>
  );
}

/** Counts on by itself, and the exact time is a second look away. */
export function Long({ since }: { since: string }) {
  const now = useMinute();
  const clock = useClock();
  return <time dateTime={since} title={clock(since)}>{howLong(since, now)}</time>;
}

/** What happens right now. `item` is about a worker, or about a question or a result that the Lead looks at. */
export function Now({ item: { section, kind, step, detail } }: { item: InboxItem }) {
  if (section === "waiting") return <>The Lead looks at its {kind}</>;
  // A try says what it is about, and so does what comes before one.
  if (!detail.startsWith("On ")) return <Inert text={detail} />;
  if (!step) return "Begins";
  return step.kind === "ran" ? <>Runs <Inert text={step.text} /></> : step.kind === "edited" ? <>Changes <Inert text={step.text} /></> : <><Inert text={detail.replace(/^On /, "")} />: <Quote text={step.text} /></>;
}

/** What happens with a task that is accepted and not finished yet, such as "Checks running". */
export function OnItsWay({ task, artifacts }: { task: TaskSummary; artifacts: ArtifactSummary[] | undefined }) {
  const now = onItsWay(task.id, artifacts);
  if (!now) return <>Accepted<Inert text={withoutOf(task.phases)} /></>;
  return now.wrong ? <Wrong><Inert text={now.says} /></Wrong> : <Inert text={now.says} />;
}

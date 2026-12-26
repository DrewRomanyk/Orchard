import { useState } from "react";
import type { Phase, Project, SentPullRequest, Task } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { ChevronRight, Outside, PullRequest as Pull } from "../components/icons.tsx";
import { ROWS } from "../components/row.tsx";
import { Decide } from "../frame/Bar.tsx";
import { Sign } from "../frame/Glyph.tsx";
import { Doc, Inert, Said } from "../text/Text.tsx";
import { FieldValue } from "./Artifact.tsx";
import type { Opens } from "./Artifacts.tsx";
import { delivered } from "./Drop.tsx";
import { useMerge } from "./Merge.tsx";
import { Merged } from "./Merged.tsx";
import { addressOf, PullRequestPart, standsOf } from "./PullRequest.tsx";
import { PrBadge } from "./PullState.tsx";
import { Reopen } from "./Reopen.tsx";
import { ChangesRow } from "./Result.tsx";
import type { TaskView } from "./Task.tsx";
import { Follows } from "./TaskHead.tsx";
import { Window } from "./TaskBar.tsx";
import { Wishes } from "./Wish.tsx";

/** What follows the owner's yes: the pull request, what happens to it there, and that it is merged. */
export function Sent({ at, view, artifacts, looking, look }: {
  at: "pull-request" | "reviewers" | "merged"; view: TaskView; artifacts: Opens; looking: string | undefined; look: (at: string | undefined) => void;
}) {
  const { task, project } = view;
  const [open] = useState(!task.plan.merged.includes(delivered(task) ?? ""));
  const asks = at === "merged" && open;
  const phase = task.phaseDetails.find((one) => one.result && one.result.id === (delivered(task) ?? task.pullRequest?.resultId));
  const sent = task.pullRequest?.state === "opened" ? task.pullRequest : undefined;
  return (
    <>
      {/* The form of the pull request says itself who asked for it. */}
      {looking === undefined && <Wishes task={task} asked={!(at === "pull-request" && project?.upstream && !task.pullRequest && task.wish?.state === "asks")} />}
      {at === "merged" && phase?.result && <Said plain by="What the worker says it made"><Doc text={phase.result.summary} top={3} /></Said>}
      {at !== "pull-request" && sent && <There sent={sent} phase={phase} view={view} artifacts={artifacts} />}
      {/* Without a repository there is no step for one, so this one says where to name it. */}
      {(at !== "merged" || !task.pullRequest && !project?.upstream) && <PullRequestPart task={task} project={project} looking={looking} look={look} quiet={at === "reviewers"} next={<Follows view={view} />} />}
      {at === "reviewers" && sent && phase && looking === undefined && <Ends task={task} project={project} sent={sent} phase={phase} view={view} />}
      {/* Once somebody said so, it is in the menu of the task. It stays where the owner just said it. */}
      {asks && <Merged task={task} />}
    </>
  );
}

/** Of so many fields only those that a kind has an opinion about. The rest stands with the artifact itself. */
const MOST = 6;

/** The pull request as GitHub has it, in one card. */
function There({ sent, phase, view, artifacts: { open } }: { sent: SentPullRequest; phase: Phase | undefined; view: TaskView; artifacts: Opens }) {
  const one = view.task.artifacts.find(({ artifact }) => artifact.id === sent.artifactId);
  const address = addressOf(sent);
  const state = standsOf(view.task, sent);
  const fields = one?.artifact.fields.filter(({ tone, value }) => tone !== undefined && value !== undefined).slice(0, MOST) ?? [];
  const waits = one && one.artifact.asks + one.held.length > 0;
  return (
    <section aria-labelledby="there" className="grid grid-cols-[minmax(0,1fr)] rounded-lg border border-border [&_li:last-child>button]:rounded-b-lg">
      <div className="flex min-h-13 items-center gap-2.5 px-4 py-2">
        <Pull className="size-4 shrink-0" />
        <h2 id="there" className="min-w-0 flex-1 truncate text-base font-semibold"><Inert text={sent.title} /> <span className="font-normal text-muted-foreground">#{sent.number}</span></h2>
        {state && <PrBadge state={state} />}
        {waits && <Sign state="action">Needs you</Sign>}
        {address && <a href={address} target="_blank" rel="noreferrer" className="inline-flex min-h-8 items-center gap-2 px-1 text-sm font-semibold text-foreground no-underline hover:underline touch:min-h-touch">GitHub <Outside className="size-3.5" /></a>}
        {one && <Button variant="ghost" size="icon" aria-label="All about this pull request" onClick={() => open(one.artifact.id)}><ChevronRight /></Button>}
      </div>
      <ul className={`${ROWS} border-b-0 [&_button]:px-4`}>
        {fields.map((field) => <li key={field.name} className="flex min-h-11 items-center justify-between gap-3 px-4 py-2"><span className="min-w-0"><Inert text={field.title} /></span><span className="min-w-0 text-sm"><FieldValue field={field} /></span></li>)}
        {/* What was sent can be a commit that only GitHub has. */}
        {phase?.result && <li><ChangesRow phase={phase} commit={phase.result.commit} view={view} /></li>}
      </ul>
    </section>
  );
}

/**
 * How it goes on from there. What helps now is the filled button: a merge once nothing stands in its way, or more work where
 * something stands in red above. A merge that GitHub may take all the same is in the menu of the task until then.
 */
function Ends({ task, project, sent, phase, view }: { task: Task; project: Project | undefined; sent: SentPullRequest; phase: Phase; view: TaskView }) {
  const [asking, ask] = useState(false);
  const merge = useMerge(task);
  const merges = project !== undefined && merge?.ready === true;
  const wrong = task.artifacts.find(({ artifact }) => artifact.id === sent.artifactId)?.artifact.fields.some(({ tone, value }) => tone === "bad" && value !== undefined);
  // What was accepted since goes there first, and that has the bar.
  const reopens = phase.status === "done" && phase.result && phase.result.id === sent.resultId && task.stage !== "dropped" && sent.stands === "open";
  if (!reopens) return null;
  return (
    <>
      <Decide next={<Follows view={view} />}>
        <Button variant={wrong && !merges ? "default" : "outline"} onClick={() => ask(true)}>Ask for changes</Button>
        {merges && <Button onClick={merge.ask}>Merge…</Button>}
      </Decide>
      {merge?.question}
      <Window title={`Reopen ${phase.name}?`} open={asking} close={() => ask(false)}>{() => <Reopen phase={phase} task={task} resultId={phase.result!.id} />}</Window>
    </>
  );
}

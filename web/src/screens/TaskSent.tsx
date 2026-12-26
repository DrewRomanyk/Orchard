import { useState } from "react";
import * as paths from "../api/paths.ts";
import type { Id, Phase, Project, SentPullRequest, Task } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { ChevronRight, Outside, PullRequest as Pull } from "../components/icons.tsx";
import { ROWS } from "../components/row.tsx";
import { Decide } from "../frame/Bar.tsx";
import { Sign } from "../frame/Glyph.tsx";
import { Doc, Inert, Said } from "../text/Text.tsx";
import { impossible, possible, starts } from "../ui/kinds.ts";
import { useRead } from "../ui/use.ts";
import { AskToAct, type Question } from "./ActOn.tsx";
import { FieldValue } from "./Artifact.tsx";
import type { Opens } from "./Artifacts.tsx";
import { delivered } from "./Drop.tsx";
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
      {at !== "pull-request" && <Merged task={task} folded={at === "reviewers" || task.plan.merged.includes(delivered(task) ?? "")} />}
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

/** How it goes on from there: with a merge, if GitHub takes one from here now, or with more work. */
function Ends({ task, project, sent, phase, view }: { task: Task; project: Project | undefined; sent: SentPullRequest; phase: Phase; view: TaskView }) {
  const [asking, ask] = useState(false);
  // What was accepted since goes there first, and that has the bar.
  const reopens = phase.status === "done" && phase.result && phase.result.id === sent.resultId && task.stage !== "dropped" && sent.stands === "open";
  if (!reopens) return null;
  return (
    <>
      <Decide next={<Follows view={view} />}>
        <Button variant="outline" onClick={() => ask(true)}>Ask for changes</Button>
        {project && sent.artifactId !== undefined && <Merge id={sent.artifactId} task={task} />}
      </Decide>
      <Window title={`Reopen ${phase.name}?`} open={asking} close={() => ask(false)}>{() => <Reopen phase={phase} task={task} resultId={phase.result!.id} />}</Window>
    </>
  );
}

/** Asks as every change outside does: what it is, which version, and what comes of it. */
function Merge({ id, task }: { id: Id; task: Task }) {
  const artifact = useRead(paths.read.artifact(id)).value;
  const kind = useRead(paths.read.kinds).value?.attached.find((one) => one.id === artifact?.kindId);
  const [question, setQuestion] = useState<Question>();
  const raw = artifact?.can.find(({ name }) => name === "merge");
  if (!artifact || !kind || !raw) return null;
  const action = possible(raw, artifact.fields);
  const link = artifact.links.find(({ taskId }) => taskId === task.id);
  const can = artifact.state === "known" && kind.agreedAt !== undefined && link?.confirmed && impossible(action, artifact) === undefined;
  return (
    <>
      {can && <Button onClick={() => setQuestion({ action, input: starts(action, artifact.fields), from: "you" })}>Merge…</Button>}
      <AskToAct artifact={artifact} kind={kind} question={question && { ...question, action }} close={() => setQuestion(undefined)} tell={() => {}} />
    </>
  );
}

import { useState, type ReactNode } from "react";
import type { Phase, Project, SentPullRequest, Task } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Decide } from "../frame/Bar.tsx";
import { useAsksThere } from "./AsksThere.tsx";
import { delivered, inPull } from "./Drop.tsx";
import { useMerge } from "./Merge.tsx";
import { Merged } from "./Merged.tsx";
import { PullRequestPart, type Asks } from "./PullRequest.tsx";
import { Reopen } from "./Reopen.tsx";
import type { TaskView } from "./Task.tsx";
import { Follows, useStanding } from "./TaskHead.tsx";
import { Window } from "./TaskBar.tsx";
import { Wishes } from "./Wish.tsx";

/** What follows the owner's yes: the pull request, what happens to it there, and that it is merged. */
export function Sent({ at, view, looking, look }: {
  at: "pull-request" | "reviewers" | "merged"; view: TaskView; looking: string | undefined; look: (at: string | undefined) => void;
}) {
  const { task, project } = view;
  const phase = task.phaseDetails.find((one) => one.result && one.result.id === (delivered(task) ?? task.pullRequest?.resultId));
  const sent = task.pullRequest?.state === "opened" ? task.pullRequest : undefined;
  const about = useStanding(task)?.about.find(({ section, kind }) => section === "needs_you" && (kind === "to_open" || kind === "to_settle"));
  const asked = about?.kind as Asks;
  return (
    <>
      {/* The form of the pull request says itself who asked for it. */}
      {looking === undefined && <Wishes task={task} asked={!(at === "pull-request" && project?.upstream && !task.pullRequest && task.wish?.state === "asks")} />}
      {/* Without a repository there is no step for one, so this one says where to name it. */}
      {(at !== "merged" || !task.pullRequest && !project?.upstream) && <PullRequestPart task={task} project={project} looking={looking} look={look} quiet={at === "reviewers"} asked={asked} next={<Follows view={view} />} />}
      {asked === "to_settle" && <Settles task={task} next={<Follows view={view} />} />}
      {at === "reviewers" && sent && phase && looking === undefined && <Ends task={task} project={project} sent={sent} phase={phase} view={view} />}
    </>
  );
}

/** GitHub calls it merged and Orchard does not find it, so nobody but the owner can say whether it is in. */
function Settles({ task, next }: { task: Task; next: ReactNode }) {
  const [asking, ask] = useState(false);
  return (
    <>
      <Decide next={next}><Button onClick={() => ask(true)}>Say whether it is merged…</Button></Decide>
      <Window title={task.plan.flag === undefined ? "Is it merged?" : "Is it merged and on?"} open={asking} close={() => ask(false)} wide>{() => <Merged task={task} bare />}</Window>
    </>
  );
}

/**
 * How it goes on from there. What helps now is the filled button: a merge once nothing stands in its way, or more work where
 * something stands in red above. Neither is, while something there waits for the owner's word. A merge that GitHub may take all the same is in the menu of the task until then.
 */
function Ends({ task, project, sent, phase, view }: { task: Task; project: Project | undefined; sent: SentPullRequest; phase: Phase; view: TaskView }) {
  const [asking, ask] = useState(false);
  const merge = useMerge(task);
  const waits = useAsksThere(task).there.length > 0;
  const merges = project !== undefined && merge?.ready === true;
  const wrong = merge?.wrong || task.artifacts.find(({ artifact }) => artifact.id === sent.artifactId)?.artifact.fields.some(({ tone, value }) => tone === "bad" && value !== undefined);
  // What was accepted since goes there first, and that has the bar.
  if (inPull(task)?.id !== phase.id) return null;
  return (
    <>
      <Decide next={<Follows view={view} />}>
        <Button variant={wrong && !merges && !waits ? "default" : "outline"} onClick={() => ask(true)}>Ask for changes</Button>
        {merges && <Button variant={waits ? "outline" : "default"} onClick={merge.ask}>Merge…</Button>}
      </Decide>
      {merge?.question}
      <Window title={`Reopen ${phase.name}?`} open={asking} close={() => ask(false)}>{() => <Reopen phase={phase} task={task} resultId={phase.result!.id} />}</Window>
    </>
  );
}

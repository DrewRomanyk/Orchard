import type { Phase, Project, SentPullRequest, Task } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Decide } from "../frame/Bar.tsx";
import { PanelLink } from "../frame/SidePanel.tsx";
import { Inert } from "../text/Text.tsx";
import { openPanel } from "../ui/route.ts";
import { artifactPanel } from "../ui/tabs.ts";
import { useAsksThere } from "./AsksThere.tsx";
import { delivered, inPull } from "./Drop.tsx";
import { useMerge } from "./Merge.tsx";
import { AS_SOON } from "./OneYes.tsx";
import { doPanel, reopenPanel } from "./OnTask.tsx";
import { PullRequestPart, type Asks } from "./PullRequest.tsx";
import type { TaskView } from "./Task.tsx";
import { Follows, useStanding } from "./TaskHead.tsx";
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
      {/* Nobody but the owner can say it, if GitHub calls it merged and Orchard does not find it. */}
      {asked === "to_settle" && <Decide next={<Follows view={view} />}><Button onClick={() => openPanel(doPanel(task.id, "merged"))}>Say whether it is merged…</Button></Decide>}
      {at === "reviewers" && sent && phase && looking === undefined && <Ends task={task} project={project} sent={sent} phase={phase} view={view} />}
    </>
  );
}

/**
 * How it goes on from there. What helps now is the filled button: a merge once nothing stands in its way, or more work where
 * something stands in red above. Neither is, while something there waits for the owner's word. A merge that GitHub may take all the same is in the menu of the task until then.
 */
function Ends({ task, project, sent, phase, view }: { task: Task; project: Project | undefined; sent: SentPullRequest; phase: Phase; view: TaskView }) {
  const merge = useMerge(task);
  const waits = useAsksThere(task).there.length > 0;
  const merges = project !== undefined && merge?.ready === true;
  const once = project !== undefined && !merges ? merge?.once : undefined;
  const wrong = merge?.wrong || task.artifacts.find(({ artifact }) => artifact.id === sent.artifactId)?.artifact.fields.some(({ tone, value }) => tone === "bad" && value !== undefined);
  // What was accepted since goes there first, and that has the bar.
  if (inPull(task)?.id !== phase.id) return null;
  return (
    <>
      {merge?.given && sent.artifactId !== undefined && (
        <p className="note">
          {merge.given.ended === undefined ? <><b>You said yes to its merge.</b> <Inert text={merge.given.waits ?? ""} /></> : <><b>It was not merged, and your yes does not count any more.</b> <Inert text={merge.given.ended} /></>}{" "}
          <PanelLink className="link" panel={artifactPanel(task.id, sent.artifactId)}>See your yes</PanelLink>
        </p>
      )}
      <Decide next={<Follows view={view} />}>
        <Button variant={wrong && !merges && !waits ? "default" : "outline"} id="ask-for-changes" onClick={() => openPanel(reopenPanel(task, phase))}>Ask for changes</Button>
        {merges && <Button variant={waits ? "outline" : "default"} onClick={merge.ask}>Merge…</Button>}
        {once && <Button variant={waits || wrong ? "outline" : "default"} onClick={once}>{AS_SOON}…</Button>}
      </Decide>
      {merge?.question}
    </>
  );
}

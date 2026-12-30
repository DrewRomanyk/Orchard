import { useLayoutEffect, useState } from "react";
import * as paths from "../api/paths.ts";
import type { Approval, ByItself, CheckCommand, Task } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Tick } from "../components/choice.tsx";
import { Decide, Ways } from "../frame/Bar.tsx";
import { Inert } from "../text/Text.tsx";
import { ofChange, stepIn } from "../ui/changes.ts";
import { nameOf, reviewOf, textAt } from "../ui/design.ts";
import { Act } from "../ui/parts.tsx";
import { same, useShown } from "../ui/shown.ts";
import { chosenOf, everyStep, isOn, type Switched } from "../ui/optional.ts";
import { useChange, useDraft } from "../ui/use.ts";
import { isSent } from "../ui/way.ts";
import { accountName, count, list, stillTemplate } from "../ui/words.ts";
import { Plan } from "./Begin.tsx";
import { NamedInDesign } from "./ChangeLines.tsx";
import { Starting, starting, startingFacts, startingNames, unfinished, useStarting, whyNotStarting } from "./ByItself.tsx";
import { commandsOf, OlderChecks, Unread } from "./OlderChecks.tsx";
import { approved as approvedOf, designChanged, isHeld, LEFT_OUT, leftOut, olderOf, undecided } from "./facts.ts";
import { OPTIONAL_CHANGED, Switches } from "./Optional.tsx";
import { isOver, isReady, Plans, readPlans } from "./MovedFlag.tsx";
import { draftsChanged, OpensDraft, useDrafts, yesTo } from "./OpensDraft.tsx";
import type { TaskView } from "./Task.tsx";
import { Follows } from "./TaskHead.tsx";

const CHECKS = "the checks that count for this task";

/** What the owner switched for the next approval and did not send yet. */
export const useSwitched = (task: string) => useDraft<Switched>(`optional ${task}`);

/**
 * The yes to a revision: what it brings about, who starts, and the button. One that is approved already can be approved `again`
 * with other parts of its workflow.
 */
export function Approve({ view, shown: revision, off, write, again }: { view: TaskView; shown: number; off: string | false; write: (() => void) | undefined; again?: { leave: () => void } }) {
  const { task, project, projectUnread, accounts } = view;
  const [later, setLater] = useState(false);
  const change = useChange("task");
  const [alone, moveAlone] = useState(false);
  // An older revision has no right of its own, because only the newest one can be read for that. The one that counts keeps its own.
  const isNewest = revision === textAt(task, "design").newest?.number;
  const plans = !again && isNewest ? task.rolloutPlans?.plans ?? [] : [];
  const wrong = isNewest ? task.rolloutPlans?.wrong : undefined;
  const moves = isReady(plans) && !alone;
  const [switched = {}, setSwitched] = useSwitched(task.id);
  // Who designs is not started or stopped by a choice here: from this yes on, nobody designs any more.
  const steps = everyStep(task).filter((step) => !("designs" in step && step.designs));
  const { designing } = task;
  const { word } = textAt(task, "design");
  const name = nameOf(task, revision);
  const chosenFor = (optional = task.optional ?? []) => chosenOf(optional, switched, task.design.publication !== undefined, steps);
  const optional = chosenFor();
  const names = isNewest ? task.namesChanges : undefined;
  // Nobody works any more on what this design takes out.
  const named = new Set(names?.changes.flatMap(({ id, merged }) => (id === undefined || merged ? [] : [id])));
  const out = new Set(names?.out.flatMap(({ id }) => task.changes?.find((one) => one.id === id)?.phaseIds ?? []));
  const on = steps.filter((step) => isOn(optional, step) && !out.has(step.id));
  const phases = unfinished(task).filter(({ id }) => !out.has(id) && steps.some((step) => step.id === id));
  const itself = useStarting(view, phases.filter(({ id }) => on.some((step) => step.id === id)));
  const known = commandsOf({ task, project, projectUnread });
  const drafts = useDrafts(project?.upstream && isSent(task) ? paths.read.mayDraft(task.id) : undefined);
  const { publication, edit, latest } = task.design;
  // The Host says it of the newest text, which can be a brief.
  const untouched = revision === latest.number ? task.design.untouched : undefined;
  const asks = new Map(task.requests.map((r) => [r.id, r]));
  const now = {
    revision, newest: latest.number, text: latest.text, publication: approvedOf(task), plan: task.plan.version,
    sections: edit && [edit.protectedSections, edit.otherSections],
    ...startingFacts(task, project, accounts, itself.usual, itself.agent.takes, phases),
    // Before the first approval the task has none of its own.
    checks: publication && known?.commands,
    // The same revision again has no `edit`, and closes them too.
    closes: (edit?.closes ?? task.requests.filter((r) => r.state === "open").map((r) => r.id)).map((id) => ({ id, ask: asks.get(id)?.ask, version: asks.get(id)?.version ?? 0 })),
    running: publication || designing ? task.phaseDetails.filter((p) => p.status === "working").map((p) => ({ id: p.id, name: stepIn(task, p), accountId: p.run!.accountId, generation: p.run!.generation })) : [],
    results: publication ? task.phaseDetails.flatMap((p) => { const r = undecided(p); return r ? [{ id: r.id, name: stepIn(task, p) }] : []; }) : [],
    leftOut: leftOut(task), names,
    skipped: (task.changes ?? []).filter(({ id, state }) => (names ? named.has(id) : state !== "merged" && state !== "out")).flatMap(({ id }) => leftOut(ofChange(task, id)) ?? []), optional: task.optional, found: reviewOf(task, revision)?.review,
    drafts: drafts.facts,
    rollouts: plans.map(({ says, shown, before, missing }) => ({ says, shown, before, missing })), wrong,
  };
  const { chosen, agent: { draft, picked, keeps, receipt } } = itself;
  const [refused, setRefused] = useState(false);
  const { closes, running, results } = now;
  // One that this approval switches off does not come back, nor one of a change on which nothing more is built.
  const back = [...new Set([names && named.size === 0 && names.changes.length > 0 ? undefined : now.leftOut, ...now.skipped].flatMap((one) => one?.phases ?? []))].filter((name) => on.some((step) => step.name === name));
  const starts = itself.phases.length > 0;
  const begins = starts && !later;
  // The agent beside the tap is there at once, and does not take the place of a list under the finger.
  const shown = useShown(known && !drafts.loads && (itself.sure || !begins) ? now : undefined, {
    revision: "the revision", newest: "the newest revision", text: "the text", publication: designChanged, plan: "what this task waits for", sections: "which sections differ",
    // Where the project loads only later, its checks are news only if they are others than the ones that count.
    checks: (was) => (was || olderOf(task, project) ? CHECKS : undefined), ...startingNames(chosen, picked), ...(!begins && { agent: () => undefined, takes: () => undefined }),
    closes: "the open questions that this closes", running: "the work that this stops", results: "the results that this makes outdated", leftOut: LEFT_OUT, skipped: LEFT_OUT, names: "what becomes of its changes", optional: OPTIONAL_CHANGED, found: "what the review found",
    drafts: draftsChanged,
    rollouts: "what Orchard would do with a flag", wrong: "what Orchard reads of the flags in it",
  });
  // The owner's own tap just below is no news to them. Whatever else changed still is.
  const [taken, setTaken] = useState<CheckCommand[]>();
  const { changed, round, read } = shown;
  const own = taken && same(taken, now.checks) && same(changed, [CHECKS]);
  useLayoutEffect(() => {
    if (!own) return;
    read(round);
    setTaken(undefined);
  }, [own, read, round]);
  // A step that was switched on in a phase that is off again is no news.
  const nothingNew = again && same(optional, chosenOf(task.optional ?? [], {}, true, steps));
  const notYet = closes.some((r) => r.ask === undefined) ? "Off until every question it closes has loaded." : names?.wrong !== undefined ? "Off until the list of its changes can be read." : wrong !== undefined ? "Off until the schedule of its flag can be read." : off || nothingNew && "Nothing is switched yet.";
  const approve = (was: typeof now, startsItself?: ByItself) => {
    setRefused(false);
    void change.send<Task, Approval>(paths.task(task.id) + "/approve", {
      revision: was.revision, newest: was.newest, publication: was.publication?.number ?? 0, plan: was.plan, closes: was.closes.map(({ id, version }) => ({ id, version })),
      stops: was.running.map(({ id, generation }) => ({ phaseId: id, generation })), outdates: was.results.map((r) => r.id), ...(was.leftOut && { leftOut: was.leftOut.id }),
      ...((was.names || was.skipped.length > 0) && { changes: { named: (was.names?.changes ?? []).map(({ name, id, merged }) => ({ name, ...(id !== undefined && { id }), ...(merged && { merged }) })), out: (was.names?.out ?? []).map(({ id, pullRequest, unfinished }) => ({ id, ...(pullRequest !== undefined && { pullRequest }), ...(unfinished && { unfinished }) })), leftOut: was.skipped.map(({ id }) => id) } }),
      ...(startsItself && { startsItself }), ...(was.optional && { optional: chosenFor(was.optional) }), ...(moves && { rollouts: readPlans(was.rollouts) }), ...yesTo(was.drafts),
    }, {
      say: (now) => `Approved ${designing ? `design ${name}` : name}. ${startsItself ? (now.startsItself?.says ?? "It has started.") + receipt(agent?.name ?? "") : "Nothing has started."}`,
      shows: paths.read.task(task.id), sent: draft, done: () => setSwitched(undefined), next: () => view.open(), refused: () => setRefused(startsItself !== undefined),
    });
  };
  const agent = accounts?.find((a) => a.id === chosen.accountId);
  const first = on.find(({ id }) => itself.phases.some((phase) => phase.id === id));
  const button = (
    <Act look="go" change={change} shown={shown} about={untouched && "untouched"} off={notYet || begins && whyNotStarting(task, project, chosen, accounts)} onAct={(was) => {
      if (!begins) return approve(was);
      const itself = starting(was, chosen);
      if (itself) approve(was, { ...itself, ...(keeps && { keep: true }) });
    }}>{begins ? designing && !again ? <span>Approve the design and start <Inert text={first?.partOf ?? first?.name ?? "work"} /></span> : <span>Approve and start{agent && <> with <Inert text={agent.name} /></>}</span>
      : starts ? "Approve, start later" : `Approve ${name}${again ? " again" : ""}`}</Act>
  );
  return (
    <section aria-label={`Approve ${name}`} id="approve" tabIndex={-1} className="grid max-w-184 grid-cols-[minmax(0,1fr)] gap-3">
      {task.optional && <Switches word={word} of={task.optional} steps={steps} switched={switched} approved={publication !== undefined} disabled={change.busy} set={setSwitched} />}
      {closes.length > 0 && (
        <>
          <p>Approving closes {count(closes.length, "open question")} about {publication ? nameOf(task, publication.revision) : "the brief"}, without an answer:</p>
          <ul className="pl-4.5">{closes.map((r) => <li key={r.id}>{r.ask === undefined ? "A question that has not loaded" : <Inert text={r.ask} />}</li>)}</ul>
        </>
      )}
      {running.length > 0 && (
        <>
          <p><b>Approving stops work that is running now:</b></p>
          <ul className="pl-4.5">{running.map((p) => <li key={p.id}><Inert text={p.name} /> on <Inert text={accountName(accounts, p.accountId)} />. {!steps.some(({ id }) => id === p.id) ? "Nobody designs any more after this." : !on.some(({ id }) => id === p.id) ? "It is left out from now on." : begins && chosen.phaseIds.includes(p.id) ? "It then goes on by itself, with the agent below." : "It waits until you continue it."}</li>)}</ul>
        </>
      )}
      {results.length > 0 && <p>The result of <Inert text={list(results.map((p) => p.name))} /> becomes outdated and can no longer be accepted.</p>}
      {back.length > 0 && <p>You went on without <Inert text={list(back)} />. That was for {again ? "your last approval" : `the ${word} before this one`}, so approving brings {back.length === 1 ? "it" : "them"} back.</p>}
      {names?.wrong !== undefined && <p className="note"><b>Orchard cannot read the changes that this {word} names:</b> <Inert text={names.wrong} /></p>}
      {names && names.wrong === undefined && !again && <NamedInDesign of={names} word={word} starts={begins} />}
      <Plan task={task} />
      {wrong !== undefined && <p className="note"><b>Orchard cannot read the schedule of a flag in this {word}:</b> <Inert text={wrong} /></p>}
      {plans.length > 0 && (
        <>
          <Plans plans={plans} />
          {isReady(plans) ? <Tick checked={!alone} onTick={(yes) => moveAlone(!yes)}>Let Orchard move {plans.length === 1 ? "this flag" : "these flags"} by {plans.length === 1 ? "this schedule" : "these schedules"}</Tick>
            : <p className="text-sm text-muted-foreground">You can approve the {word} now and say yes to this later, under Rollout.</p>}
        </>
      )}
      {again && task.rollouts.some((one) => !isOver(one) && one.state !== "done") && <p>What you agreed to for {task.rollouts.length === 1 ? "the flag" : "its flags"} stays as it is. You can change that under Rollout.</p>}
      {projectUnread && <Unread />}
      <OlderChecks task={task} project={project} focus="approve" taken={setTaken} />
      {begins && <Starting task={task} accounts={accounts} held={isHeld(task, project)} all={on} fresh={names?.changes.filter(({ anew }) => anew).length} of={itself} />}
      <OpensDraft of={drafts} busy={change.busy} />
      {untouched && <p id="untouched" className="note"><Inert text={stillTemplate(untouched, word)} /></p>}
      <Decide about={<span>{designing ? "Design" : "Brief"} {name}{moves && <>, and Orchard moves {plans.length === 1 ? <Inert text={plans[0]!.flag} /> : `${plans.length} flags`}</>}</span>} next={!again && <Follows view={view} />}>
        {again ? <Button variant="outline" onClick={again.leave}>Leave it as it is</Button> : write && <Button variant="outline" onClick={write}>Edit the {word}</Button>}
        {starts ? <Ways of={{ now: "Approve and start", later: "Approve, start later" }} value={later ? "later" : "now"} onValue={(way) => setLater(way === "later")}>{button}</Ways> : button}
      </Decide>
      {refused && <p className="note"><b>The {word} is not approved yet.</b> Choose another agent, or approve it and start later.</p>}
    </section>
  );
}

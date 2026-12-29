import { useState } from "react";
import * as paths from "../api/paths.ts";
import type { AcceptBrief as Accepting, ByItself, Task } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Decide, Ways } from "../frame/Bar.tsx";
import { Inert } from "../text/Text.tsx";
import { nameOf, textAt } from "../ui/design.ts";
import { Act } from "../ui/parts.tsx";
import { useShown } from "../ui/shown.ts";
import { useChange } from "../ui/use.ts";
import { accountName, count, list, stillTemplate } from "../ui/words.ts";
import { Stops } from "./Approve.tsx";
import { Plan } from "./Begin.tsx";
import { Starting, starting, startingFacts, startingNames, unfinished, useStarting, whyNotStarting } from "./ByItself.tsx";
import { designChanged, DESIGNS, isHeld, yesFor } from "./facts.ts";
import { Unread } from "./OlderChecks.tsx";
import type { TaskView } from "./Task.tsx";
import { Follows } from "./TaskHead.tsx";

/** The yes to the newest brief: agents may read the repository, ask and design. It lets nobody build. */
export function AcceptBrief({ view, off, write }: { view: TaskView; off: string | false; write: (() => void) | undefined }) {
  const { task, project, projectUnread, accounts } = view;
  const [later, setLater] = useState(false);
  const change = useChange("task");
  const { newest } = textAt(task, "brief");
  const brief = newest!;
  const steps = task.phaseDetails.filter(({ designs }) => designs);
  const undoes = task.designing?.undoes ?? [];
  const generation = new Map(steps.map(({ id, run }) => [id, run?.generation ?? 0]));
  // Another brief also does those again that are done.
  const phases = [...unfinished(task).filter(({ id }) => generation.has(id)), ...steps.filter(({ id }) => undoes.includes(id)).map(({ id, name }) => ({ id, name, generation: generation.get(id)! }))]
    .sort((a, b) => steps.findIndex(({ id }) => id === a.id) - steps.findIndex(({ id }) => id === b.id));
  const itself = useStarting(view, phases);
  const { latest, untouched } = task.design;
  const now = {
    revision: brief.number, text: brief.text, newest: latest.number, accepted: yesFor(task, DESIGNS), plan: task.plan.version,
    ...startingFacts(task, project, accounts, itself.usual, itself.agent.takes, phases),
    closes: task.requests.filter(({ state }) => state === "open").map(({ id, version, ask }) => ({ id, version, ask })),
    running: steps.filter(({ status }) => status === "working").map((one) => ({ id: one.id, name: one.name, accountId: one.run!.accountId, generation: one.run!.generation })),
    undoes: steps.filter(({ id }) => undoes.includes(id)).map(({ id, name }) => ({ id, name })),
  };
  const { chosen, agent: { draft, picked, keeps, receipt } } = itself;
  const [refused, setRefused] = useState(false);
  const { closes, running, accepted } = now;
  const starts = phases.length > 0;
  const begins = starts && !later;
  const shown = useShown((project || projectUnread) && (itself.sure || !begins) ? now : undefined, {
    revision: "the revision", text: "the text", newest: (_, now) => (now === brief.number ? "the newest revision" : "the design, which has a newer version"), accepted: designChanged, plan: "what this task waits for",
    ...startingNames(chosen, picked), ...(!begins && { agent: () => undefined, takes: () => undefined }),
    closes: "the open questions that this closes", running: "the work that this stops", undoes: "what is designed again",
  });
  const agent = accounts?.find((one) => one.id === chosen.accountId);
  const word = steps.find(({ partOf }) => partOf !== undefined)?.partOf ?? "designing";
  const accept = (was: typeof now, startsItself?: ByItself) => {
    setRefused(false);
    void change.send<Task, Accepting>(paths.task(task.id) + "/accept-brief", {
      revision: was.revision, newest: was.newest, accepted: was.accepted?.number ?? 0, plan: was.plan, closes: was.closes.map(({ id, version }) => ({ id, version })),
      stops: was.running.map(({ id, generation }) => ({ phaseId: id, generation })), undoes: was.undoes.map(({ id }) => id), ...(startsItself && { startsItself }),
    }, {
      say: (now) => `Accepted brief r${was.revision}. ${startsItself ? (now.startsItself?.says ?? "It has started.") + receipt(agent?.name ?? "") : "Nothing has started."}`,
      shows: paths.read.task(task.id), sent: draft, next: () => view.open(), refused: () => setRefused(startsItself !== undefined),
    });
  };
  const isUntouched = latest.number === brief.number ? untouched : undefined;
  const button = (
    <Act look="go" change={change} shown={shown} about={isUntouched && "untouched"} off={off || begins && whyNotStarting(task, project, chosen, accounts)} onAct={(was) => {
      if (!begins) return accept(was);
      const itself = starting(was, chosen);
      if (itself) accept(was, { ...itself, ...(keeps && { keep: true }) });
    }}>{begins ? <span>Accept the brief and start <Inert text={word} /></span> : "Accept, start later"}</Act>
  );
  return (
    <section aria-label={`Accept brief r${brief.number}`} id="accept" tabIndex={-1} className="grid max-w-184 grid-cols-[minmax(0,1fr)] gap-3">
      {closes.length > 0 && (
        <>
          <p>Accepting closes {count(closes.length, "open question")}{accepted && ` about r${accepted.revision}`}, without an answer:</p>
          <ul className="pl-4.5">{closes.map(({ id, ask }) => <li key={id}><Inert text={ask} /></li>)}</ul>
        </>
      )}
      {running.length > 0 && (
        <>
          <p><b>Accepting stops work that is running now:</b></p>
          <ul className="pl-4.5">{running.map((one) => <li key={one.id}><Inert text={one.name} /> on <Inert text={accountName(accounts, one.accountId)} />. {begins && chosen.phaseIds.includes(one.id) ? "It then goes on by itself, with the agent below." : "It waits until you continue it."}</li>)}</ul>
        </>
      )}
      {now.undoes.length > 0 && <p>This is another brief, so <Inert text={list(now.undoes.map(({ name }) => name))} /> {now.undoes.length === 1 ? "is" : "are"} done again.{task.designing?.versions.length ? ` ${nameOf(task, task.designing.versions.at(-1)!.revision)} of the design stays to read.` : ""}</p>}
      <Plan task={task} />
      {projectUnread && <Unread />}
      {begins && <Starting task={task} accounts={accounts} held={isHeld(task, project)} all={steps} of={itself} />}
      <p className="text-muted-foreground">{agent && begins ? <Inert text={agent.name} /> : "The agent"} reads the repository, asks you what is not clear, and writes only the design. Building starts after you approve that.</p>
      {isUntouched && <p id="untouched" className="note"><Inert text={stillTemplate(isUntouched)} /></p>}
      <Decide about={<span>Brief r{brief.number}</span>} next={<Follows view={view} begins={steps[0]?.name} />} above={<Stops running={running} />}>
        {write && <Button variant="outline" onClick={write}>Edit the brief</Button>}
        {starts ? <Ways of={{ now: "Accept and start", later: "Accept, start later" }} value={later ? "later" : "now"} onValue={(way) => setLater(way === "later")}>{button}</Ways> : button}
      </Decide>
      {refused && <p className="note"><b>The brief is not accepted yet.</b> Choose another agent, or accept it and start later.</p>}
    </section>
  );
}

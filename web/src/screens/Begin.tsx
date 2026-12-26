import { useEffect, useReducer, useState, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { Loaded } from "../api/host.ts";
import type { Account, Continue, Id, Message, Phase, Start, Task, WouldBring } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Choice, Choices, Tick } from "../components/choice.tsx";
import { Decide } from "../frame/Bar.tsx";
import { Doc, Inert, Said } from "../text/Text.tsx";
import { Act, Facts, More, Quote, When } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { useChange, useHost, useRead, useStatus } from "../ui/use.ts";
import { count, howItEnded, leadAccepts, list, messageWord, short, silence, sureSilence } from "../ui/words.ts";
import { ChooseAsks, InWords, notNamed, sentAsks, useAsks } from "./Asks.tsx";
import { AskAgain, askingFirst, Kept, RunsAs } from "./AskAgain.tsx";
import { AskMeFirst, KeepAgent, StartsItself, usualAgent } from "./ByItself.tsx";
import { accountsChanged, approved, chosenAccount, designChanged, instructions, isHeld, notReady, pauseChanged, pauseFor, terms, tooOpen } from "./facts.ts";
import { LeftOn } from "./Left.tsx";
import { Limit } from "./Limit.tsx";
import { Through } from "./Plugins.tsx";
import type { TaskView } from "./Task.tsx";
import { Follows } from "./TaskHead.tsx";
import { WaitList } from "./Waits.tsx";
import { hasLimits } from "./whatIsLeft.ts";

/** The accepted results of earlier phases that the next worker is told about. */
function handedOn(task: Task, phase: Phase) {
  return phase.earlier.flatMap((id) => {
    const from = task.phaseDetails.find((p) => p.result?.id === id);
    return from ? [{ id, from: from.name, at: from.result!.decision?.at ?? from.result!.at }] : [];
  });
}
type HandedOn = ReturnType<typeof handedOn>;

function earlierChanged(was: HandedOn, now: HandedOn): string {
  const other = [...now, ...was].filter((r) => !was.some((w) => w.id === r.id) || !now.some((n) => n.id === r.id));
  return `what it is told about: ${list([...new Set(other.map((r) => r.from))])} has another result`;
}

/** `phase` is absent for a worker that runs already. */
function what(account: Account | undefined, task: Task, phase?: Phase): [string, ReactNode][] {
  const { publication } = task.design;
  return [
    ...(phase?.earlier.length ? [["Is told about", <ul className="list-none">{handedOn(task, phase).map((r) => (
      <li key={r.id}>The result of <Inert text={r.from} />, accepted <When at={r.at} /></li>
    ))}</ul>]] as [string, ReactNode][] : []),
    ...(phase && !phase.run && phase.baseCommit ? [["Starts at", <>Commit <code>{short(phase.baseCommit)}</code></>]] as [string, ReactNode][] : []),
    ["Works from", publication ? <>Design r{publication.revision}, approved <When at={publication.at} /></> : "Nothing approved yet"],
    ...(account ? [["Who pays", <Inert text={account.pays} />], ...(phase && account.plugin !== undefined ? [] : [["Can reach", <Inert text={account.reach} />]])] as [string, ReactNode][] : []),
  ];
}

/** The messages that a phase's worker has not dealt with yet. */
export const Waiting = ({ phase, title }: { phase: Phase; title: string }) => <Told messages={phase.waiting} title={title} />;

/** What was said to a phase, whole and in order. */
function Told({ messages, title, children }: { messages: Message[]; title: string; children?: ReactNode }) {
  return messages.length > 0 && (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-1 font-sans text-base">
      <h3 className="font-semibold">{title}</h3>
      {children}
      <Messages of={messages} />
    </section>
  );
}

const Messages = ({ of }: { of: Message[] }) => (
  <ul className="grid list-none grid-cols-[minmax(0,1fr)] gap-2">
    {of.map((m) => <li key={m.id}><Said by={messageWord[m.kind]}><Doc text={m.text} top={5} /></Said></li>)}
  </ul>
);

/** So many of what a worker marked as handled stand open. The rest is folded, and nothing is left out. */
const WHOLE = 3;

/** What the plan says beside the design. The owner approves it with the design. */
export function Plan({ task }: { task: Task }) {
  const { flag, waits } = task.plan;
  return (flag !== undefined || waits.length > 0) && (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-1 font-sans text-base">
      <h3 className="font-semibold">What the plan says</h3>
      {flag !== undefined && <p>It ships behind the flag <code><Inert text={flag} /></code>.</p>}
      <WaitList task={task} />
    </section>
  );
}

/** More of them say no more, and the next worker gets all of them. */
const MOST = 5;

function Files({ names }: { names: string[] }) {
  return (
    <>
      <ul className="pl-4.5">{names.slice(0, MOST).map((name) => <li key={name}><code><Inert text={name} /></code></li>)}</ul>
      {names.length > MOST && <p>And {count(names.length - MOST, "more file")}.</p>}
    </>
  );
}

const these = (names: string[]) => (names.length === 1 ? "this file" : "these files");

/** What others merged since. It comes into the work only if the owner wants it. */
function Newer({ of, phase, wanted, onWant }: { of: Loaded<WouldBring>; phase: Phase; wanted: boolean; onWant: (yes: boolean) => void }) {
  const { value, refusal } = of;
  if (!value && !refusal) return <p className="text-muted-foreground">Orchard is looking at what others merged since.</p>;
  if (value?.commits === 0) return null;
  if (refusal?.error === "blocked") {
    return <p className="border-t border-border pt-3">The newest base branch cannot come into this work now. <Inert text={refusal.message} /></p>;
  }
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1 border-t border-border pt-3">
      {value
        ? <p><code><Inert text={value.branch} /></code> has {count(value.commits, "commit")} that this work does not include.</p>
        : <p>The base branch has commits that this work does not include. Nobody knows whether they fit: <Inert text={refusal!.message} /></p>}
      <Tick checked={wanted} onTick={onWant}>Bring them into this work first</Tick>
      {value && (value.conflicts.length > 0 ? (
        <>
          <p>They conflict with this work in {these(value.conflicts)}. If you bring them in, the next worker gets both sides and solves that first:</p>
          <Files names={value.conflicts} />
        </>
      ) : phase.save
        ? <p>No file conflicts. That does not prove that both work together, so the next worker would check it.</p>
        : <p>Nothing was saved, so the next worker would simply start there.</p>)}
      {value && value.takenBack.length > 0 && (
        <>
          <p>Somebody took work of this task out of the base branch again, in {these(value.takenBack)}. If you bring them in, it is gone here too. The next worker hears of it, and brings back what the task still needs:</p>
          <Files names={value.takenBack} />
        </>
      )}
    </div>
  );
}

/** Start the first worker of a phase, or continue with the next one. */
export function Begin({ phase, view }: { phase: Phase; view: TaskView }) {
  const { task, accounts, project } = view;
  const held = isHeld(task, project);
  const change = useChange(`phase ${phase.id}`);
  const last = phase.run;
  // After a run it is that one's, and a new run is news of its own.
  const usual = usualAgent(task, project, phase);
  const [picked, setPicked] = useState<Id>();
  const chosen = picked ?? usual?.accountId;
  const [kept, keep] = useState(true);
  const newer = last && phase.newerBase;
  const would = useRead(newer ? paths.read.newerBase(phase.id, newer, phase.save?.number ?? 0) : undefined);
  const [wanted, want] = useState(false);
  const brings = wanted && newer !== undefined && would.value?.commits !== 0 && would.refusal?.error !== "blocked";
  // Without the project nobody knows whether it is paused. If the Host refuses to name it, it still refuses a start that needs that.
  const shown = useShown(accounts && (project || view.projectUnread) ? {
    pause: pauseFor(project, task),
    design: approved(task),
    newer,
    base: phase.baseCommit,
    plan: task.plan.version,
    worker: last && { generation: last.generation, ending: last.ending, endedAt: last.endedAt, detail: last.detail },
    save: phase.save && { number: phase.save.number, commit: phase.save.commit, note: phase.save.note },
    aside: last?.setAside,
    kept: last?.kept,
    earlier: handedOn(task, phase),
    agent: last ? undefined : usual,
    waiting: instructions(phase.waiting),
    without: phase.startsWithout?.says,
    accounts: accounts.map(terms),
  } : undefined, {
    pause: pauseChanged,
    design: designChanged,
    base: (was, now) => (was && now ? `the commit it starts at, from ${short(was)} to ${short(now)}` : "the commit it starts at"),
    newer: () => (wanted ? "what others merged since" : undefined),
    plan: "what this task waits for",
    worker: "the last worker",
    save: (was, now) => (was && now ? `the newest save, from save ${was.number} to save ${now.number}` : "what is saved"),
    aside: "the edits that were set aside",
    kept: "the folder that was kept",
    earlier: earlierChanged,
    agent: () => (picked === undefined ? "the agent that it starts with" : undefined),
    waiting: "what the next worker is told",
    without: (_, now) => (now === undefined ? undefined : "which merged code it may not get"),
    accounts: (was, now) => accountsChanged(was, now, chosen ?? ""),
  });
  // Whoever goes on in this phase with the same account is asked for the same.
  const choosing = useAsks(`${phase.id} ${last?.generation ?? 0}`, (id) => (usual?.accountId === id ? usual.asks : undefined));
  const asking = choosing.of(chosen);
  const account = accounts?.find((a) => a.id === chosen);
  const aside = last?.setAside;
  const verb = last ? "Continue" : "Start";
  const whyNot = (a: Account) => tooOpen(a, task.review?.whose) ?? notReady(a);
  const off =
    phase.handoffBlocked ? "Not possible yet. The reason is above."
    : !task.design.publication ? "Approve the design first."
    : !phase.baseCommit && phase.baseProblem ? "Not possible yet. The reason is above."
    : !phase.baseCommit ? "Off until it is known which commit this starts at."
    : !account ? "Choose an agent first."
    : whyNot(account) ? whyNot(account)
    : account.budget === "spent" ? "This account’s budget is used up."
    : notNamed(asking) ? notNamed(asking)
    : brings && !would.value && !would.refusal ? "Off until it is known what comes in."
    : undefined;

  // It waits for the owner only if they can do something about it here.
  const itself = task.startsItself?.holds && task.startsItself.phaseIds.includes(phase.id) ? task.startsItself : undefined;
  const { goesOn } = phase;
  if (goesOn?.holds && !goesOn.stuck) {
    return (
      <section className="grid grid-cols-[minmax(0,1fr)] gap-3" aria-label={`Continue ${phase.name}`}>
        <h2 id={`begin-${phase.id}`} tabIndex={-1} className="text-title font-semibold"><Inert text={goesOn.says} /></h2>
        {held && <p>Not before the project or this task goes on.</p>}
        <Waiting phase={phase} title="It gets this first" />
        <AskMeFirst task={task} number={goesOn.number} focus={`begin-${phase.id}`} />
      </section>
    );
  }
  const agents = !accounts ? <p className="text-muted-foreground">The accounts have not loaded.</p>
    : accounts.length === 0 ? <p className="text-muted-foreground">No agent tool was found. Look at <a href={href(["accounts"])}>Accounts</a>.</p> : (
      <><Choices>
        {accounts.map((a) => (
          <Choice key={a.id} group={`account ${phase.id}`} checked={a.id === chosen} disabled={whyNot(a) !== undefined} onChoose={() => setPicked(a.id)} title={<Inert text={a.name} />}>
            {tooOpen(a, task.review?.whose) ?? <>{a.available && "Who pays: "}<Inert text={a.available ? a.pays : (a.why ?? "Not available")} /></>}
          </Choice>
        ))}
      </Choices>
      {accounts.filter((a) => (a.available || a.limit) && hasLimits(a)).map((a) => <LeftOn key={a.id} account={a} />)}</>
    );
  // What the usual agent runs as and is asked for stands behind its name, and beside the choice once there is one to make.
  const usually = accounts?.find((a) => a.id === usual?.accountId);
  const settled = account && usually && !whyNot(usually) && !usually.limit;
  const which = <fieldset className="grid w-full gap-2"><legend className={settled ? "sr-only" : "mb-2 font-semibold"}>Which agent {last ? "goes on with it" : "does it"}?</legend>{agents}</fieldset>;
  const how = account && <><RunsAs account={account} /><ChooseAsks group={phase.id} phase={phase} account={account} asking={asking} onAsk={(next) => choosing.ask(account.id, next)} /></>;
  return (
    <section className="grid max-w-184 grid-cols-[minmax(0,1fr)] gap-3" aria-label={`${verb} ${phase.name}`}>
      <h2 id={`begin-${phase.id}`} tabIndex={-1} className="text-title font-semibold">{last ? <>The last worker {howItEnded(last)}</> : <><Inert text={phase.name} /> can start</>}</h2>
      {phase.handoffBlocked && <p className="note"><Inert text={phase.handoffBlocked} /></p>}
      {!phase.baseCommit && phase.baseProblem && <p className="note"><Inert text={phase.baseProblem} /></p>}
      {itself && <StartsItself task={task} accounts={accounts} />}
      {task.startsItself && !task.startsItself.holds && <p className="text-muted-foreground"><Inert text={task.startsItself.says} /></p>}
      {goesOn && <p className="note">{goesOn.stuck && <b>It could not go on yet: </b>}<Inert text={goesOn.stuck ?? goesOn.says} />{goesOn.stuck && " Orchard tries again."}</p>}
      {goesOn?.holds && <AskMeFirst task={task} number={goesOn.number} focus={`begin-${phase.id}`} />}
      {last && (
        <>
          {(last.endedAt || last.detail) && <p>{last.detail && <Inert text={last.detail} />} {last.endedAt && <span className="text-muted-foreground"><When at={last.endedAt} /></span>}</p>}
          <p>
            {phase.save
              ? <>The next one starts from save {phase.save.number}{brings && " together with what others merged since"}, <code>{short(phase.save.commit)}</code>: <Quote text={phase.save.note} /></>
              : `Nothing was saved, so the next one starts from ${brings ? "the newest base branch" : "the beginning"}.`}
          </p>
          {aside && (
            <p className="note">
              {count(aside.files, "file")} changed {phase.save ? "after that save" : `and ${aside.files === 1 ? "was" : "were"} not saved`}. {aside.files === 1 ? "It is" : "They are"} set aside
              as unfinished, and the next worker does not get {aside.files === 1 ? "it" : "them"}.{" "}
              <button type="button" className="link" onClick={() => view.show("changes", { of: aside.ref })}>See what was set aside</button>
            </p>
          )}
          {last.kept && (
            <p className="note">
              Something it left could not be saved. Everything is kept as it was in <code><Inert text={last.kept} /></code>, and the next worker does not get it.
            </p>
          )}
        </>
      )}
      {newer && <Newer of={would} phase={phase} wanted={wanted} onWant={want} />}
      <Waiting phase={phase} title="The next worker gets this first" />
      <Told messages={phase.takenUp.slice(-WHOLE)} title="The next worker can also read this">
        <p className="text-sm text-muted-foreground">A worker before it marked this as handled. You have not accepted a result since.</p>
        {phase.takenUp.length > WHOLE && (
          <More title={`${phase.takenUp.length - WHOLE} earlier ${phase.takenUp.length - WHOLE === 1 ? "one" : "ones"}`}>{() => <Messages of={phase.takenUp.slice(0, -WHOLE)} />}</More>
        )}
      </Told>
      {!settled ? which
        : <More key={phase.id} title={<span className="font-normal">With <b className="font-semibold"><Inert text={account.name} /></b>{(asking.asks.model || asking.asks.effort) && <>, <InWords asks={asking.asks} account={account.name} /></>}</span>}>{() => <>{which}{how}</>}</More>}
      {/* Nobody knows yet whether these are ready, so asking can help. One that is signed out needs more than that. */}
      {accounts?.map((a) => <AskAgain key={a.id} account={a} useful={Boolean(a.asking) && !a.needsRestart} />)}
      {account?.byUse && <p>Who pays: <Inert text={account.pays} /></p>}
      <More title="What it gets">{() => <Facts rows={what(account, task, phase)} />}</More>
      <Plan task={task} />
      {phase.startsWithout && (
        <p className="note">
          <Inert text={phase.startsWithout.says} />
          {/* Only a first worker starts from the base branch. Whatever goes on from earlier work does not get it by that. */}
          {!last && phase.id === task.phaseDetails[0]?.id && " If you bring the merge into the base branch first, the worker gets that code."}
        </p>
      )}
      {held && <p className="note"><b><Inert text={project!.name} /> is paused.</b> With this tap this task goes on, and the others stay paused.</p>}
      {phase.leadAcceptsIf && <p className="text-muted-foreground">{leadAccepts(phase.leadAcceptsIf)} <a className="text-primary" href={href(["projects", task.projectId, "accepts"])}>Change who accepts</a></p>}
      {account && <Limit account={account} />}
      {account && <Kept account={account} />}
      {account && <Through account={account} who="worker" />}
      {!settled && how}
      {account && !last && <KeepAgent project={project} kept={kept} keep={keep} />}
      <Decide next={<Follows view={view} from={phase} />}><Act look={account?.limit ? "plain" : "go"} change={change} shown={shown} off={off} {...askingFirst(account)} onAct={(was) => {
        const on = was.accounts.find((a) => a.id === chosen);
        if (!was.design || !was.base || !on) return;
        const start = { ...chosenAccount(on), ...sentAsks(asking), publication: was.design.number, plan: was.plan, generation: was.worker?.generation ?? 0, baseCommit: was.base, earlier: was.earlier.map((r) => r.id), waiting: was.waiting.map((m) => m.id), ...was.pause };
        const then = { say: `${on.name} is working on ${phase.name}`, shows: paths.read.task(task.id), sent: choosing.draft, next: () => view.open() };
        if (!was.worker) return void change.send<Task, Start>(paths.phase(phase.id) + "/start", { ...start, ...(kept && project && !project.agent && { keep: true }) }, then);
        void change.send<Task, Continue>(paths.phase(phase.id) + "/continue", {
          ...start, save: was.save?.number ?? 0, ...(was.aside ? { setAside: was.aside.ref } : {}),
          ...(brings && was.newer ? { newerBase: was.newer } : {}),
        }, then);
      }}>
        {/* The way will stand behind it: "Start with Claude Code, through T3 Code". */}
        <span>{account?.limit ? "Try anyway" : verb}{account && <> with <Inert text={account.name} /></>}</span>
      </Act></Decide>
    </section>
  );
}

/**
 * That a tool wrote nothing for minutes. No event says so, because nothing happens, so this looks at the clock by
 * itself. While nobody knows whether Orchard is still there, it says nothing and looks again soon.
 */
export function Silence({ of, lastSign }: { of: string; lastSign: string }) {
  const host = useHost();
  const { online } = useStatus();
  const [, look] = useReducer((times: number) => times + 1, 0);
  const now = host.time();
  const sure = now === undefined ? undefined : sureSilence(lastSign, now);
  useEffect(() => {
    if (!online) return undefined;
    const timer = setTimeout(look, sure === undefined ? 2000 : sure < 0 ? -sure : 60_050 - (sure % 60_000));
    return () => clearTimeout(timer);
  });
  const minutes = sure !== undefined && silence(sure);
  return minutes && (
    <p className="text-muted-foreground">
      No sign of <Inert text={of} /> for {minutes}. That can be normal, because a long command gives none.
    </p>
  );
}

export function StopNow({ phase, task, cancel }: { phase: Phase; task: Task; cancel: () => void }) {
  const change = useChange(`phase ${phase.id}`);
  const run = phase.run!;
  // The save number is left out on purpose. A worker saves often, and stopping must not wait for that.
  const shown = useShown(
    { run: { generation: run.generation, accountId: run.accountId }, saved: phase.save !== undefined },
    { run: "which worker this is", saved: "what is saved" },
  );
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <p id={`stop-${phase.id}`} tabIndex={-1}>
        {phase.save
          ? "Everything up to its last save is kept. Anything newer is set aside as unfinished."
          : "It has not saved anything yet. What it did so far is set aside as unfinished."} What it used so far still counts, on your plan or on the bill.
      </p>
      <div className="btns">
        <Act look="stop" change={change} shown={shown} onAct={(was) => void change.send(paths.phase(phase.id) + "/stop", { generation: was.run.generation }, {
          say: `${phase.name} was stopped`, shows: paths.read.task(task.id), focus: `phase-${phase.id}`,
        })}>Stop now</Act>
        <Button variant="outline" onClick={cancel}>Keep working</Button>
      </div>
    </div>
  );
}

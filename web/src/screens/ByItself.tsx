import { Fragment, type ReactNode, useRef, useState } from "react";
import * as paths from "../api/paths.ts";
import type { Account, Agent, AskFirst, ByItself, CheckCommand, Id, Phase, Project, StartByItself, Task, WithoutMerge } from "../api/types.ts";
import { Tick } from "../components/choice.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, Facts, More, When } from "../ui/parts.tsx";
import { ofStep, stepIn, whoAccepts } from "../ui/changes.ts";
import { useShown } from "../ui/shown.ts";
import { everyStep } from "../ui/optional.ts";
import { lastOfAgent } from "../ui/phases.ts";
import { useChange, useRead } from "../ui/use.ts";
import { accountName, isFinished, joinCommand, list, lastToChange, whatItDoes } from "../ui/words.ts";
import { isSameAgent } from "../talk/models.ts";
import { Stuck } from "./Limit.tsx";
import { AgentLine, IfNew, NextAgent, useAgent } from "./AgentLine.tsx";
import { CHECKS_ACCEPT, ChecksAccept, RequestChecks } from "./ChecksAccept.tsx";
import { InWords, sentAsks, type Takes, takesChanged } from "./Asks.tsx";
import { Plan } from "./Begin.tsx";
import { accountsChanged, agentChanged, approved, BRANCHES_CHANGED, branchesOf, chosenAccount, designChanged, isHeld, NO_BRANCHES, notReady, pauseChanged, pauseFor, terms, type Terms } from "./facts.ts";
import { commandsOf, Unread } from "./OlderChecks.tsx";
import type { TaskView } from "./Task.tsx";
import { HowOften, MOST } from "./Tries.tsx";

/** What the owner chose so far. */
interface Chosen {
  accountId?: Id | undefined;
  phaseIds: Id[];
  tries: number;
  /** The checks may accept a step. False also where there is none that they could. */
  checksAccept: boolean;
  /** Those of the pull request count too, for accepting a step or for sending it back. */
  requestChecks: boolean;
}

const named = (task: Pick<Task, "changes">) => ({ id, name, run }: Phase) => ({ id, name: stepIn(task, { id, name }), generation: run?.generation ?? 0 });
/** Only a phase without a worker so far can be let go later. Some are over without any: what designs where the owner wrote the design, and what they went on without. */
export const unstarted = (task: Pick<Task, "phaseDetails" | "changes">) => task.phaseDetails.filter((p) => !p.run && !isFinished(p)).map(named(task));
/** With the approval of a design, also those that had one, which go on from their save, and those that it can switch on. */
export const unfinished = (task: Task) => everyStep(task).flatMap((p) => ("after" in p ? [{ id: p.id, name: stepIn(task, p), generation: p.generation }] : p.status !== "done" ? [named(task)(p)] : []));

/** What each of these phases would start without, in the Host's words. */
interface Without extends WithoutMerge { id: Id }
const without = (task: Task): Without[] => task.phaseDetails.flatMap(({ id, startsWithout }) => (startsWithout ? [{ id, ...startsWithout }] : []));

/** The agent that stands beside a start: the one that goes on with this phase or was chosen for it since, the one that this task had last, or else the project's. */
export function usualAgent(task: Task, project: Project | undefined, phase?: Phase): Agent | undefined {
  // What they chose for the limit, where it waits for their tap or cannot go on by itself.
  const { next, accountId, asks, stuck } = phase?.afterLimit ?? {};
  if ((next === "taps" || stuck !== undefined) && accountId !== undefined) return { accountId, ...(asks && { asks }) };
  const goesOn = phase && lastOfAgent(task, phase);
  // One that the owner chose here may never have come so far that it was an agent.
  const here = goesOn && !(phase.run && phase.run.startedAt > goesOn.startedAt) ? goesOn : phase?.run;
  const last = here ?? task.startsItself ?? task.phaseDetails.flatMap(({ run }) => run ?? []).sort((a, b) => a.startedAt.localeCompare(b.startedAt)).at(-1) ?? project?.agent;
  return last && { accountId: last.accountId, ...(last.asks && { asks: last.asks }) };
}

/**
 * The same, and where neither the task nor its project has one: the agent of the task in the project that changed last, or
 * the only one that can start. A list of tasks does not say when each agent worked, and any change of a task counts as its
 * last one, so this can be another agent than the one that worked last. While a tool has not answered yet, nobody knows
 * whether another one is the only one. It stays what it was at first, because tasks change all the time while others work,
 * and what stands beside a tap must not. `sure` says that nothing more has to load for that.
 */
export const useUsual = ({ task, ...view }: Pick<TaskView, "task" | "project" | "projectUnread" | "accounts">, whyNot: (account: Account) => string | undefined, phase?: Phase) =>
  useUsualIn(task.projectId, { ...view, own: usualAgent(task, view.project, phase) }, whyNot);

/** The same for work that is no task yet. `own` is the agent that it or its project has. */
export function useUsualIn(projectId: Id, { own, project, projectUnread, accounts }: Pick<TaskView, "project" | "projectUnread" | "accounts"> & { own: Agent | undefined }, whyNot: (account: Account) => string | undefined): { usual: Agent | undefined; sure: boolean; /** It worked here last. */ worked: boolean } {
  const tasks = useRead(own ? undefined : paths.read.allTasks);
  const [first, setFirst] = useState<{ accountId: Id | undefined; worked: boolean }>();
  if (!own && !first && accounts && (project || projectUnread) && (tasks.value || tasks.refusal)) {
    const can = accounts.filter((a) => whyNot(a) === undefined);
    const last = tasks.value?.filter((one) => one.projectId === projectId && accounts.some((a) => a.id === one.agent && (can.includes(a) || a.asking)))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]?.agent;
    setFirst({ accountId: last ?? (can.length === 1 && !accounts.some(({ asking }) => asking) ? can[0]!.id : undefined), worked: last !== undefined });
  }
  return { usual: own ?? (first?.accountId === undefined ? undefined : { accountId: first.accountId }), sure: own !== undefined || first !== undefined, worked: first?.worked === true };
}

const NONE = { number: 0, holds: false };
/** What is on screen beside the choice, for `useShown`. */
export const startingFacts = (task: Task, project: Project | undefined, accounts: Account[] | undefined, agent: Agent | undefined, takes: Takes | undefined, phases = unfinished(task)) =>
  ({ phases, agent, takes, lead: [task.leadByHand, task.checksTogether], checkCommands: commandsOf({ task, project, projectUnread: false })?.commands, before: task.startsBefore ?? NONE, accounts: accounts?.map(terms), without: without(task), pause: pauseFor(project, task), from: branchesOf(project) });

/** How to say that one of these changed. `picked` says whether the owner chose the agent themselves. */
export const startingNames = (chosen: Chosen, picked: boolean) => ({
  agent: agentChanged({ picked }), takes: takesChanged, lead: "who accepts each step", checkCommands: (was: CheckCommand[] | undefined, now: CheckCommand[] | undefined) => was ? `the checks that test the work, now ${now?.length ? list(now.map((one) => joinCommand(one.command) + (one.loopback ? " with this computer’s own network" : ""))) : "none"}` : undefined,
  phases: "which phases can start, or who worked on them", pause: pauseChanged, from: (was: unknown, now: unknown) => (was && now ? BRANCHES_CHANGED : undefined), before: "what you approved to start by itself",
  without: (was: Without[], now: Without[]) => (now.some(({ id, says, asksFirst }) => chosen.phaseIds.includes(id) && !was.some((one) => one.id === id && one.says === says && one.asksFirst === asksFirst)) ? "which merged code it may not get" : undefined),
  accounts: (was: Terms[] | undefined, now: Terms[] | undefined) => (was && now ? accountsChanged(was, now, chosen.accountId ?? "") : undefined),
});

/** What the tap sends, from what was read. */
export function starting(was: ReturnType<typeof startingFacts>, chosen: Chosen): ByItself | undefined {
  const { accountId } = chosen;
  const account = was.accounts?.find((a) => a.id === accountId);
  if (!account || accountId === undefined || !was.from) return undefined;
  return { ...chosenAccount(account), ...sentAsks(was.takes), phases: was.phases.flatMap(({ id, generation }) => (chosen.phaseIds.includes(id) ? [{ phaseId: id, generation }] : [])), before: was.before, ...was.pause, ...was.from, tries: chosen.tries, ...(chosen.checksAccept && { checksAccept: true, checksShown: was.checkCommands! }), ...(chosen.requestChecks && { requestChecks: true }) };
}

/** Why nothing can start by itself on an account now. What it may spend counts only once something would start. */
export const whyNotItself = (account: Account): string | undefined =>
  notReady(account)
    // Either the Host can tell people apart, or its sentence says that it cannot. If neither is there, the tool only did not answer that.
    ?? (account.signedIn === undefined && account.runsAs === undefined ? "This tool does not say who is signed in at the moment. So nothing can start by itself on it, only with a tap on Start." : undefined);

/** Why nothing can start by itself with this choice. */
export function whyNotStarting(project: Project | undefined, chosen: Chosen, accounts: Account[] | undefined): string | undefined {
  const account = accounts?.find((a) => a.id === chosen.accountId);
  return !project ? NO_BRANCHES : chosen.phaseIds.length === 0 ? "Choose a phase first."
    : !account ? "Choose an agent first." : whyNotItself(account);
}

/** The owner's choice of who starts, over what usually does. `phaseIds` are all that can. Without a new design, the agent of the `first` of them can go on. */
export function useStarting(view: Parameters<typeof useUsual>[0], phases = unfinished(view.task), first?: Phase, opens = false, approval?: { design: Task["namesChanges"]; on: { name: string }[] }) {
  const { task, project } = view;
  const [not, leaveOut] = useState<Id[]>([]);
  const [tries, setTries] = useState(MOST);
  const choice = useRef<HTMLDivElement>(null);
  const [accepts, setAccepts] = useState(CHECKS_ACCEPT);
  const phaseIds = phases.flatMap(({ id }) => (not.includes(id) ? [] : [id]));
  const begins = first && task.phaseDetails.find(({ id }) => id === phaseIds[0]);
  const known = useUsual(view, whyNotItself, first);
  const agent = useAgent(`itself ${task.id}`, known, project, view.accounts, begins && lastOfAgent(task, begins));
  const commands = commandsOf(view)?.commands;
  const pending = everyStep(task).filter((step) => phases.some((one) => one.id === step.id)
    || (!("after" in step) && !!step.run && !isFinished(step)));
  const steps = whoAccepts(task, pending, phaseIds, commands, approval);
  const can = steps.some((step) => step.byChecks);
  const checksAccept = can && accepts;
  const changes = pending.some((step) => phaseIds.includes(step.id) && ("after" in step || !step.readOnly));
  const chosen: Chosen = { accountId: agent.accountId, phaseIds, tries, checksAccept, requestChecks: opens && changes && (checksAccept || tries > 0) };
  return { phases, chosen, agent, ...known, not, leaveOut, setTries, accepts: { choice, on: accepts, set: setAccepts, steps, commands } };
}

export const canStart = (task: Task) => task.stage !== "dropped" && unstarted(task).length > 0;

/** What keeps these phases from starting at once, or what they start without. */
export const HeldBack = ({ task, held, chosen }: { task: Task; held: boolean; chosen: Chosen }) => (
  <>
      {held && <p className="note">Nothing starts before the project goes on.</p>}
      {without(task).filter(({ id }) => chosen.phaseIds.includes(id)).map(({ id, says, asksFirst }) => (
        <p key={id} className="note"><Inert text={says} />{asksFirst && " So it asks you first."}</p>
      ))}
  </>
);

/** Who starts these phases by themselves, and what else the owner has to know before the tap. */
export function Starting({ task, accounts, held, goesOn = false, all = task.phaseDetails, fresh = 0, of: { chosen, agent, setTries, accepts } }: {
  task: Task; accounts: Account[] | undefined; held: boolean; of: ReturnType<typeof useStarting>;
  /** The steps that the task has with this tap. */
  all?: (Pick<Phase, "id" | "name" | "readOnly" | "partOf"> & { review?: boolean })[];
  /** So many changes come with this tap, each with the same steps, and what is chosen here counts for them too. */
  fresh?: number | undefined;
  /** The design stays, so an agent that worked on it can go on. */
  goesOn?: boolean;
}) {
  const change = lastToChange(all);
  const steps = task.phaseDetails.filter(({ id }) => chosen.phaseIds.includes(id));
  const first = steps[0];
  // Each change has as many tries as the owner says.
  const each = new Set(steps.map(({ id }) => ofStep(task, id).change?.id)).size;
  const runs = chosen.phaseIds.length + fresh * new Set(all.flatMap(({ id, name }) => (chosen.phaseIds.includes(id) ? [name] : []))).size + chosen.tries * (each + fresh);
  const asks = agent.takes?.asks;
  const account = accounts?.find(({ id }) => id === agent.accountId);
  /** The model that the agent of this step keeps, or that it is a new one. */
  const keeps = (step: Phase) => {
    const same = goesOn && asks?.model === undefined ? lastOfAgent(task, step) : undefined;
    return same && isSameAgent(same, agent.accountId, asks) ? `keeps ${same.model ?? ""}` : "new";
  };
  return (
    <>
      <AgentLine short={task.designing !== undefined && !goesOn} does={whatItDoes(task, all.filter(({ id }) => chosen.phaseIds.includes(id)))} alone accounts={accounts} of={agent} phase={first} whyNot={whyNotItself} />
      {account && agent.takes && steps.slice(1).map((step) => {
        const last = goesOn ? lastOfAgent(task, step) : undefined;
        if (asks?.model !== undefined) return last && !isSameAgent(last, account.id, asks) && <p key={step.id} className="note">With this choice a new agent takes over <Inert text={step.name} /> from the saved work.</p>;
        return keeps(step) !== keeps(first!) && (
          <Fragment key={step.id}>
            <p className="text-muted-foreground"><Inert text={step.name} /> starts with <NextAgent account={account} asks={asks} goesOn={last} />.</p>
            <IfNew account={account} asks={asks} goesOn={last} />
          </Fragment>
        );
      })}
      {chosen.phaseIds.length > 0 && <HowOften tries={chosen.tries} set={setTries} runs={runs} change={change && chosen.phaseIds.includes(change.id) ? [change.name] : []} each={each + fresh > 1 ? "change" : undefined} />}
      <ChecksAccept {...accepts} />
      <HeldBack {...{ task, held, chosen }} />
      {chosen.requestChecks && <RequestChecks />}
    </>
  );
}

/** What the owner let start by itself, for a phase that did not yet, with the way back. */
export function StartsItself({ task, accounts }: { task: Task; accounts: Account[] | undefined }) {
  const now = task.startsItself;
  if (!now?.holds) return null;
  const goesOn = task.phaseDetails.some((step) => now.phaseIds.includes(step.id) && (step.sharesAgent || step.sameAgent));
  return (
    <section aria-label="Starts by itself" id="itself" tabIndex={-1} className="grid grid-cols-[minmax(0,1fr)] gap-3">
      {now.stuck && <Stuck kept={task.kept} what="It could not start yet:" says={now.stuck} account={accounts?.find((one) => one.id === now.accountId)} />}
      <p><Inert text={now.says} /></p>
      <AskMeFirst task={task} number={now.number} focus="title" />
      <More title="Who and what">{() => (
        <Facts rows={[
          ["Agent", <Inert text={accountName(accounts, now.accountId)} />],
          // Only the stand-in has no model.
          ...(now.asks || accounts?.some((one) => one.id === now.accountId && one.kind !== "stand_in")
            ? [["Model", <><InWords asks={now.asks ?? {}} name={accountName(accounts, now.accountId)} />{now.asks?.model === undefined && goesOn && ". An agent that goes on keeps its model."}</>] as [string, ReactNode]] : []),
          [task.phaseDetails.some(({ id, designs }) => designs && now.phaseIds.includes(id)) ? "Sent" : "Approved", <>by you, <When at={now.at} /></>],
        ]} />
      )}</More>
    </section>
  );
}

/** Takes back what the owner approved to start by itself, or what their answer lets go on. */
export function AskMeFirst({ task, number, focus }: { task: Task; number: number; focus: string }) {
  const change = useChange();
  const shown = useShown({ number, phases: unstarted(task) }, { number: "what you approved to start by itself", phases: "which phases have started" });
  return (
    <Act change={change} shown={shown} onAct={(was) =>
      void change.send<Task, AskFirst>(paths.task(task.id) + "/ask-first", { number: was.number }, {
        say: "Orchard asks you first again", shows: paths.read.task(task.id), focus,
      })}>Ask me first</Act>
  );
}

export function Arrange({ view }: { view: Pick<TaskView, "task" | "project" | "projectUnread" | "accounts"> }) {
  const { task, project, projectUnread, accounts } = view;
  const change = useChange();
  const phases = unstarted(task);
  const itself = useStarting(view, phases, task.phaseDetails.find((p) => p.id === phases[0]?.id), !!(project?.upstream && task.drafts));
  const { chosen, agent: { draft, takes, picked, keeps, receipt }, usual, sure, not, leaveOut } = itself;
  const shown = useShown(accounts && sure && (project || projectUnread) ? { ...startingFacts(task, project, accounts, usual, takes, phases), design: approved(task), newest: task.design.latest.number, plan: task.plan.version } : undefined, {
    ...startingNames(chosen, picked), design: designChanged, newest: "the newest revision", plan: "what this task waits for",
  });
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      {phases.length > 1 && (
        <fieldset>
          <legend className="font-semibold">Which phases?</legend>
          {phases.map((p) => (
            <Tick key={p.id} checked={!not.includes(p.id)} onTick={(yes) => leaveOut(yes ? not.filter((one) => one !== p.id) : [...not, p.id])}><Inert text={p.name} /></Tick>
          ))}
        </fieldset>
      )}
      <Starting task={task} accounts={accounts} held={isHeld(task, project)} goesOn of={itself} />
      <Plan task={task} as="h2" />
      {projectUnread && <Unread />}
      <Act look="go" change={change} shown={shown} off={whyNotStarting(project, chosen, accounts)} onAct={(was) => {
        const starts = starting(was, chosen);
        if (!starts || !was.design) return;
        void change.send<Task, StartByItself>(paths.task(task.id) + "/start-by-itself", { ...starts, ...(keeps && { keep: true }), publication: was.design.number, newest: was.newest, plan: was.plan }, {
          say: (now) => (now.startsItself?.says ?? "It has started.") + receipt(was.accounts?.find(({ id }) => id === chosen.accountId)?.name ?? ""), shows: paths.read.task(task.id), sent: draft, focus: "itself",
        });
      }}>{chosen.phaseIds.length === 1 ? "Let it start by itself" : "Let them start by themselves"}</Act>
    </div>
  );
}

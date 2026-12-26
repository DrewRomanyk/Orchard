import { type ReactNode, useState } from "react";
import * as paths from "../api/paths.ts";
import type { Account, Agent, AskFirst, ByItself, Id, Phase, Project, StartByItself, Task, Whose, WithoutMerge } from "../api/types.ts";
import { cardVariants } from "../components/card.tsx";
import { Choice, Choices, Tick } from "../components/choice.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, Facts, More, When } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { useChange } from "../ui/use.ts";
import { accountName, list } from "../ui/words.ts";
import { Kept, RunsAs } from "./AskAgain.tsx";
import { ChooseAsks, type Choosing, InWords, notNamed, sentAsks, useAsks } from "./Asks.tsx";
import { Plan } from "./Begin.tsx";
import { accountsChanged, approved, chosenAccount, designChanged, isHeld, notReady, terms, tooOpen, type Terms } from "./facts.ts";
import { Limit } from "./Limit.tsx";
import { Through } from "./Plugins.tsx";

/** What the owner chose so far. */
interface Chosen {
  accountId?: Id | undefined;
  phaseIds: Id[];
}

/** Only a phase without a worker so far can be let go later. */
const unstarted = (task: Task) => task.phaseDetails.filter((p) => !p.run).map(({ id, name }) => ({ id, name }));
/** With the approval of a design, also those that had one. They go on from their save. */
const unfinished = (task: Task) => task.phaseDetails.filter((p) => p.status !== "done").map(({ id, name }) => ({ id, name }));

/** What each of these phases would start without, in the Host's words. */
interface Without extends WithoutMerge { id: Id }
const without = (task: Task): Without[] => task.phaseDetails.flatMap(({ id, startsWithout }) => (startsWithout ? [{ id, ...startsWithout }] : []));

/** The agent that stands beside a start: the one that this phase or this task had last, or else the project's. */
export function usualAgent(task: Task, project: Project | undefined, phase?: Phase): Agent | undefined {
  const last = phase?.run ?? task.startsItself ?? task.phaseDetails.flatMap(({ run }) => run ?? []).sort((a, b) => a.startedAt.localeCompare(b.startedAt)).at(-1) ?? project?.agent;
  return last && { accountId: last.accountId, ...(last.asks && { asks: last.asks }) };
}

const NONE = { number: 0, holds: false };
/** What is on screen beside the choice, for `useShown`. */
export const startingFacts = (task: Task, project: Project | undefined, accounts: Account[] | undefined, phases = unfinished(task)) =>
  ({ phases, agent: usualAgent(task, project), before: task.startsBefore ?? NONE, accounts: accounts?.map(terms), without: without(task) });

/** How to say that one of these changed. `picked` says whether the owner chose the agent themselves. */
export const startingNames = (chosen: Chosen, picked: boolean) => ({
  phases: "which phases can start", before: "what you approved to start by itself",
  agent: () => (picked ? undefined : "the agent that it starts with"),
  without: (was: Without[], now: Without[]) => (now.some(({ id, says, asksFirst }) => chosen.phaseIds.includes(id) && !was.some((one) => one.id === id && one.says === says && one.asksFirst === asksFirst)) ? "which merged code it may not get" : undefined),
  accounts: (was: Terms[] | undefined, now: Terms[] | undefined) => (was && now ? accountsChanged(was, now, chosen.accountId ?? "") : undefined),
});

/** What the tap sends, from what was read. */
export function starting(was: ReturnType<typeof startingFacts>, chosen: Chosen, choosing: Choosing): ByItself | undefined {
  const { accountId } = chosen;
  const account = was.accounts?.find((a) => a.id === accountId);
  if (!account || accountId === undefined) return undefined;
  return { ...chosenAccount(account), ...sentAsks(choosing.of(accountId)), phaseIds: was.phases.flatMap(({ id }) => (chosen.phaseIds.includes(id) ? [id] : [])), before: was.before };
}

/** Why nothing can start by itself on an account now. What it may spend counts only once something would start. */
export const whyNotItself = (account: Account, whose?: Whose): string | undefined =>
  tooOpen(account, whose) ?? notReady(account)
    // Either the Host can tell people apart, or its sentence says that it cannot. If neither is there, the tool only did not answer that.
    ?? (account.signedIn === undefined && account.runsAs === undefined ? "This tool does not say who is signed in at the moment. So nothing can start by itself on it, only with a tap on Start." : undefined);

/** Why nothing can start by itself with this choice. */
export function whyNotStarting(task: Task, chosen: Chosen, accounts: Account[] | undefined, choosing: Choosing): string | undefined {
  const account = accounts?.find((a) => a.id === chosen.accountId);
  return chosen.phaseIds.length === 0 ? "Choose a phase first."
    : !account ? "Choose an agent first." : whyNotItself(account, task.review?.whose) ?? notNamed(choosing.of(account.id));
}

/** The owner's choice of who starts, over what usually does. `phaseIds` are all that can. */
export function useStarting(task: Task, project: Project | undefined, phases = unfinished(task)) {
  const usual = usualAgent(task, project);
  const [picked, pick] = useState<Id>();
  const [not, leaveOut] = useState<Id[]>([]);
  const choosing = useAsks(`itself ${task.id}`, (id) => (id === usual?.accountId ? usual.asks : undefined));
  const chosen: Chosen = { accountId: picked ?? usual?.accountId, phaseIds: phases.flatMap(({ id }) => (not.includes(id) ? [] : [id])) };
  return { phases, chosen, picked: picked !== undefined, pick, not, leaveOut, choosing };
}

export const canStart = (task: Task) => task.stage !== "dropped" && unstarted(task).length > 0;

/** The owner chooses this once for a project, where they need it first. */
export function KeepAgent({ project, kept, keep }: { project: Project | undefined; kept: boolean; keep: (yes: boolean) => void }) {
  return project && !project.agent && <Tick checked={kept} onTick={keep}>Take this agent for new work in <Inert text={project.name} /></Tick>;
}

/** What the owner still has to decide about the money before anything starts. Their yes is kept until then. */
export function Unspent({ account: { name, budget } }: { account: Account }) {
  if (budget === "not_set") return <p className="note">Nothing starts before you <a href={href(["accounts"])}>decide what <Inert text={name} /> may spend</a>.</p>;
  if (budget === "spent") return <p className="note"><Inert text={name} /> has used up what you allowed. Nothing starts before you <a href={href(["accounts"])}>allow it more</a>.</p>;
  return null;
}

/** Who starts these phases by themselves, and what else the owner has to know before the tap. */
export function Starting({ id, task, accounts, held, of: { phases, chosen, pick, choosing } }: {
  id: string; task: Task; accounts: Account[] | undefined; held: boolean; of: ReturnType<typeof useStarting>;
}) {
  const account = accounts?.find((a) => a.id === chosen.accountId);
  // Whoever has to choose one sees them all, and they stay there.
  const [open] = useState(chosen.accountId === undefined);
  const names = phases.filter((p) => chosen.phaseIds.includes(p.id));
  const choices = !accounts ? <p className="text-muted-foreground">The accounts have not loaded.</p>
    : accounts.length === 0 ? <p className="text-muted-foreground">No agent tool was found. Look at <a href={href(["accounts"])}>Accounts</a>.</p> : (
      <Choices>
        {accounts.map((a) => {
          const why = whyNotItself(a, task.review?.whose);
          return (
            <Choice key={a.id} group={`itself ${id}`} checked={a.id === chosen.accountId} disabled={why !== undefined} onChoose={() => pick(a.id)} title={<Inert text={a.name} />}>
              {why === undefined ? <>Who pays: <Inert text={a.pays} /></> : <Inert text={why} />}
            </Choice>
          );
        })}
      </Choices>
    );
  return (
    <>
      {open && <fieldset><legend className="font-semibold">With which agent?</legend>{choices}</fieldset>}
      {account && names.length > 0 && (
        <>
          <p>
            <Inert text={list(names.map((p) => p.name))} /> {names.length === 1 ? "starts" : "start, one after the other,"} with <b><Inert text={account.name} /></b>, {held ? "once the project goes on" : `as soon as ${names.length === 1 ? "it" : "they"} can`}. Who pays: <Inert text={account.pays} />
          </p>
          {without(task).filter(({ id }) => chosen.phaseIds.includes(id)).map(({ id, says, asksFirst }) => (
            <p key={id} className="note"><Inert text={says} />{asksFirst && " So it asks you first."}</p>
          ))}
          <RunsAs account={account} />
          <Through account={account} who="worker" />
          <Limit account={account} />
          <Kept account={account} />
          <Unspent account={account} />
          <ChooseAsks alone group={`itself ${id}`} phase={task.phaseDetails.find((p) => p.id === names[0]!.id)} account={account} asking={choosing.of(account.id)} onAsk={(next) => choosing.ask(account.id, next)} />
        </>
      )}
      {!open && <More title="Choose another agent">{() => choices}</More>}
    </>
  );
}

/** What starts by itself in an approved task, with the way back, or the offer to let its phases do so. */
export function StartsItself({ task, project, accounts }: { task: Task; project: Project | undefined; accounts: Account[] | undefined }) {
  const { startsItself: now } = task;
  const { publication, edit } = task.design;
  const offered = publication && !edit && canStart(task) && !now?.holds;
  if (!now && !offered) return null;
  const offer = offered && <More title={now ? "Let them start by themselves again" : "Let phases start by themselves"}>{() => <Arrange task={task} project={project} accounts={accounts} />}</More>;
  if (!now) return offer;
  return (
    <section className={cardVariants({ tone: now.stuck && !isHeld(task, project) ? "needs" : "calm" })} aria-labelledby="itself">
      <h3 id="itself" tabIndex={-1} className="text-lg font-semibold">{now.holds ? "Starts by itself" : "Asks you before each start"}</h3>
      {now.stuck && <p className="note"><b>It could not start yet:</b> <Inert text={now.stuck} /> Orchard tries again.</p>}
      <p><Inert text={now.says} /></p>
      <Facts rows={[
        ["Agent", <Inert text={accountName(accounts, now.accountId)} />],
        // Only the stand-in has no model.
        ...(now.asks || accounts?.some((one) => one.id === now.accountId && one.kind !== "stand_in")
          ? [["Asks for", <InWords asks={now.asks ?? {}} account={accountName(accounts, now.accountId)} />] as [string, ReactNode]] : []),
        ["Approved", <>by <Inert text={now.by} />, <When at={now.at} /></>],
      ]} />
      {now.holds && <AskMeFirst task={task} number={now.number} focus="itself" />}
      {offer}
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

function Arrange({ task, project, accounts }: { task: Task; project: Project | undefined; accounts: Account[] | undefined }) {
  const change = useChange();
  const phases = unstarted(task);
  const itself = useStarting(task, project, phases);
  const { chosen, picked, not, leaveOut, choosing } = itself;
  const shown = useShown(accounts && { ...startingFacts(task, project, accounts, phases), design: approved(task), newest: task.design.latest.number, plan: task.plan.version }, {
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
      <Starting id={task.id} task={task} accounts={accounts} held={isHeld(task, project)} of={itself} />
      <Plan task={task} />
      <Act look="go" change={change} shown={shown} off={whyNotStarting(task, chosen, accounts, choosing)} onAct={(was) => {
        const starts = starting(was, chosen, choosing);
        if (!starts || !was.design) return;
        void change.send<Task, StartByItself>(paths.task(task.id) + "/start-by-itself", { ...starts, publication: was.design.number, newest: was.newest, plan: was.plan }, {
          say: (now) => now.startsItself?.says ?? "It has started", shows: paths.read.task(task.id), sent: choosing.draft, focus: "itself",
        });
      }}>{chosen.phaseIds.length === 1 ? "Let it start by itself" : "Let them start by themselves"}</Act>
    </div>
  );
}

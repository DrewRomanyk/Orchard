import { type ReactNode, useState } from "react";
import * as paths from "../api/paths.ts";
import type { Account, AskFirst, ByItself, Id, Project, StartByItself, Task, WithoutMerge } from "../api/types.ts";
import { cardVariants } from "../components/card.tsx";
import { Choice, Choices, Tick } from "../components/choice.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, Facts, More, When } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { useChange, useRead } from "../ui/use.ts";
import { accountName, list } from "../ui/words.ts";
import { Kept } from "./AskAgain.tsx";
import { ChooseAsks, type Choosing, InWords, notNamed, sentAsks, useAsks } from "./Asks.tsx";
import { Plan } from "./Begin.tsx";
import { accountsChanged, approved, chosenAccount, designChanged, isHeld, notReady, terms, type Terms } from "./facts.ts";
import { Limit } from "./Limit.tsx";

/** What the owner chose so far. */
interface Chosen {
  accountId?: Id;
  phaseIds: Id[];
}

/** Only a phase without a worker so far can start by itself. */
const unstarted = (task: Task) => task.phaseDetails.filter((p) => !p.run).map(({ id, name }) => ({ id, name }));

/** What each of these phases would start without, in the Host's words. */
interface Without extends WithoutMerge { id: Id }
const without = (task: Task): Without[] => task.phaseDetails.flatMap(({ id, run, startsWithout }) => (run || !startsWithout ? [] : [{ id, ...startsWithout }]));

const NONE = { number: 0, holds: false };
/** What is on screen beside the choice, for `useShown`. */
export const startingFacts = (task: Task, accounts: Account[] | undefined) =>
  ({ unstarted: unstarted(task), before: task.startsBefore ?? NONE, accounts: accounts?.map(terms), without: without(task) });

/** How to say that one of these changed. While the owner chose nothing, none of it is news. */
export const startingNames = (chosen: Chosen | undefined) => ({
  unstarted: () => (chosen ? "which phases had no worker yet" : undefined),
  before: () => (chosen ? "what you approved to start by itself" : undefined),
  without: (was: Without[], now: Without[]) => (now.some(({ id, says, asksFirst }) => chosen?.phaseIds.includes(id) && !was.some((one) => one.id === id && one.says === says && one.asksFirst === asksFirst)) ? "which merged code it may not get" : undefined),
  accounts: (was: Terms[] | undefined, now: Terms[] | undefined) => (chosen && was && now ? accountsChanged(was, now, chosen.accountId ?? "") : undefined),
});

/** What the tap sends, from what was read. */
export function starting(was: ReturnType<typeof startingFacts>, chosen: Chosen, choosing: Choosing): ByItself | undefined {
  const { accountId } = chosen;
  const account = was.accounts?.find((a) => a.id === accountId);
  if (!account || accountId === undefined) return undefined;
  return { ...chosenAccount(account), ...sentAsks(choosing.of(accountId)), phaseIds: was.unstarted.flatMap(({ id }) => (chosen.phaseIds.includes(id) ? [id] : [])), before: was.before };
}

const PLUGIN = "Nothing starts by itself on an account of a plugin.";
/** Why nothing can start by itself on an account now. */
export const whyNotItself = (account: Account): string | undefined =>
  account.plugin !== undefined ? PLUGIN : notReady(account) ?? (account.budget === "not_set" ? `First decide what ${account.name} may spend.`
    : account.budget === "spent" ? "This account’s budget is used up."
    // Either the Host can tell people apart, or its sentence says that it cannot. If neither is there, the tool only did not answer that.
    : account.signedIn === undefined && account.runsAs === undefined ? "This tool does not say who is signed in at the moment. So nothing can start by itself on it, only with a tap on Start." : undefined);

/** Why nothing can start by itself with this choice. */
export function whyNotStarting(task: Task, chosen: Chosen, accounts: Account[] | undefined, choosing: Choosing): string | undefined {
  const account = accounts?.find((a) => a.id === chosen.accountId);
  return !unstarted(task).some((p) => chosen.phaseIds.includes(p.id)) ? "Choose a phase first."
    : !account ? "Choose an agent first." : whyNotItself(account) ?? notNamed(choosing.of(account.id));
}

/** What the agents of a task that start by themselves are asked for. */
export const useStartingAsks = (task: Task) => useAsks(`itself ${task.id}`);

export const all = (task: Task): Chosen => ({ phaseIds: unstarted(task).map((p) => p.id) });
export const canStart = (task: Task) => task.stage !== "dropped" && unstarted(task).length > 0;

/** Which phases start by themselves and with which agent, and what that means. */
export function Starting({ id, task, accounts, chosen, choose, choosing }: {
  id: string; task: Task; accounts: Account[] | undefined; chosen: Chosen; choose: (next: Chosen) => void; choosing: Choosing;
}) {
  const phases = unstarted(task);
  const account = accounts?.find((a) => a.id === chosen.accountId);
  const names = phases.filter((p) => chosen.phaseIds.includes(p.id));
  const held = isHeld(task, useRead(paths.read.projects).value?.find((one) => one.id === task.projectId));
  return (
    <>
      {phases.length > 1 && (
        <fieldset>
          <legend className="font-semibold">Which phases?</legend>
          {phases.map((p) => (
            <Tick key={p.id} checked={chosen.phaseIds.includes(p.id)} onTick={(yes) => choose({ ...chosen, phaseIds: yes ? [...chosen.phaseIds, p.id] : chosen.phaseIds.filter((one) => one !== p.id) })}>
              <Inert text={p.name} />
            </Tick>
          ))}
        </fieldset>
      )}
      <fieldset>
        <legend className="font-semibold">With which agent?</legend>
        {!accounts ? <p className="text-muted-foreground">The accounts have not loaded.</p>
          : accounts.length === 0 ? <p className="text-muted-foreground">No agent tool was found. Look at <a href={href(["accounts"])}>Accounts</a>.</p> : (
          <Choices>
            {accounts.map((a) => (
              <Choice key={a.id} group={`itself ${id}`} checked={a.id === chosen.accountId} disabled={a.plugin !== undefined || notReady(a) !== undefined} onChoose={() => choose({ ...chosen, accountId: a.id })} title={<Inert text={a.name} />}>
                {a.plugin !== undefined ? PLUGIN : <>{a.available && "Who pays: "}<Inert text={a.available ? a.pays : (a.why ?? "Not available")} /></>}
              </Choice>
            ))}
          </Choices>
        )}
      </fieldset>
      {account && names.length > 0 && (
        <>
          <p>
            <b>This starts {names.length === 1 ? "an agent" : `${names.length} agents`} on <Inert text={account.name} /> without another tap,</b> for <Inert text={list(names.map((p) => p.name))} />.{" "}
            {names.length === 1 ? "It" : "Each one"} starts once the phase before it is accepted and nothing else holds it back. {account.limit ? <>Not before <Inert text={account.name} /> is past its limit.</> : held ? "Not before the project goes on, because it is paused." : "That can be right after your tap."}
            {account.starts === "ask" && " Anything you did not approve like this still asks you."}
          </p>
          <Facts rows={[["Who pays", <Inert text={account.pays} />], ["Can reach", <Inert text={account.reach} />]]} />
          {without(task).filter(({ id }) => chosen.phaseIds.includes(id)).map(({ id, says, asksFirst }) => (
            <p key={id} className="note"><Inert text={says} />{asksFirst && " So it asks you first."}</p>
          ))}
          {account.runsAs !== undefined && <p className="note"><Inert text={account.runsAs} /></p>}
          <p className="text-sm text-muted-foreground">
            If a phase fails, only that phase asks you again; later ones still start by themselves. All of it ends if the design, the flag, what this task waits for or the account changes.
          </p>
          <Limit account={account} />
          <Kept account={account} />
          <ChooseAsks alone group={`itself ${id}`} phase={task.phaseDetails.find((p) => p.id === names[0]!.id)} account={account} asking={choosing.of(account.id)} onAsk={(next) => choosing.ask(account.id, next)} />
          {account.budget === "not_set" && <p className="note"><a href={href(["accounts"])}>Decide what <Inert text={account.name} /> may spend</a> first. Until then nothing starts by itself on it.</p>}
          {account.budget === "spent" && <p className="note"><Inert text={account.name} /> has used up what you allowed. <a href={href(["accounts"])}>Allow it more</a> first. Until then nothing starts by itself on it.</p>}
        </>
      )}
    </>
  );
}

/** What starts by itself in an approved task, with the way back, or the offer to let its phases do so. */
export function StartsItself({ task, project, accounts }: { task: Task; project: Project | undefined; accounts: Account[] | undefined }) {
  const { startsItself: now } = task;
  const { publication, edit } = task.design;
  const offered = publication && !edit && canStart(task) && !now?.holds;
  if (!now && !offered) return null;
  const offer = offered && <More title={now ? "Let them start by themselves again" : "Let phases start by themselves"}>{() => <Arrange task={task} accounts={accounts} />}</More>;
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
      {now.holds && <AskMeFirst task={task} number={now.number} />}
      {offer}
    </section>
  );
}

function AskMeFirst({ task, number }: { task: Task; number: number }) {
  const change = useChange();
  const shown = useShown({ number, phases: unstarted(task) }, { number: "what you approved to start by itself", phases: "which phases have started" });
  return (
    <>
      <Act change={change} shown={shown} onAct={(was) =>
        void change.send<Task, AskFirst>(paths.task(task.id) + "/ask-first", { number: was.number }, {
          say: "Orchard asks you before each start again", shows: paths.read.task(task.id), focus: "itself",
        })}>Ask me first</Act>
      <p className="text-sm text-muted-foreground">What has started already goes on. You can stop it in its phase.</p>
    </>
  );
}

function Arrange({ task, accounts }: { task: Task; accounts: Account[] | undefined }) {
  const change = useChange();
  const [chosen, choose] = useState(() => all(task));
  const choosing = useStartingAsks(task);
  const facts = startingFacts(task, accounts);
  const shown = useShown(accounts && { ...facts, design: approved(task), newest: task.design.latest.number, plan: task.plan.version }, {
    ...startingNames(chosen), design: designChanged, newest: "the newest revision", plan: "what this task waits for",
  });
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <Starting id={task.id} task={task} accounts={accounts} chosen={chosen} choose={choose} choosing={choosing} />
      <Plan task={task} />
      <Act look="go" change={change} shown={shown} off={whyNotStarting(task, chosen, accounts, choosing)} onAct={(was) => {
        const starts = starting(was, chosen, choosing);
        if (!starts || !was.design) return;
        void change.send<Task, StartByItself>(paths.task(task.id) + "/start-by-itself", { ...starts, publication: was.design.number, newest: was.newest, plan: was.plan }, {
          say: (now) => now.startsItself?.says ?? "It has started", shows: paths.read.task(task.id), sent: choosing.draft, focus: "itself",
        });
      }}>{unstarted(task).filter((p) => chosen.phaseIds.includes(p.id)).length === 1 ? "Let it start by itself" : "Let them start by themselves"}</Act>
    </div>
  );
}

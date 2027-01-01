import * as paths from "../api/paths.ts";
import type { Account, Agent, Id, LetLogsGo, LogsWere, PlanLogs, Rollout, RolloutPlan, Task } from "../api/types.ts";
import { Agent as Is } from "../talk/Agent.tsx";
import { nextAs } from "../talk/models.ts";
import { Inert } from "../text/Text.tsx";
import { Act, When } from "../ui/parts.tsx";
import { useShown } from "../ui/shown.ts";
import { useChange, useDraft } from "../ui/use.ts";
import { accountName } from "../ui/words.ts";
import { BeforeStart, MayGo, NotListed } from "./AgentLine.tsx";
import { tapped, type Opens } from "./Artifacts.tsx";
import { type Takes, takesChanged, useAllTakes } from "./Asks.tsx";
import { ModelPicker } from "./ModelPicker.tsx";

type Chosen = Record<string, Agent>;

/** Who reads the logs of each flag of a design, as far as the owner chose or let somebody have the log before. */
export interface LogReaders {
  accounts: Account[] | undefined;
  agents: (Agent | undefined)[];
  /** What a yes sends, one for each flag. */
  takes: (Takes | undefined)[];
  pick: (flag: string, agent: Agent) => void;
  drop: () => void;
  /** Why there can be no yes yet. */
  off: string | undefined;
  /** For `useShown`: what is news to the owner in `takes`. */
  news: (was: (Takes | undefined)[], now: (Takes | undefined)[]) => string | undefined;
}

const cannot = (logs: PlanLogs, id: Id | undefined) => {
  const one = logs.agents.find(({ accountId }) => accountId === id);
  return one ? one.whyNot : "Orchard did not say yet whether it can read this log.";
};
const has = (logs: PlanLogs, id: Id | undefined) => logs.agents.some(({ accountId, getsThem }) => accountId === id && getsThem);

export function useLogReaders(task: Task, plans: RolloutPlan[], accounts: Account[] | undefined): LogReaders {
  const [chosen = {}, choose] = useDraft<Chosen>(`logs ${task.id}`);
  const agents = plans.map(({ flag, logs }) => {
    if (!logs) return undefined;
    const first = logs.agents.find(({ getsThem, whyNot }) => getsThem && whyNot === undefined);
    return chosen[flag] ?? (first && { accountId: first.accountId });
  });
  const lacks = plans.flatMap(({ logs }, i) => {
    if (!logs) return [];
    const id = agents[i]?.accountId;
    if (id === undefined) return ["Choose the agent that reads the logs first."];
    if (cannot(logs, id) !== undefined) return ["Off until an agent is chosen that can read the logs."];
    return has(logs, id) ? [] : [`Off until ${accountName(accounts, id)} may have the log.`];
  });
  return {
    accounts, agents, takes: useAllTakes(agents, accounts), off: accounts || lacks.length === 0 ? lacks[0] : "Off until the accounts have loaded.",
    pick: (flag, agent) => choose({ ...chosen, [flag]: agent }), drop: () => choose(undefined),
    // Without an agent there was no yes to give, so the first one is what the owner waits for.
    news: (was, now) => plans.map(({ flag }, i) => (was[i] && was[i].accountId !== now[i]?.accountId ? (chosen[flag] ? undefined : "which agent reads the logs") : takesChanged(was[i], now[i]))).find(Boolean),
  };
}

/** One tap lets the provider of an account have the log, or takes that back. The button names both, so whoever taps read them. */
function Go({ task, artifactId, accountId, name, yes, focus }: { task: Task; artifactId: Id; accountId: Id; name: string; yes: boolean; focus: string }) {
  const change = useChange();
  const shown = useShown({ artifactId, accountId }, { artifactId: "which log this is", accountId: () => undefined });
  return (
    <div className="grid justify-items-start gap-2">
      <p>{yes ? <>To read it, <Inert text={name} /> sends the words of this log to the provider of its model. They can hold what people did and wrote. This counts for every flag of this project, until you take it back.</>
        : <><Inert text={name} /> may have the words of this log, for every flag of this project. If you take that back, an agent that reads them now is stopped. What it read already stays with its provider.</>}</p>
      <Act size="sm" look={yes ? "first" : "stop"} change={change} shown={shown} onAct={(was) => void change.send<Task, LetLogsGo>(`${paths.task(task.id)}/log-readers`, { ...was, yes }, {
        say: yes ? `${name} may have this log` : `${name} does not get this log any more`, shows: paths.read.task(task.id), focus,
      })}><span>{yes ? "Let" : "Stop letting"} <Inert text={name} /> have this log</span></Act>
    </div>
  );
}

/** The choice of the agent, before the yes to a schedule that has logs. */
export function ReadsBefore({ task, flag, logs, agent, takes, of: { accounts, pick } }: { task: Task; flag: string; logs: PlanLogs; agent: Agent | undefined; takes: Takes | undefined; of: LogReaders }) {
  const account = accounts?.find(({ id }) => id === agent?.accountId);
  const heading = `logs-${logs.artifactId}`;
  return (
    <div role="group" aria-labelledby={heading} className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <h4 id={heading} tabIndex={-1} className="font-semibold wrap-anywhere outline-none">Who reads <Inert text={logs.title} /> before each step?</h4>
      {!accounts ? <p className="text-muted-foreground">The accounts have not loaded.</p> : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <ModelPicker called="Agent that reads the logs" none="Choose an agent" alone accounts={accounts} chosen={agent} onPick={(next) => pick(flag, next)} whyNot={({ id }) => cannot(logs, id)} />
        </div>
      )}
      {account && (
        <>
          <NotListed account={account} asks={agent?.asks} alone />
          {takes?.asks?.model !== undefined && <MayGo name={account.name} />}
          <BeforeStart account={account} alone />
          {cannot(logs, account.id) !== undefined ? <p className="note"><Inert text={cannot(logs, account.id)!} /></p>
            : has(logs, account.id) ? <p className="text-sm text-muted-foreground"><Inert text={account.name} /> may have the words of this log already.</p>
            : <Go task={task} artifactId={logs.artifactId} accountId={account.id} name={account.name} yes focus={heading} />}
        </>
      )}
    </div>
  );
}

const WERE: Record<LogsWere, string> = { reads: "Being read", clear: "Clear", found: "Found something", cannot_tell: "Cannot tell" };

type Read = { of: Rollout; logs: NonNullable<Rollout["logs"]>; accounts: Account[] | undefined };

/** The log beside the numbers of a flag, with what its newest reader said. */
export function LogsNow({ task, of, logs, accounts, focus, open, to }: Read & { task: Task; focus: string } & Pick<Opens, "open" | "to">) {
  const [last] = logs.readings;
  const name = accountName(accounts, logs.accountId);
  return (
    <>
      <p className="flex flex-wrap items-baseline justify-between gap-x-4 text-sm">
        <span><a href={to(logs.artifactId)} onClick={(event) => tapped(event, logs.artifactId, open)} className="text-foreground"><Inert text={logs.title} /></a> <span className="text-muted-foreground">read by <Inert text={name} /> before each step</span></span>
        {last && <span><b className="font-semibold">{WERE[last.says]}</b><span className="text-muted-foreground">, at {last.share}</span></span>}
      </p>
      {(!logs.getsThem || logs.signInChanged) && of.state !== "done" && (
        <div className="note grid gap-2">
          {logs.signInChanged ? <p>The sign-in changed. Check who is signed in before you allow the reader again.</p>
            : <p><b><Inert text={name} /> may not have this log.</b> So nobody reads it, and the flag does not go up by itself.</p>}
          <Go task={task} artifactId={logs.artifactId} accountId={logs.accountId} name={name} yes focus={focus} />
        </div>
      )}
    </>
  );
}

/** Every reading so far, and the way to take the log back. */
export function LogsBefore({ task, logs, accounts, focus }: Omit<Read, "of"> & { task: Task; focus: string }) {
  const account = accounts?.find(({ id }) => id === logs.accountId);
  const name = accountName(accounts, logs.accountId);
  return (
    <>
      <div className="grid w-full gap-1">
        <p><b className="font-semibold">Logs</b>, read by {account ? <Is account={account} of={{ ...nextAs(logs.asks), next: true }} inSentence /> : <Inert text={name} />}. It started {logs.used} of {logs.most} times at most.</p>
        {logs.readings.length > 0 && (
          <ol aria-label="What the logs said" className="grid list-none gap-1">
            {logs.readings.map((one) => (
              <li key={`${one.share} ${one.at}`}><b className="font-semibold">{WERE[one.says]}</b> <span className="text-muted-foreground">at {one.share}, <When at={one.at} />{one.words && <>. <Inert text={one.words} /></>}</span></li>
            ))}
          </ol>
        )}
      </div>
      {logs.getsThem && <Go task={task} artifactId={logs.artifactId} accountId={logs.accountId} name={name} yes={false} focus={focus} />}
    </>
  );
}

import { useEffect, useId, useState } from "react";
import * as paths from "../api/paths.ts";
import type { Account, AcceptLost, AcceptRisk, AgreeToPlugin, ClosedRoom, ConfirmAccount, LostRun, MissingPlugin, Plugin, PluginAccount, Plugins as All, Refused, Risk } from "../api/types.ts";
import { cardVariants } from "../components/card.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, Facts, Quote, Summary, Wait, When } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { useChange, useHost, useRead } from "../ui/use.ts";
import { list } from "../ui/words.ts";
import { TakeBack } from "./TakeBack.tsx";

// Programs that start agents in another product, such as T3 Code. The owner agrees to the program first
// and then to each account that it offers.

/** Stands on the page “Agents and plans”, if the owner attached any. */
export function Plugins() {
  const plugins = useRead(paths.read.plugins);
  useAgain(plugins.value);
  // Most owners have none, so nothing is said about them before that is known.
  return (plugins.value !== undefined || plugins.refusal !== undefined) && (
    <Wait of={plugins} what="plugins">
      {({ attached, refused, missing }) => attached.length + refused.length + missing.length > 0 && (
        <section aria-labelledby="plugins" className="grid grid-cols-[minmax(0,1fr)] gap-3 pt-6 font-sans text-base">
          <h2 id="plugins" className="text-lg font-semibold">Plugins</h2>
          <p className="text-muted-foreground">A plugin lets another program start your agents. Orchard runs none of its code before you agree here.</p>
          {missing.map((one) => <Missing key={one.id} plugin={one} />)}
          {refused.map((one) => <LeftOut key={one.folder} refused={one} />)}
          {attached.map((one) => <One key={one.id} plugin={one} />)}
        </section>
      )}
    </Wait>
  );
}

/** How often a plugin is asked whether it is ready by now. The Host asks again after five seconds. */
const SOON = 6000;

/** The Host's reason why nothing starts on a confirmed account with a closed room. No sign-in changes it. Goes once Orchard starts agents there. */
const NOT_YET = "Orchard cannot start an agent in a closed room yet.";

/** The owner signs in somewhere else, and nobody tells Orchard about that. */
function useAgain(plugins: All | undefined) {
  const host = useHost();
  const waits = plugins?.attached.some((one) => one.agreedAt !== undefined && (one.accounts.length === 0 || one.accounts.some(({ why }) => why !== undefined && why !== NOT_YET)));
  useEffect(() => {
    if (!waits) return;
    const timer = setInterval(() => { if (!document.hidden) void host.again(paths.read.plugins); }, SOON);
    return () => clearInterval(timer);
  }, [host, waits]);
}

function Missing({ plugin }: { plugin: MissingPlugin }) {
  return (
    <article className={cardVariants({ tone: "needs" })} aria-labelledby={`plugin-${plugin.id}`}>
      <h3 id={`plugin-${plugin.id}`} tabIndex={-1} className="font-semibold"><Inert text={plugin.name} /></h3>
      <p className="note"><b>An agent that it started may still be working, and Orchard was started without this plugin.</b> If that is urgent, stop the agent in the product itself.</p>
      <p>So that Orchard can stop it, start Orchard again with <Mono text={`--runner ${plugin.folder}`} />. Nothing else starts in that task meanwhile.</p>
    </article>
  );
}

function LeftOut({ refused }: { refused: Refused }) {
  return (
    <div className="grid gap-1 rounded-md bg-destructive-soft px-3 py-2.5">
      <p className="font-semibold text-destructive">Left out: <Mono text={refused.folder} /></p>
      <p><Inert text={refused.why} /></p>
    </div>
  );
}

const Mono = ({ text }: { text: string }) => <span className="font-mono text-sm wrap-anywhere"><Inert text={text} /></span>;

function One({ plugin }: { plugin: Plugin }) {
  const { id, agreedAt, yesAt, changed, blocked } = plugin;
  const why = blocked ?? (agreedAt === undefined ? undefined : plugin.why);
  const waits = agreedAt === undefined || plugin.holdsAgent || plugin.accounts.some((one) => isOpen(one));
  return (
    <article className={cardVariants({ tone: waits ? "needs" : "calm" })} aria-labelledby={`plugin-${id}`}>
      <h3 id={`plugin-${id}`} tabIndex={-1} className="font-semibold"><Inert text={plugin.name} /> <span className="font-normal text-muted-foreground"><Inert text={plugin.version} /></span></h3>
      <p><Quote text={plugin.description} /></p>
      {plugin.holdsAgent && (
        <p className="note"><b>An agent that it started may still be working.</b> Orchard can’t stop it now, because only this plugin can do that. If it is urgent, stop the agent in the product itself. {blocked === undefined ? "Agree to the plugin again, so that Orchard can stop it." : "Repair what is named here, so that Orchard can stop it."} Nothing else starts in that task meanwhile.</p>
      )}
      {why !== undefined && <p className="note"><Inert text={why} /></p>}
      {agreedAt === undefined ? (
        <>
          {changed.length > 0 && (
            <div className="grid gap-1">
              <p className="font-semibold">It is not what you agreed to before:</p>
              <ul className="grid list-disc gap-1 pl-5">{changed.map((one) => <li key={one}><Inert text={one} /></li>)}</ul>
            </div>
          )}
          <Runs plugin={plugin} />
          <p className="font-semibold"><Inert text={plugin.reach} /></p>
          <p>Your yes holds until something in its folder, its command or what it gets changes. It rests while Orchard runs without this plugin. You can take it back here.</p>
          {/* Once the owner took a yes back, it asks for another one. That is no change of what they read. */}
          <Agree key={yesAt} plugin={plugin} />
          {yesAt !== undefined && <p>You agreed at <When at={yesAt} /> to what it was before. That yes counts again if the plugin comes back unchanged.</p>}
        </>
      ) : (
        <>
          <p className="text-muted-foreground">You agreed to it at <When at={agreedAt} />. If something in its folder changes, you are asked again. Your yes rests while Orchard runs without this plugin.</p>
          {plugin.signIn !== undefined && (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">
              <p>To sign it in, or to do so again, run this in a terminal:</p>
              <pre className="overflow-x-auto rounded-md border border-border bg-muted px-3 py-2 whitespace-pre-wrap wrap-anywhere"><code><Inert text={plugin.signIn} /></code></pre>
            </div>
          )}
          {plugin.accounts.map((one) => <Offered key={one.theirs} plugin={plugin} offered={one} />)}
          <details>
            <Summary>What it runs and gets</Summary>
            <Runs plugin={plugin} />
          </details>
        </>
      )}
      {yesAt !== undefined && <TakeBack yes={{ of: "plugin", id, name: plugin.name, at: yesAt }} />}
    </article>
  );
}

function Runs({ plugin: { folder, command, environment, data } }: { plugin: Plugin }) {
  return (
    <Facts rows={[
      ["Its folder", <Mono text={folder} />],
      ["Orchard runs", <Mono text={command} />],
      ["It gets", environment.length
        ? <><Mono text="PATH" />, and these variables of yours: <Mono text={list(environment)} /></>
        : <>Only <Mono text="PATH" />, and none of your other variables</>],
      ["Its sign-in", <>Stays in <Mono text={data} /></>],
    ]} />
  );
}

function Agree({ plugin }: { plugin: Plugin }) {
  const change = useChange();
  const { id, name, version, needs, reach, folder, command, environment, data, blocked } = plugin;
  const shown = useShown({ id, needs, about: { name, version, reach, folder, command, environment, data } }, {
    id: "the plugin", needs: "what is in its folder", about: "what it runs or gets",
  });
  return (
    <Act look="go" change={change} shown={shown} off={blocked !== undefined && "Not possible yet. The reason is above."} onAct={(was) => void change.send<Plugin, AgreeToPlugin>(`${paths.plugin(was.id)}/agree`, { needs: was.needs }, {
      say: `Orchard may run ${was.about.name} now`, focus: `plugin-${was.id}`,
    })}>
      <span>Let Orchard run <Inert text={name} /></span>
    </Act>
  );
}

/** The owner can do something about it here. */
const isOpen = ({ account, changed, why }: PluginAccount) => (account === undefined || changed !== undefined) && why === undefined;

function Offered({ plugin, offered }: { plugin: Plugin; offered: PluginAccount }) {
  const id = useId();
  const { account, changed, confirmedAt, why } = offered;
  const isKnown = account !== undefined && changed === undefined;
  return (
    <section aria-labelledby={id} className="grid grid-cols-[minmax(0,1fr)] gap-2.5 border-t border-border pt-3">
      <h4 id={id} className="font-semibold"><Inert text={offered.name} /></h4>
      {why !== undefined && <p className="note"><Inert text={why} /></p>}
      {isKnown ? (
        <p>You confirmed it at <When at={confirmedAt!} />.{why === undefined && " Choose it when you start a phase."}</p>
      ) : (
        <>
          {changed !== undefined && <p className="note"><Inert text={changed} /> Nothing starts on it before you confirm it again.</p>}
          <Facts rows={[
            ["Works through", <><Inert text={offered.product} />{offered.tool !== undefined && <>, with version <Inert text={offered.tool} /> of its tool</>}</>],
            ["Who pays", <Inert text={offered.pays} />],
            ["It says", <Quote text={offered.about} />],
          ]} />
          {offered.notes.length > 0 && <ul className="grid list-disc gap-1 pl-5">{offered.notes.map((note) => <li key={note}><Inert text={note} /></li>)}</ul>}
          <p>Only work that you started or approved runs on it. Your yes holds until something named here changes. It rests while Orchard runs without this plugin. You can take it back above, at the account.</p>
          {offered.room !== undefined && <Room room={offered.room} />}
          <FullAccess reach={offered.reach} />
          <Confirm key={confirmedAt} plugin={plugin} offered={offered} />
        </>
      )}
    </section>
  );
}

/** All that is in the closed room of its agent. The owner agrees to exactly this, so nothing of it is folded away. */
function Room({ room: { command, readable, servers, warnings } }: { room: ClosedRoom }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="grid grid-cols-[minmax(0,1fr)] gap-2.5 rounded-md border border-border px-3 py-2.5">
      <h5 id={id} className="font-semibold">Its closed room</h5>
      <Facts rows={[
        ["Runs in it", <Mono text={command} />],
        ["The agent can read", readable.length === 0 ? "Nothing more of yours" : (
          <ul className="grid gap-1.5">
            {readable.map(({ path, signIn }) => <li key={path}><Mono text={path} />{signIn !== undefined && <><br /><b><Inert text={signIn} /></b></>}</li>)}
          </ul>
        )],
        ["It can reach", servers.length === 0 ? "No server, only Orchard’s tools for its task" : (
          <ul className="grid gap-1.5">
            {servers.map(({ name, place }) => <li key={name}><Mono text={name} /><br /><Inert text={place} /></li>)}
          </ul>
        )],
      ]} />
      {warnings.map((one) => <p key={one} className="max-w-none rounded-md border border-input px-3 py-2.5"><Inert text={one} /></p>)}
    </section>
  );
}

/** In full size, wherever the owner lets an agent of a plugin work. */
export function FullAccess({ reach }: { reach: string }) {
  // Nothing works on an account whose yes the owner took back.
  return reach !== "" && <p className="font-sans text-base"><b>What it can reach:</b> <Inert text={reach} /></p>;
}

function Confirm({ plugin, offered }: { plugin: Plugin; offered: PluginAccount }) {
  const change = useChange();
  // The versions are left out. They change with every update and mean nothing for this.
  const { theirs, shown: stands, name, pays, reach, about, notes, room } = offered;
  const shown = useShown({ plugin: plugin.id, theirs, stands, about: { name, pays, reach, about, notes }, room }, {
    room: "its closed room", plugin: "the plugin", theirs: "who is signed in", stands: "what the plugin says about this account", about: "what it costs or may do",
  });
  return (
    <Act look="go" change={change} shown={shown} off={offered.why !== undefined && "Not possible yet. The reason is above."}
      onAct={(was) => void change.send<Plugin, ConfirmAccount>(`${paths.plugin(was.plugin)}/accounts`, { theirs: was.theirs, shown: was.stands }, {
        // Orchard starts nothing in a closed room yet.
        say: was.room === undefined ? `You can start work on ${was.about.name} now` : `You confirmed ${was.about.name}`, focus: `plugin-${was.plugin}`,
      })}>
      <span>{offered.account === undefined ? "Use" : "Go on using"} <Inert text={name} /></span>
    </Act>
  );
}

/** What nobody can prove about the end of a run on this account. The owner accepts it once, or takes that back. */
export function RiskOf({ account }: { account: Account }) {
  const { risk } = account;
  return risk && (
    <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-2 border-y border-border py-3 font-sans text-base">
      <p className="font-semibold">When a run ends</p>
      <p><Inert text={risk.says} /></p>
      {risk.acceptedAt === undefined ? (
        <>
          <p>Without your yes, nothing else starts in the task of a run that ended, also not after one that went well. You can take it back. That holds for runs that start after you take it back.</p>
        </>
      ) : (
        <p>You accepted that at <When at={risk.acceptedAt} />, so the next worker can start once the thread is closed.</p>
      )}
      <Accept account={account} risk={risk} />
    </div>
  );
}

/** A run whose agent nobody noted. The owner looks for that agent first, and then decides about this run alone. */
export function Lost({ account: { id, name, lost } }: { account: Account }) {
  return lost && (
    <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-2 border-y border-border py-3 font-sans text-base">
      <p className="font-semibold">An agent may still be working</p>
      <p><Inert text={lost.says} /></p>
      <p>Nothing else starts there before you say that you looked. This counts for this run only.</p>
      <Looked id={id} name={name} lost={lost} />
    </div>
  );
}

function Looked({ id, name, lost: { phaseId, generation, says } }: { id: string; name: string; lost: LostRun }) {
  const change = useChange();
  const shown = useShown({ id, run: { phaseId, generation }, says }, { id: "the account", run: "the run", says: "what to look at" });
  return (
    <Act look="go" change={change} shown={shown} onAct={(was) => void change.send<Account, AcceptLost>(`${paths.account(was.id)}/lost`, { run: was.run }, {
      say: "The next agent may start", focus: `account-${was.id}`,
    })}>
      <span>I looked, and no agent of <Inert text={name} /> works there</span>
    </Act>
  );
}

/** One button for both ways. What it does follows from what the owner read, and only their own tap turns it round. */
function Accept({ account, risk: { says, number, acceptedAt } }: { account: Account; risk: Risk }) {
  const change = useChange();
  const [own, setOwn] = useState<number>();
  const shown = useShown({ id: account.id, name: account.name, says, risk: { number, accepted: acceptedAt !== undefined } }, {
    id: "the account", name: "the name", says: "what cannot be proven",
    risk: (_, now) => (now.number === own ? undefined : "whether you accepted it"),
  });
  const accept = !(shown.facts?.risk.accepted ?? acceptedAt !== undefined);
  return (
    <Act look={accept ? "go" : "plain"} change={change} shown={shown} onAct={(was) => {
      setOwn(was.risk.number + 1);
      void change.send<Account, AcceptRisk>(`${paths.account(was.id)}/risk`, { accept, number: was.risk.number }, {
        say: accept ? "Accepted for this account" : "Taken back for runs that start from now on", focus: `account-${was.id}`, refused: () => setOwn(undefined),
      });
    }}>
      <span>{accept ? "Accept that for" : "Take that back for"} <Inert text={account.name} /></span>
    </Act>
  );
}

/** Before a start on an account of a plugin, of a worker or of a project's Lead. */
const WHAT_STARTS = {
  worker: "This one starts. Nothing else starts in this task after it",
  Lead: "The Lead starts this time, but not again",
  thread: "This one starts. Nothing else starts in this thread after it",
};

export type StartsWho = keyof typeof WHAT_STARTS;

export function Through({ account, who }: { account: Account; who: StartsWho }) {
  return account.plugin !== undefined && (
    <>
      <FullAccess reach={account.reach} />
      <NotAccepted account={account} who={who} />
    </>
  );
}

/** What a run through a plugin may leave behind, as long as the owner did not accept it. */
export function NotAccepted({ account: { plugin, risk }, who }: { account: Account; who: keyof typeof WHAT_STARTS }) {
  return plugin !== undefined && risk && risk.acceptedAt === undefined && (
    <p className="note">
      <Inert text={risk.says} /> {WHAT_STARTS[who]} until you accept that on <Accounts />.
    </p>
  );
}

const Accounts = () => <a href={href(["accounts"])}>Agents and plans</a>;

/** Under “Needs you”: the `many` plugins that only the owner can bring back to an agent that may still be working. */
export function Holding({ many }: { many: number }) {
  const plugins = useRead(paths.read.plugins).value;
  if (many === 0) return null;
  const held = plugins?.attached.filter((one) => one.holdsAgent) ?? [];
  const missing = plugins?.missing ?? [];
  return (
    <section aria-label="Plugins that wait for you" className={cardVariants({ tone: "needs" })}>
      {held.map((one) => (
        <p key={one.id}>
          <b>The plugin <Inert text={one.name} /> waits for {one.agreedAt === undefined && one.blocked === undefined ? "your agreement" : "you"}.</b> An agent that it started may still be working, and Orchard can’t stop it now.
        </p>
      ))}
      {missing.map((one) => (
        <p key={one.id}>
          <b>The plugin <Inert text={one.name} /> is missing.</b> An agent that it started may still be working, and Orchard was started without it.
        </p>
      ))}
      {held.length + missing.length === 0 && <p><b>{many === 1 ? "A plugin waits" : `${many} plugins wait`} for you.</b> An agent may still be working, and Orchard can’t stop it now.</p>}
      <p>If that is urgent, stop the agent in the product itself. So that Orchard can stop it, do what <Accounts /> says.</p>
    </section>
  );
}

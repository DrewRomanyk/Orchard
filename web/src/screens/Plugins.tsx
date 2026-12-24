import { useId } from "react";
import * as paths from "../api/paths.ts";
import type { Account, AcceptRisk, AgreeToPlugin, ConfirmAccount, Plugin, PluginAccount, Refused } from "../api/types.ts";
import { cardVariants } from "../components/card.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, Facts, Quote, Summary, Wait, When } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { useChange, useRead } from "../ui/use.ts";
import { list } from "../ui/words.ts";

// Programs that start agents in another product, such as T3 Code. The owner agrees to the program first
// and then to each account that it offers.

/** Stands on the Accounts page, if the owner attached any. */
export function Plugins() {
  return (
    <Wait of={useRead(paths.read.plugins)} what="plugins">
      {({ attached, refused }) => attached.length + refused.length > 0 && (
        <section aria-labelledby="plugins" className="grid grid-cols-[minmax(0,1fr)] gap-3 pt-6 font-sans text-base">
          <h2 id="plugins" className="text-lg font-semibold">Plugins</h2>
          <p className="text-muted-foreground">A plugin lets another program start your agents. Orchard runs none of its code before you agree here.</p>
          {refused.map((one) => <LeftOut key={one.folder} refused={one} />)}
          {attached.map((one) => <One key={one.id} plugin={one} />)}
        </section>
      )}
    </Wait>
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
  const { id, agreedAt, changed, why } = plugin;
  const waits = agreedAt === undefined || plugin.holdsAgent || plugin.accounts.some((one) => isOpen(one));
  return (
    <article className={cardVariants({ tone: waits ? "needs" : "calm" })} aria-labelledby={`plugin-${id}`}>
      <h3 id={`plugin-${id}`} tabIndex={-1} className="font-semibold"><Inert text={plugin.name} /> <span className="font-normal text-muted-foreground"><Inert text={plugin.version} /></span></h3>
      <p><Quote text={plugin.description} /></p>
      {plugin.holdsAgent && (
        <p className="note"><b>An agent that it started may still be working.</b> Only this plugin can stop it, and Orchard cannot run the plugin now. Nothing else starts in that place meanwhile.</p>
      )}
      {why !== undefined && agreedAt !== undefined && <p className="note"><Inert text={why} /></p>}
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
          <Agree plugin={plugin} />
        </>
      ) : (
        <>
          <p className="text-muted-foreground">You agreed to it at <When at={agreedAt} />. If something in its folder changes, you are asked again.</p>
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
    </article>
  );
}

function Runs({ plugin: { folder, command, environment, data } }: { plugin: Plugin }) {
  return (
    <Facts rows={[
      ["Its folder", <Mono text={folder} />],
      ["Orchard runs", <Mono text={command} />],
      ["It gets", environment.length
        ? <>These variables of yours: <Mono text={list(environment)} /></>
        : "None of your variables"],
      ["Its sign-in", <>Stays in <Mono text={data} /></>],
    ]} />
  );
}

function Agree({ plugin }: { plugin: Plugin }) {
  const change = useChange();
  const { id, name, version, needs, reach, folder, command, environment, data } = plugin;
  const shown = useShown({ id, needs, about: { name, version, reach, folder, command, environment, data } }, {
    id: "the plugin", needs: "what is in its folder", about: "what it runs or gets",
  });
  return (
    <Act look="go" change={change} shown={shown} onAct={(was) => void change.send<Plugin, AgreeToPlugin>(`${paths.plugin(was.id)}/agree`, { needs: was.needs }, {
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
        <p>You confirmed it at <When at={confirmedAt!} />. Choose it when you start a phase.</p>
      ) : (
        <>
          {changed !== undefined && <p className="note"><Inert text={changed} /> Nothing starts on it before you confirm it again.</p>}
          <Facts rows={[
            ["Works through", <><Inert text={offered.product} />{offered.tool !== undefined && <>, with version <Inert text={offered.tool} /> of its tool</>}</>],
            ["Who pays", <Inert text={offered.pays} />],
            ["It says", <Quote text={offered.about} />],
          ]} />
          {offered.notes.length > 0 && <ul className="grid list-disc gap-1 pl-5">{offered.notes.map((note) => <li key={note}><Inert text={note} /></li>)}</ul>}
          <p>Each run on it needs your own tap. Nothing starts there by itself.</p>
          <FullAccess reach={offered.reach} />
          <Confirm plugin={plugin} offered={offered} />
        </>
      )}
    </section>
  );
}

/** In full size, wherever the owner lets an agent of a plugin work. */
export function FullAccess({ reach }: { reach: string }) {
  return <p className="rounded-md border border-needs-mark px-3 py-2.5 font-sans text-base"><b>What it can reach:</b> <Inert text={reach} /></p>;
}

function Confirm({ plugin, offered }: { plugin: Plugin; offered: PluginAccount }) {
  const change = useChange();
  // The versions are left out. They change with every update and mean nothing for this.
  const { theirs, shown: stands, name, pays, reach, about, notes } = offered;
  const shown = useShown({ plugin: plugin.id, theirs, stands, about: { name, pays, reach, about, notes } }, {
    plugin: "the plugin", theirs: "who is signed in", stands: "what the plugin says about this account", about: "what it costs or may do",
  });
  return (
    <Act look="go" change={change} shown={shown} off={offered.why !== undefined && "Not possible yet. The reason is above."}
      onAct={(was) => void change.send<Plugin, ConfirmAccount>(`${paths.plugin(was.plugin)}/accounts`, { theirs: was.theirs, shown: was.stands }, {
        say: `You can start work on ${was.about.name} now`, focus: `plugin-${was.plugin}`,
      })}>
      <span>{offered.account === undefined ? "Use" : "Go on using"} <Inert text={name} /></span>
    </Act>
  );
}

/** What nobody can prove about the end of a run on this account. The owner accepts it once, or takes that back. */
export function Risk({ account }: { account: Account }) {
  const { risk } = account;
  return risk && (
    <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-2 border-y border-border py-3 font-sans text-base">
      <p className="font-semibold">When a run ends</p>
      <p><Inert text={risk.says} /></p>
      {risk.acceptedAt === undefined ? (
        <>
          <p>Without your yes, no other worker starts in the place of a run that ended, also not after one that went well. You can take it back at any time.</p>
          <Accept key="yes" account={account} accept>Accept that for</Accept>
        </>
      ) : (
        <>
          <p>You accepted that at <When at={risk.acceptedAt} />, so the next worker can start once the thread is closed.</p>
          <Accept key="no" account={account} accept={false}>Take that back for</Accept>
        </>
      )}
    </div>
  );
}

function Accept({ account, accept, children }: { account: Account; accept: boolean; children: string }) {
  const change = useChange();
  const shown = useShown({ id: account.id, name: account.name, says: account.risk?.says, acceptedAt: account.risk?.acceptedAt }, {
    id: "the account", name: "the name", says: "what cannot be proven", acceptedAt: "whether you accepted it",
  });
  return (
    <Act look={accept ? "go" : "plain"} change={change} shown={shown}
      onAct={({ id, acceptedAt }) => void change.send<Account, AcceptRisk>(`${paths.account(id)}/risk`, { accept, ...(acceptedAt === undefined ? {} : { acceptedAt }) }, {
        say: accept ? "Accepted for this account" : "Taken back. It counts from the next worker on", focus: `account-${id}`,
      })}>
      <span>{children} <Inert text={account.name} /></span>
    </Act>
  );
}

/** Before a start on an account of a plugin. */
export function Through({ account }: { account: Account }) {
  return account.plugin !== undefined && (
    <>
      <FullAccess reach={account.reach} />
      {account.risk && account.risk.acceptedAt === undefined && (
        <p className="note"><Inert text={account.risk.says} /> The next worker waits until you accept that on <Accounts />.</p>
      )}
    </>
  );
}

const Accounts = () => <a href={href(["accounts"])}>Accounts</a>;

/** Under “Needs you”: what waits for the owner's agreement while an agent may still be working. */
export function Holding() {
  const held = useRead(paths.read.plugins).value?.attached.filter((one) => one.holdsAgent) ?? [];
  return held.length > 0 && (
    <section aria-label="Plugins that wait for you" className={cardVariants({ tone: "needs" })}>
      {held.map((one) => (
        <p key={one.id}>
          <b>The plugin <Inert text={one.name} /> waits for {one.agreedAt === undefined ? "your agreement" : "you"}.</b> An agent that it started may still be working, and only it can stop that agent. Look at it on <Accounts />.
        </p>
      ))}
    </section>
  );
}

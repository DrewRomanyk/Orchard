import { useId } from "react";

import * as paths from "../api/paths.ts";
import type { Account, Asks, OfferedModel, Phase } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Choice, Choices } from "../components/choice.tsx";
import { Segmented } from "../components/segmented.tsx";
import { Inert } from "../text/Text.tsx";
import { Field, More, Wait } from "../ui/parts.tsx";
import { same } from "../ui/shown.ts";
import { focusOn, useDraft, useRead } from "../ui/use.ts";
import { Name } from "./Models.tsx";

/** What the owner asks a tool for. An empty name of a model is one that they still have to write. */
export interface Asking {
  asks: Asks;
  /** They write the name themselves. */
  other: boolean;
}

/** What is chosen for each account. The same tool with another account has other models. */
export interface Choosing {
  of: (account: string | undefined) => Asking;
  ask: (account: string, next: Asking) => void;
  /** The draft that holds it. Whoever sends the choice names it, so that it goes. */
  draft: string;
}

/** The same choice has to look the same, whatever the owner tapped first. */
const inOrder = ({ asks: { model, effort }, other }: Asking): Asking =>
  ({ asks: { ...(model !== undefined && { model }), ...(effort !== undefined && { effort }) }, other });

/** `first` is what an account is asked for until the owner chooses. */
export function useAsks(about: string, first: (account: string) => Asks | undefined = () => undefined): Choosing {
  const draft = `asks ${about}`;
  const [kept = {}, keep] = useDraft<Record<string, Asking>>(draft);
  const before = (account: string): Asking => inOrder({ asks: first(account) ?? {}, other: false });
  return {
    draft,
    of: (account) => (account === undefined ? { asks: {}, other: false } : kept[account] ?? before(account)),
    ask: (account, asked) => {
      const next = inOrder(asked);
      const others = Object.entries(kept).filter(([id]) => id !== account);
      const all = same(next, before(account)) ? others : [...others, [account, next] as const];
      // The page loads itself again after an update only once nothing is left that the owner began.
      keep(all.length ? Object.fromEntries(all) : undefined);
    },
  };
}

/** Why nothing can be started with this. */
export const notNamed = ({ asks }: Asking): string | undefined =>
  asks.model === "" ? "Write the name of the model first."
    : asks.model !== undefined && !/^(?!-)[!-~]{1,200}$/.test(asks.model) ? "The name of a model has no spaces and no special letters."
    : undefined;

/** What to send of it. */
export const sentAsks = ({ asks }: Asking): { asks?: Asks } => (same(asks, {}) ? {} : { asks });

/** What a run is or was asked for, inside a sentence. */
export function InWords({ asks: { model, effort }, account }: { asks: Asks; account: string }) {
  if (model !== undefined && effort !== undefined) return <><code><Inert text={model} /></code> with <Inert text={effort} /> effort</>;
  if (model !== undefined) return <><code><Inert text={model} /></code>, with the effort that <Inert text={account} /> takes by itself</>;
  if (effort !== undefined) return <>the model that <Inert text={account} /> takes by itself, with <Inert text={effort} /> effort</>;
  return <>the model and effort that <Inert text={account} /> takes by itself</>;
}

/** What is chosen, always in sight, and behind a tap everything that could be. */
export function ChooseAsks({ phase, account, asking, onAsk }: { phase: Phase; account: Account; asking: Asking; onAsk: (next: Asking) => void }) {
  const says = useId();
  if (account.kind === "stand_in") return null;
  const before = phase.chosenBefore?.find((one) => one.accountId === account.id)?.asks;
  return (
    <section aria-label="Model and effort" className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-1.5">
      <p id={says} tabIndex={-1}>It asks for {asking.asks.model === "" ? "a model that you still have to name" : <InWords asks={asking.asks} account={account.name} />}.</p>
      {before && !same(before, asking.asks) && (
        <Button variant="outline" className="h-auto max-w-full whitespace-normal" onClick={() => { onAsk({ asks: before, other: false }); focusOn(says); }}>
          <span>As before: <InWords asks={before} account={account.name} /></span>
        </Button>
      )}
      <More title="Choose the model and the effort">{() => <Offered group={phase.id} account={account} asking={asking} onAsk={onAsk} />}</More>
    </section>
  );
}

function Offered({ group, account, asking, onAsk }: { group: string; account: Account; asking: Asking; onAsk: (next: Asking) => void }) {
  return (
    <Wait of={useRead(paths.read.models(account.id))} what={`what ${account.name} offers`}>
      {({ models, why }) => <Pick {...{ group, account, asking, onAsk, models }} {...(why !== undefined && { why })} />}
    </Wait>
  );
}

/** Every tool has these. */
const USUAL = ["low", "medium", "high"];

function Pick({ group, account, asking: { asks, other }, onAsk, models, why }: {
  group: string; account: Account; asking: Asking; onAsk: (next: Asking) => void; models: OfferedModel[]; why?: string;
}) {
  const listed = models.find((one) => one.name === asks.model);
  const writes = other || (asks.model !== undefined && !listed);
  // Without a model it can be any of them, so any effort that one of them has can be asked for.
  const all = [...new Set(models.flatMap((one) => one.efforts ?? []))];
  const effortsOf = (model: OfferedModel | undefined) => model?.efforts ?? (all.length ? all : USUAL);
  const efforts = effortsOf(listed);
  const sure = listed ? listed.efforts !== undefined : asks.model === undefined && all.length > 0;
  const take = (model: OfferedModel | undefined) => {
    const { effort } = asks;
    // It would refuse one that it does not have.
    onAsk({ other: false, asks: { ...(model && { model: model.name }), ...(effort !== undefined && effortsOf(model).includes(effort) && { effort }) } });
  };
  return (
    <>
      {why !== undefined && <p className="quiet"><Inert text={why} /> You can still write a name.</p>}
      <fieldset>
        <legend className="font-semibold">Which model?</legend>
        <Choices>
          <Choice group={`model ${group}`} checked={!writes && !listed} onChoose={() => take(undefined)} title={<>What <Inert text={account.name} /> takes by itself</>} />
          {models.map((one) => (
            <Choice key={one.name} group={`model ${group}`} checked={!writes && one === listed} onChoose={() => take(one)} title={<Name model={one} />} />
          ))}
          <Choice group={`model ${group}`} checked={writes} onChoose={() => onAsk({ asks: { ...asks, model: "" }, other: true })} title="Another one">
            The name goes to <Inert text={account.name} /> as you write it, and it can refuse it.
          </Choice>
        </Choices>
      </fieldset>
      {writes && (
        <Field label="Its name">
          {(ids) => <input {...ids} autoCapitalize="none" autoCorrect="off" spellCheck={false} value={asks.model ?? ""} onChange={(e) => onAsk({ asks: { ...asks, model: e.target.value.trim() }, other: true })} />}
        </Field>
      )}
      <fieldset className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-1.5">
        <legend className="font-semibold">How much effort?</legend>
        {efforts.length === 0 && <p className="text-muted-foreground">This model has no choice of effort.</p>}
        {/* One that the model has no more can still be taken away. */}
        {(efforts.length > 0 || asks.effort !== undefined) && (
          <Segmented
            aria-label="Effort"
            // The first one is no word of a tool, because those have no space.
            options={Object.fromEntries([[" ", "As it is"], ...efforts.map((word) => [word, <Inert text={word} />])])}
            value={asks.effort ?? " "}
            onValueChange={(word) => onAsk({ asks: { ...(asks.model !== undefined && { model: asks.model }), ...(word !== " " && { effort: word }) }, other })}
          />
        )}
        {!sure && <p className="text-sm text-muted-foreground">Nobody told Orchard which of these this model has.</p>}
      </fieldset>
    </>
  );
}

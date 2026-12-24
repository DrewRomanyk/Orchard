import * as paths from "../api/paths.ts";
import type { Account, OfferedModel } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { More, Wait } from "../ui/parts.tsx";
import { useRead } from "../ui/use.ts";

/** What an account's tool offers. The Host only asks for it once somebody opens this. */
export function ModelsOf({ account }: { account: Account }) {
  return <More title="Models">{() => <List account={account} />}</More>;
}

function List({ account }: { account: Account }) {
  return (
    <Wait of={useRead(paths.read.models(account.id))} what={`what ${account.name} offers`}>
      {({ models, why, cutBy }) => models.length ? (
        <>
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-2">{models.map((one) => <li key={one.name}><Line model={one} /></li>)}</ul>
          <p className="quiet">
            This is what <Inert text={account.name} /> says. You choose one where you start a worker.
            {cutBy !== undefined && <> <Inert text={cutBy} /> does not list all models. You can write another name there.</>}
          </p>
        </>
      ) : <p className="quiet"><Inert text={why ?? "Nobody knows which models it has."} /></p>}
    </Wait>
  );
}

/** What people call it, what the tool calls it, and what a short name stands for now. */
export function Name({ model: { name, title, standsFor } }: { model: OfferedModel }) {
  return (
    <span className="wrap-anywhere">
      <Inert text={title ?? name} />
      {title !== undefined && <> <code><Inert text={name} /></code></>}
      {standsFor !== undefined && <>, now <code><Inert text={standsFor} /></code></>}
    </span>
  );
}

function Line({ model }: { model: OfferedModel }) {
  const { efforts } = model;
  return (
    <>
      <p><Name model={model} /></p>
      {efforts !== undefined && <p className="text-sm text-muted-foreground">{efforts.length ? <>Effort: <Inert text={efforts.join(", ")} /></> : "No choice of effort"}</p>}
    </>
  );
}

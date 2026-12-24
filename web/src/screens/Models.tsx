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
      {({ models, why }) => models.length ? (
        <>
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-2">{models.map((one) => <li key={one.name}><Line model={one} /></li>)}</ul>
          <p className="quiet">This is what <Inert text={account.name} /> says. You cannot choose one in Orchard yet.</p>
        </>
      ) : <p className="quiet"><Inert text={why ?? "Nobody knows which models it has."} /></p>}
    </Wait>
  );
}

function Line({ model: { name, title, standsFor, efforts } }: { model: OfferedModel }) {
  return (
    <>
      <p className="wrap-anywhere"><Inert text={title ?? name} />{title !== undefined && <> <code><Inert text={name} /></code></>}{standsFor !== undefined && <>, now <code><Inert text={standsFor} /></code></>}</p>
      {efforts !== undefined && <p className="text-sm text-muted-foreground">{efforts.length ? <>Effort: <Inert text={efforts.join(", ")} /></> : "No choice of effort"}</p>}
    </>
  );
}

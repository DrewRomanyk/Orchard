import * as paths from "../api/paths.ts";
import type { Account, OfferedModel } from "../api/types.ts";
import { realName } from "../talk/models.ts";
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
        <ul className="grid grid-cols-[minmax(0,1fr)] gap-2">{models.map((one) => <li key={one.name}><Line model={one} among={models} /></li>)}</ul>
      ) : <p className="quiet"><Inert text={why ?? "Nobody knows which models it has."} /></p>}
    </Wait>
  );
}

function Line({ model, among }: { model: OfferedModel; among: OfferedModel[] }) {
  const { efforts } = model;
  return (
    <>
      <p className="wrap-anywhere"><Inert text={realName(model, among)} /></p>
      {model.isDefault && <p className="text-sm text-muted-foreground">Default</p>}
      {efforts !== undefined && <p className="text-sm text-muted-foreground">{efforts.length ? <>Effort: <Inert text={efforts.join(", ")} /></> : "No choice of effort"}</p>}
    </>
  );
}

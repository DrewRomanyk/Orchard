import * as paths from "../api/paths.ts";
import type { Artifact, EndHold, MergeHold } from "../api/types.ts";
import { cardVariants } from "../components/card.tsx";
import { Inert } from "../text/Text.tsx";
import { openableAddress } from "../ui/chips.ts";
import { Act, When } from "../ui/parts.tsx";
import { useShown } from "../ui/shown.ts";
import { useChange } from "../ui/use.ts";
import { LinkOutside } from "./OpenLink.tsx";

type Own = NonNullable<MergeHold["own"]>;

/** What stops every merge of it, who set that, and the way to take it back. */
export function OnHold({ artifact, hold }: { artifact: Artifact; hold: MergeHold }) {
  // Nobody could read the rest of it either, and the page says that already.
  const address = openableAddress(hold.stopAt) ?? openableAddress(artifact.link);
  const unknown = hold.unknown && artifact.state === "known";
  const warning = hold.takenBack && <p className="note bad"><Inert text={hold.takenBack} /></p>;
  const held = !!hold.own || hold.there !== undefined || unknown;
  if (!held && !(warning && hold.underWay)) return warning || null;
  return (
    <section id="on-hold" tabIndex={-1} className={cardVariants()} aria-label={held ? "On hold" : "Merge under way"}>
      {warning}
      {hold.there !== undefined && <p><b className="font-semibold">On hold where it is{hold.there && <>: <Inert text={hold.there} /></>}.</b> Orchard does not merge it before somebody takes that away there.</p>}
      {unknown && <p><b className="font-semibold">Nobody can tell now whether somebody holds this merge.</b> Orchard does not merge it before that is known.</p>}
      {hold.underWay && <p className="note bad">It can still be merged outside Orchard. Stop it there.{address && <> <LinkOutside className="link" url={address}>{artifact.kindId === "orchard/pull-request" ? "Open the pull request" : "Open outside"}</LinkOutside></>}</p>}
      {hold.own && <p><b className="font-semibold">On hold since <When at={hold.own.at} />, by <Inert text={hold.own.by} />.</b> Nothing in Orchard merges this.</p>}
      {hold.own?.on && <p>Also on “<Inert text={hold.own.on} />”, the same change.</p>}
      {hold.own?.on === "" && <p>This is the same change in a project that is deleted now.</p>}
      {/* The one set here follows on one set elsewhere because the owner tapped, so it is no news to them. */}
      {hold.own && <End key={hold.own.on === undefined ? "here" : "there"} artifact={artifact} own={hold.own} afterHold={hold.afterHold} />}
    </section>
  );
}

function End({ artifact, own, afterHold }: { artifact: Artifact; own: Own; afterHold: string | undefined }) {
  const change = useChange();
  const shown = useShown({ number: own.number, afterHold }, { number: "the hold", afterHold: "what happens without it" });
  return (
    <>
      {own.on && <p>Taking it away ends the hold there too.</p>}
      <p>{afterHold ? <Inert text={afterHold} /> : "Without the hold you merge it with a tap."}</p>
      <Act change={change} shown={shown} onAct={({ number, afterHold }) => void change.send<Artifact, EndHold>(`${paths.artifact(artifact.id)}/hold/end`, { number, ...(afterHold !== undefined && { afterHold }) }, { say: ({ hold }) => hold?.own ? "There is still a hold in Orchard." : "The hold is gone.", shows: paths.read.artifact(artifact.id), focus: "artifact" })}>Take the hold away</Act>
    </>
  );
}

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

/** What stops every merge of it, who set that, and the way to take it back. Taking it back merges nothing. */
export function OnHold({ artifact, hold }: { artifact: Artifact; hold: MergeHold }) {
  // Nobody could read the rest of it either, and the page says that already.
  const address = openableAddress(hold.stopAt) ?? openableAddress(artifact.link);
  const unknown = hold.unknown && artifact.state === "known";
  if (!hold.own && hold.there === undefined && !unknown) return null;
  return (
    <section id="on-hold" tabIndex={-1} className={cardVariants()} aria-label="On hold">
      {hold.there !== undefined && <p><b className="font-semibold">On hold where it is{hold.there && <>: <Inert text={hold.there} /></>}.</b> Orchard does not merge it before somebody takes that away there.</p>}
      {unknown && <p><b className="font-semibold">Nobody can tell now whether somebody holds this merge.</b> Orchard does not merge it before that is known.</p>}
      {hold.underWay && <p className="note bad">It can still be merged: that goes on by itself where it is, or Orchard asked for it before. A hold in Orchard does not stop that. Stop it there.{address && <> <LinkOutside className="link" url={address}>{artifact.kindId === "orchard/pull-request" ? "Open the pull request" : "Open outside"}</LinkOutside></>}</p>}
      {hold.own && <p><b className="font-semibold">On hold in Orchard{hold.own.on && <>, on “<Inert text={hold.own.on} />”</>}.</b> <Inert text={hold.own.by} /> set this <When at={hold.own.at} />{hold.own.on !== undefined && (hold.own.on ? " there, and that is the same change" : " for the same change, in a project that is deleted now")}. Until it is taken away, nothing merges this from Orchard, and your own tap does not either.</p>}
      {/* The one set here follows on one set elsewhere because the owner tapped, so it is no news to them. */}
      {hold.own && <End key={hold.own.on === undefined ? "here" : "there"} artifact={artifact} own={hold.own} />}
    </section>
  );
}

function End({ artifact, own }: { artifact: Artifact; own: Own }) {
  const change = useChange();
  const shown = useShown({ number: own.number }, { number: "the hold" });
  return (
    <>
      <p className="text-sm text-muted-foreground">Taking it away merges nothing{own.on && ", and ends it there too"}. What is there now then waits for your tap, and your rules act again from the next version on.</p>
      <Act change={change} shown={shown} onAct={({ number }) => void change.send<Artifact, EndHold>(`${paths.artifact(artifact.id)}/hold/end`, { number }, { say: ({ hold }) => hold?.own ? "There is still a hold in Orchard." : "The hold is gone. Nothing was merged.", shows: paths.read.artifact(artifact.id), focus: "artifact" })}>Take the hold away</Act>
    </>
  );
}

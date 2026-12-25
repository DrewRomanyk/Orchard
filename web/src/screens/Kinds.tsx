import type { ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { AgreeToKind, Kind, Kinds, TakeBackKind } from "../api/types.ts";
import { cardVariants } from "../components/card.tsx";
import { plain } from "../text/inert.ts";
import { Inert } from "../text/Text.tsx";
import { Act, Facts, More, Title, Wait, When } from "../ui/parts.tsx";
import { href } from "../ui/route.ts";
import { useShown } from "../ui/shown.ts";
import { useChange, useRead } from "../ui/use.ts";
import { list } from "../ui/words.ts";
import { KindIcon, Trust } from "./Artifact.tsx";
import { Different, DifferentNow } from "./Different.tsx";
import { BringIn, CopyAgain, LeaveNewer, TakeOut } from "./KindFolder.tsx";

// Sorts of artifacts, each from one folder with a program. Its program runs with the owner's rights, so the owner reads
// what it is and says yes to exactly these files.

export function KindsPage() {
  return (
    <div className="grid max-w-3xl grid-cols-[minmax(0,1fr)] content-start gap-5 px-4 pt-5 pb-16 font-sans text-base sm:px-6">
      <Title name="Kinds of artifacts" className="font-sans text-xl font-bold tracking-normal">Kinds of artifacts</Title>
      <p>A kind lets Orchard read one sort of thing outside, such as a pull request or a feature flag, and change it after your yes. Orchard runs none of its programs before you agree here.</p>
      <Wait of={useRead(paths.read.kinds)} what="kinds">
        {({ refused, missing, attached, folder }) => (
          <>
            {refused.map((one) => (
              <section key={one.folder} aria-label="A folder that is left out" className="grid gap-1 rounded-md bg-destructive-soft px-3 py-2.5">
                <p className="font-semibold text-destructive">Left out: <Mono text={one.folder} /></p>
                <p><Inert text={one.why} /></p>
              </section>
            ))}
            {missing.length > 0 && <p className="note"><b>Not here any more: <Inert text={list(missing)} />.</b> Its artifacts stay as Orchard read them last. Bring its folder in again to read them again.</p>}
            {[...attached].sort((a, b) => rank(a) - rank(b)).map((one) => <One key={one.id} kind={one} />)}
            {attached.length === 0 && <p className="text-muted-foreground">There is none yet.</p>}
            <section aria-labelledby="add-kind" className="grid gap-3 border-t border-border pt-4">
              <h2 id="add-kind" tabIndex={-1} className="text-base font-semibold">Add one</h2>
              <BringIn />
              <p className="text-sm text-muted-foreground">A folder in <Mono text={folder} /> is found too. That one is no copy, so each change of its files stops it until you agree again.</p>
            </section>
          </>
        )}
      </Wait>
    </div>
  );
}

/** What waits for the owner comes first. */
const rank = ({ agreedAt, yesAt, changed }: Kind) => (agreedAt !== undefined ? 2 : yesAt !== undefined || changed.length ? 0 : 1);

const Mono = ({ text }: { text: string }) => <span className="font-mono text-sm wrap-anywhere"><Inert text={text} /></span>;

const PANEL = "It brings a panel of its own. The panel can decide nothing here. In Safari a panel that is made for it could pass on what it shows.";

function One({ kind }: { kind: Kind }) {
  const { id, title, version, icon, description, agreedAt, yesAt, changed, why, own, people, everyone, copiedFrom, newer } = kind;
  const again = agreedAt === undefined && changed.length > 0;
  return (
    // A new one waits for the owner's interest, and only one that worked before holds something up.
    <article className={cardVariants({ tone: again ? "needs" : "calm" })} aria-labelledby={`kind-${id}`}>
      <div className="flex items-start gap-3">
        <KindIcon icon={icon} />
        <div className="grid min-w-0 gap-0.5">
          <h2 id={`kind-${id}`} tabIndex={-1} className="font-sans text-base font-semibold"><Inert text={title} /> <span className="font-normal text-muted-foreground"><Inert text={version} /></span></h2>
          <p className="text-sm text-muted-foreground"><Mono text={id} />{own && " · came with Orchard"}</p>
        </div>
      </div>
      <p><Inert text={description} /></p>
      {agreedAt === undefined ? (
        <>
          {again && (
            <div className="grid gap-1">
              <p className="font-semibold">Its files are not what you agreed to:</p>
              <ul className="grid list-disc gap-1 pl-5">{changed.map((one) => <li key={one}><Mono text={one} /></li>)}</ul>
              <p>Its program does not run until you agree again. Your rules for its actions rest until you save each of them again.</p>
            </div>
          )}
          <What kind={kind} />
          <p className="font-semibold">Its program runs with your rights on this computer, also when it only looks. Orchard cannot see what it really does.</p>
          {kind.hasPanel && <p>{PANEL}</p>}
          {kind.override && <DifferentNow of={kind.override} />}
          <Agree key={yesAt} kind={kind} />
        </>
      ) : (
        <>
          {why !== undefined && <p className="note"><Inert text={why} /></p>}
          <p className="text-muted-foreground">You agreed <When at={agreedAt} />. If one of its files changes, you are asked again.</p>
          <More title="What it runs and reaches">{() => <What kind={kind} />}</More>
          {(people.length > 0 || everyone) && (
            <More title="Whose words go to agents without asking">{() => (
              <>
                {everyone && <Trust kindId={id} person={undefined} name="everybody" chosen />}
                {people.map((one) => <Trust key={one.id} kindId={id} person={one.id} name={one.name} chosen />)}
              </>
            )}</More>
          )}
          {kind.override && kind.override.rests.length > 0 && <p className="note bad"><b>Something that you changed does not fit any more, so it does nothing.</b> It stands under “What is different for you”.</p>}
          <More title={<>What is different for you{kind.override && <span className="font-normal text-muted-foreground"> ({kind.override.changes.length})</span>}</>}>{() => <Different kind={kind} />}</More>
          <More title="Take back your yes">{() => <Back kind={kind} at={yesAt ?? agreedAt} />}</More>
        </>
      )}
      {newer && <Newer id={id} newer={newer} />}
      {copiedFrom !== undefined && (
        <>
          <p className="text-sm text-muted-foreground">Copied from <Mono text={copiedFrom} /></p>
          <CopyAgain from={copiedFrom} />
          <More title="Take it out of Orchard">{() => <TakeOut kind={kind} />}</More>
        </>
      )}
    </article>
  );
}

/** The copy of an update. It has the whole card of its own, because the yes is to all of it. */
function Newer({ id, newer }: { id: string; newer: Kind }) {
  const { title, version, changed, hasPanel } = newer;
  return (
    <section aria-label={`An update of ${plain(title)}`} className="grid gap-3 rounded-md border border-input p-3">
      <p><b>An update waits: <Inert text={version} />.</b> Until you agree to it, the one that you have goes on.</p>
      <div className="grid gap-1">
        <p className="font-semibold">These files are other ones:</p>
        <ul className="grid list-disc gap-1 pl-5">{changed.map((one) => <li key={one}><Mono text={one} /></li>)}</ul>
      </div>
      <What kind={newer} />
      {hasPanel && <p>{PANEL}</p>}
      {newer.override && <DifferentNow of={newer.override} />}
      <p>After your yes, your rules for its actions rest until you save each of them again.</p>
      <Agree key={newer.shown} kind={newer} update />
      <LeaveNewer id={id} title={title} newer={newer} />
    </section>
  );
}

function What({ kind: { folder, command, reaches, token, finds, actions } }: { kind: Kind }) {
  return (
    <Facts rows={[
      ["Its folder", <Mono key="f" text={folder} />],
      ["Orchard runs", <Mono key="r" text={command} />],
      ...(token !== undefined ? [["Its sign-in", <span key="t">What <Mono text={token} /> prints</span>] as [string, ReactNode]] : []),
      ["It says it reaches", <ul key="e" className="grid list-none gap-1">{reaches.map((one) => <li key={one}><Inert text={one} /></li>)}</ul>],
      ["It knows", <ul key="k" className="grid list-none gap-1">{finds.map(({ says, example }) => <li key={says}><Inert text={says} /> <span className="block text-muted-foreground">For example <Mono text={example} /></span></li>)}</ul>],
      ["It can", actions.length ? <Inert key="a" text={list(actions.map(({ title }) => title))} /> : "Only read"],
    ]} />
  );
}

function Agree({ kind, update = false }: { kind: Kind; update?: boolean }) {
  const { id, title, shown: files, command, reaches, folder, token, override } = kind;
  const change = useChange();
  const shown = useShown({ files, about: { command, reaches, folder, token }, override: override?.number }, { files: "its files", about: "what it runs or reaches", override: "what is different for you" });
  return (
    <Act look="go" change={change} shown={shown} onAct={(was) => void change.send<Kinds, AgreeToKind>(`${paths.kind(id)}/agree`, { shown: was.files, ...(was.override !== undefined && { override: was.override }) }, { say: `Orchard may run “${title}” now`, shows: paths.read.kinds, focus: `kind-${id}` })}>
      {update ? <span>Let Orchard run the update</span> : <span>Let Orchard run “<Inert text={title} />”</span>}
    </Act>
  );
}

function Back({ kind: { id, title }, at }: { kind: Kind; at: string }) {
  const change = useChange();
  const shown = useShown({ at }, { at: "your yes" });
  return (
    <>
      <p>From your tap on its program does not run any more. Its artifacts stay as Orchard read them last, and none of its actions can happen.</p>
      <Act look="stop" change={change} shown={shown} onAct={(was) => void change.send<Kinds, TakeBackKind>(`${paths.kind(id)}/take-back`, { at: was.at }, { say: `Orchard does not run “${title}” any more`, shows: paths.read.kinds, focus: `kind-${id}` })}>Take it back</Act>
    </>
  );
}

/** Under “Needs you”: what is linked cannot be read before the owner looked at the changed files. */
export function KindsWait({ ids }: { ids: string[] }) {
  const kinds = useRead(ids.length ? paths.read.kinds : undefined).value;
  if (!ids.length) return null;
  const names = ids.map((id) => kinds?.attached.find((one) => one.id === id)?.title ?? id);
  return (
    <section aria-label="Kinds that wait for you" className={cardVariants({ tone: "needs" })}>
      <p><b>The files of <Inert text={list(names.map((one) => `“${one}”`))} /> changed.</b> Until you agree again, Orchard does not read or change anything with {ids.length === 1 ? "it" : "them"}. <a href={href(["kinds"])}>Look at what changed</a></p>
    </section>
  );
}

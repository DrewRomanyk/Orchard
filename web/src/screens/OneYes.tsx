import type { ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { Artifact, EndMergeOnce, InputValue, Kind, KindAction, MergeOnce, OneYes } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { cardVariants } from "../components/card.tsx";
import { DialogFooter, DialogHeader } from "../components/dialog.tsx";
import { Question as OnButton, QuestionText, QuestionTitle } from "../components/question.tsx";
import { Inert } from "../text/Text.tsx";
import { changesSaid, clean, fixedNow, starts, versionSaid, wrong } from "../ui/kinds.ts";
import { Act, Facts, More, When } from "../ui/parts.tsx";
import { useShown } from "../ui/shown.ts";
import { useChange, useDraft } from "../ui/use.ts";
import { actsChanged, ActsThen } from "./ActsThen.tsx";
import { KindInputs } from "./KindInputs.tsx";

type Offer = NonNullable<OneYes["offer"]>;
type Given = NonNullable<OneYes["given"]>;

export const AS_SOON = "Merge as soon as it can";

/** The action that this yes becomes. What is optional about it is only for a merge at once. */
export const mergeOf = (artifact: Artifact): KindAction | undefined => {
  const action = artifact.can.find(({ name }) => name === artifact.oneYes?.offer?.action);
  return action && { ...action, input: action.input.filter(({ optional }) => !optional) };
};

/** Each thing that has to be so, and whether it is now. */
function Once({ of }: { of: OneYes["once"] }) {
  return (
    <ul className="grid list-disc gap-1 pl-5">
      {of.map(({ says, holds }) => <li key={says}><Inert text={says} /> <span className="text-sm text-muted-foreground">({holds === undefined ? "nobody knows now" : holds ? "so now" : "not yet"})</span></li>)}
    </ul>
  );
}

/** What makes the owner say yes again. */
function Ends({ yes: { stays, endsIf } }: { yes: OneYes }) {
  return (
    <ul className="grid list-disc gap-1 pl-5 text-sm">
      <li>There is another commit.</li>
      <li>Somebody holds it, here or where it is.</li>
      <li>Somebody wants changes first.</li>
      {stays.map((one) => <li key={one}>This is not so any more: <Inert text={one} />.</li>)}
      {endsIf.map((one) => <li key={one}><Inert text={one} />.</li>)}
    </ul>
  );
}

/** One yes to exactly what is there. It says before the tap all that happens after it, because nobody can undo a merge. */
export function AskOneYes({ artifact, kind, open, close }: { artifact: Artifact; kind: Kind; open: boolean; close: () => void }) {
  const action = mergeOf(artifact);
  const { oneYes: yes } = artifact;
  return (
    <OnButton open={open} instead={() => document.getElementById("one-yes") ?? document.getElementById("artifact")} close={close}>
      {open && (yes?.offer && action
        ? <Asked artifact={artifact} kind={kind} yes={yes} offer={yes.offer} action={action} close={close} />
        : <DialogHeader><QuestionTitle>{AS_SOON}</QuestionTitle><QuestionText render={<p />}>This cannot be said any more: something changed. Close this and look at what is there now.</QuestionText></DialogHeader>)}
    </OnButton>
  );
}

function Asked({ artifact, kind, yes, offer, action, close }: { artifact: Artifact; kind: Kind; yes: OneYes; offer: Offer; action: KindAction; close: () => void }) {
  const key = `merge once ${artifact.id}`;
  const [kept, keep] = useDraft<InputValue[]>(key);
  const input = kept ?? starts(action, artifact.fields);
  const sent = clean(action.input, input);
  const fixed = fixedNow(action, artifact.version);
  const change = useChange();
  const { ready, seen, again, byItself } = offer;
  const shown = useShown(
    { version: artifact.version ?? "", seen, again, files: action.shown, ready: ready && { action: ready.action, shown: ready.shown }, byItself, actsAs: artifact.actsAs, reading: artifact.reading },
    {
      version: (_, is) => `there is a newer version, ${versionSaid(is)}`,
      seen: "what your yes is bound to",
      again: "it was a draft again",
      files: "the action itself, or the files of its kind",
      ready: "whether it is a draft",
      byItself: actsChanged,
      actsAs: "who Orchard acts as",
      reading: () => undefined,
    },
  );
  const off = wrong(action.input, sent, artifact.entries) ?? (kind.agreedAt === undefined ? "Allow this artifact type in Settings first." : undefined);
  const afterwards = changesSaid(action.changes, [...sent, ...fixed.map(({ name, value, valueTitle }) => ({ name, value: valueTitle ?? value }))], [...action.input, ...fixed.map(({ name, title }) => ({ name, title, type: "text" as const, values: [], valueTitles: {}, optional: false, entries: [] }))]);
  return (
    <>
      <DialogHeader>
        <QuestionTitle>{AS_SOON}</QuestionTitle>
        <QuestionText render={<p />}>One yes to exactly <code>{versionSaid(artifact.version ?? "")}</code> of <Inert text={artifact.title} />. Nothing more is asked after it.</QuestionText>
      </DialogHeader>
      <KindInputs of={action.input} input={input} set={keep} entries={artifact.entries} />
      <ol className="grid list-decimal gap-2 pl-5">
        {ready && <li><b className="font-semibold">Now: <Inert text={ready.title} />.</b> <Inert text={ready.says} /></li>}
        <li><b className="font-semibold">Orchard waits</b> until all of this is so:<Once of={yes.once} /></li>
        <li><b className="font-semibold">Then it merges.</b> {afterwards !== undefined && <Inert text={afterwards} />}</li>
      </ol>
      <ActsThen of={byItself} />
      <p className="text-sm"><b className="font-semibold">The merge cannot be undone.</b> Until then you can take your yes back. If there is another commit or something gets worse, nothing is merged and you are asked again.</p>
      {artifact.actsAs && <Facts rows={[["As", <Inert key="a" text={artifact.actsAs} />]]} />}
      <More title="What ends this yes">{() => <Ends yes={yes} />}</More>
      <More title="Details">{() => (
        <ul className="grid list-none gap-1 text-sm text-muted-foreground">
          {action.risk && <li><Inert text={action.risk} /></li>}
          <li><Inert text={action.protects} /></li>
        </ul>
      )}</More>
      <DialogFooter>
        <Act change={change} shown={shown} off={off} look="go" sending="Sending…" late="Still working…" onAct={(was) =>
          void change.send<Artifact, MergeOnce>(`${paths.artifact(artifact.id)}/merge-once`, {
            version: was.version, reading: was.reading, action: action.name, input: sent, shown: was.files, seen: was.seen, again: was.again, byItself: was.byItself, ...(was.ready && { ready: was.ready }),
          }, { say: "Your yes is written down.", sent: key, shows: paths.read.artifact(artifact.id), focus: "one-yes", done: close })}>{ready ? "Make ready, then merge" : AS_SOON}</Act>
      </DialogFooter>
    </>
  );
}

/** The yes that the owner gave: what it waits for, or why it does not count any more. */
export function GivenYes({ artifact, yes, given, ask, primary }: { artifact: Artifact; yes: OneYes; given: Given; ask: (() => void) | undefined; primary: boolean }) {
  const { number, by, at, version, changes, waits, ended } = given;
  const to: ReactNode = <><Inert text={by} /> said yes to <code>{versionSaid(version)}</code> <When at={at} />.</>;
  return ended !== undefined ? (
    <section id="one-yes" tabIndex={-1} className={cardVariants({ tone: "needs" })} aria-label="Your yes to the merge">
      <p><b className="font-semibold">Nothing was merged, and your yes does not count any more.</b> <Inert text={ended} /></p>
      <p className="text-sm text-muted-foreground">{to}</p>
      <div className="flex flex-wrap items-start justify-end gap-2">
        <End artifact={artifact} number={number} say="It was not merged.">Leave it</End>
        {ask && <Button variant={primary ? "default" : "outline"} onClick={ask}>Say yes again…</Button>}
      </div>
    </section>
  ) : (
    <section id="one-yes" tabIndex={-1} className={cardVariants()} aria-label="Your yes to the merge">
      <p><b className="font-semibold">Orchard merges this as soon as it can.</b> {waits !== undefined && <Inert text={waits} />}</p>
      <p className="text-sm text-muted-foreground">{to} {changes && <Inert text={changes} />}</p>
      <More title="What it waits for">{() => <Once of={yes.once} />}</More>
      <More title="What ends your yes">{() => <Ends yes={yes} />}</More>
      <End artifact={artifact} number={number} say="You took your yes back. Nothing was merged.">Take it back</End>
    </section>
  );
}

function End({ artifact, number, say, children }: { artifact: Artifact; number: number; say: string; children: string }) {
  const change = useChange();
  const shown = useShown({ number }, { number: "the yes" });
  return <Act change={change} shown={shown} onAct={(was) => void change.send<Artifact, EndMergeOnce>(`${paths.artifact(artifact.id)}/merge-once/end`, was, { say, shows: paths.read.artifact(artifact.id), focus: "artifact" })}>{children}</Act>;
}

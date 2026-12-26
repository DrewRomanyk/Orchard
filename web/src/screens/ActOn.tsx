import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { ActOnArtifact, Artifact, ArtifactAction, ArtifactEntry, DeclineAction, InputValue, Kind, KindAction, KindInput, SettleAction } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { cardVariants } from "../components/card.tsx";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../components/dialog.tsx";
import { plain } from "../text/inert.ts";
import { Inert } from "../text/Text.tsx";
import { openRequest, requestNeedsYou, requestSaid } from "../ui/asked.ts";
import { changesSaid, clean, fixedNow, fromWord, impossible, notSo, valueSaid, versionSaid, wrong } from "../ui/kinds.ts";
import { arrive } from "../ui/focus.ts";
import { Act, Facts, Quote, When } from "../ui/parts.tsx";
import { same, useShown } from "../ui/shown.ts";
import { useChange, useDraft } from "../ui/use.ts";
import { CameOf } from "./CameOf.tsx";
import { KindInputs } from "./KindInputs.tsx";
import type { Answered } from "./Panel.tsx";

/** What Orchard asks before anything changes outside: one action, one input, one thing and its version. */
export interface Question {
  action: KindAction;
  /** What the fields begin with. */
  input: InputValue[];
  /** Who wants it, if it was not the owner. */
  from: "you" | "panel" | ArtifactAction;
  /** An unsure one that is tried again. */
  againOf?: string;
  /** One that did not happen, and begins anew with what the owner wrote for it. */
  after?: string;
  answered?: (how: Answered) => void;
}

export const keyOf = (artifact: Artifact, { action, from, againOf, after }: Question) => `act ${artifact.id} ${action.name} ${typeof from === "string" ? from : from.id} ${againOf ?? after ?? ""}`;

export function AskToAct({ artifact, kind, question, close, tell }: { artifact: Artifact; kind: Kind; question: Question | undefined; close: () => void; tell: (came: string) => void }) {
  const opened = question !== undefined;
  const from = useRef<Element>(null);
  useLayoutEffect(() => { if (opened) from.current = document.activeElement; }, [opened]);
  return (
    <Dialog open={opened} onOpenChange={(open) => {
      if (open) return;
      question?.answered?.({ state: "declined", says: "" });
      close();
    }}>
      <DialogContent className="max-w-lg" finalFocus={() => {
        // A draft goes away with its button once it is sent.
        if (from.current?.isConnected) return true;
        arrive(document.getElementById("artifact"));
        return false;
      }}>
        {question && <Asked key={keyOf(artifact, question)} artifact={artifact} kind={kind} question={question} close={close} tell={tell} />}
      </DialogContent>
    </Dialog>
  );
}

function Asked({ artifact, kind, question, close, tell }: { artifact: Artifact; kind: Kind; question: Question; close: () => void; tell: (came: string) => void }) {
  const { action, from, againOf, answered } = question;
  const draft = typeof from === "string" ? undefined : from;
  const key = keyOf(artifact, question);
  const [kept, keep] = useDraft<InputValue[]>(key);
  // What a panel suggests now is what stands here, whatever was written for an earlier one.
  const input = kept ?? question.input;
  const sent = clean(action.input, input);
  const change = useChange();
  const about = sent.flatMap(({ name, value }) => entryOf(action.input.find((one) => one.name === name), value, artifact) ?? []).map(({ id, text }) => ({ id, text }));
  const shown = useShown(
    { version: artifact.version ?? "", done: artifact.actions.filter((one) => one.action === action.name && (one.state === "did" || one.state === "asked")).map((one) => one.id), state: artifact.state, files: action.shown, says: draft ? { id: draft.id, state: artifact.actions.find((one) => one.id === draft.id)?.state ?? "gone" } : null, about },
    { version: (_, is) => `there is a newer version, ${versionSaid(is)}`, done: "this was done or asked for meanwhile", state: "whether Orchard can read it", files: "the action itself, or the files of its kind", says: "somebody answered this draft already",
      // Another one is the owner's own choice.
      about: (was, is) => (is.some((one) => was.some(({ id, text }) => id === one.id && text !== one.text)) ? "somebody edited what this is about" : undefined) },
  );
  // The page knows only the newest actions. So the Host gets the reading that the owner began with, and a later
  // one only once they read what was done since.
  const read = shown.facts?.done;
  const [seen, see] = useState({ done: read, reading: artifact.reading });
  if (read && !same(read, seen.done)) see({ done: read, reading: artifact.reading });
  const open = openRequest(artifact.actions, action.name);
  const off = impossible(action, artifact) ?? (open && open.id !== againOf ? open.request!.state === "no_answer" ? "It was asked for already. Say first how that went." : "It was asked for already, and that has no end yet." : undefined) ?? wrong(action.input, sent, artifact.entries) ?? (kind.agreedAt === undefined ? "The program of this kind waits for your yes in Settings." : undefined);
  const fixed = fixedNow(action, artifact.version);
  const afterwards = changesSaid(action.changes, [...named(sent, action.input, artifact), ...fixed.map(({ name, value, valueTitle }) => ({ name, value: valueTitle ?? value }))], [...action.input, ...fixed.map(asInput)]);
  const early = useEarly(answered !== undefined);
  const became = ({ state, says = "" }: ArtifactAction) => (state === "did" ? says || `Done: ${action.title}` : state === "asked" ? `“${action.title}” was asked for. It is not done yet.` : state === "refused" ? `It was refused: ${says}` : "Nobody knows whether it happened.");
  const { others, undo } = { others: action.seenByOthers, undo: action.canBeUndone };
  return (
    <>
      <DialogHeader>
        <DialogTitle><Inert text={action.title} /></DialogTitle>
        <DialogDescription render={<p />}>
          {from === "panel" ? "The panel suggested this. Only you can send it." : draft ? <>{whoProposed(draft)} prepared this for you.</> : action.says === action.title ? "Nothing happens before you send it." : <Inert text={action.says} />}
        </DialogDescription>
      </DialogHeader>
      {draft?.why && <p className="border-l-3 border-input pl-3"><Quote text={draft.why} /></p>}
      {draft && <SameAs draft={draft} />}
      {againOf !== undefined && <p className="note bad">Nobody knows whether the last try happened. If it did, this does it a second time.</p>}
      <KindInputs of={action.input} input={input} set={keep} entries={artifact.entries} />
      <Facts rows={[
        ["At", <><Inert text={artifact.title} />{artifact.version && <> <code>{versionSaid(artifact.version)}</code></>}</>],
        ...fixed.map(({ name, title, value, valueTitle }): [string, ReactNode] => [title, <span key={name} className="whitespace-pre-wrap wrap-anywhere"><Inert text={valueTitle ?? valueSaid(undefined, value)} /> <span className="text-sm text-muted-foreground">{fromWord(action.from[`with.${name}`], artifact.place)}</span></span>]),
        ...(afterwards !== undefined ? [["Afterwards", <Inert key="a" text={afterwards} />] as [string, ReactNode]] : []),
        ...(artifact.actsAs ? [["Appears as", <Inert key="b" text={artifact.actsAs} />] as [string, ReactNode]] : []),
        ["Know that", <ul key="c" className="grid list-none gap-1">
          <li>{others ? "Other people see it." : "Nobody else sees it."} {undo ? "You can take it back later." : <b className="font-semibold">It cannot be taken back.</b>}</li>
          {action.later && <li>{action.from.later === undefined ? "It can take its time, such as in a line." : "This only asks for it."} {action.later.part !== undefined ? <>Orchard follows “<Inert text={action.later.part} />” and says how it went.</> : "Orchard goes on looking and says how it went."}</li>}
          {action.standsInFor && <li>It takes the place of “<Inert text={action.standsInFor} />”.</li>}
          {notSo(action, artifact).map((one) => <li key={one}><b className="font-semibold"><Inert text={one} /></b></li>)}
          {action.unsure && <li><b className="font-semibold"><Inert text={action.unsure} /></b></li>}
          {action.unprotected && <li><Inert text={action.unprotected} /></li>}
          {action.risk && <li><Inert text={action.risk} /></li>}
          <li className="text-muted-foreground"><Inert text={action.protects} /></li>
        </ul>],
      ]} />
      <DialogFooter className="justify-start">
        <Act change={change} shown={shown} off={off ?? early} look="go" sending="Asking its program…" late="Its program is still at work…" onAct={(was) =>
          void change.send<ArtifactAction, ActOnArtifact>(`${paths.artifact(artifact.id)}/act`, {
            action: action.name, input: sent, version: was.version, reading: seen.reading, shown: was.files, ...(draft && { proposal: draft.id }), ...(againOf !== undefined && { againOf }),
          }, {
            say: became, sent: key,
            done: (ended) => {
              const { state, says = "" } = ended;
              tell(became(ended));
              answered?.(state === "asked" ? { state, says: says || "It was asked for, and is not done yet." } : { state: state === "did" || state === "refused" ? state : "unsure", says });
              close();
            },
          })}><Inert text={action.title} /></Act>
        {draft && <Dismiss draft={draft} done={() => { answered?.({ state: "declined", says: "" }); close(); }} />}
      </DialogFooter>
    </>
  );
}

/** For a yes that comes without the owner choosing when, or right where they tapped. A tap that was meant for what stood there before must not be the yes. */
export function useEarly(itself: boolean): string | undefined {
  const [early, setEarly] = useState(itself);
  useEffect(() => {
    if (!early) return undefined;
    const timer = setTimeout(() => setEarly(false), 700);
    return () => clearTimeout(timer);
  }, [early]);
  return early ? "Read it first." : undefined;
}

const whoProposed = ({ by }: ArtifactAction) => (by === "lead" ? "The Lead" : by === "kind" ? "The kind itself" : by === "agent" ? "The worker" : "Somebody");

function Dismiss({ draft, done }: { draft: ArtifactAction; done?: () => void }) {
  const change = useChange();
  const shown = useShown({ id: draft.id }, { id: "the draft" });
  return (
    <Act change={change} shown={shown} onAct={({ id }) => void change.send<ArtifactAction, DeclineAction>(`${paths.action(id)}/decline`, {}, { say: "The draft is dismissed. Nothing was sent.", ...(done && { done }), focus: "artifact" })}>Dismiss</Act>
  );
}

/** So that a sentence can name what nobody can change. */
const asInput = ({ name, title }: KindAction["fixed"][number]): KindInput => ({ name, title, type: "text", values: [], valueTitles: {}, optional: false, entries: [] });

/** The entry that this input names. */
const entryOf = (of: KindInput | undefined, value: InputValue["value"], { entries }: Pick<Artifact, "entries">): ArtifactEntry | undefined =>
  (of?.entries.length ? entries.find(({ id }) => id === value) : undefined);

/** Nobody can read the ID of an entry, so a sentence has the first of its words. */
const named = (input: InputValue[], of: KindInput[], artifact: Pick<Artifact, "entries">): InputValue[] => input.flatMap(({ name, value }) => {
  const field = of.find((one) => one.name === name);
  const about = entryOf(field, value, artifact);
  // Without the words of one that is gone there is no sentence.
  if (!about) return field?.entries.length ? [] : [{ name, value }];
  const words = plain(about.text).split("\n").find((line) => line.trim() && line !== about.place) ?? "";
  return [{ name, value: `“${words.length > 60 ? `${words.slice(0, 59)}…` : words}”` }];
});

/** An input in one line, for a list. */
export const inputSaid = (input: InputValue[], of: KindAction | undefined, artifact: Pick<Artifact, "entries">): string =>
  input.map(({ name, value }) => {
    const field = of?.input.find((one) => one.name === name);
    const entry = entryOf(field, value, artifact);
    // Nobody can read an ID, so what it stands for is here.
    return entry ? `${entry.by ?? "Somebody"} wrote: “${entry.text}”` : `${field?.title ?? of?.fixed.find((one) => one.name === name)?.title ?? name}: ${valueSaid(field, value)}`;
  }).join(" · ");

const SameAs = ({ draft }: { draft: ArtifactAction }) => (draft.sameAs === undefined ? null : <p className="note"><b>{whoProposed(draft)} wrote words that do the same as “<Inert text={draft.sameAs} />”.</b></p>);

/** What somebody prepared and may not do themselves. It is the only thing here that waits for the owner, so only it is amber. */
export function Draft({ draft, artifact, action, ask, primary = true }: { draft: ArtifactAction; artifact: Artifact; action: KindAction | undefined; ask: (question: Question) => void; primary?: boolean }) {
  const [text, ...rest] = [...draft.input].sort((a, b) => Number(typeof b.value === "string") * String(b.value).length - Number(typeof a.value === "string") * String(a.value).length);
  const long = text && typeof text.value === "string" && action?.input.find((one) => one.name === text.name && !one.entries.length)?.type.endsWith("text") ? text : undefined;
  const said = inputSaid(long ? rest : draft.input, action, artifact);
  return (
    <section className={cardVariants({ tone: "needs" })} aria-labelledby={`draft-${draft.id}`}>
      <div className="grid gap-0.5">
        <h3 id={`draft-${draft.id}`} tabIndex={-1} className="text-lg font-semibold">{whoProposed(draft)} wants to: <Inert text={draft.title} /></h3>
        <p className="text-sm text-muted-foreground">{draft.why && <><Quote text={draft.why} /> · </>}<When at={draft.at} /></p>
      </div>
      {long && <blockquote className="rounded-md bg-muted px-3 py-2.5 whitespace-pre-wrap wrap-anywhere"><Inert text={String(long.value)} /></blockquote>}
      {said && <p className="line-clamp-2 text-sm text-muted-foreground"><Inert text={said} /></p>}
      <SameAs draft={draft} />
      <div className="flex flex-wrap items-start gap-2.5">
        {action && <Button variant={primary ? "default" : "outline"} onClick={() => ask({ action, input: draft.input, from: draft })}>Change or send…</Button>}
        <Dismiss draft={draft} />
      </div>
    </section>
  );
}

/** Whether only the owner can go on with it. */
export const isOpen = ({ state, request }: ArtifactAction): boolean => state === "unsure" || (state === "asked" && request !== undefined && requestNeedsYou(request));

/** Only the owner can find out what became of it, or whether it is worth another try. */
export function Unsure({ action, of, kind, ask, open }: { action: ArtifactAction; of: KindAction | undefined; kind: Kind | undefined; ask: (question: Question) => void; open: (url: string) => void }) {
  const change = useChange();
  const shown = useShown({ id: action.id }, { id: "the action" });
  const settle = (yes: boolean) => ({ id }: { id: string }) => {
    void change.send<ArtifactAction, SettleAction>(`${paths.action(id)}/settle`, { happened: yes }, { say: yes ? "Noted: it happened" : "Noted: it did not happen" });
  };
  const request = action.state === "asked" ? action.request : undefined;
  const failed = request?.state === "failed";
  const again = failed ? { after: action.id } : { againOf: action.id };
  return (
    <section className={cardVariants({ tone: "needs" })} aria-labelledby={`unsure-${action.id}`}>
      <h3 id={`unsure-${action.id}`} tabIndex={-1} className="text-lg font-semibold">{failed ? <>It failed, and there is no try left: <Inert text={action.title} /></> : <>Did it happen: <Inert text={action.title} />?</>}</h3>
      {request ? <><p><Inert text={`It ${requestSaid(request)}.`} />{!failed && " An answer that comes later still counts."}</p><CameOf request={request} kind={kind} version={action.version} open={open} /></> : <p>Its program ended without an answer. Orchard does not try it again by itself. Look there, and say what you see.{action.says && <> It said: <Quote text={action.says} /></>}</p>}
      <div className="flex flex-wrap items-start gap-2.5">
        <Act change={change} shown={shown} onAct={settle(true)}>It happened</Act>
        <Act change={change} shown={shown} onAct={settle(false)}>{failed ? "Leave it" : "It did not"}</Act>
        {of && <button type="button" className="link min-h-8.5 text-sm touch:min-h-touch" onClick={() => ask({ action: of, input: action.input, from: "you", ...again })}>{request ? "Ask again…" : "Try it again…"}</button>}
      </div>
    </section>
  );
}

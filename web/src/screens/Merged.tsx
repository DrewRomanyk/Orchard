import { useContext, useEffect, useId, useRef, useState } from "react";
import * as paths from "../api/paths.ts";
import type { SayPoint, Task, Word } from "../api/types.ts";
import { Choice, Choices } from "../components/choice.tsx";
import { Textarea } from "../components/textarea.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, Field, More, OldWords, Quote, When } from "../ui/parts.tsx";
import { counts, heard, outside, ownerSays, type About, type Outside } from "../ui/points.ts";
import { useShown } from "../ui/shown.ts";
import { focusOn, useChange, useHandsOver, useWords, VoiceContext } from "../ui/use.ts";
import { list, short } from "../ui/words.ts";
import { ofChange, wholeOf, type OneChange } from "../ui/changes.ts";
import { delivered } from "./Drop.tsx";
import { ToTask, useOthers } from "./Waits.tsx";

const IS: Record<Outside, string> = { merged: "merged", flag_some: "on for some people", flag_everyone: "on for everyone" };
const NOT: Record<Outside, string> = { merged: "not merged", flag_some: "not on for anybody", flag_everyone: "not on for everyone" };
const TITLE: Record<Outside, string> = { merged: "Merged", flag_some: "On for some people", flag_everyone: "On for everyone" };

const NOTED = "Orchard has noted it";

/** Who said it, as the start of a sentence. */
const Who = ({ word: { by, name } }: { word: Word }) => (by === "repository" ? "The base branch" : by === "owner" ? "You" : <Inert text={name ?? "Something outside"} />);

/** The proof of the base branch names whole commits. */
const brief = ({ by, proof }: Word) => (by === "repository" ? proof.replace(/\b[0-9a-f]{40,64}\b/g, short) : proof);

function Line({ word }: { word: Word }) {
  const { point, reached, at, readAt, fresh, onFor } = word;
  const proof = brief(word);
  const is = (reached ? IS : NOT)[point as Outside];
  return (
    <>
      <Who word={word} />: {is}{onFor && <>, <Inert text={onFor} /></>}, <When at={at} />.{proof && <> <Quote text={proof} /></>}
      {!fresh && <span className="text-muted-foreground"> Last read <When at={readAt} />, and not possible now.{reached ? " Until it is read again, this does not count." : " This counts all the same."}</span>}
    </>
  );
}

/** What counts for one point, and then who said what about it. */
function Known({ words, about, point }: { words: Word[]; about: About; point: Outside }) {
  const all = heard(words, about, point);
  if (all.length === 0) return <dd>Nobody said so yet.</dd>;
  const now = counts(words, about, point);
  const before = outside(about.flag).slice(0, outside(about.flag).indexOf(point)).find((one) => counts(words, about, one) !== "reached");
  const both = all.some((word) => word.reached) && all.some((word) => !word.reached);
  return (
    <>
      <dd>
        <b>{now === "reached" ? `Counts as ${IS[point]}.` : now === "not_yet" ? `Counts as ${NOT[point]}.` : `Does not count as ${IS[point]} now.`}</b>
        {both && (now === "not_yet" ? " A no holds until whoever said it says yes, or you do." : " You said yes after the no.")}
        {now === "reached" && before && ` What waits for this waits all the same, because it does not count as ${IS[before]}.`}
      </dd>
      {all.map((word) => <dd key={word.number + word.by} className="text-sm"><Line word={word} /></dd>)}
    </>
  );
}

/** Whether something is known about an accepted result outside Orchard, or can be said. Nobody merges a review, and the Host takes no word about it or about a change that the design left out. */
export const saysMerged = (task: OneChange): boolean => delivered(task) !== undefined && !task.onlyReads && task.change?.state !== "out";

/** What is known about an accepted result outside Orchard, and the way to say it by hand. `bare` is without its title. Orchard merges nothing itself. */
export function Merged({ task, bare = false }: { task: OneChange; bare?: boolean }) {
  return saysMerged(task) && <Accepted task={task} resultId={delivered(task)!} bare={bare} />;
}

/**
 * Which points can be said here, and about what. Each of several changes is merged for itself, and the flag is about all of them, so
 * it comes once they are. The Host keeps its words with the last one. The same holds if only one is left.
 */
function pointsOf(task: OneChange, resultId: string) {
  const { flag } = task.plan;
  const whole = wholeOf(task), several = task.change !== undefined;
  const named = whole.changes?.filter(({ state }) => state !== "out") ?? [], last = named.at(-1);
  const about = (point: Outside): About => (!several ? { resultId, flag } : point === "merged" ? { resultId, flag: undefined } : { resultId: delivered(ofChange(whole, last?.id)) ?? resultId, flag });
  return { several, about, points: outside(several && !named.every(({ state }) => state === "merged") ? undefined : flag) };
}

function Accepted({ task, resultId, bare }: { task: OneChange; resultId: string; bare: boolean }) {
  const id = useId();
  // It goes if the result is taken back, also in another window.
  const box = useRef<HTMLElement>(null);
  useHandsOver(box, "title");
  // What the owner just said is no news to them, so the form begins again after it.
  const [taps, setTaps] = useState(0);
  const { words, flag } = task.plan;
  const { several, about, points } = pointsOf(task, resultId);
  const Heading = bare ? "h2" : "h3";
  return (
    <section ref={box} className="grid grid-cols-[minmax(0,1fr)] gap-2 font-sans text-base" aria-labelledby={id}>
      <Heading id={id} tabIndex={-1} className={bare ? "sr-only" : "text-base font-semibold"}>{flag === undefined ? "Is it merged?" : "Is it merged and on?"}</Heading>
      {flag !== undefined && <p>{several ? "The task" : "It"} ships behind the flag <code><Inert text={flag} /></code>.{several && !points.includes("flag_everyone") && " That is about all of its changes, so you can say more about it once each of them is merged."}</p>}
      <dl className="grid grid-cols-[minmax(0,1fr)] gap-2">
        {points.map((point) => (
          <div key={point}>
            <dt className="text-sm text-muted-foreground">{TITLE[point]}</dt>
            <Known words={words} about={about(point)} point={point} />
          </div>
        ))}
      </dl>
      <More title="Say it by hand">{() => <Say key={taps} task={task} resultId={resultId} focus={id} done={() => setTaps(taps + 1)} />}</More>
    </section>
  );
}

function Say({ task, resultId, focus, done }: { task: OneChange; resultId: string; focus: string; done: () => void }) {
  const { words: said, flag } = task.plan;
  const { several, about, points } = pointsOf(task, resultId);
  const group = useId();
  const [picked, pick] = useState<{ point: Outside; reached: boolean }>();
  // Without its flag, the task has fewer points.
  const chosen = picked && points.includes(picked.point) ? picked : undefined;
  const draft = `say ${task.id}`;
  const [note, set, forget] = useWords(draft, resultId);
  const change = useChange();
  const all = useOthers(task.waitedForBy.length > 0);
  const waiters = task.waitedForBy.length === 0 ? []
    : all?.flatMap((one) => { const says = one.waits.filter(({ on }) => on === task.id).map((wait) => wait.says); return says.length ? [{ id: one.id, title: one.title, says }] : []; });
  // Until something is chosen, nobody decides about anything, so nothing can change under them.
  const named = (what: string) => (chosen ? what : undefined);
  const shown = useShown(waiters && {
    resultId, flag, waiters, newest: Math.max(0, ...said.map((word) => word.number)),
    known: points.flatMap((point) => heard(said, about(point), point).map(({ number, name, reached, fresh, onFor, proof }) => ({ point, number, name, reached, fresh, onFor, proof }))),
  }, {
    resultId: () => named("the accepted result"), flag: () => named("the flag it ships behind"), known: () => named("what is known about it"),
    // It can also be about an older result or another flag, which is not on screen.
    newest: () => undefined,
    waiters: (was, now) => (chosen?.reached && now.some(({ id, says }) => says.some((one) => !was.find((other) => other.id === id)?.says.includes(one))) ? "the tasks that wait for this one" : undefined),
  });
  // The answer to a tap can get lost, but not the tap.
  const { say, troubles } = useContext(VoiceContext);
  const [sent, setSent] = useState<{ newest: number; point: Outside; reached: boolean; note: string }>();
  const arrived = !change.busy && sent !== undefined
    && said.some((word) => word.by === "owner" && word.number > sent.newest && word.point === sent.point && word.reached === sent.reached && word.proof === sent.note);
  const taken = useRef(false);
  useEffect(() => {
    if (!arrived || taken.current) return;
    taken.current = true;
    troubles.set(undefined);
    say(NOTED);
    forget();
    focusOn(focus);
    done();
  });
  const means = chosen && ownerSays(said, about(chosen.point), chosen.point, chosen.reached, several && chosen.point !== "merged");
  const also = means?.sets.filter((point) => point !== chosen!.point) ?? [];
  return (
    <>
      <p>Orchard merges nothing and turns nothing on. It notes what you say.</p>
      <fieldset className="grid w-full grid-cols-[minmax(0,1fr)] gap-2">
        <legend className="mb-2 font-semibold">What is so?</legend>
        <Choices>
          {[true, false].flatMap((reached) => (reached ? points : points.toReversed()).map((point) => (
            <Choice key={`${point} ${reached}`} group={group} checked={chosen?.point === point && chosen.reached === reached} disabled={change.busy} onChoose={() => pick({ point, reached })}
              title={`It is ${(reached ? IS : NOT)[point]}`} />
          )))}
        </Choices>
      </fieldset>
      <OldWords words={note} set={set} />
      <Field label="Note (optional)" hint="Such as the pull request or the commit it became.">
        {(ids) => <Textarea {...ids} rows={2} value={note.text} disabled={change.busy} onChange={(e) => set({ text: e.target.value })} />}
      </Field>
      {means && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
          {also.length > 0 && <p>With this you also say that it is {list(also.map((point) => (chosen!.reached ? IS : NOT)[point]))}.</p>}
          <p>{chosen!.reached ? "It holds until you or the base branch says no after this." : "It holds until you say yes here, also if the base branch says yes."}</p>
          {means.overrules.length > 0 && (
            <div className="note">
              <p><b>This overrules:</b></p>
              <ul className="pl-4.5">{means.overrules.map((word) => <li key={word.number + word.by + word.point}><Line word={word} /></li>)}</ul>
            </div>
          )}
          {chosen!.reached && waiters && waiters.length > 0 && (
            <div className="note">
              <p><b>Agents may start right after this.</b> A phase that only waited for this starts, if you let it start by itself. These tasks wait for it:</p>
              <ul className="pl-4.5">{waiters.map(({ id, title, says }) => <li key={id}><ToTask id={id} title={title} />. <span className="text-sm"><Inert text={says.join(" ")} /></span></li>)}</ul>
            </div>
          )}
          {!chosen!.reached && task.waitedForBy.length > 0 && <p>A task that waits for {also.length ? "one of these points" : "this"} waits until it is reached again. A worker that has begun goes on.</p>}
        </div>
      )}
      <Act change={change} shown={shown} off={!chosen && "Choose what is so."} onAct={(was) => {
        const text = note.text.trim();
        setSent({ newest: was.newest, ...chosen!, note: text });
        void change.send<Task, SayPoint>(paths.task(task.id) + "/points", {
          resultId: was.resultId, ...(was.flag !== undefined && { flag: was.flag }), newest: was.newest, ...chosen!, ...(text && { note: text }),
        }, { say: NOTED, shows: paths.read.task(task.id), sent: draft, focus, done, refused: () => setSent(undefined) });
      }}>Say so</Act>
    </>
  );
}

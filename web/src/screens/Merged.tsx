import { useId, useState } from "react";
import * as paths from "../api/paths.ts";
import type { SayPoint, Task, Word } from "../api/types.ts";
import { Choice, Choices } from "../components/choice.tsx";
import { Textarea } from "../components/textarea.tsx";
import { Inert } from "../text/Text.tsx";
import { Act, Field, More, Quote, When } from "../ui/parts.tsx";
import { heard, outside, ownerSays, type Outside } from "../ui/points.ts";
import { useShown } from "../ui/shown.ts";
import { useChange, useWords } from "../ui/use.ts";
import { list } from "../ui/words.ts";
import { delivered } from "./Drop.tsx";

const IS: Record<Outside, string> = { merged: "merged", flag_some: "on for some people", flag_everyone: "on for everyone" };
const NOT: Record<Outside, string> = { merged: "not merged", flag_some: "not on for anybody", flag_everyone: "not on for everyone" };
const TITLE: Record<Outside, string> = { merged: "Merged", flag_some: "On for some people", flag_everyone: "On for everyone" };

/** Who said it, as the start of a sentence. */
const Who = ({ word: { by, name } }: { word: Word }) => (by === "repository" ? "The base branch" : by === "owner" && name === undefined ? "You" : <Inert text={name ?? "A connector"} />);

function Line({ word }: { word: Word }) {
  const { point, reached, at, readAt, fresh, proof, onFor } = word;
  const is = (reached ? IS : NOT)[point as Outside];
  return (
    <>
      <Who word={word} />: {is}{onFor && <>, <Inert text={onFor} /></>}, <When at={at} />.{proof && <> <Quote text={proof} /></>}
      {!fresh && <span className="text-muted-foreground"> Last read <When at={readAt} />, and not possible now.{reached && " Until it is read again, this does not count."}</span>}
    </>
  );
}

/** What is known about an accepted result outside Orchard, and the way to say it by hand. Orchard merges nothing itself. */
export function Merged({ task }: { task: Task }) {
  const id = useId();
  // What the owner just said is no news to them, so the form begins again after it.
  const [taps, setTaps] = useState(0);
  const resultId = delivered(task);
  if (resultId === undefined) return null;
  const { words, flag } = task.plan;
  const about = { resultId, flag };
  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-2 border-t border-border pt-4 font-sans text-base" aria-labelledby={id}>
      <h3 id={id} tabIndex={-1} className="font-semibold">{flag === undefined ? "Is it merged?" : "Is it merged and on?"}</h3>
      {flag !== undefined && <p>It ships behind the flag <code><Inert text={flag} /></code>.</p>}
      <dl className="grid grid-cols-[minmax(0,1fr)] gap-2">
        {outside(flag).map((point) => {
          const all = heard(words, about, point);
          return (
            <div key={point}>
              <dt className="text-sm text-muted-foreground">{TITLE[point]}</dt>
              {all.length === 0 ? <dd>Nobody said so yet.</dd> : all.map((word) => <dd key={word.number + word.by}><Line word={word} /></dd>)}
            </div>
          );
        })}
      </dl>
      <More title="Say it by hand">{() => <Say key={`${resultId} ${flag} ${taps}`} task={task} resultId={resultId} focus={id} done={() => setTaps(taps + 1)} />}</More>
    </section>
  );
}

function Say({ task, resultId, focus, done }: { task: Task; resultId: string; focus: string; done: () => void }) {
  const { words: said, flag } = task.plan;
  const about = { resultId, flag };
  const group = useId();
  const [chosen, choose] = useState<{ point: Outside; reached: boolean }>();
  const draft = `say ${task.id}`;
  const [note, set] = useWords(draft, resultId);
  const change = useChange();
  const newest = Math.max(0, ...said.map((word) => word.number));
  const shown = useShown({ resultId, flag, newest, waiters: task.waitedForBy }, {
    resultId: "the accepted result", flag: "the flag it ships behind", newest: "what is known about it",
    waiters: (was, now) => (chosen?.reached && now.some((one) => !was.includes(one)) ? "the tasks that wait for this one" : undefined),
  });
  const means = chosen && ownerSays(said, about, chosen.point, chosen.reached);
  const also = means?.sets.filter((point) => point !== chosen!.point) ?? [];
  const points = outside(flag);
  return (
    <>
      <p>Orchard merges nothing and turns nothing on. It notes what you say, until somebody says otherwise.</p>
      <fieldset className="grid w-full grid-cols-[minmax(0,1fr)] gap-2">
        <legend className="mb-2 font-semibold">What is so?</legend>
        <Choices>
          {[true, false].flatMap((reached) => (reached ? points : points.toReversed()).map((point) => (
            <Choice key={`${point} ${reached}`} group={group} checked={chosen?.point === point && chosen.reached === reached} disabled={change.busy} onChoose={() => choose({ point, reached })}
              title={`It is ${(reached ? IS : NOT)[point]}`} />
          )))}
        </Choices>
      </fieldset>
      <Field label="Note (optional)" hint="Such as the pull request or the commit it became.">
        {(ids) => <Textarea {...ids} rows={2} value={note.text} disabled={change.busy} onChange={(e) => set({ text: e.target.value })} />}
      </Field>
      {means && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
          {also.length > 0 && <p>With this you also say that it is {list(also.map((point) => (chosen!.reached ? IS : NOT)[point]))}.</p>}
          {means.overrules.length > 0 && (
            <div className="note">
              <p><b>This overrules:</b></p>
              <ul className="pl-4.5">{means.overrules.map((word) => <li key={word.number + word.by + word.point}><Line word={word} /></li>)}</ul>
            </div>
          )}
          {task.waitedForBy.length > 0 && (chosen!.reached
            ? <p className="note"><b>Agents may start right after this.</b> Other tasks wait for this one, and a phase that only waited for it starts, if you let it start by itself. Those tasks stand under “Others wait for this”.</p>
            : <p>Tasks that wait for this wait again. A worker that has begun goes on.</p>)}
        </div>
      )}
      <Act change={change} shown={shown} off={!chosen && "Choose what is so."} onAct={(was) => {
        const text = note.text.trim();
        void change.send<Task, SayPoint>(paths.task(task.id) + "/points", {
          resultId: was.resultId, ...(was.flag !== undefined && { flag: was.flag }), newest: was.newest, ...chosen!, ...(text && { note: text }),
        }, { say: "Orchard has noted it", shows: paths.read.task(task.id), sent: draft, focus, done });
      }}>Say so</Act>
    </>
  );
}

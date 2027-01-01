import { useId } from "react";
import type { Optional } from "../api/types.ts";
import { Tick } from "../components/choice.tsx";
import { Inert } from "../text/Text.tsx";
import { Quote } from "../ui/parts.tsx";
import { insideOf, keyOf, standsAt, type Switched } from "../ui/optional.ts";

const KIND = { phase: "optional phase", step: "optional step" };
const QUIET = "text-sm text-muted-foreground";

/** What changed for `useShown`, where the workflow leaves something to the owner. */
export const OPTIONAL_CHANGED = "the optional parts of this task, or what is recommended for them";

export const OPTIONAL = "Optional parts of this task";

const Advised = ({ of: { advice }, word }: { of: Optional; word: string }) => (advice ? <>The {word} recommends <b className="font-semibold">{advice.on ? "yes" : "no"}</b>: <Quote text={advice.why} /></> : null);

/** What the owner switches on with an approval, each with what it lets an agent do. */
export function Switches({ word, of, steps, switched, approved, disabled = false, set }: {
  /** The text that recommends: the brief or the design. */
  word: string;
  of: Optional[]; steps: Parameters<typeof insideOf>[2]; switched: Switched;
  /** Whether an approval already chose. Until then a switch stands at what the design recommends. */
  approved: boolean; disabled?: boolean; set: (next: Switched) => void;
}) {
  const id = useId();
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 font-semibold">{OPTIONAL}</legend>
      <ul className="grid list-none grid-cols-[minmax(0,1fr)] divide-y divide-border rounded-md border border-border">
        {of.map((one, i) => {
          const inside = insideOf(one, of, steps);
          const without = inside && !standsAt(inside, switched, approved) ? inside : undefined;
          const last = one.reviewGroup && standsAt(one, switched, approved) && !of.some((other) =>
            other !== one && other.reviewGroup === one.reviewGroup && standsAt(other, switched, approved));
          const about = `${id}-${i}`;
          return (
            <li key={keyOf(one)} className={inside ? "py-2 pr-3 pl-8" : "px-3 py-2"}>
              <Tick checked={standsAt(one, switched, approved) && !without} disabled={disabled || Boolean(last) || one.fixed !== undefined || without !== undefined} about={about} onTick={(on) => set({ ...switched, [keyOf(one)]: on })}>
                Include <Inert text={one.name} /> <span className={`font-normal ${QUIET}`}>{one.reviewGroup ? "reviewer" : KIND[one.part]}{inside && <> in <Inert text={inside.name} /></>}</span>
              </Tick>
              <div id={about} className="grid gap-0.5 pb-1 pl-7.5">
                <p><Inert text={one.may} /></p>
                {one.advice && <p><Advised of={one} word={word} /></p>}
                <p className={QUIET}>{one.reviewGroup ? last && "Keep at least one reviewer. " : "Off by default. "}<Quote text={one.worth} /></p>
                {one.fixed !== undefined ? <p className={QUIET}><Inert text={one.fixed} /></p> : without && <p className={QUIET}>It needs <Inert text={without.name} />.</p>}
              </div>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}

/** What the approval that counts switched on and what it left out, beside the design that says why. */
export function LeftToOwner({ word, of, steps }: { word: string; of: Optional[]; steps: Parameters<typeof insideOf>[2] }) {
  return (
    <ul className="grid list-none gap-1">
      {of.map((one) => {
        const inside = insideOf(one, of, steps);
        const on = one.on && inside?.on !== false;
        return <li key={keyOf(one)}><b className="font-semibold"><Inert text={one.name} /></b>{inside && <> in <Inert text={inside.name} /></>}: {on ? "you switched it on" : "left out"}. <span className="text-muted-foreground"><Advised of={one} word={word} /></span></li>;
      })}
    </ul>
  );
}

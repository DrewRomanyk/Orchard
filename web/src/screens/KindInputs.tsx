import { useId, useState } from "react";
import type { ArtifactEntry, InputValue, KindInput } from "../api/types.ts";
import { Choice, Choices, Tick } from "../components/choice.tsx";
import { Input } from "../components/input.tsx";
import { Segmented } from "../components/segmented.tsx";
import { Textarea } from "../components/textarea.tsx";
import { Inert } from "../text/Text.tsx";
import { Field, Quote } from "../ui/parts.tsx";
import { valueSaid } from "../ui/kinds.ts";

type Value = string | number | boolean;
export const valueOf = (input: InputValue[], name: string): Value | undefined => input.find((one) => one.name === name)?.value;
/** With this value, or without one. */
export const withValue = (input: InputValue[], name: string, value: Value | undefined): InputValue[] =>
  [...input.filter((one) => one.name !== name), ...(value === undefined ? [] : [{ name, value }])];

/** What an action of a kind asks for, as fields of Orchard's own. */
export function KindInputs({ of, input, set, entries = [] }: { of: KindInput[]; input: InputValue[]; set: (next: InputValue[]) => void; entries?: ArtifactEntry[] }) {
  return of.map((one) => <OneInput key={one.name} of={one} value={valueOf(input, one.name)} set={(value) => set(withValue(input, one.name, value))} entries={entries} />);
}

export function OneInput({ of, value, set, entries = [] }: { of: KindInput; value: Value | undefined; set: (value: Value | undefined) => void; entries?: ArtifactEntry[] }) {
  const { title, type, values, optional, atLeast, atMost } = of;
  const id = useId();
  /** The owner writes the ID themselves. Then the field stays, because one ID can be the beginning of another. */
  const [writes, setWrites] = useState(false);
  const label = `${title}${optional ? " (optional)" : ""}`;
  // An input can name something that stands in the artifact. Nobody can read its ID, so its words stand here.
  const about = type === "text" && typeof value === "string" ? entries.find((entry) => entry.id === value) : undefined;
  const words = about && <p className="line-clamp-3 border-l-3 border-input pl-3 text-muted-foreground">{about.by && <><Inert text={about.by} />: </>}<Quote text={about.text} /></p>;
  if (about && !writes) {
    const other = () => { setWrites(true); set(undefined); };
    return (
      <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
        <p className="font-semibold">It is about this</p>
        {words}
        <button type="button" className="link min-h-6 justify-self-start text-sm touch:min-h-touch" onClick={other}>{optional ? "Leave this out" : "Name another one"}</button>
      </div>
    );
  }
  if (type === "yes_no") return <Tick checked={value === true} onTick={(yes) => set(yes || !optional ? yes : undefined)}><Inert text={title} /></Tick>;
  if (type === "choice" && values.length <= 5 && values.some((one) => valueSaid(of, one).length > 20)) {
    return (
      <fieldset className="grid gap-1.5">
        <legend className="mb-1.5 font-semibold"><Inert text={label} /></legend>
        <Choices>{values.map((one) => <Choice key={one} group={id} checked={value === one} onChoose={() => set(one)} title={<Inert text={valueSaid(of, one)} />} />)}</Choices>
      </fieldset>
    );
  }
  if (type === "choice" && values.length <= 5) {
    return (
      <div className="grid justify-items-start gap-1.5">
        <span id={id} className="font-semibold"><Inert text={label} /></span>
        <Segmented aria-labelledby={id} options={Object.fromEntries(values.map((one) => [one, valueSaid(of, one)]))} value={String(value ?? "")} onValueChange={set} />
      </div>
    );
  }
  if (type === "choice") {
    return (
      <Field label={label}>{(ids) => (
        <select {...ids} value={String(value ?? "")} onChange={(e) => set(e.target.value || undefined)}>
          <option value="">Choose…</option>
          {values.map((one) => <option key={one} value={one}>{valueSaid(of, one)}</option>)}
        </select>
      )}</Field>
    );
  }
  if (type === "number") {
    const ends = typeof atLeast === "number" && typeof atMost === "number";
    const number = (text: string) => set(text === "" || !Number.isFinite(Number(text)) ? undefined : Number(text));
    return (
      <Field label={label} hint={ends ? `From ${atLeast} to ${atMost}` : undefined}>{(ids) => (
        <span className="flex items-center gap-3">
          {ends && <input type="range" aria-label={`${title}, as a slider`} min={atLeast} max={atMost} value={typeof value === "number" ? value : atLeast} onChange={(e) => number(e.target.value)} className="min-h-touch min-w-0 flex-1 cursor-pointer border-0 bg-transparent p-0 accent-primary" />}
          <Input {...ids} type="number" inputMode="numeric" min={typeof atLeast === "number" ? atLeast : undefined} max={typeof atMost === "number" ? atMost : undefined} value={typeof value === "number" ? value : ""} onChange={(e) => number(e.target.value)} className={ends ? "w-22 shrink-0" : ""} />
        </span>
      )}</Field>
    );
  }
  const field = <Field label={label}>{(ids) => type === "long_text" || String(value ?? "").includes("\n")
    ? <Textarea {...ids} rows={4} value={String(value ?? "")} onChange={(e) => set(e.target.value || undefined)} />
    : <Input {...ids} value={String(value ?? "")} onChange={(e) => { setWrites(true); set(e.target.value || undefined); }} />}</Field>;
  // Always inside the same box, or the field would lose the cursor when the words come.
  return <div className="grid grid-cols-[minmax(0,1fr)] gap-1.5">{field}{words}</div>;
}

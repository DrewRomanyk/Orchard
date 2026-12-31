import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import * as paths from "../api/paths.ts";
import type { Read } from "../api/host.ts";
import type { AgentStep, AgentTodo, LogLine } from "../api/types.ts";
import { Button } from "../components/button.tsx";
import { Check, Terminal } from "../components/icons.tsx";
import { Glyph } from "../frame/Glyph.tsx";
import { Patch } from "../screens/Files.tsx";
import { Code, Doc, Inert, OneName } from "../text/Text.tsx";
import { useRead } from "../ui/use.ts";
import { count, took } from "../ui/words.ts";
import { chunked, type Chunk } from "./chunks.ts";
import { cardOf, dataOf } from "./Data.tsx";
import { patchOf } from "./data.ts";
import { Fold } from "./Fold.tsx";
import { Time } from "./Time.tsx";
import { whatScrolls } from "./follow.ts";
import { inShort, newestFrom, within, type Did, type Shown, type StepDid } from "./steps.ts";

/** Words of an agent, as one reads them. */
export const Words = ({ text }: { text: string }) => <div className="text-lg leading-relaxed [&_.doc]:max-w-none"><Doc text={text} top={3} card={cardOf} /></div>;

/** One message of an agent. */
export const Message = ({ text, at }: { text: string; at: string }) => <div className="grid grid-cols-[minmax(0,1fr)] gap-0.5 py-1.5"><Words text={text} /><Time at={at} /></div>;

const LONG = 100_000;

/** What a program printed or a tool answered, in a box that scrolls. */
function Printed({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  const shown = all ? text : text.slice(0, LONG);
  return (
    <>
      <Code label="output" text={shown} />
      {shown.length < text.length && <Button variant="outline" size="sm" className="justify-self-start" onClick={() => setAll(true)}>Show the other {count(text.length - shown.length, "character")}</Button>}
    </>
  );
}

function Plan({ all }: { all: AgentTodo[] }) {
  return (
    <ul className="grid list-none gap-1 rounded-md border border-border px-3 py-2 text-base">
      {all.map(({ text, state }, i) => (
        <li key={i} className="flex items-start gap-2">
          <span className="mt-0.5 shrink-0">{state === "done" ? <Check className="size-4 text-done" /> : state === "running" ? <Glyph state="working" /> : <Glyph state="waiting" />}</span>
          <span className={state === "done" ? "text-muted-foreground" : undefined}><span className="sr-only">{state === "done" ? "Done: " : state === "running" ? "Now: " : state === "failed" ? "Failed: " : "Not begun: "}</span><Inert text={text} /></span>
        </li>
      ))}
    </ul>
  );
}

/** The command itself, without the shell that a tool starts it in. */
const command = (text: string) => /^\S*\/(?:ba|z)?sh -l?c (['"])([\s\S]*)\1$/.exec(text)?.[2] ?? text;

const VERBS: Partial<Record<AgentStep["does"], [now: string, done: string]>> = {
  command: ["Running", "Ran"], read: ["Reading", "Read"], edit: ["Changing", "Changed"], search: ["Searching", "Searched"], call: ["Calling", "Called"], helper: ["Helper:", "Helper:"], thought: ["Thought", "Thought"], other: ["Using", "Used"],
};

/** What a closed line says about a step. */
export function titleOf({ text, step }: StepDid, live: boolean): ReactNode {
  const verb = VERBS[step.does]?.[live && step.state === "running" ? 0 : 1];
  const files = step.edits ?? [];
  const name = step.does === "plan" ? <>Plan{step.plan && `, ${step.plan.filter(({ state }) => state === "done").length} of ${step.plan.length} done`}</>
    : step.does === "edit" && files.length > 1 ? count(files.length, "file")
    : <span className={step.does === "command" || step.does === "edit" ? "font-mono text-xs" : undefined}><OneName text={(step.does === "command" ? command(text) : step.does === "read" ? text.replace(/^[a-z_]+ (?=\S)/, "") : text).split("\n", 1)[0]!} /></span>;
  return <span className="min-w-0 truncate [&_.inert]:whitespace-nowrap">{verb && `${verb} `}{name}</span>;
}

function Standing({ did: { step, at, until }, live }: { did: StepDid; live: boolean }) {
  const lasted = Date.parse(until) - Date.parse(at);
  if (step.state === "failed") return <span className="text-destructive">{step.code === undefined ? "failed" : `failed with ${step.code}`}</span>;
  if (step.state === "running") return live ? <span className="flex text-working"><Glyph state="working" /><span className="sr-only">at work</span></span> : "no end seen";
  return lasted >= 1000 ? took(lasted) : null;
}

interface In { log: Read<LogLine[]>; live: boolean; of: (did: Did) => Did[] }

function StepLine({ did, ...place }: { did: StepDid } & In) {
  return (
    <Fold title={<>{did.step.background && <Terminal className="size-4 shrink-0" />}{titleOf(did, place.live)}</>} at={<Standing did={did} live={place.live} />}>
      {() => <Opened did={did} {...place} />}
    </Fold>
  );
}

/** Long texts of a step are not in the list, so they are read once it is open. */
export function Opened({ did, ...place }: { did: StepDid } & In) {
  const [first, last] = [did.whole[0], did.whole.length > 1 ? did.whole.at(-1) : undefined];
  const all = [first, last].map((n) => (n === undefined ? undefined : paths.read.step(place.log, n)));
  const [begin, end] = [useRead(all[0]), useRead(all[1])];
  const waits = [begin, end].some(({ value }, i) => all[i] !== undefined && value === undefined);
  const refusal = begin.refusal ?? end.refusal;
  const { state } = did.step;
  const step: AgentStep = { ...did.step, ...begin.value, ...end.value, state };
  const inside = place.of(did);
  return (
    <>
      <Step text={did.text} step={step} />
      {inside.length > 0 && <Dids all={inside} {...place} />}
      {waits && <p className="text-sm text-muted-foreground">{refusal ? <Inert text={refusal.message} /> : "Loading the whole of it…"}</p>}
      {step.cut && <p className="text-sm text-muted-foreground">This was too much for the log, so a part is missing.</p>}
      {(step.given ?? step.got) !== undefined && step.does !== "thought" && (
        <Fold title="Raw data">{() => <>{step.given !== undefined && <Code label="given" text={step.given} />}{step.got !== undefined && <Code label="came back" text={step.got} />}</>}</Fold>
      )}
    </>
  );
}

/** Draws what is known about it. The raw texts below have everything. */
function Step({ text, step: { does, given, got, edits = [], plan } }: { text: string; step: AgentStep }) {
  const answer = got !== undefined && (dataOf(got) ?? <Printed text={got} />);
  if (does === "command") return <><Code label="command" text={command(text)} />{answer}</>;
  if (does === "plan" && plan) return <Plan all={plan} />;
  if (does === "thought") return <Words text={got ?? text} />;
  if (does === "helper") return <>{given !== undefined && (dataOf(given) ?? <Words text={given} />)}{got !== undefined && <Words text={got} />}</>;
  if (does === "edit") {
    return (
      <>
        {edits.map(({ path, was, now }, i) => (
          <div key={i} className="overflow-clip rounded-md border border-border">
            <p className="px-3 py-1.5 font-mono text-xs"><OneName text={path} /></p>
            {(was ?? now) !== undefined && <Patch text={patchOf(was, now)} path={path} />}
          </div>
        ))}
        {got !== undefined && <Printed text={got} />}
      </>
    );
  }
  return <>{given !== undefined && (dataOf(given) ?? <Code label="given" text={given} />)}{answer}{given === undefined && got === undefined && <Code text={text} />}</>;
}

/** Everything in a run, in order. Of thousands only what is near the screen is drawn. */
const Dids = ({ all, ...place }: { all: Did[] } & In) => <Lines shown={useMemo(() => inShort(all), [all])} {...place} />;

function Lines({ shown, bare = false, ...place }: { shown: Shown[]; bare?: boolean } & In) {
  const line = (did: Did) => (did.kind === "step" ? <StepLine did={did} {...place} />
        : did.kind === "said" ? <Message text={did.text} at={did.at} />
        : <p className={`py-1 text-sm ${did.kind === "problem" ? "text-destructive" : "text-muted-foreground"}`}><Inert text={did.text} /></p>);
  return (
    <Chunks all={shown} keyOf={keyOf} tall="h-[100rem]" className={bare ? undefined : "border-l border-border pl-3"}>
      {(did) => (did.kind === "own" ? <Fold title={did.text}>{() => did.all.map((one) => <div key={one.key}>{line(one)}</div>)}</Fold> : line(did))}
    </Chunks>
  );
}
const keyOf = ({ key }: Shown) => key;

/**
 * The same, with what a helper did inside that helper. `newest` shows only the last steps, with a tap to the earlier ones. While
 * more comes in, what the owner is at stays: from their first tap or key in it on, nothing goes from sight, and `hold` hears of it.
 */
export function Work({ all, log, live, bare, newest, hold }: { all: Did[]; log: Read<LogLine[]>; live: boolean; bare: boolean; newest: boolean; hold: () => void }) {
  const { top, of } = useMemo(() => within(all), [all]);
  const lines = useMemo(() => inShort(top), [top]);
  const [everything, show] = useState(false);
  const [held, keep] = useState<string>();
  const first = held !== undefined ? Math.max(0, lines.findIndex(({ key }) => key === held)) : newest ? newestFrom(lines.length) : 0;
  const stays = () => { if (held === undefined && lines[first]) keep(lines[first].key); hold(); };
  return (
    <div onClickCapture={stays} onFocusCapture={stays}>
      {first > 0 && <Button variant="ghost" size="sm" className="ml-3.5 font-normal text-muted-foreground" aria-expanded={everything} onClick={() => show(!everything)}>{everything ? "Hide" : "Show"} {count(first, "earlier step")}</Button>}
      <Lines shown={everything ? lines : lines.slice(first)} bare={bare} log={log} live={live} of={of} />
    </div>
  );
}
const EACH = 50;

/** `tall` is about the height of so many rows, for those that are not drawn yet. */
export function Chunks<T>({ all, keyOf, tall, className, children }: { all: T[]; keyOf: (one: T) => string; tall: string; className?: string | undefined; children: (one: T) => ReactNode }) {
  const [chunks, keep] = useState<Chunk[]>([]);
  const keys = all.map(keyOf);
  const next = chunks.flatMap((one) => one.keys).join() === keys.join() ? chunks : chunked(chunks, keys, EACH);
  if (next !== chunks) keep(next);
  const byKey = new Map(all.map((one, i) => [keys[i]!, one]));
  return (
    <div className={className}>
      {next.map((chunk, i) => (
        <Near key={chunk.id} tall={tall} drawn={all.length <= 2 * EACH || i === next.length - 1}>
          {() => chunk.keys.map((key) => <div key={key} data-row={key}>{children(byKey.get(key)!)}</div>)}
        </Near>
      ))}
    </div>
  );
}

/** Draws its rows for good once they are near the screen. What one looks at stays where it is. */
function Near({ tall, drawn, children }: { tall: string; drawn: boolean; children: () => ReactNode }) {
  const [near, come] = useState(drawn);
  const box = useRef<HTMLDivElement>(null);
  const was = useRef<{ top: number; height: number }>(undefined);
  // It ends in the step that takes the box away. An effect ends later, and the browser can say in between that the box came near.
  useLayoutEffect(() => {
    if (near) return undefined;
    const look = new IntersectionObserver((seen) => {
      if (!seen.some((one) => one.isIntersecting)) return;
      const { top, height } = box.current!.getBoundingClientRect();
      was.current = { top, height };
      come(true);
    }, { rootMargin: "1200px" });
    look.observe(box.current!);
    return () => look.disconnect();
  }, [near]);
  useLayoutEffect(() => {
    const before = was.current;
    was.current = undefined;
    if (before && before.top < 0) whatScrolls(box.current!).scrollBy(0, box.current!.getBoundingClientRect().height - before.height);
  }, [near]);
  return <div ref={box} className={near ? undefined : tall}>{near && children()}</div>;
}

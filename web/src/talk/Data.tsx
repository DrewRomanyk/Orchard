import { useState, type ReactNode } from "react";
import { cn } from "cn";
import { Button } from "../components/button.tsx";
import { Code, Inert, TABLE } from "../text/Text.tsx";
import { valueIn, type Value } from "./data.ts";
import { Fold } from "./Fold.tsx";

const ROWS = 100;
/** Deeper than this, a card inside a card helps nobody. */
const DEEPEST = 3;

function Cell({ value, depth }: { value: Value | undefined; depth: number }): ReactNode {
  if (!value) return null;
  if (value.kind === "plain") return value.value === null ? <span className="text-muted-foreground">none</span> : <Inert text={String(value.value)} />;
  if (value.kind !== "table" && !value.all.length) return <span className="text-muted-foreground">empty</span>;
  return <Card value={value} depth={depth + 1} />;
}

function Card({ value, depth }: { value: Exclude<Value, { kind: "plain" }>; depth: number }) {
  const [all, setAll] = useState(false);
  const rows = value.kind === "table" ? value.rows : value.all;
  const shown = all ? rows : rows.slice(0, ROWS);
  if (depth > DEEPEST) return <Inert text={textOf(value)} />;
  return (
    <div className={cn("overflow-x-auto", depth === 0 ? "rounded-md border border-border" : "[&_td:first-child]:pl-0 [&_tr:first-child>td]:border-t-0")}>
      <table className={cn(TABLE, value.kind !== "table" && "[&_tr:first-child>:is(td,th)]:border-t-0")}>
        {value.kind === "table" && <thead><tr>{value.names.map((name) => <th key={name} scope="col"><Inert text={name} /></th>)}</tr></thead>}
        <tbody>
          {value.kind === "table" ? (shown as typeof value.rows).map((row, i) => <tr key={i}>{row.map((cell, n) => <td key={n}><Cell value={cell} depth={depth} /></td>)}</tr>)
            : value.kind === "pairs" ? (shown as typeof value.all).map(([name, one], i) => <tr key={i}><th scope="row" className="w-px border-t border-border align-top [&_.inert]:whitespace-nowrap"><Inert text={name} /></th><td><Cell value={one} depth={depth} /></td></tr>)
            : (shown as typeof value.all).map((one, i) => <tr key={i}><td><Cell value={one} depth={depth} /></td></tr>)}
        </tbody>
      </table>
      {shown.length < rows.length && <Button variant="ghost" size="sm" onClick={() => setAll(true)}>Show all {rows.length}</Button>}
    </div>
  );
}

const textOf = (value: Value): string => JSON.stringify(json(value));
function json(value: Value): unknown {
  if (value.kind === "plain") return value.value;
  if (value.kind === "list") return value.all.map(json);
  if (value.kind === "pairs") return Object.fromEntries(value.all.map(([name, one]) => [name, json(one)]));
  return value.rows.map((row) => Object.fromEntries(row.flatMap((one, i) => (one ? [[value.names[i]!, json(one)]] : []))));
}

/** The card for a text that holds data. Nothing for any other text. */
export function dataOf(text: string): ReactNode {
  const value = valueIn(text);
  return value && value.kind !== "plain" ? <Card value={value} depth={0} /> : undefined;
}

/** The same, with the text as it came below it. */
export function cardOf(text: string): ReactNode {
  const card = dataOf(text);
  return card ? (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
      {card}
      <Fold title="Raw data">{() => <Code text={text} />}</Fold>
    </div>
  ) : undefined;
}

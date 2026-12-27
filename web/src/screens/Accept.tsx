import type { ReactNode } from "react";
import type { Check, SeenCheck } from "../api/types.ts";
import { Inert } from "../text/Text.tsx";
import { same, useConfirmed, type Shown } from "../ui/shown.ts";
import { focusOn } from "../ui/use.ts";
import { checkWord, list } from "../ui/words.ts";
import { Wrong } from "./Wrong.tsx";

// The yes to a result, on its own page and in a row of Home.

/** Which checks do not support a result, by their names. */
export function doubt(checks: Check[]): string | undefined {
  const named = (states: Check["state"][]) => checks.filter((c) => states.includes(c.state)).map((c) => c.name);
  const parts = [
    [named(["fail"]), "failed"],
    [named(["running"]), "still running"],
    [named(["waiting", "cancelled", "skipped", "unknown"]), "without a result"],
  ] as const;
  const said = parts.filter(([names]) => names.length).map(([names, word]) => `${list(names)} ${word}`);
  return said.length ? list(said) : undefined;
}

type States = SeenCheck[];

export function checksChanged(was: States, now: States): string {
  const names = [...new Set([...was, ...now].map((c) => c.name))];
  const find = (checks: States, name: string) => checks.find((c) => c.name === name);
  const word = (check: States[number] | undefined) => (check ? checkWord[check.state].toLowerCase() : "not needed");
  return list(names.flatMap((name) => {
    const [a, b] = [find(was, name), find(now, name)];
    return a?.state !== b?.state ? [`${name} (${word(a)}, now ${word(b)})`] : a?.attempt !== b?.attempt ? [`${name} (ran again, ${word(b)})`] : [];
  })) || "the order of the checks";
}

/** Whether checks only went on or passed. One that still waits, now with its number, went on. Any other end is news, and so is a check that ran again. */
export function onlyPassed(was: States, now: States): boolean {
  return was.length === now.length && was.every((a, n) => {
    const b = now[n]!;
    const goesOn = a.state === "waiting" ? b.attempt - a.attempt <= 1 : a.state === "running" && b.attempt === a.attempt;
    return same(a, b) || (a.name === b.name && goesOn && (b.state === "running" || b.state === "pass" || b.state === a.state));
  });
}

/**
 * What the tap says and does. If the checks do not support the result, or there is something `else` to read first, it only
 * asks, and `asked` is the question. The second tap counts for exactly what was on screen at the first one.
 */
export function useAccept<T extends { checks: States }>({ id, shown, checks, label, accept, brief = false, else: rest }: {
  id: string;
  shown: Shown<T>;
  checks: Check[];
  label: string;
  accept: (was: T, more?: { despiteChecks: true }) => void;
  /** The first button only says that it asks, because how the checks ended stands right beside it. */
  brief?: boolean;
  else?: ReactNode;
}) {
  const [confirmed, confirm] = useConfirmed(shown);
  const problem = doubt(checks);
  const leave = () => confirm(false);
  if (confirmed && (problem || rest)) {
    return {
      leave,
      asked: (
        <div id={id} tabIndex={-1} className="grid grid-cols-[minmax(0,1fr)] gap-1">
          {problem && <p><b>The checks do not support this commit.</b> {checks.some(({ state }) => state === "fail") ? <Wrong><Inert text={problem} /></Wrong> : <Inert text={problem} />}. If you accept it anyway, that stays on record.</p>}
          {rest}
        </div>
      ),
      act: { look: problem ? "stop" as const : "plain" as const, children: problem ? `${label} despite the checks` : `${label} anyway`, onAct: (was: T) => accept(was, problem ? { despiteChecks: true } : undefined) },
    };
  }
  return {
    leave,
    asked: undefined,
    act: {
      children: label + (!brief && checks.some((c) => c.state === "fail") ? " despite the checks…" : problem || rest ? "…" : ""),
      onAct: (was: T) => {
        if (!rest && was.checks.every((c) => c.state === "pass")) return accept(was);
        confirm(true);
        focusOn(id);
      },
    },
  };
}

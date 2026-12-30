import { useCallback, useState } from "react";
import { same } from "../api/host.ts";
import { useNews, useRenewing } from "./use.ts";

/**
 * How to name each fact when it changes, or how to say what it was and what it is now. It says nothing
 * about a change that the owner was waiting for and that takes nothing from what they read.
 */
export type Names<T> = { [K in keyof T]-?: string | ((was: T[K], now: T[K]) => string | undefined) };

/** What the owner is deciding about, frozen as they read it. */
export interface Shown<T> {
  /** The facts they read. Only these may be sent. Absent until everything has loaded. */
  facts: T | undefined;
  /** What has changed since, in words. While there is any, the action is withdrawn. */
  changed: string[];
  /** Goes up with every change, so that a confirmation can belong to one state only. */
  round: number;
  /** The owner read the change of this round. An older round counts for nothing. */
  read: (round: number) => void;
}

interface Held<T> {
  facts: T;
  latest: T;
  changed: string[];
  round: number;
  /** Only while nobody begins to read: the number of `useNews` when this stood there. */
  news?: number;
  /** What `began` was then. Whoever takes it partly from what stands there would otherwise hide what somebody else changed. */
  began?: T | undefined;
}

/** What was confirmed before there was anything to read counts for nothing. */
const UNREAD = -1;

export { same };

/**
 * The rule behind every button that asks the Host for something: what the owner read is what gets
 * sent. `now` holds everything on screen that the decision rests on. If any of it changes, the
 * button stops working until the owner says they read the change, however the tap was made and
 * wherever it was at that moment. A change that is undone still counts as one.
 *
 * The only exception is a change that `names` says nothing about. It is then what they read.
 *
 * What the owner saved themselves is no news to them. So nobody begins to read right after it, while the page can
 * still show what was there before. Whoever had begun already is told, because more than that can come with it. And
 * so is everybody of what somebody else changes meanwhile, because the words that it takes away could be read already.
 *
 * `began` is what the owner read when they began, if that was before this was on the page.
 */
export function useShown<T extends object>(now: T | undefined, names: Names<T>, began?: T): Shown<T> {
  const [held, hold] = useState<Held<T>>();
  const [renewing, news] = [useRenewing(), useNews()];
  const waits = renewing && Object.keys(names).length > 0;
  let next = held;
  if (now && (!held || (held.news !== undefined && (held.news === news || same(held.latest, now))))) {
    const facts = waits ? now : (began ?? now);
    if (!held || held.news !== (waits ? news : undefined) || !same(held.latest, facts) || (waits && !same(held.began, began))) next = { facts, latest: facts, changed: [], round: 0, ...(waits && { news, began }) };
  } else if (now && held && !same(held.latest, now)) {
    const facts = held.began ?? held.facts;
    const changed = (Object.keys(names) as (keyof T)[])
      .filter((key) => !same(facts[key], now[key]))
      .flatMap((key) => {
        const name = names[key];
        return (typeof name === "string" ? name : name(facts[key], now[key])) ?? [];
      });
    if (!changed.length && !held.changed.length && (held.news !== undefined || !same(facts, now))) next = { ...held, facts: now, latest: now, ...(held.news !== undefined && { news, began }) };
    // Two facts can have the same name for one change.
    else next = { facts, latest: now, changed: changed.length ? [...new Set(changed)] : held.changed, round: held.round + 1 };
  }
  if (next !== held) hold(next);
  const read = useCallback((round: number) => {
    hold((h) => (h && h.round === round ? { ...h, facts: h.latest, changed: [] } : h));
  }, []);
  const begun = next?.news === undefined ? next : undefined;
  return { facts: now && begun?.facts, changed: begun?.changed ?? [], round: begun?.round ?? UNREAD, read };
}

/** For a button whose whole meaning is what the owner typed. */
export const useNothingShown = () => useShown({}, {});

/** A confirmation, such as "I looked at it". It ends with the state it was given for. */
export function useConfirmed(shown: Shown<object>): [boolean, (yes: boolean) => void] {
  const [round, set] = useState<number>();
  return [round === shown.round && !shown.changed.length, (yes) => set(yes ? shown.round : undefined)];
}

/** One tap that rests on two things, each of which loads and changes on its own. */
export function both<A extends object, B extends object>(a: Shown<A>, b: Shown<B>): Shown<A & B> {
  return {
    facts: a.facts && b.facts && { ...a.facts, ...b.facts },
    changed: [...a.changed, ...b.changed],
    round: a.round + b.round,
    // Both only go up, so the same sum is the same round of each.
    read: (round) => { if (round === a.round + b.round) { a.read(a.round); b.read(b.round); } },
  };
}

// Guards tap: only what the owner read can be sent
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createElement, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ViteDevServer } from "vite";
import { Host } from "../../src/api/host.ts";
import type { Names, Shown } from "../../src/ui/shown.ts";
import { pageLoader } from "./page.ts";
import { tab } from "./tab.ts";

let vite: ViteDevServer;
before(async () => {
  vite = await pageLoader();
});
after(() => vite.close());

/** What a button knows after each of these stood on the page, one after the other. */
const reads = <T extends object>(names: Names<T>, ...stood: T[]) => readsWhile(names, ...stood.map((now) => ({ now })));

/** The same, and whether the page was then still loading after a change of the owner's, and how much came from somebody else. */
async function readsWhile<T extends object>(names: Names<T>, ...stood: { now: T; renewing?: boolean; news?: number; began?: T }[]): Promise<Shown<T>[]> {
  const { useShown } = (await vite.ssrLoadModule("/src/ui/shown.ts")) as typeof import("../../src/ui/shown.ts");
  const { HostContext } = (await vite.ssrLoadModule("/src/ui/use.ts")) as typeof import("../../src/ui/use.ts");
  const knew: Shown<T>[] = [];
  const host = new Host({ tabs: tab() });
  let drawn = 0;
  host.isRenewing = () => stood[drawn]!.renewing ?? false;
  host.news = () => stood[drawn]!.news ?? 0;
  function Button() {
    const [at, go] = useState(0);
    drawn = at;
    const { now, began } = stood[at]!;
    knew[at] = began ? useShown(now, names, began) : useShown(now, names);
    // A change while it is drawn draws it again at once, with all that it remembers.
    if (at + 1 < stood.length) go(at + 1);
    return null;
  }
  renderToStaticMarkup(createElement(HostContext, { value: host }, createElement(Button)));
  assert.equal(knew.length, stood.length);
  return knew;
}

const result = { commit: "a1", checks: "passed" };

test("only what the owner read can be sent, and a change withdraws the button", async () => {
  const names = { commit: "the result", checks: "a check" };
  const [first, then, back] = await reads(names, result, { ...result, commit: "b2" }, result);
  assert.deepEqual([first!.facts, first!.changed], [result, []]);
  assert.deepEqual([then!.facts, then!.changed], [result, ["the result"]]);
  assert.ok(then!.round > first!.round, "what was confirmed before counts for nothing");
  assert.deepEqual([back!.facts, back!.changed], [result, ["the result"]], "a change that is undone is one too");
});

test("a change that takes nothing from what the owner read is then what they read", async () => {
  const names: Names<typeof result> = { commit: "the result", checks: (_, now) => (now === "passed" ? undefined : "a check") };
  const [first, then] = await reads(names, { ...result, checks: "running" }, result);
  assert.deepEqual([then!.facts, then!.changed, then!.round], [result, [], first!.round]);
});

test("what the owner changed themselves is no news, and what somebody else changed before the page had it all is", async () => {
  const names = { commit: "the result", checks: "a check" };
  const [old, late] = [{ ...result, commit: "a0" }, { ...result, commit: "b2" }];
  const [before, own, all] = await readsWhile(names, { now: old, renewing: true }, { now: result, renewing: true }, { now: result });
  assert.deepEqual([before!.facts, own!.facts, own!.changed], [undefined, undefined, []]);
  assert.deepEqual([all!.facts, all!.changed], [result, []]);

  const [read, told, then] = await readsWhile(names, { now: result, renewing: true }, { now: late, renewing: true, news: 1 }, { now: late, news: 1 });
  assert.deepEqual([read!.facts, read!.changed], [undefined, []]);
  assert.deepEqual([told!.facts, told!.changed], [result, ["the result"]]);
  assert.deepEqual([then!.facts, then!.changed, then!.round], [result, ["the result"], told!.round]);

  // What came was about something else, and only then the owner's own change arrived here.
  const [, , last] = await readsWhile(names, { now: old, renewing: true }, { now: old, renewing: true, news: 1 }, { now: result, news: 1 });
  assert.deepEqual([last!.facts, last!.changed], [result, []]);
});

test("whoever began before this was on the page is told what is different, also right after a change of their own", async () => {
  const names = { commit: "the result", checks: "a check" };
  const began = { ...result, commit: "a0" };
  const [first, then] = await readsWhile(names, { now: result, began, renewing: true }, { now: result, began });
  assert.deepEqual([first!.facts, first!.changed], [undefined, []]);
  assert.deepEqual([then!.facts, then!.changed], [began, ["the result"]]);

  const late = { ...result, checks: "failed" };
  const [, told] = await readsWhile(names, { now: result, began, renewing: true }, { now: late, began, renewing: true, news: 1 });
  assert.deepEqual([told!.facts, told!.changed], [began, ["the result", "a check"]], "all of it, not only what came last");
  const [, back, done] = await readsWhile(names, { now: result, began, renewing: true }, { now: began, began, renewing: true, news: 1 }, { now: began, began, news: 1 });
  assert.deepEqual([back!.facts, back!.changed], [undefined, []], "it is as they read it, but not everything has loaded");
  assert.deepEqual([done!.facts, done!.changed], [began, []]);

  // An approval takes all but the revision from what stands there.
  const partly = (now: typeof result) => ({ ...now, commit: "a0" });
  const [, both] = await readsWhile(names, { now: result, began: partly(result), renewing: true }, { now: late, began: partly(late), renewing: true, news: 1 });
  assert.deepEqual([both!.facts, both!.changed], [partly(result), ["the result", "a check"]]);
  const [, , own] = await readsWhile(names, { now: result, began: partly(result), renewing: true }, { now: late, began: partly(late), renewing: true }, { now: late, began: partly(late) });
  assert.deepEqual(own!.changed, ["the result"], "their own change is no news");
  const [, ended] = await readsWhile(names, { now: { ...result, commit: "a0" }, renewing: true }, { now: late, began: partly(late), renewing: true, news: 1 });
  assert.deepEqual(ended!.changed, ["the result", "a check"], "also if it begins only then");
  const [, , since] = await readsWhile(names, { now: result, renewing: true }, { now: result, began: partly(result), renewing: true }, { now: late, began: partly(late), renewing: true, news: 1 });
  assert.deepEqual(since!.changed, ["the result", "a check"], "and if it began while nothing else was different");
});

test("one tap on two things is off while either changed, and reading counts only for what stood there of both", async () => {
  const { both } = (await vite.ssrLoadModule("/src/ui/shown.ts")) as typeof import("../../src/ui/shown.ts");
  const read: string[] = [];
  const of = <T extends object>(name: string, facts: T | undefined, changed: string[], round: number): Shown<T> => ({ facts, changed, round, read: (at) => void read.push(`${name} ${at}`) });
  const [a, b] = [of("result", { commit: "a1" }, [], 2), of("sending", { title: "T" }, ["the title"], 5)];
  assert.deepEqual([both(a, b).facts, both(a, b).changed], [{ commit: "a1", title: "T" }, ["the title"]]);
  both(a, b).read(6);
  assert.deepEqual(read, [], "more changed since");
  both(a, b).read(both(a, b).round);
  assert.deepEqual(read, ["result 2", "sending 5"]);
  assert.equal(both(a, of("sending", undefined, [], -1)).facts, undefined, "the one has not loaded");
});

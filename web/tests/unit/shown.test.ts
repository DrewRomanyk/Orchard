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
async function reads<T extends object>(names: Names<T>, ...stood: T[]): Promise<Shown<T>[]> {
  const { useShown } = (await vite.ssrLoadModule("/src/ui/shown.ts")) as typeof import("../../src/ui/shown.ts");
  const { HostContext } = (await vite.ssrLoadModule("/src/ui/use.ts")) as typeof import("../../src/ui/use.ts");
  const knew: Shown<T>[] = [];
  function Button() {
    const [at, go] = useState(0);
    knew[at] = useShown(stood[at], names);
    // A change while it is drawn draws it again at once, with all that it remembers.
    if (at + 1 < stood.length) go(at + 1);
    return null;
  }
  renderToStaticMarkup(createElement(HostContext, { value: new Host({ tabs: tab() }) }, createElement(Button)));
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

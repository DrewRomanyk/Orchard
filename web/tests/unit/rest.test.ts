import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { eventReader } from "../../src/api/events.ts";
import * as paths from "../../src/api/paths.ts";
import { compare, condense } from "../../src/ui/lines.ts";
import { href, parse } from "../../src/ui/route.ts";
import { splitCommand } from "../../src/ui/words.ts";

test("events are read the same however the bytes are cut", () => {
  const stream = ': hello\r\n\r\nid: 1\r\ndata: {"a":1}\r\n\r\nevent: x\nid: 2\ndata: one\ndata: two\n\nid: 3\ndata: cut off';
  const expected = [{ id: "1", data: '{"a":1}' }, { name: "x", id: "2", data: "one\ntwo" }];
  for (let size = 1; size <= stream.length; size++) {
    const read = eventReader();
    const got = [];
    for (let i = 0; i < stream.length; i += size) got.push(...read(stream.slice(i, i + size)));
    assert.deepEqual(got, expected, `pieces of ${size}`);
  }
});

test("a comparison rebuilds both texts", () => {
  const words = ["a", "b", "c", "", "d"];
  const text = (seed: number) => Array.from({ length: 12 }, (_, i) => words[(seed * (i + 3) * 7 + i) % 5]).join("\n");
  for (let s = 0; s < 40; s++) {
    const [before, after] = [text(s), text(s * 3 + 1)];
    const lines = compare(before, after);
    assert.equal(lines.filter((l) => l.kind !== "added").map((l) => l.text).join("\n"), before);
    assert.equal(lines.filter((l) => l.kind !== "removed").map((l) => l.text).join("\n"), after);
  }
  const [long, other] = [Array.from({ length: 150_000 }, (_, i) => `a${i}`).join("\n"), Array.from({ length: 150_000 }, (_, i) => `b${i}`).join("\n")];
  const started = performance.now();
  assert.equal(condense(compare(long, other)).length, 300_000);
  assert.ok(performance.now() - started < 1500);
});

test("a condensed comparison keeps the heading above a change", () => {
  const before = ["# Top", "## Acceptance", ..."123456789".split("")].join("\n");
  const rows = condense(compare(before, before.replace("8", "eight")), 1);
  const shown = rows.map((r) => (r.kind === "gap" ? `(${r.lines})` : r.line.text));
  assert.deepEqual(shown, ["(1)", "## Acceptance", "(6)", "7", "8", "eight", "9"]);
});

test("a command becomes a program and its arguments", () => {
  assert.deepEqual(splitCommand(`cargo test  --name "two words" '' a'b c'd`), ["cargo", "test", "--name", "two words", "", "ab cd"]);
  assert.deepEqual(splitCommand("a && b"), ["a", "&&", "b"], "a shell sign is an ordinary word");
  assert.deepEqual(splitCommand("  "), []);
});

test("addresses survive odd IDs and cannot leave their place", () => {
  const route = parse(href(["tasks", "a/b?c#d"], { phase: "x&y=z" }));
  assert.deepEqual(route.path, ["tasks", "a/b?c#d"]);
  assert.equal(route.params.get("phase"), "x&y=z");
  assert.deepEqual(parse("#/tasks/%").path, ["tasks", "%"]);
  for (const id of ["..", ".", "", "../session"]) {
    const url = new URL(paths.task(id), "http://orchard");
    assert.match(url.pathname, /^\/api\/tasks\/[^/]+$/, id);
  }
});

test("every package has a permissive license", () => {
  const lock = JSON.parse(readFileSync(new URL("../../package-lock.json", import.meta.url), "utf8")) as {
    packages: Record<string, { license?: string }>;
  };
  for (const [name, { license }] of Object.entries(lock.packages)) {
    if (name) assert.match(license ?? "none", /^(MIT|Apache-2\.0|ISC|BSD-[23]-Clause|0BSD)$/, name);
  }
});

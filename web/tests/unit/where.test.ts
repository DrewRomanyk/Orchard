import assert from "node:assert/strict";
import { test } from "node:test";
import { wayComes, whereIs } from "../../src/frame/where.ts";

const work = {
  projects: [{ id: "p", name: "Tide" }], tasks: [{ id: "t", title: "Ring twice", projectId: "p", initiativeId: "i" }, { id: "alone", title: "Rest", projectId: "p" }],
  threads: [{ id: "h", begins: "Why?" }], initiatives: { value: [{ id: "i", name: "Bells", projectId: "p" }] },
} as never;
const names = (path: string, of = work, kinds?: { id: string; title: string }[]) => whereIs(path.split("/"), of, undefined, kinds as never).map(({ name }) => name).join(" / ");

test("the bar on top names the way to each page, and only somebody's own words are drawn as such", () => {
  for (const [path, way] of [
    ["", "Home"], ["answers", "Home / The Lead’s answers"], ["tasks/t", "Tide / Bells"], ["tasks/alone", "Tide"], ["initiatives/i", "Tide / Bells"], ["initiatives/i/change", "Tide / Bells / Change"],
    ["projects/p", "Projects / Tide"], ["projects/p/write", "Projects / Tide / New task"], ["projects/new", "Projects / New project"], ["threads/h/task", "Threads / Why? / Turn into a task"], ["packs", "Settings / Workflows"],
    ["kinds", "Settings / Artifact types"],
    // An address that leads nowhere, or whose name has not loaded, promises no way.
    ["tasks", ""], ["tasks/gone", ""], ["projects/gone/lead", ""], ["projects/p/constructor", "Projects / Tide"], ["constructor", ""], ["nowhere", ""],
  ] as const) assert.equal(names(path), way, path);
  assert.equal(names("tasks/t", { initiatives: {} } as never), "");
  // A task says itself what it is, right below. Its changes are a page of their own.
  const of = (show: string) => whereIs(["tasks", "t"], work, show).map(({ name }) => name).join(" / ");
  assert.deepEqual([of("changes"), of("checks"), of("log"), of("constructor")], ["Tide / Bells / Ring twice / Changes", "Tide / Bells / Ring twice / Checks", "Tide / Bells", "Tide / Bells"]);
  assert.deepEqual(whereIs(["projects", "p", "new"], work).map(({ own }) => own ?? false), [true, false, true]);
  const kindSteps = whereIs(["kinds", "orchard/pull-request"], work, undefined, [{ id: "orchard/pull-request", title: "Pull request" }] as never);
  assert.equal(kindSteps.map(({ name }) => name).join(" / "), "Settings / Artifact types / Pull request");
  assert.deepEqual(kindSteps.map(({ own }) => own ?? false), [true, true, false]);
});

test("a way that is still loading is awaited, and one that nobody will name is not", () => {
  const none = { initiatives: {} } as never;
  assert.deepEqual([undefined, "log", "changes", "checks"].map((show) => wayComes(["tasks", "t"], none, show)), [false, false, true, true]);
  assert.equal(wayComes(["tasks", "t"], work, "changes"), false);
  for (const path of ["initiatives/i", "projects/p", "projects/p/write", "threads/h"]) {
    assert.equal(wayComes(path.split("/"), none), true, path);
    assert.equal(wayComes(path.split("/"), work), false, path);
  }
  for (const path of ["", "work", "projects", "projects/new", "threads/new", "packs", "nowhere/x"]) assert.equal(wayComes(path.split("/"), none), false, path);
  assert.equal(wayComes(["initiatives", "i"], { projects: [], initiatives: { refusal: {} } } as never), false);
});

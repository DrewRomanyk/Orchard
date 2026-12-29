// Guards nothing
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Project, TaskSummary, Thread } from "../../src/api/types.ts";
import { find } from "../../src/frame/find.ts";
import type { State } from "../../src/frame/state.ts";

const projects = [
  { id: "o", name: "Orchard", identity: { key: "ORC" }, earlierKeys: ["OLD", "OO"] }, { id: "k", name: "Café Kalender", identity: { key: "CK" }, earlierKeys: [] },
] as unknown as Project[];
const task = (id: string, title: string, projectId = "o") => ({ id, title, projectId, shortName: `${projectId === "o" ? "ORC" : "CK"}-${id}` }) as TaskSummary;
const tasks = [
  task("1", "Index of all logs"), task("2", "Keep long logs readable"), task("3", "Logs for a year"), task("4", "Zeit für später", "k"), task("5", "予定の変更を知らせる", "k"),
];
const states = new Map<string, State>([["1", "done"], ["2", "question"], ["3", "working"], ["4", "result"], ["5", "waiting"]]);
const names = (query: string, target: string | undefined = "o") =>
  Object.fromEntries(find(query, { projects, tasks, states }, target).map(({ label, hits }) => [label, hits.map((hit) => hit.name)]));

test("without words it shows what needs the owner and what they can start", () => {
  assert.deepEqual(names(""), { "Needs you": ["Keep long logs readable", "Zeit für später"], Start: ["New task", "New project", "New thread"] });
  assert.deepEqual(names("  "), names(""));
  assert.equal(find("", { projects: [] }, "new")[0]!.hits[0]!.to, "#/new", "without a project a task begins a new one");
  assert.deepEqual(find("", {}, undefined), [{ label: "Start", hits: [{ to: "#/new", name: "New project", starts: true }, { to: "#/threads/new", name: "New thread", starts: true }] }]);
});

test("what is most urgent comes first, so the end of a long list cuts off the rest", () => {
  const many = Array.from({ length: 30 }, (_, i) => task(`t${i}`, `Task ${i}`));
  const at = new Map<string, State>(many.map(({ id }, i) => [id, i === 29 ? "question" : i === 28 ? "result" : i % 2 ? "start" : "approve_design"]));
  const [needs] = find("", { projects, tasks: many, states: at }, undefined);
  assert.equal(needs!.label, "Needs you, the first 20 of 30");
  assert.deepEqual(needs!.hits.slice(0, 4).map((hit) => hit.name), ["Task 29", "Task 28", "Task 0", "Task 2"]);
});

test("every word has to fit, in any order, by the project too, and accents make no difference", () => {
  assert.deepEqual(names("logs"), { Tasks: ["Logs for a year", "Keep long logs readable", "Index of all logs"] });
  assert.deepEqual(names("LOGS long"), { Tasks: ["Keep long logs readable"] });
  assert.deepEqual(names("cafe"), { Projects: ["Café Kalender"], Tasks: ["Zeit für später", "予定の変更を知らせる"] });
  assert.deepEqual(names("cafe spater"), { Tasks: ["Zeit für später"] });
  assert.deepEqual(names("変更"), { Tasks: ["予定の変更を知らせる"] });
  assert.deepEqual(names("orchard settings"), { "Settings of projects": ["Settings of Orchard"] });
  assert.deepEqual(names("cafe checks"), { "Settings of projects": ["Settings of Café Kalender"] });
  const leads = (query: string) => find(query, { projects }, undefined).flatMap(({ hits }) => hits.map(({ to }) => to));
  assert.deepEqual([leads("orchard settings"), leads("orchard checks"), leads("orchard branch")].map(([to]) => to?.replace(/^.*\/settings/, "")), ["", "/work", "/work"]);
  assert.deepEqual(names("budget"), { Settings: ["Agents and plans"] });
  assert.deepEqual(names("new task"), { Start: ["New task"] });
  assert.deepEqual(names(".*"), {});
});

test("a thread is found by what it begins with", () => {
  const threads = [{ id: "h1", begins: "Why is the export slow?" }] as Thread[];
  assert.deepEqual(find("slow export", { projects, tasks, states, threads }, "o"), [{ label: "Threads", hits: [{ to: "#/threads/h1", name: "Why is the export slow?" }] }]);
});

test("a long list says how long it is", () => {
  const all = Array.from({ length: 1200 }, (_, i) => task(`t${i}`, `Task ${i}`));
  const [found] = find("task", { projects, tasks: all, states }, undefined);
  assert.equal(found!.label, "Tasks, the first 20 of 1200");
  assert.equal(found!.hits.length, 20);
});

test("who accepts results is found for the project one is in, and for another one by its name", () => {
  const found = (query: string) => find(query, { projects }, "o").find(({ label }) => label === "Who accepts results")?.hits.map((hit) => hit.to);
  assert.deepEqual(found("accept"), ["#/projects/o/accepts"]);
  assert.deepEqual(found("accepts kalender"), ["#/projects/k/accepts"]);
});

test("the Lead is found for the project one is in, and for another one by its name", () => {
  const led = projects.map((project) => ({ ...project, lead: {} })) as Project[];
  const leads = (query: string, target: string) => find(query, { projects: led }, target).find(({ label }) => label === "Leads")?.hits.map((hit) => hit.to);
  assert.deepEqual(leads("write lead", "o"), ["#/projects/o?panel=lead.o"]);
  assert.deepEqual(leads("lead kalender", "o"), ["#/projects/k?panel=lead.k"]);
  assert.equal(find("lead", { projects }, "o").length, 0, "without one there is nothing to write to");
});

test("a task is found by its short name, also with a key that its project had before", () => {
  const twelve = [...tasks, task("12", "Bells")];
  const found = (query: string) => find(query, { projects, tasks: twelve, states }, "o").find(({ label }) => label === "Tasks")?.hits.map((hit) => hit.short);
  for (const query of ["ORC-1", " orc-1 "]) assert.deepEqual(found(query)?.[0], "ORC-1", query);
  assert.deepEqual(found("ORC-1"), ["ORC-1", "ORC-12"], "what goes on from there comes after it");
  assert.deepEqual(found("old-12"), ["ORC-12"]);
  assert.deepEqual(found("CK-4"), ["CK-4"]);
  // It is a name of the other project's keys only.
  for (const query of ["OLD-4", "CK-1", "ORC-99", "OLD-1x"]) assert.equal(found(query), undefined, query);
  assert.deepEqual(names("ck").Projects, ["Café Kalender"]);
});

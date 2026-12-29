// Guards tap: a state that the page does not know is found before a button can rest on it
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { knowsAll, typeAt } from "../../src/api/known.ts";
import { read } from "../../src/api/paths.ts";

const text = (name: string) => readFileSync(new URL(`../../src/api/${name}`, import.meta.url), "utf8");
const samples = (type: string) => JSON.parse(text(`fixtures/host/${type}.json`)) as Record<string, unknown>[];

test("every address that the page reads has the type that the type check knows, except the logs", () => {
  const types = Object.fromEntries([...text("paths.ts").matchAll(/^ {2}(\w+): .* as Read<T\.(\w+)(?:\[\])?>,$/gm)].map(([, name, type]) => [name, type]));
  assert.deepEqual(Object.keys(types), Object.keys(read));
  for (const [name, path] of Object.entries(read)) {
    const at = typeof path === "string" ? path : (path as (...ids: unknown[]) => string)("x/y?z", 2, 1);
    assert.equal(typeAt(at), /^(LogLine|AgentStep)$/.test(types[name]!) ? undefined : types[name], `${name} at ${at}`);
  }
});

test("the page knows every word in the Host's own samples", () => {
  const types = new Set(Object.values(read).map((path) => typeAt(typeof path === "string" ? path : (path as (...ids: unknown[]) => string)("x", "y", 1))));
  let seen = 0;
  for (const type of types) {
    if (type === undefined || !existsSync(new URL(`../../src/api/fixtures/host/${type}.json`, import.meta.url))) continue;
    for (const sample of samples(type)) assert.ok(knowsAll(type, sample), type);
    seen += 1;
  }
  assert.ok(seen > 20, `${seen}`);
});

/** Puts a word that nobody knows at the first place this path leads to, and says whether there is one. */
function strange(value: unknown, [step, ...rest]: string[]): boolean {
  if (Array.isArray(value)) return value.some((one) => strange(one, [step!, ...rest]));
  const at = (value ?? {}) as Record<string, unknown>;
  if (rest.length) return strange(at[step!], rest);
  if (typeof at[step!] !== "string") return false;
  at[step!] = "unheard_of";
  return true;
}

for (const [type, path] of [
  ["Task", "phases.status"], ["Task", "stage"], ["Task", "phaseDetails.status"], ["Task", "requests.state"], ["Task", "phaseDetails.checks.state"],
  ["TaskSummary", "phases.status"], ["Inbox", "items.kind"], ["Initiative", "state"], ["Project", "lead.status"], ["Proposal", "state"], ["Preview", "state"], ["Thread", "status"],
] as const) {
  test(`a word that the page does not know is found in ${type}.${path}`, () => {
    const all = samples(type);
    assert.ok(knowsAll(type, all));
    assert.ok(strange(all, path.split(".")), "no sample has it");
    assert.equal(knowsAll(type, all), false);
  });
}

test("a field that is new, and one that is missing, are no reason to stop", () => {
  const [sample] = samples("Task");
  assert.ok(knowsAll("Task", { ...sample, newer: "anything" }));
  assert.ok(knowsAll("Task", {}));
  assert.ok(knowsAll(undefined, { status: "anything" }));
});

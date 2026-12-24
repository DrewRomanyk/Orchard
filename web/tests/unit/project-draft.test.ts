import assert from "node:assert/strict";
import test from "node:test";
import type { CheckCommand, SettingsShown } from "../../src/api/types.ts";
import { agree, broughtTo, commandOf, isUntouched, nextId, settled, typedOf, unsent, wantedOf, type Draft, type Typed } from "../../src/screens/projectDraft.ts";

const check = (name: string, command: string, loopback?: true): CheckCommand => ({ name, command: command.split(" "), ...(loopback && { loopback }) });
const settings = (...checks: CheckCommand[]): SettingsShown => ({ name: "Bells", base: "main", checks });
const edit = (draft: Draft, name: string, next: Partial<Typed>): Draft => ({ ...draft, checks: draft.checks.map((c) => (c.name === name ? { ...c, ...next } : c)) });
const without = (draft: Draft, name: string): Draft => ({ ...draft, checks: draft.checks.filter((c) => c.name !== name) });
const add = (draft: Draft, name: string, line: string, loopback = false): Draft => ({ ...draft, checks: [...draft.checks, { id: nextId(draft.checks), name, line, loopback }] });

const was = settings(check("Tests", "cargo test", true), check("Lint", "cargo clippy"));

test("a draft never gives back a network that somebody took away", () => {
  const now = settings(check("Tests", "cargo test"), check("Lint", "cargo clippy"));
  for (const draft of [{ ...typedOf(was), name: "Mine" }, edit(typedOf(was), "Tests", { line: "cargo test --locked" }), edit(typedOf(was), "Tests", { name: "All tests" })]) {
    const wanted = wantedOf(broughtTo(draft, now));
    assert.equal(wanted.checks.length, 2);
    assert.ok(wanted.checks.every((c) => !c.loopback), JSON.stringify(wanted));
  }
  // Also if they removed the whole check. The owner's command stays, without the right.
  const gone = settings(check("Lint", "cargo clippy"));
  assert.deepEqual(wantedOf(broughtTo(edit(typedOf(was), "Tests", { line: "cargo test --locked" }), gone)).checks,
    [check("Lint", "cargo clippy"), check("Tests", "cargo test --locked")]);
  // What the owner ticked themselves stays.
  const ticked = edit(typedOf(was), "Lint", { loopback: true });
  assert.deepEqual(wantedOf(broughtTo(ticked, now)).checks, [check("Tests", "cargo test"), check("Lint", "cargo clippy", true)]);
});

test("only what the owner touched is kept, and all else is what is saved now", () => {
  const now: SettingsShown = { name: "Theirs", base: "next", checks: [check("New", "just new"), check("Lint", "cargo clippy --all"), check("Tests", "cargo test", true)] };
  const wanted = (draft: Draft) => wantedOf(broughtTo(draft, now));
  assert.deepEqual(wanted(typedOf(was)), now);
  assert.deepEqual(wanted({ ...typedOf(was), base: "mine" }), { ...now, base: "mine" });
  assert.deepEqual(wanted(without(typedOf(was), "Tests")).checks, now.checks.slice(0, 2), "what the owner removed stays removed");
  assert.deepEqual(wanted(add(typedOf(was), "Ports", "just ports", true)).checks, [...now.checks, check("Ports", "just ports", true)]);
  assert.deepEqual(wanted(add(typedOf(was), "New", "just new")).checks, now.checks, "both added the same one");
  assert.deepEqual(wanted(typedOf(settings(...was.checks, check("Old", "just old")))).checks, now.checks, "what they removed is not brought back");
  const all = broughtTo(add(typedOf(was), "Ports", "just ports"), now).checks.map((c) => c.id);
  assert.equal(new Set(all).size, all.length);
  // Twice in a row, the second time from where the first one ended.
  const again = broughtTo(broughtTo(edit(typedOf(was), "Lint", { line: "just lint" }), now), was);
  assert.deepEqual(wantedOf(again).checks, [check("Tests", "cargo test", true), check("Lint", "just lint")]);
});

test("the owner's own save is no news to what they wrote after the tap", () => {
  const before = add(edit(typedOf(was), "Lint", { name: "Style" }), "Ports", "just ports");
  const settingsSent = wantedOf(before);
  const draft: Draft = { ...before, sent: { settings: settingsSent, checks: before.checks } };
  assert.equal(settled(draft, was), draft, "nothing is saved yet");
  assert.equal(settled(draft, settings()), draft, "that was somebody else");
  const since = settled(add(edit(draft, "Ports", { line: "just ports --all" }), "Last", "true"), settingsSent);
  assert.ok(agree(since.was, settingsSent) && !since.sent);
  assert.deepEqual(since.checks.map((c) => c.from?.name), ["Tests", "Style", "Ports", undefined]);
  // And somebody else's change after that finds each check by the name it has now.
  const theirs = { ...settingsSent, checks: settingsSent.checks.map((c) => (c.name === "Style" ? check("Style", "just style") : c)) };
  assert.deepEqual(wantedOf(broughtTo(since, theirs)).checks.map((c) => c.command.join(" ")), ["cargo test", "just style", "just ports --all", "true"]);
});

test("a draft that says what is saved is not kept, unless its tap is on the way", () => {
  assert.ok(isUntouched(typedOf(was), was));
  assert.ok(!isUntouched(edit(typedOf(was), "Lint", { line: "cargo clippy " }), was), "the owner is still typing");
  assert.ok(!isUntouched(add(typedOf(was), "", ""), was));
  const sent = { ...typedOf(was), sent: { settings: was, checks: [] } };
  assert.ok(!isUntouched(sent, was), "nobody knows yet whether it happened");
  assert.ok(isUntouched(unsent(sent), was), "Orchard refused it");
});

test("a line that was only added counts for nothing, and an emptied check still counts", () => {
  assert.deepEqual(wantedOf(add(typedOf(was), "", " ")), was);
  assert.deepEqual(wantedOf(edit(typedOf(was), "Lint", { name: "", line: "" })).checks[1], commandOf({ name: "", line: "", loopback: false }));
});
